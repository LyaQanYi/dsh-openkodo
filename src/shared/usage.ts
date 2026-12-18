import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { parseAccountSwitch, type GoAccountSwitch } from './accounts.ts'

/** Display order. Names are kept stable for the existing quota surfaces. */
export const USAGE_WINDOWS = ['rolling', 'weekly', 'monthly'] as const

export interface UsageWindow {
  status: 'ok' | 'unavailable' | 'rate-limited'
  percent: number
  /** Empty when the service did not supply (or imply) a reset time. */
  resetsAt: string
}

export interface OpenKodoRequestWindow {
  model?: string
  used: number
  limit: number
  percent: number
}

/**
 * Normalized OpenKodo subscription usage. The legacy property names rolling,
 * weekly and monthly map to the 5-hour window, 7-day window and the plan.
 * `credits_*` are deliberately not exposed as a balance.
 */
export interface GoUsage {
  source?: string
  lastSwitch?: GoAccountSwitch
  planLabel?: string
  rolling: UsageWindow
  weekly: UsageWindow
  monthly: UsageWindow
  requestWindow?: OpenKodoRequestWindow
}

const FIVE_HOURS = 5 * 60 * 60_000
const SEVEN_DAYS = 7 * 24 * 60 * 60_000

type Row = Record<string, unknown>

function object(value: unknown): Row | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined
}

function integer(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** Prefer the documented percentage; otherwise derive it from plan credits. */
function percent(row: Row, field: string, used: string, allowance: string): number | undefined {
  const direct = row[field]
  if (typeof direct === 'number' && Number.isFinite(direct)) return Math.min(100, Math.max(0, direct))
  const cost = integer(row[used])
  const total = integer(row[allowance])
  if (cost === undefined || total === undefined || total <= 0) return undefined
  // Truncating avoids showing 0% for a small non-zero use and 100% before it is spent.
  return Math.floor(Math.min(100, Math.max(0, cost * 100 / total)) * 100 + 1e-9) / 100
}

function timestamp(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

function resetAt(row: Row, field: string, legacyField: string, span: number): string {
  const direct = timestamp(row[field])
  if (direct !== undefined) return direct
  // Older servers returned only the block start. The block ends one span later.
  const start = timestamp(row[legacyField])
  if (start === undefined) return ''
  const end = Date.parse(start) + span
  return Number.isFinite(end) ? new Date(end).toISOString() : ''
}

function unavailable(): UsageWindow { return { status: 'unavailable', percent: 0, resetsAt: '' } }

function windowOf(available: boolean, value: number | undefined, resetsAt: string): UsageWindow {
  return available && value !== undefined ? { status: 'ok', percent: value, resetsAt } : unavailable()
}

/** Parse the documented GET /api/plugin/usage payload. Unknown fields are ignored. */
export function parseOpenKodoUsagePayload(value: unknown): GoUsage {
  const source = object(value)
  if (!source) throw new Error('Invalid OpenKodo usage response')
  if (source.api_version !== undefined && source.api_version !== 1) throw new Error('Unsupported OpenKodo usage version')
  const result = {} as GoUsage
  const legacySource = source.source
  if (typeof legacySource === 'string' && legacySource.length > 0 && legacySource.length <= 128) result.source = legacySource
  if (source.lastSwitch !== undefined) result.lastSwitch = parseAccountSwitch(source.lastSwitch)
  if (typeof source.plan === 'string' && source.plan.trim().length > 0) result.planLabel = source.plan.trim().slice(0, 64)

  const planPct = percent(source, 'plan_used_pct', 'cost_plan_micros', 'credits_included_micros')
  const planAvailable = planPct !== undefined
  const fivePct = percent(source, 'window_5h_used_pct', 'cost_5h_micros', 'credits_per_5h_micros')
  const sevenPct = percent(source, 'window_7d_used_pct', 'cost_7d_micros', 'credits_per_week_micros')
  const hasFive = fivePct !== undefined
  const hasSeven = sevenPct !== undefined
  result.rolling = windowOf(hasFive, fivePct, resetAt(source, 'resets_5h_at', 'oldest_5h', FIVE_HOURS))
  result.weekly = windowOf(hasSeven, sevenPct, resetAt(source, 'resets_7d_at', 'oldest_7d', SEVEN_DAYS))
  // Current payloads expose plan_used_pct. If only the credit fields remain, derive from those.
  let planValue = planPct
  if (planValue === undefined) {
    const remaining = integer(source.credits_remaining_micros)
    const included = integer(source.credits_included_micros)
    if (remaining !== undefined && included !== undefined && included > 0) {
      planValue = Math.floor(Math.min(100, Math.max(0, (included - remaining) * 100 / included)) * 100 + 1e-9) / 100
    }
  }
  result.monthly = windowOf(planAvailable || planValue !== undefined, planValue, timestamp(source.period_end) ?? '')

  const request = object(source.model_window)
  const used = integer(request?.used)
  const limit = integer(request?.limit)
  if (request && used !== undefined && limit !== undefined && limit > 0) {
    const model = typeof request.model === 'string' && request.model.length > 0 ? request.model.slice(0, 256) : undefined
    result.requestWindow = {
      ...(model === undefined ? {} : { model }),
      used, limit,
      percent: Math.floor(Math.min(100, used * 100 / limit) * 100 + 1e-9) / 100,
    }
  }
  return result
}

/** Validate a normalized usage object returned by the host RPC. */
export function parseGoUsage(value: unknown): GoUsage {
  const source = object(value)
  if (!source) throw new Error('Invalid OpenKodo usage response')
  const result = {} as GoUsage
  if (source.source !== undefined) {
    if (typeof source.source !== 'string' || source.source.length === 0 || source.source.length > 128) throw new Error('Invalid OpenKodo usage source')
    result.source = source.source
  }
  if (source.lastSwitch !== undefined) result.lastSwitch = parseAccountSwitch(source.lastSwitch)
  if (source.planLabel !== undefined) {
    if (typeof source.planLabel !== 'string' || source.planLabel.length === 0 || source.planLabel.length > 64) throw new Error('Invalid OpenKodo plan label')
    result.planLabel = source.planLabel
  }
  for (const key of USAGE_WINDOWS) {
    const row = object(source[key])
    if (!row || !['ok', 'unavailable', 'rate-limited'].includes(row.status as string)) throw new Error('Invalid OpenKodo usage window')
    const status = row.status as UsageWindow['status']
    if (typeof row.percent !== 'number' || !Number.isFinite(row.percent) || row.percent < 0 || row.percent > 100) throw new Error('Invalid OpenKodo usage percentage')
    if (typeof row.resetsAt !== 'string' || row.resetsAt.length > 64 || (row.resetsAt !== '' && !Number.isFinite(Date.parse(row.resetsAt)))) throw new Error('Invalid OpenKodo usage reset time')
    if (status === 'unavailable' && row.resetsAt !== '') throw new Error('Unavailable usage window cannot carry a reset time')
    result[key] = { status, percent: row.percent, resetsAt: row.resetsAt }
  }
  if (source.requestWindow !== undefined) {
    const row = object(source.requestWindow)
    if (!row || typeof row.used !== 'number' || !Number.isSafeInteger(row.used) || row.used < 0
      || typeof row.limit !== 'number' || !Number.isSafeInteger(row.limit) || row.limit <= 0
      || typeof row.percent !== 'number' || !Number.isFinite(row.percent) || row.percent < 0 || row.percent > 100
      || row.model !== undefined && (typeof row.model !== 'string' || row.model.length === 0 || row.model.length > 256)) throw new Error('Invalid OpenKodo request window')
    result.requestWindow = { used: row.used, limit: row.limit, percent: row.percent, ...(row.model === undefined ? {} : { model: row.model as string }) }
  }
  return result
}

export function hasAnyQuota(usage: GoUsage | undefined): boolean {
  return usage !== undefined && (usage.rolling.status === 'ok' || usage.weekly.status === 'ok' || usage.monthly.status === 'ok')
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'openkodo/usage-unavailable': {
      readonly retryable: boolean
      readonly retainPrevious: boolean
      readonly missingCredential?: true
      readonly source?: string
      readonly lastSwitch?: GoAccountSwitch
    }
  }
  interface TypertRemoteNamespaceMap {
    openKodoUsage: {
      read(): Promise<RemoteResult<GoUsage>>
      readAccount(ref: string): Promise<RemoteResult<GoUsage>>
    }
  }
}
