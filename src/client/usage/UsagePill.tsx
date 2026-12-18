import { windowTone } from '../../shared/formatters.ts'
import css from './UsagePill.module.css'
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import {
  enabledAccounts,
  previewRefOf,
  DEFAULT_OPENKODO_THEME,
  DEFAULT_USAGE_DISPLAY,
  PROVIDER_ID,
  DEFAULT_USAGE_PILL_STYLE,
  DEFAULT_USAGE_PILL_BORDER,
  type GoAccount,
  type GoAccountSwitch,
  type OpenKodoTheme,
  type UsagePillStyle,
} from '../../shared/contracts.ts'
import { formatDateTime } from '../format.ts'
import { themeStyle } from '../theme/tokens.ts'
import { HostSchemeProvider, useGoThemeTokens } from '../theme/host-scheme.ts'
import {
  ChevronDown,
  panelClock,
  panelDateTime,
  useUsageRevision,
  useQuotaPolling,
  useSettingsSnapshot,
  type QuotaSurfaceSharedProps,
} from './usage-shared.tsx'
import { UsageTriggerContent } from './UsageTrigger.tsx'
import { UsageAccountList } from './UsageAccountList.tsx'
import { UsageDetails } from './UsageDetails.tsx'

export interface UsagePillProps extends QuotaSurfaceSharedProps {
  directory: SnapshotStore<ModelDirectoryState>
}

const focusableSelector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function UsagePill({
  directory, settings, usageStore, openUsagePage, sessionId, sessionAccount, ...props
}: UsagePillProps) {
  const state = useSyncExternalStore(directory.subscribe, directory.getSnapshot, directory.getSnapshot)
  const config = useSettingsSnapshot(settings)
  const credentialRevision = useUsageRevision(usageStore)

  const provider = state.current?.provider
  const mode = config.value?.usageDisplay ?? DEFAULT_USAGE_DISPLAY
  const appearanceTheme = config.value?.appearanceTheme ?? DEFAULT_OPENKODO_THEME
  const visible = config.status === 'ready' && config.value?.enabled !== false
    && (mode === 'always' || mode === 'auto' && provider === PROVIDER_ID)

  const accounts = enabledAccounts(config.value ?? {})
  const defaultRef = previewRefOf(config.value ?? {})
  const callingRef = sessionAccount && accounts.some(account => account.apiKeyEnv === sessionAccount.ref)
    ? sessionAccount.ref : defaultRef
  const explicitRef = sessionId !== undefined && accounts.length ? callingRef : undefined

  if (!visible || !accounts.length && config.value?.accounts?.length) return null
  return <HostSchemeProvider source={props.hostScheme}>
    <ComposerUsagePill
      key={JSON.stringify([callingRef, config.value?.baseURL, config.value?.proxyURL, credentialRevision, accounts.map(a => [a.id, a.apiKeyEnv])])}
      usageStore={usageStore} usageRef={explicitRef}
      t={props.t}
      getLocale={props.getLocale}
      accounts={accounts}
      callingRef={callingRef}
      writable={config.writable}
      selectAccount={props.selectAccount}
      sessionNotice={sessionAccount?.notice}
      pillStyle={config.value?.usagePillStyle ?? DEFAULT_USAGE_PILL_STYLE}
      pillBorder={config.value?.usagePillBorder ?? DEFAULT_USAGE_PILL_BORDER}
      appearanceTheme={appearanceTheme} />
  </HostSchemeProvider>
}

function ComposerUsagePill({
  usageStore, usageRef, t, getLocale, accounts, callingRef,
  sessionNotice, writable, selectAccount, pillStyle, pillBorder, appearanceTheme,
}: Pick<QuotaSurfaceSharedProps, 'usageStore' | 't' | 'getLocale' | 'selectAccount'> & {
  usageRef?: string
  accounts: readonly GoAccount[]
  callingRef: string
  sessionNotice?: GoAccountSwitch
  writable: boolean
  pillStyle: UsagePillStyle
  pillBorder: boolean
  appearanceTheme: OpenKodoTheme
}) {
  const { current, usage, failure, stale, refreshing, refresh } = useQuotaPolling(usageStore, usageRef, true)
  const [open, setOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchFailed, setSwitchFailed] = useState(false)
  const [view, setView] = useState<'usage' | 'accounts'>('usage')
  const [panelShiftX, setPanelShiftX] = useState(0)
  const tokens = useGoThemeTokens(appearanceTheme)
  const root = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const focusTrigger = useCallback(() => { triggerRef.current?.focus() }, [])

  const notice = sessionNotice ?? usage?.lastSwitch ?? failure?.lastSwitch
  const accountName = accounts.find(account => account.apiKeyEnv === callingRef)?.name || t('accountDefault')
  const accountsView = view === 'accounts' && accounts.length > 1

  useEffect(() => {
    if (!open) return
    const click = (event: MouseEvent) => {
      if (root.current?.contains(event.target as Node)) return
      const target = event.target as HTMLElement | null
      const clickedFocusable = target?.closest?.(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [contenteditable=""], [tabindex]:not([tabindex="-1"])',
      ) != null
      setOpen(false)
      if (!clickedFocusable) focusTrigger()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      focusTrigger()
    }
    document.addEventListener('mousedown', click)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', click); document.removeEventListener('keydown', key) }
  }, [open, focusTrigger])

  useEffect(() => {
    const panel = panelRef.current
    if (open && !accountsView && panel) {
      const first = panel.querySelector<HTMLElement>(focusableSelector)
      ;(first ?? panel).focus()
    }
  }, [open, accountsView])

  useEffect(() => {
    if (!open) { setPanelShiftX(0); return }
    const clamp = (): void => {
      const panel = panelRef.current
      if (!panel || typeof window === 'undefined') return
      const applied = panel.style.transform
      if (applied) panel.style.transform = 'none'
      const rect = panel.getBoundingClientRect()
      if (applied) panel.style.transform = applied
      if (rect.width === 0) return
      const margin = 12
      let shift = 0
      if (rect.left < margin) shift = margin - rect.left
      else if (rect.right > window.innerWidth - margin) shift = (window.innerWidth - margin) - rect.right
      setPanelShiftX(previous => (Math.abs(previous - shift) < 1 ? previous : Math.round(shift)))
    }
    clamp()
    window.addEventListener('resize', clamp)
    return () => { window.removeEventListener('resize', clamp) }
  }, [open, accountsView])

  const switchable = accounts.length > 1 && writable && selectAccount !== undefined
  const switchTo = (ref: string): void => {
    if (ref === callingRef) { setView('usage'); return }
    setSwitching(true)
    setSwitchFailed(false)
    void selectAccount?.(ref).then(accepted => {
      setSwitchFailed(!accepted)
      if (accepted) setView('usage')
    }).catch(() => { setSwitchFailed(true) }).finally(() => { setSwitching(false) })
  }

  const staleUpdated = stale && !failure && current
    ? ` · ${t('usageLastUpdated')} ${formatDateTime(current.updatedAt, getLocale?.(), { hour: '2-digit', minute: '2-digit' })}`
    : ''
  const usageParts = usage ? [
    usage.rolling.status === 'ok' ? `${t('usageRollingShort')} ${usage.rolling.percent}%` : undefined,
    usage.weekly.status === 'ok' ? `${t('usageWeekShort')} ${usage.weekly.percent}%` : undefined,
    usage.monthly.status === 'ok' && windowTone(usage.monthly) !== 'normal' ? `${t('usageMonthShort')} ${usage.monthly.percent}%` : undefined,
  ].filter((value): value is string => value !== undefined) : []
  const label = usage
    ? `${usageParts.length ? usageParts.join(' · ') : usage.planLabel ?? t('overviewNoPlanQuotaShort')}${failure || stale ? ` · ${t('usageStaleShort')}` : ''}${staleUpdated}${notice ? ` · ${t('usageFallbackShort')}` : ''}${accounts.length > 0 ? ` · ${accountName}` : ''}`
    : `${failure ? t('usageUnavailable') : '…'}${notice ? ` · ${t('usageFallbackShort')}` : ''}${accounts.length > 0 ? ` · ${accountName}` : ''}`
  const hasQuota = usageParts.length > 0 || usage?.planLabel !== undefined

  const unavailableSegments = <>
    <span className={css.pillStatus} data-warning={failure || stale || notice ? '' : undefined} data-level={failure ? 'limited' : undefined} aria-hidden="true" />
    {failure ? t('usageUnavailable') : '…'}
    {notice ? <span className={css.fallback}> · {t('usageFallbackShort')}</span> : null}
    {accounts.length > 0 ? <>{' · '}<span className={css.account}>{accountName}</span></> : null}
  </>

  return <span className={css.root} ref={root} style={themeStyle(tokens)}>
    <button type="button" ref={triggerRef}
      className={[css.trigger, !pillBorder ? css.borderless : undefined].filter(Boolean).join(' ')}
      data-pill-style={pillStyle} data-pill-border={String(pillBorder)}
      aria-expanded={open} aria-controls={panelId} aria-haspopup="dialog"
      data-fallback={notice ? '' : undefined} data-stale={failure || stale ? '' : undefined}
      aria-label={`${t('usageTitle')}: ${label}`} title={label}
      onClick={() => {
        if (open) { setOpen(false); focusTrigger() } else { setView('usage'); setOpen(true) }
      }}>
      {usage && hasQuota ? <UsageTriggerContent style={pillStyle} rolling={usage.rolling.status === 'ok' ? usage.rolling : undefined} weekly={usage.weekly.status === 'ok' ? usage.weekly : undefined} monthly={usage.monthly.status === 'ok' ? usage.monthly : undefined}
        rollingShort={t('usageRollingShort')} weekShort={t('usageWeekShort')} monthShort={t('usageMonthShort')}
        accountName={accounts.length > 0 ? accountName : undefined}
        stale={Boolean(failure || stale)} staleLabel={t('usageStaleShort')}
        fallback={Boolean(notice)} fallbackLabel={t('usageFallbackShort')} />
        : usage ? <><span className={css.pillStatus} aria-hidden="true" />{usage.planLabel ?? t('overviewNoPlanQuotaShort')}{accounts.length > 0 ? <>{' · '}<span className={css.account}>{accountName}</span></> : null}</> : unavailableSegments}
    </button>
    {open && <div className={css.panel} id={panelId} ref={panelRef} role="dialog"
      style={panelShiftX !== 0 ? { transform: `translateX(${panelShiftX}px)` } : undefined}
      aria-label={t('usageTitle')} aria-busy={refreshing} tabIndex={-1}>
      <div className={css.material} aria-hidden="true" />
      <div className={css.body}>
        {accountsView ? <UsageAccountList accounts={accounts} activeRef={callingRef} usageStore={usageStore}
          switching={switching} switchFailed={switchFailed} switchTo={switchTo} t={t} usage={usage}
          onBack={() => { setView('usage') }} /> : <>
          <div className={css.panelHead}>
            <strong>{t('usageTitle')}</strong>
            {accounts.length ? (switchable
              ? <button type="button" className={css.accChip} aria-haspopup="listbox" disabled={switching}
                aria-label={`${t('accountSwitchAction')} · ${accountName} · ${t('accountSessionMain')}`}
                onClick={() => { setView('accounts') }}>
                <span className={css.dot} />
                <span className={css.accChipName}>{accountName}</span>
                {accounts.length > 1 ? <span className={css.tag}>{t('accountSessionMain')}</span> : null}
                <ChevronDown />
              </button>
              : <span className={css.accChip}>
                <span className={css.dot} />
                <span className={css.accChipName}>{accountName}</span>
                {accounts.length > 1 ? <span className={css.tag}>{t('accountSessionMain')}</span> : null}
              </span>)
              : null}
          </div>
          {switchFailed ? <p className={css.warning} role="alert">{t('accountSwitchFailed')}</p> : null}
          {notice ? <p className={css.warning} role="status">
            {t(notice.reason === 'quota' ? 'accountFallbackQuota'
              : notice.reason === 'rate-limit' ? 'accountFallbackRateLimit' : 'accountFallbackCredential')}{' '}
            {accounts.find(account => account.apiKeyEnv === notice.toRef)?.name || t('accountDefault')}
            {' · '}{panelClock(notice.at, getLocale?.())}
          </p> : null}
          {failure ? <div className={css.warning} role="alert">
            <strong>{t('usageRefreshFailed')}</strong>
            <p>{failure.message ?? t('usageUnavailable')}</p>
            {usage ? <p>{t('usageStaleHint')}</p> : null}
          </div> : null}
          {failure ? <button type="button" className={css.retry} disabled={refreshing}
            onClick={refresh}>{t(refreshing ? 'usageRefreshing' : 'usageRetry')}</button> : null}
          {usage ? <UsageDetails usage={usage} t={t} getLocale={getLocale} /> : failure ? null : <p className={css.hint}>{t('usageLoading')}</p>}
          {current ? <div className={css.actions}>
            {current
              ? <span className={css.updated} title={`${t('usageLastUpdated')} ${panelDateTime(current.updatedAt, getLocale?.())}`}>{t('usageLastUpdated')} {panelClock(current.updatedAt, getLocale?.())}</span>
              : <span className={css.updated} />}
            {current && !failure ? <button type="button" className={css.refresh} disabled={refreshing}
              onClick={refresh}>{t(refreshing ? 'usageRefreshing' : 'usageRefresh')}</button> : null}
          </div> : null}
        </>}
      </div>
    </div>}
  </span>
}
