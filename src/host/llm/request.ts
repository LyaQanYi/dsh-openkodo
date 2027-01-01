import { LlmError, attributionHeaders, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { deadline, idleWatchdog, timeoutOf } from '@deepseek-ai/dsh-timeout'
import { DEFAULT_REQUEST_PREPARATION_TIMEOUT_MS, modelDefaultEffortOf, type OpenKodoConfig } from '../../shared/contracts.ts'
import type { DirectoryModel } from './directory.ts'
import { waitWithSignal, type ProxyTransport } from '../transport.ts'
import { toContext, toStreamChunks } from './conversion.ts'
import { ImageProcessor } from './image-processor.ts'
import { ImageLimits } from './image-limits.ts'
import { imageContextForRequest, type OpenKodoImageAccess } from './images.ts'
import { ambiguousDelivery, Inference, TransportTiming } from './inference.ts'
import { contextBudget } from './replay.ts'

const CONTEXT_MARGIN = 4_096
const TITLE_OUTPUT_RESERVE = 4096

function titleEffort(model: DirectoryModel): string | undefined {
  if (model.efforts.length === 0) return undefined
  return model.efforts.includes('low') ? 'low' : model.efforts[0]
}

export function observe(observer: (() => void) | undefined): void {
  if (observer === undefined) return
  try { observer() } catch {}
}

export interface OpenKodoRequestExecutorOptions {
  resolveApiKey: (config: OpenKodoConfig, signal?: AbortSignal) => Promise<string | undefined>
  imageAccess?: OpenKodoImageAccess
  onTiming?: (record: string) => void
  onReplayDegrade?: (reason: string) => void
}

interface OpenKodoRequestSnapshot {
  config: OpenKodoConfig
  model: DirectoryModel
  credentialVersion: number
  sessionId: string
  checkApiKey: (key: string) => void
  beforeSend: () => void
}

export class OpenKodoRequestExecutor {
  readonly inference: Inference
  readonly imageLimits = new ImageLimits()
  private readonly processor = new ImageProcessor()

  constructor(
    private readonly options: OpenKodoRequestExecutorOptions,
    private readonly transport: ProxyTransport,
  ) {
    this.inference = new Inference(transport)
  }

  async dispose(): Promise<void> { await Promise.all([this.inference.dispose(), this.processor.dispose()]) }

  async *stream(options: GenerateOptions, snapshot: OpenKodoRequestSnapshot): AsyncIterable<StreamChunk> {
    const { config, model, sessionId } = snapshot
    const title = options.purpose === 'session-title'
    const requested = options.maxTokens ?? (title ? TITLE_OUTPUT_RESERVE : undefined)
    const effort = options.reasoningEffort ?? (title ? titleEffort(model) : modelDefaultEffortOf(model, config))
    if (options.reasoningEffort !== undefined && !model.efforts.includes(options.reasoningEffort)) {
      throw new LlmError(`openkodo model "${model.id}" does not support reasoning effort "${effort}"`, 'UNSUPPORTED_REASONING_EFFORT')
    }

    const budget = contextBudget(options)
    const room = Math.max(1, model.contextWindow - budget.tokens - CONTEXT_MARGIN)
    const reservedMaxTokens = requested === undefined ? undefined : Math.min(requested, model.maxTokens)
    const maxTokens = Math.min(reservedMaxTokens ?? model.maxTokens, room)
    if (title) {
    }
    const consumer = new AbortController()
    const upstream = options.signal === undefined
      ? consumer.signal
      : AbortSignal.any([options.signal, consumer.signal])
    using watchdog = idleWatchdog(upstream, config.streamIdleTimeoutMs, 'LLM_STREAM_IDLE_TIMEOUT')
    using preparation = deadline(watchdog.signal, config.requestPreparationTimeoutMs ?? DEFAULT_REQUEST_PREPARATION_TIMEOUT_MS, 'LLM_PREPARATION_TIMEOUT')
    const timing = this.options.onTiming ? new TransportTiming() : undefined
    let outcome = 'interrupted'
    const delivery = { pending: false }
    let sendRejection: { error: unknown } | undefined

    try {
      const apiKey = await waitWithSignal(
        () => this.options.resolveApiKey(config, preparation.signal), preparation.signal,
      )
      if (!apiKey) throw new LlmError('llm-openkodo: no credential resolved for the route', 'MISSING_CREDENTIAL')
      snapshot.checkApiKey(apiKey)
      const transport = 'http' as const
      const limits = this.imageLimits.forRequest(sessionId, model, transport)
      const imageRequest = imageContextForRequest(options.messages, model, this.processor, limits, this.options.imageAccess)
      const onReplayDegrade = this.options.onReplayDegrade === undefined ? undefined
        : (reason: string): void => { observe(() => this.options.onReplayDegrade?.(reason)) }
      const context = await waitWithSignal(() => toContext({ ...options, signal: preparation.signal },
        model.api ?? 'chat-completions', imageRequest, onReplayDegrade), preparation.signal)
      preparation[Symbol.dispose]()
      watchdog.signal.throwIfAborted()
      const diagnostics = {
        provider: String(options.provider), model: model.id, apiKey, proxyURL: config.proxyURL,
        contextWindow: model.contextWindow, maxTokens, estimatedContextTokens: budget.tokens,
        reservedMaxTokens,
        inputChars: budget.chars, signal: watchdog.signal,
      }
      const fetch = this.transport.forProxy(config.proxyURL) ?? globalThis.fetch
      const beforeSend = (): void => {
        try { snapshot.beforeSend() } catch (error) {
          sendRejection = { error }
          throw error
        }
      }
      const events = this.inference.stream({
        timing, config, model, apiKey, credentialVersion: snapshot.credentialVersion,
        context, delivery, effort, signal: watchdog.signal, beforeSend,
        projectImages: imageRequest && (async (protocol, failure) => {
          const sent = imageRequest.sent
          if (imageRequest.limits?.transport !== protocol) {
            imageRequest.limits = this.imageLimits.forRequest(sessionId, model, protocol)
          }
          if (failure && (!sent || !imageRequest.limits.recover(failure, sent))) return
          const next = await toContext({ ...options, signal: watchdog.signal }, model.api ?? 'chat-completions', imageRequest, onReplayDegrade)
          if (failure && sent && imageRequest.sent!.count >= sent.count) return
          return next
        }),
        maxTokens,
        sessionId,
        headers: { ...attributionHeaders(), 'x-openkodo-session': sessionId },
        temperature: options.temperature, stop: options.stop,
        fetch: (input, init) => {
          beforeSend()
          if (timing) {
            const body = init?.body
            if (typeof body === 'string') timing.httpBytes = Buffer.byteLength(body)
            else if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer) timing.httpBytes = body.byteLength
          }
          timing?.mark('httpSend')
          const response = fetch(input, init)
          return timing ? response.then(value => { timing.mark('headers'); return value }) : response
        },
      })
      const iterator = toStreamChunks(events, model.api ?? 'chat-completions', diagnostics)
      let exhausted = false
      try {
        while (true) {
          const result = await waitWithSignal(() => watchdog.next(iterator), watchdog.signal)
          if (sendRejection) throw sendRejection.error
          if (timeoutOf(watchdog.signal, 'LLM_REQUEST_TIMEOUT')) throw new LlmError('openkodo whole request timeout', 'TIMEOUT')
          if (timeoutOf(watchdog.signal, 'LLM_STREAM_IDLE_TIMEOUT') !== undefined) {
            throw new LlmError('openkodo stream idle timeout', 'TIMEOUT')
          }
          if (result.done) {
            exhausted = true
            return
          }
          const chunk = result.value
          if (chunk.type === 'text-delta' && chunk.text) timing?.mark('text')
          if (chunk.type === 'finish') {
            const { kind } = chunk.reason
            outcome = kind === 'error' ? chunk.reason.failure.code : kind
            // A successful text-only retry tells us nothing about which images would fit.
            if (imageRequest?.sent?.count && (kind === 'stop' || kind === 'tool-calls' || kind === 'max-tokens')) {
              imageRequest.limits?.commit()
            }
          }
          yield chunk
        }
      } finally {
        if (!exhausted) {
          consumer.abort('openkodo stream consumer stopped')
          try {
            void iterator.return(undefined).catch(() => {})
          } catch (_abortedSdkTeardown) {}
        }
      }
    } catch (error: unknown) {
      outcome = options.signal?.aborted ? 'aborted'
        : timeoutOf(watchdog.signal, 'LLM_REQUEST_TIMEOUT') || timeoutOf(watchdog.signal, 'LLM_STREAM_IDLE_TIMEOUT')
          ? delivery.pending ? 'AMBIGUOUS_DELIVERY' : 'TIMEOUT'
          : error instanceof LlmError ? error.code : 'error'
      // TIMEOUT is retryable in DSH. A sent WebSocket turn may still be executing.
      if (delivery.pending && (timeoutOf(watchdog.signal, 'LLM_STREAM_IDLE_TIMEOUT')
        || timeoutOf(watchdog.signal, 'LLM_REQUEST_TIMEOUT'))) throw ambiguousDelivery()
      if (timeoutOf(preparation.signal, 'LLM_PREPARATION_TIMEOUT')) {
        throw new LlmError('openkodo credential/image preparation timeout', 'TIMEOUT', { cause: error })
      }
      if (timeoutOf(watchdog.signal, 'LLM_REQUEST_TIMEOUT')) {
        throw new LlmError('openkodo whole request timeout', 'TIMEOUT', { cause: error })
      }
      if (timeoutOf(watchdog.signal, 'LLM_STREAM_IDLE_TIMEOUT') !== undefined) {
        throw new LlmError('openkodo stream idle timeout', 'TIMEOUT', { cause: error })
      }
      if (options.signal?.aborted) {
        throw new LlmError('openkodo request aborted by caller', 'ABORTED', { cause: error })
      }
      throw sendRejection ? sendRejection.error : error
    } finally {
      if (timing) {
        const marks = timing.marks
        observe(() => this.options.onTiming?.(JSON.stringify({
          model: model.id, transport: marks.httpSend === undefined ? 'unsent' : 'http', httpBytes: timing.httpBytes,
          ms: { ...marks, total: timing.elapsed() }, outcome: options.signal?.aborted ? 'aborted' : outcome,
        })))
      }
    }
  }
}
