import type { Context } from '@deepseek-ai/cordis'
import { attributionHeaders } from '@deepseek-ai/dsh-llm'
import { TypertRemoteService, RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { randomUUID } from 'node:crypto'
import { type GoAccountSwitch, type GoUsage } from '../shared/contracts.ts'
import { parseOpenKodoUsagePayload } from '../shared/usage.ts'
import {
  accountKey, accountNetwork, accountTransport, sameNetwork, temporaryStatus,
  type AccountConnection, type AccountNetwork,
} from './account-access.ts'
import { diagnosticURL } from './redaction.ts'
import { fetchJsonResponse, transportFailure, type ProxyTransport, readUsageError } from './transport.ts'

const USAGE_MAX_BYTES = 1024 * 1024

interface Identity extends AccountNetwork { key: string; source: string }

interface UsageOptions extends AccountConnection {
  resolveApiKey: (ref?: string) => Promise<string | undefined>
  activeRef?: () => string
  accountRefs?: () => readonly string[]
  onUsage?: (ref: string, key: string, serviceRoot: string, usage: GoUsage) => void
  lastSwitch?: () => GoAccountSwitch | undefined
}

/** OpenKodo exposes subscription usage below the API service root, without /v1. */
export function serviceRootOf(baseURL: string): string {
  const url = new URL(baseURL)
  const path = url.pathname.replace(/\/+$/, '')
  url.pathname = path.endsWith('/v1') ? path.slice(0, -3) || '/' : path || '/'
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/+$/, '')
}

export class GoUsageService extends TypertRemoteService {
  private readonly identities = new Map<string, Identity>()
  private readonly pending = new Map<string, Promise<GoUsage>>()
  private readonly recent = new Map<string, { at: number; usage: GoUsage }>()
  private readonly transport: ProxyTransport

  constructor(ctx: Context, private readonly options: UsageOptions) {
    super(ctx, 'openKodoUsage')
    this.transport = accountTransport(ctx, options.transport)
  }

  async read(): Promise<GoUsage> {
    try {
      const usage = await this.readRef(this.options.activeRef?.())
      const lastSwitch = this.options.lastSwitch?.()
      return lastSwitch ? { ...usage, lastSwitch } : usage
    } catch (error) {
      const lastSwitch = this.options.lastSwitch?.()
      if (lastSwitch && error instanceof RemoteError && error.code === 'openkodo/usage-unavailable') {
        throw new RemoteError('openkodo/usage-unavailable', error.message,
          { ...(error as RemoteError<'openkodo/usage-unavailable'>).details, lastSwitch }, { cause: error })
      }
      throw error
    }
  }

  async readAccount(ref: string): Promise<GoUsage> {
    if (!this.options.accountRefs?.().includes(ref)) {
      throw new RemoteError('gateway/bad-request', 'Unknown OpenKodo account', {})
    }
    return this.readRef(ref)
  }

  private async readRef(ref?: string): Promise<GoUsage> {
    const identityKey = ref ?? ''
    const refs = this.options.accountRefs?.()
    if (refs) for (const saved of this.identities.keys()) {
      if (saved && !refs.includes(saved)) { this.identities.delete(saved); this.recent.delete(saved) }
    }
    const network = accountNetwork(this.options)
    const credential = await accountKey(() => this.options.resolveApiKey(ref))
    if ('missing' in credential) {
      this.identities.delete(identityKey)
      const { missing, cause } = credential
      throw new RemoteError('openkodo/usage-unavailable', missing
        ? 'OpenKodo API key is not configured' : 'Could not resolve the OpenKodo API key', {
        retryable: !missing, retainPrevious: false, ...(missing ? { missingCredential: true } : {}),
      }, { cause })
    }
    if (!sameNetwork(network, accountNetwork(this.options)) || (ref && this.options.accountRefs && !this.options.accountRefs().includes(ref))) {
      this.identities.delete(identityKey); this.recent.delete(identityKey)
      throw new RemoteError('openkodo/usage-unavailable', 'The OpenKodo account or connection changed', {
        retryable: true, retainPrevious: false,
      })
    }
    const { key } = credential
    let identity = this.identities.get(identityKey)
    if (identity?.key !== key || !sameNetwork(identity, network)) {
      identity = { ...network, key, source: randomUUID() }
      this.identities.set(identityKey, identity)
      this.recent.delete(identityKey)
    }
    const { source } = identity
    const shared = this.pending.get(source)
    if (shared) return shared
    const pending = this.fetchUsage(identity)
    this.pending.set(source, pending)
    try {
      const usage = await pending
      const now = Date.now()
      this.recent.set(identityKey, { at: now, usage })
      if (ref && this.identities.get(identityKey) === identity) this.options.onUsage?.(ref, key, network.baseURL, usage)
      return usage
    } finally { this.pending.delete(source) }
  }

  private async fetchUsage({ baseURL, key, source, proxyURL }: Identity): Promise<GoUsage> {
    const endpointURL = serviceRootOf(baseURL) + '/api/plugin/usage'
    const endpoint = diagnosticURL(endpointURL)
    const signal = AbortSignal.timeout(10_000)
    let result: Awaited<ReturnType<typeof fetchJsonResponse>>
    try {
      result = await fetchJsonResponse(endpointURL, {
        headers: { ...attributionHeaders(), Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal,
        redirect: 'error',
      }, USAGE_MAX_BYTES, 'identity', this.transport.forProxy(proxyURL),
      response => readUsageError(response, { apiKey: key, baseURL, proxyURL, signal }))
    } catch (error: unknown) {
      const invalid = error instanceof SyntaxError || error instanceof RangeError
      const detail = error instanceof SyntaxError ? 'invalid JSON response'
        : error instanceof RangeError ? `response exceeds the ${USAGE_MAX_BYTES} byte limit`
          : transportFailure(error)
      throw new RemoteError('openkodo/usage-unavailable', `Could not read ${endpoint}: ${detail}`, {
        retryable: true, retainPrevious: !invalid, source,
      }, { cause: error })
    }
    const { response, body } = result
    if (!response.ok) {
      const temporary = temporaryStatus(response.status)
      const hint = response.status === 403 ? '. Check your API key and OpenKodo plan permissions.' : ''
      const reason = typeof body === 'string' && body ? ` Upstream: ${body}` : ''
      throw new RemoteError('openkodo/usage-unavailable', `OpenKodo usage unavailable (HTTP ${response.status})${hint}${reason}`, {
        retryable: temporary, retainPrevious: temporary, source,
      })
    }
    try {
      const usage = parseOpenKodoUsagePayload(body)
      return { ...usage, source }
    } catch (error: unknown) {
      throw new RemoteError('openkodo/usage-unavailable', 'Invalid OpenKodo usage response', {
        retryable: true, retainPrevious: false, source,
      }, { cause: error })
    }
  }
}
