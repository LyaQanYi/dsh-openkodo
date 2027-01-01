import { LlmError, attributionHeaders, type LlmDiscoveredModel } from '@deepseek-ai/dsh-llm'
import {
  type GoModel,
  DEFAULT_BASE_URL,
  type OpenKodoConfig,
  sortModels,
  type GoModelCatalog,
  assertProxyURL,
  type ConnectionProbeInput,
  type ProbeEndpointResult,
} from '../../shared/contracts.ts'
import { createHash } from 'node:crypto'
import { cachePath, writeCacheFile } from '../cache-file.ts'
import { diagnosticURL } from '../redaction.ts'
import { requireHostOwner } from '../rpc-auth.ts'
import { fetchJsonResponse, ProxyTransport, transportFailure, waitWithSignal } from '../transport.ts'
import { assertBaseURL } from '../config.ts'
import type { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { readModelDirectory, readPublicDirectory, type DirectoryModel, type ModelDirectory } from './directory.ts'
import { serviceRootOf } from '../usage.ts'
export { PROVIDER_ID, DISPLAY_NAME, DEFAULT_BASE_URL } from '../../shared/contracts.ts'

export const MODEL_LISTING_MAX_BYTES = 16 * 1024 * 1024
const FETCH_TIMEOUT_MS = 30_000

export interface CatalogSnapshot {
  readonly details: ModelDirectory['details']
  readonly models: ReadonlyMap<string, DirectoryModel>
  readonly unavailable: ReadonlyMap<string, string>
  readonly live: boolean
  readonly failure?: unknown
  readonly updatedAtMs?: number
  readonly fetchedAtMs: number
}

export function catalogCachePath(): string { return cachePath('openkodo.models.json') }

function catalogAborted(signal: AbortSignal): LlmError {
  return new LlmError('OpenKodo catalog request aborted by caller', 'ABORTED', { cause: signal.reason })
}

export interface OpenKodoCatalogOptions {
  transport?: ProxyTransport
  fetcher?: typeof globalThis.fetch
  onFallback?: (detail: { url: string; error: unknown; kept: number }) => void
  onOmitted?: (ids: readonly string[]) => void
  onRefresh?: () => void
  onWarning?: (warning: string) => void
  onPricesReady?: () => void
}

/**
 * One catalog view for one account key (or the public price catalog when no
 * key is supplied). /v1/models determines entitlement; /api/public/models only
 * enriches prices, kinds and metadata and never receives the key.
 */
export class OpenKodoCatalog {
  private served: CatalogSnapshot | undefined
  private pending: Promise<CatalogSnapshot> | undefined
  private refreshAtMs = 0
  private failures = 0
  private publicBody: unknown
  private readonly baseURL: string
  private readonly publicURL: string
  private readonly modelsURL: string

  constructor(
    baseURL: string,
    private refreshMs: number,
    private readonly apiKey: string | undefined,
    private readonly transport: ProxyTransport | undefined,
    private readonly options: OpenKodoCatalogOptions = {},
  ) {
    this.baseURL = assertBaseURL(baseURL)
    this.publicURL = serviceRootOf(this.baseURL) + '/api/public/models'
    this.modelsURL = this.baseURL + '/models'
  }

  peek(): CatalogSnapshot | undefined { return this.served }

  /** Update the cache TTL without discarding the served snapshot or any in-flight refresh. */
  setRefreshMinutes(minutes: number): void {
    const nextMs = minutes * 60_000
    if (this.refreshMs === nextMs) return
    this.refreshMs = nextMs
    if (this.served !== undefined) this.refreshAtMs = this.nextRefreshAtMs(this.served.fetchedAtMs)
  }

  private nextRefreshAtMs(fetchedAtMs: number): number {
    return fetchedAtMs + (this.failures === 0
      ? this.refreshMs
      : Math.min(this.refreshMs, 5000 * 2 ** (this.failures - 1), 60_000))
  }

  async snapshot(force = false, signal?: AbortSignal): Promise<CatalogSnapshot> {
    if (signal?.aborted) throw catalogAborted(signal)
    if (!force && this.served && Date.now() < this.refreshAtMs) return this.served
    const pending = this.pending ??= this.refresh().finally(() => { this.pending = undefined })
    void pending.catch(() => {})
    return waitWithSignal(() => pending, signal, catalogAborted)
  }

  private build(directory: ModelDirectory, live: boolean, updatedAtMs: number): CatalogSnapshot {
    return { details: directory.details, models: directory.models, unavailable: directory.errors,
      live, ...(updatedAtMs > 0 ? { updatedAtMs } : {}), fetchedAtMs: Date.now(),
      ...(directory.warning === undefined ? {} : { warning: directory.warning }) }
  }

  private async getJson(url: string, headers: Record<string, string>, fetcher: typeof globalThis.fetch): Promise<unknown> {
    const { response, body } = await fetchJsonResponse(url, {
      method: 'GET', cache: 'no-cache',
      headers: { ...attributionHeaders(), accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error',
    }, MODEL_LISTING_MAX_BYTES, 'gzip', fetcher)
    if (!response.ok) throw new LlmError(`HTTP ${response.status}`, 'DISCOVERY_FAILED')
    return body
  }

  private async refresh(): Promise<CatalogSnapshot> {
    const previous = this.served
    const fetcher = this.options.fetcher ?? this.transport?.forProxy(undefined) ?? globalThis.fetch
    let publicFailure: unknown
    try {
      this.publicBody = await this.getJson(this.publicURL, {}, fetcher)
      void writeCacheFile(catalogCachePath(), { version: 1, sourceURL: this.publicURL, savedAtMs: Date.now(), body: this.publicBody }, MODEL_LISTING_MAX_BYTES)
      this.options.onPricesReady?.()
    } catch (error) {
      publicFailure = error
      this.options.onFallback?.({ url: diagnosticURL(this.publicURL), error, kept: previous?.models.size ?? 0 })
      if (this.publicBody === undefined) {
        // A cached public catalog from an earlier process still supplies prices.
        try {
          const { readFile } = await import('node:fs/promises')
          const saved = JSON.parse(await readFile(catalogCachePath(), 'utf8')) as { version?: number; sourceURL?: string; body?: unknown }
          if (saved.version === 1 && saved.sourceURL === this.publicURL && saved.body) this.publicBody = saved.body
        } catch {}
      }
    }

    if (!this.apiKey) {
      if (this.publicBody === undefined) {
        const failure = new LlmError(`could not refresh OpenKodo public catalog: ${publicFailure instanceof Error ? publicFailure.message : 'unavailable'}`, 'DISCOVERY_FAILED', { cause: publicFailure })
        return previous ?? { details: new Map(), models: new Map(), unavailable: new Map(), live: false, failure, fetchedAtMs: Date.now() }
      }
      const snapshot = this.build(readPublicDirectory(this.publicBody), true, Date.now())
      this.served = snapshot
      this.refreshAtMs = this.nextRefreshAtMs(snapshot.fetchedAtMs)
      return snapshot
    }

    try {
      const body = await this.getJson(this.modelsURL, { Authorization: `Bearer ${this.apiKey}` }, fetcher)
      const directory = readModelDirectory(body, this.publicBody)
      const snapshot = this.build(directory, true, Date.now())
      this.served = snapshot
      this.failures = 0
      this.refreshAtMs = this.nextRefreshAtMs(snapshot.fetchedAtMs)
      if (snapshot.unavailable.size) this.options.onOmitted?.([...snapshot.unavailable.keys()])
      this.options.onRefresh?.()
      return snapshot
    } catch (error) {
      const detail = error instanceof LlmError ? error.message : error instanceof SyntaxError ? 'invalid JSON response'
        : error instanceof RangeError ? `response exceeds the ${MODEL_LISTING_MAX_BYTES} byte limit` : transportFailure(error)
      const failure = new LlmError(`could not refresh ${diagnosticURL(this.modelsURL)}: ${detail}`, 'DISCOVERY_FAILED', { cause: error })
      const snapshot = { ...(previous ?? { details: new Map(), models: new Map(), unavailable: new Map(), fetchedAtMs: Date.now() }), live: false, failure, fetchedAtMs: Date.now() }
      this.failures = Math.min(this.failures + 1, 5)
      this.options.onFallback?.({ url: diagnosticURL(this.modelsURL), error: failure, kept: snapshot.models.size })
      this.served = snapshot
      this.refreshAtMs = this.nextRefreshAtMs(snapshot.fetchedAtMs)
      return snapshot
    }
  }

  async forModel(id: string, signal?: AbortSignal): Promise<CatalogSnapshot> {
    if (signal?.aborted) throw catalogAborted(signal)
    let snapshot = await this.snapshot(false, signal)
    if (!snapshot.models.has(id)) snapshot = await this.snapshot(true, signal)
    if (snapshot.unavailable.has(id)) throw LlmError.fromFailure({
      code: 'MODEL_METADATA_UNAVAILABLE',
      message: `OpenKodo model "${id}" cannot be configured (${snapshot.unavailable.get(id)}). Refresh the model list to retry.`,
    })
    if (!snapshot.models.has(id)) throw listingError(snapshot)
    return snapshot
  }
}

function listingError(snapshot: CatalogSnapshot): LlmError {
  return new LlmError(`llm-openkodo: ${snapshot.failure instanceof Error ? snapshot.failure.message : 'the live model listing is unreachable'}; refresh the model list to retry`, 'DISCOVERY_FAILED', { cause: snapshot.failure })
}

export function catalogGoModel(snapshot: CatalogSnapshot, model: DirectoryModel): GoModel {
  const { id, name, price } = model
  return { id, name, ...(price && { price }), ...snapshot.details.get(id) }
}

function describeCatalog(snapshot: CatalogSnapshot): GoModel[] {
  return sortModels([
    ...[...snapshot.models.values()].map(model => ({ ...catalogGoModel(snapshot, model), contextWindow: model.contextWindow, maxTokens: model.maxTokens })),
    ...[...snapshot.unavailable.keys()].map(id => ({ id, name: id, configurationMissing: true, ...snapshot.details.get(id) })),
  ])
}

export async function discoverCatalogModels(catalog: OpenKodoCatalog, signal?: AbortSignal): Promise<readonly LlmDiscoveredModel[]> {
  const snapshot = await catalog.snapshot(true, signal)
  if (!snapshot.live) throw listingError(snapshot)
  return describeCatalog(snapshot).map(({ id, name, contextWindow, maxTokens }) => ({ id, name, contextWindow, maxTokens }))
}

export async function discoverSettingsModels(catalog: OpenKodoCatalog): Promise<GoModelCatalog> {
  const snapshot = await catalog.snapshot(true)
  const error = snapshot.live ? undefined : listingError(snapshot).message
  return { models: describeCatalog(snapshot), stale: !snapshot.live,
    ...snapshot.updatedAtMs === undefined ? {} : { updatedAt: snapshot.updatedAtMs },
    ...(error && { error }) }
}

function keyFingerprint(key: string | undefined): string {
  return key ? createHash('sha256').update(key).digest('hex') : ''
}

export class GoCatalogManager {
  private readonly current = new Map<string, OpenKodoCatalog>()
  constructor(private readonly options: OpenKodoCatalogOptions & { transport: ProxyTransport }) {}

  forConfig(config: OpenKodoConfig, apiKey?: string): OpenKodoCatalog {
    const baseURL = assertBaseURL(config.baseURL)
    const key = JSON.stringify([baseURL, assertProxyURL(config.proxyURL), keyFingerprint(apiKey)])
    let catalog = this.current.get(key)
    if (!catalog) {
      // Keep the bounded cache small; catalogs are cheap to recreate.
      if (this.current.size >= 32) this.current.delete(this.current.keys().next().value!)
      catalog = new OpenKodoCatalog(baseURL, config.refreshMinutes * 60_000, apiKey, this.options.transport, {
        onFallback: this.options.onFallback, onOmitted: this.options.onOmitted,
        onWarning: this.options.onWarning, onPricesReady: this.options.onPricesReady,
        fetcher: this.options.transport.forProxy(config.proxyURL),
        onRefresh: () => this.options.onRefresh?.(),
      })
      this.current.set(key, catalog)
    } else {
      catalog.setRefreshMinutes(config.refreshMinutes)
    }
    return catalog
  }

  invalidateCredentials(): void { this.current.clear() }
}

export async function probeGatewayEndpoint(rawBaseURL: string, fetcher?: typeof globalThis.fetch, apiKey?: string): Promise<ProbeEndpointResult> {
  const started = Date.now()
  let baseURL: string
  try { baseURL = assertBaseURL(rawBaseURL) }
  catch (error) { return { ok: false, latencyMs: 0, error: (error instanceof Error ? error.message : String(error)).slice(0, 1024) } }
  const url = `${baseURL}/models`
  const safeUrl = diagnosticURL(url).slice(0, 2048)
  try {
    const { response, body } = await fetchJsonResponse(url, {
      method: 'GET', cache: 'no-cache',
      headers: { ...attributionHeaders(), accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      signal: AbortSignal.timeout(10_000), redirect: 'error',
    }, MODEL_LISTING_MAX_BYTES, 'gzip', fetcher)
    const latencyMs = Math.max(0, Date.now() - started)
    if (!response.ok) return { ok: false, url: safeUrl, status: response.status, latencyMs, error: `HTTP ${response.status}` }
    try {
      const directory = readModelDirectory(body)
      return { ok: true, url: safeUrl, status: response.status, latencyMs, modelCount: directory.models.size + directory.errors.size }
    } catch (error) {
      return { ok: false, url: safeUrl, status: response.status, latencyMs,
        error: ('invalid model listing: ' + (error instanceof Error ? error.message : 'invalid data')).slice(0, 1024) }
    }
  } catch (error) {
    const latencyMs = Math.max(0, Date.now() - started)
    const detail = error instanceof LlmError ? error.message : error instanceof SyntaxError ? 'invalid JSON response'
      : error instanceof RangeError ? `response exceeds the ${MODEL_LISTING_MAX_BYTES} byte limit` : transportFailure(error)
    return { ok: false, url: safeUrl, latencyMs, error: detail.slice(0, 1024) }
  }
}

export class GoModelsService extends TypertRemoteService {
  constructor(ctx: Context, private readonly options: {
    catalog: () => OpenKodoCatalog
    withKey?: (key: string | undefined) => OpenKodoCatalog
    resolveApiKey?: () => Promise<string | undefined>
    catalogs?: () => Promise<OpenKodoCatalog[]>
    config?: () => OpenKodoConfig
    transport?: ProxyTransport
    onRefresh?: () => void
  }) { super(ctx, 'openKodoModels') }

  async read(): Promise<GoModelCatalog> {
    requireHostOwner(this.ctx, 'OpenKodo model catalog access requires the host owner', { allowInProcess: true })
    try {
      const catalogs = this.options.catalogs
        ? await this.options.catalogs()
        : [this.options.withKey ? this.options.withKey(await this.options.resolveApiKey?.()) : this.options.catalog()]
      if (catalogs.length === 0) return { models: [], stale: true, error: 'No enabled OpenKodo account has a configured API key.' }
      const merged = new Map<string, GoModel>()
      let stale = false
      let updatedAt: number | undefined
      let warning: string | undefined
      let firstError: string | undefined
      for (const catalog of catalogs) {
        const result = await discoverSettingsModels(catalog)
        stale ||= result.stale
        if (result.updatedAt !== undefined && (updatedAt === undefined || result.updatedAt > updatedAt)) updatedAt = result.updatedAt
        warning ??= result.warning
        if (result.error !== undefined) firstError ??= result.error
        for (const model of result.models) if (!merged.has(model.id) && !model.configurationMissing) merged.set(model.id, model)
      }
      return { models: sortModels([...merged.values()]), stale,
        ...(updatedAt === undefined ? {} : { updatedAt }), ...(warning === undefined ? {} : { warning }),
        ...(firstError !== undefined ? { error: firstError } : {}) }
    } finally { this.options.onRefresh?.() }
  }

  async probe(input: ConnectionProbeInput = {}): Promise<ProbeEndpointResult> {
    requireHostOwner(this.ctx, 'OpenKodo gateway probing requires the host owner', { allowInProcess: true })
    const live = this.options.config?.()
    let proxy: string
    try { proxy = assertProxyURL(input.proxyURL !== undefined ? input.proxyURL.trim() : (live?.proxyURL ?? '')) }
    catch (error) { return { ok: false, latencyMs: 0, error: (error instanceof Error ? error.message : String(error)).slice(0, 1024) } }
    const baseURL = input.baseURL?.trim() || live?.baseURL || DEFAULT_BASE_URL
    const apiKey = await this.options.resolveApiKey?.()
    if (!proxy) return probeGatewayEndpoint(baseURL, undefined, apiKey)
    const probeTransport = new ProxyTransport()
    try {
      return await probeGatewayEndpoint(baseURL, probeTransport.forProxy(proxy), apiKey)
    } finally {
      probeTransport.dispose()
    }
  }
}
