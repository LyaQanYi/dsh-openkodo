import {
  normalizeInputModalities,
  type GoModel,
  type GoModelPrice,
  type GoModelPriceTier,
  type PriceMultiplier,
} from '../../shared/contracts.ts'

/** The only inference protocol used by this fork. */
export type Api = 'chat-completions' | 'responses' | 'compatible-responses' | 'messages' | 'generate-content' | 'interactions'

export interface DirectoryModel {
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  input: ('text' | 'image')[]
  imageMediaTypes?: readonly string[]
  price?: GoModelPrice
  efforts: readonly string[]
  pricingMultipliers?: readonly PriceMultiplier[]
  provider?: string
  api?: Api
  baseURL?: string
  reasoningField?: string
  temperature?: boolean
  disableThinking?: boolean
  titleThinkingBudget?: number
}

export interface ModelDirectory {
  readonly models: ReadonlyMap<string, DirectoryModel>
  readonly details: ReadonlyMap<string, GoModel>
  readonly errors: ReadonlyMap<string, string>
  readonly warning?: string
}

type Row = Record<string, unknown>

function object(value: unknown): Row | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined
}
function record(value: unknown): Row { return object(value) ?? {} }

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))] : []
}

function readImageMediaTypes(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const normalized = value
    .filter((item): item is string => typeof item === 'string')
    .map(item => item.trim().toLowerCase().split(';')[0]!.trim())
    .filter(item => item.length > 0)
  if (normalized.includes('image') || normalized.includes('image/*')) return undefined
  const mediaTypes = [...new Set(
    normalized
      .filter(item => item.startsWith('image/'))
      .map(item => item === 'image/jpg' ? 'image/jpeg' : item),
  )]
  return mediaTypes.length > 0 ? mediaTypes : undefined
}

function microsToRate(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value / 1_000_000 : undefined
}

function readPrice(row: Row | undefined): { price?: GoModelPrice; multipliers?: PriceMultiplier[] } {
  if (!row) return {}
  const input = microsToRate(row.input_price_micros_per_mtok)
  const output = microsToRate(row.output_price_micros_per_mtok)
  if (input === undefined || output === undefined) return {}
  const cacheRead = microsToRate(row.cached_input_price_micros_per_mtok) ?? 0
  const cacheWrite = microsToRate(row.cache_write_price_micros_per_mtok) ?? 0
  const price: GoModelPrice = { input, output, cacheRead, cacheWrite }

  const threshold = positiveInteger(row.high_rate_threshold_tokens)
  const high = [row.high_input_price_micros_per_mtok, row.high_output_price_micros_per_mtok,
    row.high_cached_input_price_micros_per_mtok, row.high_cache_write_price_micros_per_mtok].map(microsToRate)
  if (threshold !== undefined && high.some(value => value !== undefined && value > 0)
    && high.every((value): value is number => value !== undefined)) {
    const tier: GoModelPriceTier = {
      inputTokensAbove: threshold,
      input: high[0]!, output: high[1]!, cacheRead: high[2]!, cacheWrite: high[3]!,
    }
    price.tiers = [tier]
  }

  // DeepSeek publishes peak and off-peak rates. The public catalog has no
  // holiday calendar; the documented weekday UTC peak windows and weekends
  // are represented here, and estimates are labelled as such in the UI.
  const offInput = microsToRate(row.offpeak_input_price_micros_per_mtok)
  const offOutput = microsToRate(row.offpeak_output_price_micros_per_mtok)
  const offRead = microsToRate(row.offpeak_cached_input_price_micros_per_mtok)
  const ratio = offInput !== undefined && input > 0 ? offInput / input : undefined
  let multipliers: PriceMultiplier[] | undefined
  if (ratio !== undefined && ratio > 0 && ratio < 1
    && offOutput !== undefined && output > 0 && Math.abs(offOutput / output - ratio) < 1e-9
    && (offRead === undefined || cacheRead === 0 || Math.abs(offRead / cacheRead - ratio) < 1e-9)) {
    const offPeakHours = { any: [
      { utc_days: { in: ['sat', 'sun'] } },
      { all: [{ utc_days: { in: ['mon', 'tue', 'wed', 'thu', 'fri'] } },
        { any: [{ utc_hours: { lt: '01:00' } }, { utc_hours: { gte: '04:00', lt: '06:00' } }, { utc_hours: { gte: '10:00' } }] }] },
    ] }
    multipliers = [{ when: offPeakHours as never, factor: ratio }]
    price.multipliers = true
  }
  return { price, ...(multipliers === undefined ? {} : { multipliers }) }
}

function descriptorRows(body: unknown): Row[] {
  const data = record(body).data
  if (!Array.isArray(data)) throw new Error('the model listing has no "data" array')
  return data.flatMap(entry => {
    const row = object(entry)
    return row && typeof row.id === 'string' && row.id.trim() ? [row] : []
  })
}

function publicRows(body: unknown): Row[] {
  const models = record(body).models
  return Array.isArray(models) ? models.flatMap(entry => {
    const row = object(entry)
    return row && typeof row.code === 'string' && row.code.trim() ? [row] : []
  }) : []
}

function chatDescriptor(row: Row, kind: Row | undefined): boolean {
  // /v1/models lists media models too. The public catalog is authoritative for kind.
  if (kind) {
    if (kind.kind !== 'chat') return false
    if (kind.is_active === false || kind.coming_soon === true) return false
  }
  const output = stringList(record(row.architecture).output_modalities)
  if (output.length > 0 && !output.includes('text')) return false
  const max = positiveInteger(row.max_output_tokens) ?? positiveInteger(row.max_completion_tokens)
  const parameters = stringList(row.supported_parameters)
  // Structural fallback when the public catalog is unavailable.
  if (max === undefined) return false
  if (!kind && parameters.length > 0 && !parameters.includes('tools')) return false
  return true
}

/**
 * Build the account's selectable chat catalog from authenticated /v1/models
 * descriptors enriched by the optional public catalog.
 */
export function readModelDirectory(body: unknown, publicBody?: unknown): ModelDirectory {
  const publicById = new Map<string, Row>()
  for (const row of publicRows(publicBody)) publicById.set(row.code as string, row)
  const models = new Map<string, DirectoryModel>()
  const details = new Map<string, GoModel>()
  const errors = new Map<string, string>()
  for (const data of descriptorRows(body)) {
    const id = data.id as string
    if (models.has(id) || errors.has(id)) continue
    try {
      const meta = publicById.get(id)
      if (!chatDescriptor(data, meta)) {
        if (meta?.kind === undefined) errors.set(id, 'not a chat model')
        continue
      }
      const arch = record(data.architecture)
      const declaredInput = normalizeInputModalities(arch.input_modalities)
      const fallbackInput = normalizeInputModalities(record(meta?.architecture).input_modalities)
      const imageMediaTypes = readImageMediaTypes(arch.input_modalities) ?? readImageMediaTypes(record(meta?.architecture).input_modalities)
      const declaredCaps = stringList(meta?.capabilities)
      let input = (declaredInput ?? fallbackInput ?? ['text']).filter((value): value is 'text' | 'image' => value === 'text' || value === 'image')
      if (!input.includes('text')) input = ['text', ...input]
      const contextWindow = positiveInteger(data.context_length) ?? positiveInteger(meta?.context_window)
      const maxTokens = positiveInteger(data.max_output_tokens) ?? positiveInteger(data.max_completion_tokens)
        ?? positiveInteger(meta?.max_output)
      if (contextWindow === undefined || maxTokens === undefined) throw new Error('missing context or output limit')
      const reasoning = record(data.reasoning)
      const declaredEfforts = stringList(reasoning.efforts)
      const efforts = declaredEfforts.length > 0 ? declaredEfforts : stringList(data.reasoning_efforts).length > 0
        ? stringList(data.reasoning_efforts) : stringList(meta?.reasoning_efforts)
      const { price, multipliers } = readPrice(meta)
      const name = typeof data.name === 'string' && data.name.trim() ? data.name : typeof meta?.name === 'string' && meta.name.trim() ? meta.name : id
      const provider = typeof meta?.provider === 'string' ? meta.provider : undefined
      const model: DirectoryModel = {
        id, name, contextWindow, maxTokens, input, efforts, api: 'chat-completions',
        ...(imageMediaTypes === undefined ? {} : { imageMediaTypes }),
        ...(price === undefined ? {} : { price }),
        ...(multipliers === undefined ? {} : { pricingMultipliers: multipliers }),
        ...(provider === undefined ? {} : { provider }),
      }
      models.set(id, model)
      details.set(id, {
        id, name, contextWindow, maxTokens, inputModalities: input,
        ...(price === undefined ? {} : { price }),
        ...(multipliers === undefined ? {} : { pricingMultipliers: multipliers }),
        ...(provider === undefined ? {} : { provider }),
        ...(typeof meta?.family === 'string' ? { family: meta.family } : {}),
        ...(Array.isArray(meta?.capabilities) ? { capabilities: declaredCaps } : {}),
      })
    } catch (error) { errors.set(id, error instanceof Error ? error.message : String(error)) }
  }
  return { models, details, errors }
}

/** Build metadata-only models from the public catalog for pricing/local usage. */
export function readPublicDirectory(body: unknown): ModelDirectory {
  const models = new Map<string, DirectoryModel>()
  const details = new Map<string, GoModel>()
  for (const row of publicRows(body)) {
    if (row.kind !== 'chat' || row.is_active === false || row.coming_soon === true) continue
    const id = row.code as string
    const contextWindow = positiveInteger(row.context_window)
    const maxTokens = positiveInteger(row.max_output)
    if (contextWindow === undefined || maxTokens === undefined) continue
    const input = (normalizeInputModalities(record(row.architecture).input_modalities) ?? ['text'])
      .filter((value): value is 'text' | 'image' => value === 'text' || value === 'image')
    const imageMediaTypes = readImageMediaTypes(record(row.architecture).input_modalities)
    const efforts = stringList(row.reasoning_efforts)
    const { price, multipliers } = readPrice(row)
    const name = typeof row.name === 'string' && row.name ? row.name : id
    const provider = typeof row.provider === 'string' ? row.provider : undefined
    models.set(id, { id, name, contextWindow, maxTokens, input, efforts,
      ...(imageMediaTypes === undefined ? {} : { imageMediaTypes }),
      ...(price === undefined ? {} : { price }), ...(multipliers === undefined ? {} : { pricingMultipliers: multipliers }),
      ...(provider === undefined ? {} : { provider }) })
    details.set(id, { id, name, contextWindow, maxTokens, inputModalities: input,
      ...(price === undefined ? {} : { price }), ...(multipliers === undefined ? {} : { pricingMultipliers: multipliers }),
      ...(provider === undefined ? {} : { provider }),
      ...(typeof row.family === 'string' ? { family: row.family } : {}),
      ...(Array.isArray(row.capabilities) ? { capabilities: stringList(row.capabilities) } : {}) })
  }
  return { models, details, errors: new Map() }
}
