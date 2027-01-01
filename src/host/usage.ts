import type { Context } from '@deepseek-ai/cordis'
import { attributionHeaders } from '@deepseek-ai/dsh-llm'
import { TypertRemoteService, RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { type GoAccountSwitch, type GoUsage } from '../shared/contracts.ts'
import {
  AccountIdentityRegistry, accountNetwork, accountTransport, InvalidAccountProxy, sameNetwork, temporaryStatus,
  type AccountConnection, type AccountIdentity, type AccountNetwork,
} from './account-access.ts'
import { parseOpenKodoUsagePayload } from '../shared/usage.ts'
import { diagnosticURL } from './redaction.ts'
import { requireHostOwner } from './rpc-auth.ts'
import { fetchJsonResponse, transportFailure, type ProxyTransport, readUsageError } from './transport.ts'

const USAGE_MAX_BYTES = 1024 * 1024

interface UsageOptions extends AccountConnection {
  resolveApiKey: (ref?: string) => Promise<string | undefined>
  activeRef?: () => string
  accountRefs?: () => readonly string[]
  onUsage?: (ref: string, key: string, baseURL: string, usage: GoUsage) => void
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
  private readonly pending = new Map<string, Promise<GoUsage>>()
  private readonly identities: AccountIdentityRegistry
  private readonly transport: ProxyTransport

  constructor(ctx: Context, private readonly options: UsageOptions) {
    super(ctx, 'openKodoUsage')
    this.transport = accountTransport(ctx, options.transport)
    this.identities = new AccountIdentityRegistry(ctx, {
      accountRefs: options.accountRefs,
      network: () => this.network(),
      resolveApiKey: ref => options.resolveApiKey(ref),
      cancelled: source => this.cancelled(source),
      missingCredential: (missing, cause) => new RemoteError('openkodo/usage-unavailable', missing
        ? 'OpenKodo API key is not configured' : 'Could not resolve the OpenKodo API key', {
        retryable: !missing, retainPrevious: false, ...(missing ? { missingCredential: true } : {}),
      }, { cause }),
      verifyAfterResolve: (ref, network) => {
        let currentNetwork: AccountNetwork | undefined
        try { currentNetwork = this.network() } catch {}
        if (!sameNetwork(currentNetwork, network) || (ref && options.accountRefs && !options.accountRefs().includes(ref))) {
          throw new RemoteError('openkodo/usage-unavailable', 'The OpenKodo account or connection changed', {
            retryable: true, retainPrevious: false,
          })
        }
      },
      forgetDefaultOnCredentialUpdate: () => !options.activeRef,
      onForget: identity => { this.pending.delete(identity.source) },
      onDispose: () => { this.pending.clear() },
    })
  }

  private cancelled(source?: string): RemoteError {
    return new RemoteError('openkodo/usage-unavailable',
      'The OpenKodo usage request was superseded by an account, credential or connection change; retry it', {
      retryable: true, retainPrevious: false, ...(source ? { source } : {}),
    })
  }

  private network(): AccountNetwork {
    try {
      return accountNetwork(this.options)
    } catch (error: unknown) {
      const message = error instanceof InvalidAccountProxy
        ? error.message
        : error instanceof Error && error.message.startsWith('llm-openkodo: baseURL')
          ? error.message
          : 'The OpenKodo gateway address is invalid'
      throw new RemoteError('openkodo/usage-unavailable', message, {
        retryable: false, retainPrevious: false,
      }, { cause: error })
    }
  }

  async read(): Promise<GoUsage> {
    requireHostOwner(this.ctx, 'OpenKodo usage access requires the host owner', { allowInProcess: true })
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
    requireHostOwner(this.ctx, 'OpenKodo usage access requires the host owner', { allowInProcess: true })
    if (!this.options.accountRefs?.().includes(ref)) {
      throw new RemoteError('gateway/bad-request', 'Unknown OpenKodo account', {})
    }
    return this.readRef(ref)
  }

  private async readRef(ref?: string): Promise<GoUsage> {
    const identity = await this.identities.resolve(ref)
    const { source } = identity
    const shared = this.pending.get(source)
    if (shared) {
      const usage = await shared
      if (this.identities.disposed || identity.controller.signal.aborted) throw this.cancelled(source)
      return usage
    }
    const pending = this.fetchUsage(identity)
    void pending.catch(() => {})
    this.pending.set(source, pending)
    try {
      const usage = await pending
      if (this.identities.disposed || identity.controller.signal.aborted) throw this.cancelled(source)
      if (ref && this.identities.isCurrent(identity)) this.options.onUsage?.(ref, identity.key, identity.baseURL, usage)
      return usage
    } finally {
      if (this.pending.get(source) === pending) this.pending.delete(source)
    }
  }

  private async fetchUsage({ baseURL, key, source, proxyURL, controller }: AccountIdentity): Promise<GoUsage> {
    const endpoint = diagnosticURL(serviceRootOf(baseURL) + '/api/plugin/usage')
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])
    let result: Awaited<ReturnType<typeof fetchJsonResponse>>
    try {
      result = await fetchJsonResponse(serviceRootOf(baseURL) + '/api/plugin/usage', {
        headers: { ...attributionHeaders(), Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal,
        redirect: 'error',
      }, USAGE_MAX_BYTES, 'identity', this.transport.forProxy(proxyURL),
      response => readUsageError(response, { apiKey: key, baseURL, proxyURL, signal }))
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        const reason = controller.signal.reason
        throw reason instanceof RemoteError ? reason : this.cancelled(source)
      }
      const invalid = error instanceof SyntaxError || error instanceof RangeError
      const detail = error instanceof SyntaxError ? 'invalid JSON response'
        : error instanceof RangeError ? `response exceeds the ${USAGE_MAX_BYTES} byte limit`
          : transportFailure(error)
      throw new RemoteError('openkodo/usage-unavailable', `Could not read ${endpoint}: ${detail}`, {
        retryable: true, retainPrevious: !invalid, source,
      }, { cause: error })
    }
    if (controller.signal.aborted) {
      const reason = controller.signal.reason
      throw reason instanceof RemoteError ? reason : this.cancelled(source)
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
      delete usage.lastSwitch
      if (this.identities.disposed || controller.signal.aborted) throw this.cancelled(source)
      return { ...usage, source }
    } catch (error: unknown) {
      if (error instanceof RemoteError) throw error
      throw new RemoteError('openkodo/usage-unavailable', 'Invalid OpenKodo usage response', {
        retryable: true, retainPrevious: false, source,
      }, { cause: error })
    }
  }
}
