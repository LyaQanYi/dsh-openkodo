import { AI, type StreamEvent } from '@opencode/ai'
import { model as chat } from '@opencode/ai/providers/openai-compatible'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { OpenKodoConfig } from '../../shared/contracts.ts'
import type { ProxyTransport } from '../transport.ts'
import { assertBaseURL } from '../config.ts'
import type { DirectoryModel } from './directory.ts'
import type { InferenceContext } from './conversion.ts'
import type { ImageTransport } from './image-limits.ts'

// Monotonic offsets from the start of one account attempt. Never retain payloads or credentials.
export class TransportTiming {
  private readonly start = performance.now()
  readonly marks: Partial<Record<'httpSend' | 'headers' | 'text', number>> = {}
  httpBytes?: number
  elapsed() { return Math.round(performance.now() - this.start) }
  mark(stage: keyof TransportTiming['marks']) { this.marks[stage] ??= this.elapsed() }
}


export function ambiguousDelivery(transport: 'WebSocket' | 'HTTP' = 'HTTP'): LlmError {
  return LlmError.fromFailure({
    code: 'AMBIGUOUS_DELIVERY', message: `${transport} delivery uncertain. Check this turn before retrying.`,
  })
}

export interface Request {
  timing?: TransportTiming
  model: DirectoryModel
  config: OpenKodoConfig
  context: InferenceContext
  projectImages?: (transport: ImageTransport, failure?: import('./image-limits.ts').ImageRejection) => Promise<InferenceContext | undefined>
  effort?: string
  sessionId: string
  apiKey: string
  credentialVersion: number
  maxTokens: number
  temperature?: number
  stop?: readonly string[]
  headers: Record<string, string>
  fetch: typeof globalThis.fetch
  signal: AbortSignal
  beforeSend: () => void
  delivery: { pending: boolean }
}

export function initialTransport(_config: OpenKodoConfig, _model: DirectoryModel, _stableSession: boolean): 'http' {
  return 'http'
}

function chatRoute(req: Request) {
  const { model: { id }, apiKey, headers, config: { baseURL }, effort } = req
  const settings = { apiKey, headers, baseURL: assertBaseURL(baseURL) }
  const body = effort === 'none' ? { thinking: { type: 'disabled' } } : undefined
  const native = effort === undefined || effort === 'none' ? {} : { reasoningEffort: effort }
  const model = chat(id, { ...settings, ...(body === undefined ? {} : { body }) })
  return {
    model: { ...model, compatibility: { ...model.compatibility, maxTokensField: 'max_tokens' as const, reasoningField: 'reasoning_content' } },
    native,
  }
}

/** HTTP SSE inference through the pinned @opencode/ai Chat Completions adapter. */
export class Inference {
  private readonly client: ReturnType<typeof AI.make>
  private disposed = false

  constructor(_transport: ProxyTransport) {
    this.client = AI.make({})
  }

  // HTTP requests do not own persistent protocol sessions or sockets.
  closeSession(_session: string): void {}
  closeAccount(_account: string): void {}
  clear(): void {}
  sync(_config: OpenKodoConfig): void {}

  async *stream(req: Request): AsyncGenerator<StreamEvent> {
    req.signal.throwIfAborted()
    if (this.disposed) throw new LlmError('OpenKodo adapter disposed', 'NO_ADAPTER')
    const { model, native } = chatRoute(req)
    const events = this.client.stream({
      ...req.context,
      model,
      native,
      maxTokens: req.maxTokens,
      ...(req.model.temperature === false ? {} : req.temperature === undefined ? {} : { temperature: req.temperature }),
      ...(req.stop === undefined ? {} : { stop: req.stop }),
      affinity: req.sessionId,
      http: { fetch: req.fetch, timeout: false },
    }, { signal: req.signal })
    for await (const event of events) yield event
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await this.client.dispose()
  }
}
