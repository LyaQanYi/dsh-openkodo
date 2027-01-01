import { layoutOf, resolveQuotaPage, type Layout, type ModuleId, type QuotaPage } from '../../shared/quota-layout.ts'
import { clampPercent, poolAveragePercents, resetInterval, windowTone, worstTone } from '../../shared/formatters.ts'
import shared from './UsagePill.module.css'
import css from './SidebarQuota.module.css'
import { Fragment, type KeyboardEvent, useId, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { USAGE_WINDOWS, type SidebarQuotaStyle, type AccountPoolStatus, type GoAccount, type GoUsage } from '../../shared/contracts.ts'
import { formatDateTime } from '../format.ts'
import { themeStyle } from '../theme/tokens.ts'
import { useGoThemeTokens } from '../theme/host-scheme.ts'
import {
  SidebarCollapseToggle,
  SidebarPlacementTitle,
  SidebarPlacementToggle,
  type SidebarPlacementChrome,
} from './SidebarFloatingFrame.tsx'
import {
  ChartIcon,
  RefreshIcon,
  formatTranslated, resetCountdown,
  useQuotaPolling,
  useUsageRevision,
  type QuotaSurfaceSharedProps,
} from './usage-shared.tsx'
import { SidebarAccountPicker } from './SidebarAccountPicker.tsx'

export type SidebarVariant = 'sidebar' | 'sidebar-icon'

function dragSurfaceProps(chrome: SidebarPlacementChrome | undefined, t: QuotaSurfaceSharedProps['t']) {
  if (chrome === undefined || !chrome.floating) return {}
  return {
    ...chrome.dragHandlers,
    'data-draggable': '',
    'data-dragging': chrome.dragging ? '' : undefined,
    tabIndex: 0,
    title: t('sidebarQuotaDragHandle'),
  }
}

export function SidebarSetup({
  state, variant, t, openSettings, retry, navigationFailed, openPending, chrome, iconRef, rootRef,
}: {
  state: 'loading' | 'unconfigured' | 'failed' | 'paused' | 'unselected'
  variant: SidebarVariant
  t: QuotaSurfaceSharedProps['t']
  openSettings?: () => void
  retry: () => void
  navigationFailed: boolean
  openPending: boolean
  chrome?: SidebarPlacementChrome
  iconRef: RefObject<HTMLButtonElement | null>
  rootRef: RefObject<HTMLSpanElement | null>
}) {
  const tokens = useGoThemeTokens()
  if (variant === 'sidebar-icon') {
    if (state === 'loading') {
      return <span ref={rootRef} className={shared.root} style={themeStyle(tokens)}>
        <span className={[css.sidebarIcon, css.sidebarIconIdle].join(' ')} role="img"
          aria-label={t('sidebarCredentialChecking')} aria-busy="true"><ChartIcon /></span>
      </span>
    }
    const label = state === 'failed' ? t('sidebarCredentialRetry')
      : navigationFailed ? t('settingsNavigationUnavailable') : t('sidebarQuotaConfigure')
    return <span ref={rootRef} className={shared.root} style={themeStyle(tokens)}>
      <button ref={iconRef} type="button" className={css.sidebarIcon} aria-label={label} title={label}
        disabled={openPending} onClick={state === 'failed' ? retry : openSettings}>
        {state === 'failed' ? <RefreshIcon /> : <ChartIcon />}
      </button>
    </span>
  }
  if (chrome?.floating && chrome.collapsed) {
    return <span ref={rootRef} className={[shared.root, css.sidebarRoot].join(' ')} data-wide="true" style={themeStyle(tokens)}>
      <div className={css.sidebarCompactPill} role="group" aria-label={t('usageTitle')} aria-busy={state === 'loading'}
        {...dragSurfaceProps(chrome, t)}>
        <span className={shared.pillStatus} data-warning="" aria-hidden="true" />
        <strong className={css.sidebarCompactTitle}>OpenKodo</strong>
        {state === 'loading' ? <span className={css.sidebarCompactMuted} role="status">{t('sidebarCredentialChecking')}</span> : null}
        {state === 'unconfigured' || state === 'paused' || state === 'unselected' ? <button type="button" className={css.sidebarCompactAction} disabled={openPending}
          onClick={openSettings}>{t(openPending ? 'sidebarQuotaOpeningSettings' : 'sidebarQuotaConfigure')}</button> : null}
        {state === 'failed' ? <button type="button" className={css.sidebarCompactAction}
          onClick={retry}>{t('sidebarCredentialRetry')}</button> : null}
        <span className={css.sidebarCompactActions}>
          <SidebarCollapseToggle chrome={chrome} t={t} />
          <SidebarPlacementToggle chrome={chrome} t={t} />
        </span>
      </div>
    </span>
  }
  return <span ref={rootRef} className={[shared.root, css.sidebarRoot].filter(Boolean).join(' ')} data-wide="true" style={themeStyle(tokens)}>
    <div className={css.sidebarCard} data-floating={chrome?.floating ? '' : undefined}
      role="group" aria-label={t('usageTitle')} aria-busy={state === 'loading'}>
      <span className={css.sidebarHead} {...dragSurfaceProps(chrome, t)}>
        <SidebarPlacementTitle />
        <span className={css.sidebarHeadRight}>
          <SidebarCollapseToggle chrome={chrome} t={t} />
          <SidebarPlacementToggle chrome={chrome} t={t} />
        </span>
      </span>
      <div className={css.sidebarCardBody}>
        {state === 'loading' ? <p className={css.sidebarSetupText} role="status">{t('sidebarCredentialChecking')}</p> : null}
        {state === 'unconfigured' || state === 'paused' || state === 'unselected' ? <>
          <p className={css.sidebarSetupText}>{t(state === 'unselected' ? 'singleMissing' : state === 'paused' ? 'poolPaused' : 'sidebarQuotaSetupHint')}</p>
          <button type="button" className={css.sidebarSetupAction} disabled={openPending}
            onClick={openSettings}>{t(openPending ? 'sidebarQuotaOpeningSettings' : 'sidebarQuotaConfigure')}</button>
        </> : null}
        {state === 'failed' ? <>
          <p className={css.sidebarSetupText} role="alert">{t('sidebarCredentialFailed')}</p>
          <button type="button" className={css.sidebarSetupAction} onClick={retry}>{t('sidebarCredentialRetry')}</button>
        </> : null}
        {navigationFailed ? <p className={css.sidebarSetupStatus} role="status">{t('settingsNavigationUnavailable')}</p> : null}
      </div>
    </div>
  </span>
}

function percentTone(percent: number): 'normal' | 'high' | 'limited' {
  if (percent >= 100) return 'limited'
  return percent >= 80 ? 'high' : 'normal'
}

const poolWindowLabel = { rolling: 'usageRollingShort', weekly: 'usageWeekShort', monthly: 'usageMonthShort' } as const

function PoolSummary({ store, read, accounts, activeRef, refreshToken, t, compact = false }: {
  store: QuotaSurfaceSharedProps['usageStore']
  read: () => Promise<AccountPoolStatus>
  accounts: readonly GoAccount[]
  activeRef: string
  refreshToken: number
  t: QuotaSurfaceSharedProps['t']
  compact?: boolean
}) {
  const refs = accounts.map(row => row.apiKeyEnv).join(',')
  const revision = useUsageRevision(store)
  const [poolState, setPoolState] = useState<{ eligible: readonly string[]; ready: number }>({ eligible: [], ready: 0 })
  const lastRefresh = useRef(refreshToken)
  const active = useRef(activeRef)
  active.current = activeRef

  useEffect(() => {
    const forced = refreshToken !== lastRefresh.current
    lastRefresh.current = refreshToken
    let stopped = false
    let run = 0
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const refList = refs ? refs.split(',') : []

    const update = async (force = false) => {
      if (!force && document.visibilityState === 'hidden') return
      const currentRun = ++run
      if (retryTimer !== undefined) { clearTimeout(retryTimer); retryTimer = undefined }
      try {
        const pool = await read()
        if (stopped || currentRun !== run) return
        const nextEligible = pool.eligibleRefs.filter(ref => refList.includes(ref))
        const cooling = (pool.coolingRefs ?? []).filter(ref => nextEligible.includes(ref))
        const nextReady = Math.max(0, nextEligible.length - cooling.length)
        setPoolState(previous =>
          previous.ready === nextReady
          && previous.eligible.length === nextEligible.length
          && previous.eligible.every((ref, i) => ref === nextEligible[i])
            ? previous : { eligible: nextEligible, ready: nextReady },
        )
        if (nextEligible.length < 2) {
          const probing = refList.length >= 2
            && (!pool.ready || pool.accounts.some(row => refList.includes(row.ref) && row.state === 'unknown'))
          if (probing) retryTimer = setTimeout(() => { void update(false) }, 1_000)
          return
        }
        await Promise.allSettled(nextEligible.map(ref =>
          store.readAccount(ref, force && ref !== active.current),
        ))
      } catch {
        if (!stopped && currentRun === run) setPoolState({ eligible: [], ready: 0 })
      }
    }

    void update(forced)
    const timer = setInterval(() => { void update(false) }, 60_000)
    const onVisible = () => { void update(false) }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      run++
      clearInterval(timer)
      if (retryTimer !== undefined) clearTimeout(retryTimer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [store, read, refs, revision, refreshToken])

  const summary = useSyncExternalStore(store.subscribe, () => {
    const averages = poolAveragePercents(poolState.eligible, ref => {
      const snapshot = store.getSnapshot(ref)
      return snapshot.reading && !snapshot.failure ? snapshot.reading.usage : undefined
    })
    return averages ? averages.join(',') : ''
  }, () => '')

  if (!summary) return null
  const values = summary.split(',').map(Number)
  const total = poolState.eligible.length
  return <PoolVisual values={values} total={total} ready={poolState.ready} compact={compact} t={t} />
}

export function PoolVisual({ values, total, ready, compact, t }: {
  values: number[]
  total: number
  ready: number
  compact: boolean
  t: QuotaSurfaceSharedProps['t']
}) {
  const dotTone = ready === 0 ? 'limited' : ready < total ? 'warn' : 'ok'
  const availability = formatTranslated(t, 'poolAvailability', { ready, total })
  const summaryLabel = `${t('poolUsed')}: ${USAGE_WINDOWS.map((key, index) => `${t(`usage_${key}`)} ${values[index]}%`).join(' · ')} (${availability})`

  if (compact) {
    return <span className={css.poolCompact} title={`${t('poolAverageHint')} · ${availability}`} aria-label={summaryLabel}>
      <span className={css.poolCompactHead}>
        <span className={css.poolDot} data-tone={dotTone} aria-hidden="true" />
        <strong className={css.poolCompactLabel}>{t('poolUsedShort')}</strong>
        <span className={css.poolCount} data-tone={dotTone}>{ready}/{total}</span>
      </span>
      <span className={css.poolCompactValues}>
        {USAGE_WINDOWS.map((key, index) => {
          const percent = values[index]!
          const tone = percentTone(percent)
          return <span className={css.poolCompactItem} key={key} data-level={tone}>
            <small>{t(poolWindowLabel[key])}</small>
            <b>{percent}%</b>
          </span>
        })}
      </span>
    </span>
  }

  return <span className={css.poolCard} title={t('poolAverageHint')} aria-label={summaryLabel}>
    <span className={css.poolHead}>
      <span className={css.poolLabel}>
        <span className={css.poolDot} data-tone={dotTone} aria-hidden="true" />
        <strong>{t('poolUsed')}</strong>
      </span>
      <span className={css.poolCount} data-tone={dotTone}>{availability}</span>
    </span>
    <span className={css.poolMetrics}>
      {USAGE_WINDOWS.map((key, index) => {
        const percent = values[index]!
        const tone = percentTone(percent)
        return <span className={css.poolMetric} key={key}>
          <span className={css.poolMetricTop}>
            <span className={css.poolMetricName}>{t(`usage_${key}`)}</span>
            <span className={css.poolMetricShort} aria-hidden="true">{t(poolWindowLabel[key])}</span>
            <strong data-level={tone}>{percent}%</strong>
          </span>
          <span className={css.poolBar} aria-hidden="true">
            <i className={css.poolBarFill} data-level={tone} style={{ width: `${clampPercent(percent)}%` }} />
          </span>
        </span>
      })}
    </span>
  </span>
}

const QUOTA_FORECAST_STORAGE_KEY = 'dsh-openkodo.quota-forecast.v1'

interface ForecastBaseline {
  account: string
  reset: string
  start?: string
}

interface MonthlyForecast {
  percent: number
  resetsAt: string
  projected?: number
  pace?: number
  daysToLimit?: number
}

function readForecastBaselines(): Record<string, ForecastBaseline> {
  try {
    if (typeof localStorage === 'undefined') return {}
    const parsed = JSON.parse(localStorage.getItem(QUOTA_FORECAST_STORAGE_KEY) ?? '{}') as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, ForecastBaseline> = Object.create(null)
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const row = value as Record<string, unknown>
      if (typeof row.reset !== 'string' || !Number.isFinite(Date.parse(row.reset))) continue
      if (row.start !== undefined && (typeof row.start !== 'string' || !Number.isFinite(Date.parse(row.start)))) continue
      if (typeof row.account !== 'string') continue
      result[key] = { account: row.account, reset: row.reset, ...(row.start === undefined ? {} : { start: row.start }) }
    }
    return result
  } catch { return {} }
}

const forecastSources = new Map<string, string>()

export function forgetQuotaPeriod(ref: string): void {
  const saved = readForecastBaselines()
  forecastSources.delete(ref)
  if (!Object.hasOwn(saved, ref)) return
  delete saved[ref]
  try { localStorage.setItem(QUOTA_FORECAST_STORAGE_KEY, JSON.stringify(saved)) } catch {}
}

const dayMs = 86_400_000

export function nextPeriod(previous: ForecastBaseline | undefined, account: string, reset: string, now: number): ForecastBaseline {
  const end = Date.parse(reset)
  if (!previous || previous.account !== account) return { account, reset }
  const start = Date.parse(previous.reset)
  if (end === start) return previous
  // A new reset date before the old boundary is a correction, not a renewal.
  const days = (end - start) / dayMs
  return start <= now && now < end && days >= 27 && days <= 32
    ? { account, reset, start: previous.reset } : { account, reset }
}

function useMonthlyForecast(usage: GoUsage | undefined, ref: string, account: string): MonthlyForecast | undefined {
  const [baseline, setBaseline] = useState<ForecastBaseline>()
  const reset = usage?.monthly.resetsAt
  const source = usage?.source
  useEffect(() => {
    if (!reset || !Number.isFinite(Date.parse(reset))) return
    const saved = readForecastBaselines()
    // source is an opaque, per-host UUID. Never persist keys or proxy URLs.
    const known = forecastSources.get(ref)
    const previous = known && known !== source ? undefined : saved[ref]
    if (source) forecastSources.set(ref, source)
    const next = nextPeriod(previous, account, reset, Date.now())
    setBaseline(next)
    if (saved[ref] !== next) {
      saved[ref] = next
      try { localStorage.setItem(QUOTA_FORECAST_STORAGE_KEY, JSON.stringify(saved)) } catch {}
    }
  }, [account, ref, reset, source])
  if (usage === undefined || usage.monthly.status === 'unavailable') return undefined
  const monthly = usage.monthly
  const end = Date.parse(monthly.resetsAt)
  const start = baseline?.account === account && Date.parse(baseline.reset) === end && baseline.start
    ? Date.parse(baseline.start) : NaN
  const now = Date.now()
  const elapsed = now - start
  const total = end - start
  if (!Number.isFinite(elapsed) || !Number.isFinite(total) || total < 27 * dayMs || total > 32 * dayMs || elapsed < dayMs
    || now >= end || monthly.percent <= 0) {
    return { percent: monthly.percent, resetsAt: monthly.resetsAt }
  }
  const elapsedDays = elapsed / dayMs
  const totalDays = total / dayMs
  const pace = monthly.percent / elapsedDays
  const projected = pace * totalDays
  const daysToLimit = projected > 100 ? Math.max(0, (100 - monthly.percent) / pace) : undefined
  return {
    percent: monthly.percent,
    resetsAt: monthly.resetsAt,
    projected,
    pace,
    ...(daysToLimit === undefined ? {} : { daysToLimit }),
  }
}

function QuotaIcon() {
  return <svg className={css.icon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" aria-hidden="true"><path d="M3 13V8m5 5V3m5 10V6" /></svg>
}

function ForecastSpark({ state, percent, projected }: {
  state: 'ok' | 'risk' | 'limited' | 'pending'
  percent: number
  projected?: number
}) {
  const clampedNow = clampPercent(percent)
  const capY = state === 'risk' || state === 'limited' ? 9 : 6
  const baseY = 25
  const spanY = baseY - capY
  const midX = 32
  const currentY = Math.max(3, baseY - (clampedNow / 100) * spanY)
  const midY = (baseY + currentY) / 2
  const endY = projected === undefined
    ? Math.max(capY + 4, currentY - 3)
    : Math.max(2, Math.min(baseY - 1, baseY - (Math.min(135, Math.max(0, projected)) / 100) * spanY))
  const toneClass = state === 'limited' ? css.sidebarForecastSparkLimited
    : state === 'risk' ? css.sidebarForecastSparkRisk
      : state === 'pending' ? css.sidebarForecastSparkPending : ''
  return <svg className={`${css.sidebarForecastSpark} ${toneClass}`} viewBox="0 0 64 28" fill="none" aria-hidden="true">
    <line className={css.sidebarForecastCap} x1="0" y1={capY} x2="64" y2={capY} strokeDasharray="2 2" strokeWidth="1" />
    <path className={css.sidebarForecastActual} d={`M2 ${baseY} L17 ${midY.toFixed(1)} L${midX} ${currentY.toFixed(1)}`}
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    <path className={css.sidebarForecastProjected} d={`M${midX} ${currentY.toFixed(1)} L61 ${endY.toFixed(1)}`}
      strokeWidth="1.4" strokeDasharray="2.5 2.5" strokeLinecap="round" />
    <circle className={css.sidebarForecastDot} cx={midX} cy={currentY.toFixed(1)} r="2.3" />
  </svg>
}

function moveSidebarTab(event: KeyboardEvent<HTMLSpanElement>): void {
  if (event.altKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const tabs = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? Math.max(0, tabs.length - 1) : tabs[0]?.getAttribute('aria-selected') === 'true' ? (1 % Math.max(1, tabs.length)) : 0
  event.preventDefault()
  event.stopPropagation()
  tabs[index]?.focus()
  tabs[index]?.click()
}

export function SidebarPageTabs({ pages = ['quota'], dragPage, page, onChange, t, idPrefix, bottom = false }: {
  page: QuotaPage
  onChange: (page: QuotaPage) => void
  t: QuotaSurfaceSharedProps['t']
  idPrefix: string
  dragPage?: (id: QuotaPage) => React.HTMLAttributes<HTMLButtonElement>
  pages?: QuotaPage[]
  bottom?: boolean
}) {
  return <span className={bottom ? css.sidebarBottomNav : css.sidebarTabs} role="tablist" onKeyDown={moveSidebarTab}
    aria-label={t('sidebarQuotaQuickNav')}>
    {pages.map(id => <button key={id} {...dragPage?.(id)} id={`${idPrefix}-tab-${id}`} type="button" role="tab"
      aria-selected={page === id} tabIndex={page === id ? 0 : -1} onClick={() => onChange(id)}>
      <QuotaIcon />
      <span>{t('sidebarQuotaTabQuota')}</span>
    </button>)}
  </span>
}

export function SidebarQuickTabs({ page, onChange, t, idPrefix }: {
  page: QuotaPage
  onChange: (page: QuotaPage) => void
  t: QuotaSurfaceSharedProps['t']
  idPrefix: string
}) {
  return <span className={css.sidebarQuickTabs} role="tablist" onKeyDown={moveSidebarTab} aria-label={t('sidebarQuotaQuickNav')}>
    <button id={`${idPrefix}-tab-quota`} type="button" role="tab" aria-selected={page === 'quota'} tabIndex={page === 'quota' ? 0 : -1}
      aria-label={t('sidebarQuotaTabQuota')} title={t('sidebarQuotaTabQuota')} onClick={() => { onChange('quota') }}>
      <QuotaIcon />
    </button>
  </span>
}

function compactResetPhrase(resetsAt: string, t: QuotaSurfaceSharedProps['t']): string {
  const { unit } = resetInterval(resetsAt, Date.now())
  if (unit === 'due') return t('usageResetDue')
  if (unit === 'unknown') return t('usageResetUnknown')
  return formatTranslated(t, 'usageResetCompactPhrase', { time: resetCountdown(resetsAt, t, true) })
}

export function ForecastPanel({ forecast, t, compact = false }: {
  forecast: MonthlyForecast | undefined
  t: QuotaSurfaceSharedProps['t']
  compact?: boolean
}) {
  if (forecast === undefined) return null
  const reset = compactResetPhrase(forecast.resetsAt, t)
  const reached = forecast.percent >= 100
  const risk = reached || forecast.daysToLimit !== undefined
  const state: 'ok' | 'risk' | 'limited' | 'pending' = reached ? 'limited'
    : risk ? 'risk' : forecast.projected === undefined ? 'pending' : 'ok'
  const daysToLimit = risk && !reached ? Math.max(1, Math.ceil(forecast.daysToLimit!)) : 0
  const detail = reached ? reset
    : forecast.projected === undefined
      ? formatTranslated(t, 'sidebarQuotaForecastPendingHint', { percent: forecast.percent, reset })
      : risk
        ? (daysToLimit === 1
          ? t('sidebarQuotaForecastHitOne')
          : formatTranslated(t, 'sidebarQuotaForecastHit', { days: daysToLimit }))
        : formatTranslated(t, 'sidebarQuotaForecastWithin', {
          pace: (forecast.pace ?? 0).toFixed(1), total: Math.round(forecast.projected),
        })
  return <span className={[css.sidebarForecast, compact ? css.sidebarForecastCompact : undefined].filter(Boolean).join(' ')}
    data-state={state} data-risk={risk ? '' : undefined}>
    <span className={css.sidebarForecastCopy}>
      <span className={css.sidebarForecastTop}>
        <span className={css.sidebarForecastTitle}>{t('sidebarQuotaForecastTitle')}</span>
        {reached ? <strong>{t('usageLimited')}</strong>
          : forecast.projected === undefined ? <strong>{t('sidebarQuotaForecastPending')}</strong>
            : <strong>{Math.round(forecast.projected)}%</strong>}
      </span>
      <small title={detail}>{detail}</small>
    </span>
    <ForecastSpark state={state} percent={forecast.percent} projected={forecast.projected} />
  </span>
}

export function QuotaVisual({ usage, failed, quotaStyle, t }: {
  usage?: Pick<GoUsage, typeof USAGE_WINDOWS[number]>
  failed?: boolean
  quotaStyle: SidebarQuotaStyle
  t: QuotaSurfaceSharedProps['t']
}) {
  const quotaLine = (key: typeof USAGE_WINDOWS[number], compact = false) => usage && usage[key].status === 'unavailable' ? null
    : <span className={css.sidebarQuotaLine} key={key}>
    <span className={css.sidebarQuotaLineHead}>
      <span className={css.sidebarWindowLabel}>{t(`usage_${key}`)}</span>
      {!compact && usage ? <small className={css.sidebarResetText}>{resetCountdown(usage[key].resetsAt, t, true)}</small> : null}
      <strong className={css.sidebarQuotaPercent} data-level={usage ? windowTone(usage[key]) : undefined}>
        {usage ? `${usage[key].percent}%` : failed ? '—' : '…'}
      </strong>
    </span>
    <progress aria-label={t(`usage_${key}`)} max={100} value={usage ? clampPercent(usage[key].percent) : 0}
      data-level={usage ? windowTone(usage[key]) : undefined} />
  </span>

  const compactRow = (key: typeof USAGE_WINDOWS[number]) => usage && usage[key].status === 'unavailable' ? null
    : <span className={css.sidebarCompactRow} key={key}>
    <span className={css.sidebarWindowLabel}>{t(`usage_${key}`)}</span>
    <progress aria-label={t(`usage_${key}`)} max={100} value={usage ? clampPercent(usage[key].percent) : 0}
      data-level={usage ? windowTone(usage[key]) : undefined} />
    <b data-level={usage ? windowTone(usage[key]) : undefined}>{usage ? `${usage[key].percent}%` : failed ? '—' : '…'}</b>
    <small>{usage ? resetCountdown(usage[key].resetsAt, t, true) : ''}</small>
  </span>

  if (quotaStyle === 'compact') return <span className={css.sidebarCompactRows}>
    {USAGE_WINDOWS.map(key => compactRow(key))}
  </span>
  if (quotaStyle === 'segmented') return <span className={css.sidebarQuotaLines}>
    {USAGE_WINDOWS.map(key => quotaLine(key))}
  </span>
  return <>
    <span className={css.sidebarGaugeArea}>
      {(() => {
        const monthlyAvailable = usage === undefined || usage.monthly.status !== 'unavailable'
        const monthlyPercent = usage && monthlyAvailable ? clampPercent(usage.monthly.percent) : 0
        const monthlyTone = usage && monthlyAvailable ? windowTone(usage.monthly) : 'normal'
        const circumference = 2 * Math.PI * 38
        const dash = usage && monthlyAvailable && (monthlyPercent > 0 || usage.monthly.status === 'rate-limited')
          ? Math.max(circumference * 0.04, (monthlyPercent / 100) * circumference) : 0
        return <span className={css.sidebarGaugeRing} data-level={monthlyTone}>
          <svg className={css.sidebarGaugeSvg} viewBox="0 0 92 92" aria-hidden="true">
            <circle cx="46" cy="46" r="38" className={css.sidebarGaugeTrack} />
            {dash > 0 ? <circle cx="46" cy="46" r="38" className={css.sidebarGaugeArc}
              data-level={monthlyTone}
              strokeDasharray={circumference.toFixed(2)}
              strokeDashoffset={(circumference - dash).toFixed(2)} /> : null}
          </svg>
          <span className={css.sidebarGaugeCenter}>
            <small>{t('sidebarQuotaMonthlyPlan')}</small>
            <strong data-level={monthlyTone}>{usage ? (monthlyAvailable ? `${usage.monthly.percent}%` : '—') : failed ? '—' : '…'}</strong>
          </span>
        </span>
      })()}
      <span className={css.sidebarGaugeRows}>
        {USAGE_WINDOWS.slice(0, 2).map(key => quotaLine(key, true))}
        <small className={css.sidebarCycleText}>{usage && usage.monthly.status !== 'unavailable'
          ? formatTranslated(t, 'sidebarQuotaCycleRemaining', { reset: compactResetPhrase(usage.monthly.resetsAt, t) })
          : ''}</small>
      </span>
    </span>
    <progress className={css.srOnly} aria-label={t('usage_monthly')} max={100}
      value={usage ? usage.monthly.percent : 0} />
  </>
}

export function NavigationIcon({ settings }: { settings: boolean }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    {settings ? <path d="M4 6h16M4 12h16M4 18h16M9 3v6m6 0v6m-7 0v6" /> : <>
      <path d="M10 2h4l.6 2.4 2 .9 2.2-1.2 2.9 3-1.3 2.2.7 1.7 2 .6v3l-2.4.7-.9 1.8 1 2-2.8 2.6-2-1.1-2 .7-.5 1.7h-3l-.7-2.2-2-.8-2 1.1-2.7-2.9 1.2-2-.8-2-2.3-.6v-3l2.4-.7.8-2-1.1-2 2.8-2.6 2.1 1.2 1.6-.6z" />
      <circle cx="12" cy="12" r="3.5" />
    </>}
  </svg>
}

export function SidebarQuotaCard({
  modules, openSettings, navigationFailed, openUsagePage,
  usageStore, readPool, quotaStyle, t, getLocale, accounts, activeRef, callingRef,
  onViewAccount, variant, placementChrome, iconRef, rootRef,
}: {
  modules?: ModuleId[]
  openUsagePage?: (accountRef?: string) => boolean
  openSettings?: () => void
  navigationFailed?: boolean
  usageStore: QuotaSurfaceSharedProps['usageStore']
  readPool?: () => Promise<AccountPoolStatus>
  quotaStyle: SidebarQuotaStyle
  t: QuotaSurfaceSharedProps['t']
  getLocale?: () => string
  accounts: readonly GoAccount[]
  activeRef: string
  callingRef: string
  onViewAccount?: (account?: GoAccount) => void
  variant: SidebarVariant
  placementChrome?: SidebarPlacementChrome
  iconRef: RefObject<HTMLButtonElement | null>
  rootRef: RefObject<HTMLSpanElement | null>
}) {
  const custom = Array.isArray(modules) && modules.includes('content')
  const baseLayout = layoutOf(modules, quotaStyle === 'gauge')
  const pageOrderKey = baseLayout.pages.join(',')
  const [pageState, setPageState] = useState<{ key: string; page: QuotaPage | undefined }>({
    key: pageOrderKey,
    page: undefined,
  })
  if (pageState.key !== pageOrderKey) {
    setPageState({ key: pageOrderKey, page: undefined })
  }
  const activeSelection = pageState.key === pageOrderKey ? pageState.page : undefined
  const layout = resolveQuotaPage(baseLayout, { custom, style: quotaStyle, page: activeSelection })
  const { activePage: page, quickTabs } = layout
  const setPage = (next: QuotaPage) => { setPageState({ key: pageOrderKey, page: next }) }
  const extras = true
  const hasForecast = layout.blocks.includes('forecast')
  const showPool = (!custom || extras) && layout.blocks.includes('pool') && readPool !== undefined && accounts.length > 1
  const needsQuota = variant === 'sidebar-icon' || placementChrome?.collapsed || layout.pages.includes('quota')
    || (extras && hasForecast) || showPool
  const { current, usage, failure, stale, refreshing, refresh } = useQuotaPolling(usageStore, !needsQuota ? '' : accounts.length ? activeRef : undefined, false)
  const tabBaseId = useId()
  const [poolRefreshToken, setPoolRefreshToken] = useState(0)
  const tokens = useGoThemeTokens()
  const accountName = accounts.find(account => account.apiKeyEnv === activeRef)?.name || t('accountDefault')
  const staleUpdated = stale && !failure && current
    ? ` · ${t('usageLastUpdated')} ${formatDateTime(current.updatedAt, getLocale?.(), { hour: '2-digit', minute: '2-digit' })}`
    : ''
  const labelParts = usage ? [
    usage.rolling.status !== 'unavailable' ? `${t('usageRollingShort')} ${usage.rolling.percent}%` : undefined,
    usage.weekly.status !== 'unavailable' ? `${t('usageWeekShort')} ${usage.weekly.percent}%` : undefined,
    usage.monthly.status !== 'unavailable' ? `${t('usage_monthly')} ${usage.monthly.percent}%` : undefined,
  ].filter((part): part is string => part !== undefined) : []
  const label = !needsQuota ? t('usageTitle')
    : usage
    ? `${labelParts.length ? labelParts.join(' · ') : usage.planLabel ?? t('overviewNoPlanQuotaShort')}${failure || stale ? ` · ${t('usageStaleShort')}` : ''}${staleUpdated}${accounts.length > 0 ? ` · ${accountName}` : ''}`
    : `${failure ? t('usageUnavailable') : '…'}${accounts.length > 0 ? ` · ${accountName}` : ''}`

  const account = accounts.find(item => item.apiKeyEnv === activeRef)
  const forecast = useMonthlyForecast(!hasForecast || stale ? undefined : usage, activeRef,
    JSON.stringify([activeRef, account?.id]))
  const refreshAll = (): void => {
    refresh()
    if (showPool) setPoolRefreshToken(value => value + 1)
  }

  const statusBadge = failure
    ? <span className={css.sidebarStatus} role="status" title={failure.message}>{t('usageUnavailable')}</span>
    : !failure && stale && current
      ? <span className={css.sidebarStatus} data-stale="">{t('usageStaleShort')}</span>
      : null

  const footer = statusBadge ? <span className={css.sidebarFoot}>{statusBadge}</span> : null

  const poolSummary = (compact = false) => showPool
    ? <PoolSummary store={usageStore} read={readPool} accounts={accounts} activeRef={activeRef}
      refreshToken={poolRefreshToken} t={t} compact={compact} />
    : null

  if (variant === 'sidebar' && placementChrome?.floating && placementChrome.collapsed) {
    const monthlyTone = usage ? windowTone(usage.monthly) : 'normal'
    const tone = worstTone(usage?.rolling, usage?.weekly, usage?.monthly)
    const warning = Boolean(failure || stale || tone !== 'normal')
    return <span className={[shared.root, css.sidebarRoot].join(' ')} data-wide="true" ref={rootRef} style={themeStyle(tokens)}>
      <div className={css.sidebarCompactPill} role="group"
        aria-label={`${t('usageTitle')}: ${label}`}
        data-stale={failure || stale ? '' : undefined}
        {...dragSurfaceProps(placementChrome, t)}>
        <span className={shared.pillStatus} data-warning={warning ? '' : undefined} data-level={failure || tone === 'limited' ? 'limited' : !usage && !stale ? 'unknown' : undefined} aria-hidden="true" />
        {usage ? <span className={css.sidebarCompactReading}>
          <span className={shared.unit}>{t('usageRollingShort')} </span>
          <span className={shared.valTone} data-level={usage.rolling.status === 'unavailable' ? undefined : windowTone(usage.rolling)}>{usage.rolling.status === 'unavailable' ? '—' : `${usage.rolling.percent}%`}</span>
          <span className={shared.sep}> · </span>
          <span className={shared.unit}>{t('usageWeekShort')} </span>
          <span className={shared.valTone} data-level={usage.weekly.status === 'unavailable' ? undefined : windowTone(usage.weekly)}>{usage.weekly.status === 'unavailable' ? '—' : `${usage.weekly.percent}%`}</span>
          {monthlyTone !== 'normal' ? <>
            <span className={shared.sep}> · </span>
            <span className={shared.monthAlert} data-level={monthlyTone}>{t('usageMonthShort')} {usage.monthly.status === 'unavailable' ? '—' : `${usage.monthly.percent}%`}</span>
          </> : null}
          {!failure && stale && current ? <span className={shared.stale}> · {t('usageStaleShort')}</span> : null}
        </span> : <span className={css.sidebarCompactMuted}>
          {failure ? t('usageUnavailable') : '…'}
        </span>}
        {accounts.length > 1 ? <span className={css.sidebarCompactAccount} title={accountName}>{accountName}</span> : null}
        <span className={css.sidebarCompactActions}>
          <SidebarCollapseToggle chrome={placementChrome} t={t} />
          <SidebarPlacementToggle chrome={placementChrome} t={t} />
        </span>
      </div>
    </span>
  }

  const floating = placementChrome?.floating
  const tools: Record<Layout['tools'][number], React.ReactNode> = {
    logo: <SidebarPlacementTitle iconTitle={t('usageTitle')} />,
    account: onViewAccount ? <SidebarAccountPicker accounts={accounts} activeRef={activeRef} callingRef={callingRef}
      accountName={accountName} fixed={placementChrome?.floating !== true} tokens={tokens}
      onSelect={onViewAccount} onReturnToMain={() => onViewAccount()} t={t} />
      : <span className={css.sidebarBadge} title={accountName}>{accounts.length ? accountName : 'OpenKodo'}</span>,
    refresh: <button type="button" className={css.sidebarRefresh} disabled={refreshing}
      aria-label={t(refreshing ? 'usageRefreshing' : 'usageRefresh')}
      title={t(refreshing ? 'usageRefreshing' : 'usageRefresh')}
      onClick={refreshAll}>
      <RefreshIcon />
    </button>,
    float: !floating && placementChrome?.canFloat ? <SidebarPlacementToggle chrome={placementChrome} t={t} /> : null,
    settings: <button type="button" className={css.sidebarRefresh} onClick={openSettings}
      title={t('editor_settings')} aria-label={t('editor_settings')}><NavigationIcon settings /></button>,
  }
  const visibleTools = layout.tools.filter(id => tools[id])
  const tabs = page && layout.pages.length > 1
    ? <SidebarPageTabs page={page} pages={layout.pages} onChange={setPage} t={t} idPrefix={tabBaseId} bottom={quotaStyle === 'gauge'} />
    : null
  const quota = <QuotaVisual usage={usage} failed={!!failure} quotaStyle={quotaStyle} t={t} />
  const pool = poolSummary(quotaStyle === 'compact')
  const prediction = extras && hasForecast && forecast ? <ForecastPanel forecast={forecast} t={t} compact={quotaStyle === 'compact'} /> : null
  const stage = page ? <span className={css.sidebarStage} data-quota-stage={quotaStyle}
    data-pool={showPool ? '' : undefined} data-auto={custom ? page : undefined}
    role={tabs ? 'tabpanel' : undefined} aria-labelledby={tabs ? `${tabBaseId}-tab-${page}` : undefined}>
    <span className={css.sidebarQuotaPage}>
      {quota}
      {!custom && pool}
      {!custom && prediction}
    </span>
  </span> : null
  const blocks = { tabs, content: stage, pool, forecast: prediction }
  const visibleBlocks = layout.blocks.filter(id => blocks[id])
  const hasHead = visibleTools.length > 0 || floating
  if (variant === 'sidebar' && !hasHead && !visibleBlocks.length && !statusBadge) return null

  const iconAction = variant === 'sidebar-icon'
    ? (openUsagePage ? () => { openUsagePage(activeRef) } : openSettings)
    : undefined
  const Trigger = iconAction ? 'button' : 'span'
  return <span className={[shared.root, css.sidebarRoot].join(' ')}
    data-wide={String(variant === 'sidebar')} ref={rootRef} style={themeStyle(tokens)}>
    <Trigger type={iconAction ? 'button' : undefined} role={!iconAction ? 'group' : undefined}
      ref={iconAction ? iconRef : undefined}
      className={variant === 'sidebar' ? css.sidebarCard : css.sidebarIcon}
      data-floating={placementChrome?.floating ? '' : undefined}
      data-quota-style={variant === 'sidebar' ? quotaStyle : undefined}
      data-stale={failure || stale ? '' : undefined}
      aria-label={`${t('usageTitle')}: ${label}`} title={label}
      onClick={iconAction}>
      {variant === 'sidebar' ? <>
        {hasHead && <span className={css.sidebarHead} {...dragSurfaceProps(placementChrome, t)}>
          {visibleTools[0] === 'logo' && tools.logo}
          <span className={css.sidebarHeadRight} data-custom={custom ? '' : undefined}>
            {quickTabs ? <SidebarQuickTabs page={page ?? 'quota'} onChange={setPage} t={t} idPrefix={tabBaseId} /> : null}
            {visibleTools.map((id, index) => id === 'logo' && !index ? null : <Fragment key={id}>{tools[id]}</Fragment>)}
            {floating && <>
              <SidebarCollapseToggle chrome={placementChrome} t={t} />
              <SidebarPlacementToggle chrome={placementChrome} t={t} />
            </>}
          </span>
        </span>}
        {navigationFailed && <span role="alert" className={css.sidebarSetupStatus}>{t('settingsNavigationUnavailable')}</span>}
        {(!custom || visibleBlocks.length > 0 || statusBadge) && <span className={css.sidebarCardBody} data-quota-body={quotaStyle}>
          {custom ? <>
            {visibleBlocks.map(id => <Fragment key={id}>{blocks[id]}</Fragment>)}
            {statusBadge}
          </> : <>
            {quotaStyle === 'segmented' && tabs}
            {stage}
            {quotaStyle === 'gauge' && tabs}
            {footer}
          </>}
        </span>}
      </> : <ChartIcon />}
    </Trigger>
  </span>
}
