import css from './OverviewPage.module.css'
import { useEffect, useState, type ReactNode } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { isModelEnabled, USAGE_WINDOWS, type GoUsage, type UsageWindow } from '../../shared/contracts.ts'
import { quotaLevel, resetCountdown, useUsageRevision, useUsageSnapshot } from '../usage/usage-shared.tsx'
import { formatDateTime } from '../format.ts'
import { poolSummary } from '../settings/pool-summary.ts'
import type { PageViewProps } from './types.ts'

function Kpi({ label, value, foot, title }: {
  label: string
  value: ReactNode
  foot?: ReactNode
  title?: string
}): ReactNode {
  return <div className={css.kpi}>
    <span className={css.kpiLabel}>{label}</span>
    <strong className={css.kpiValue} title={title}>{value}</strong>
    {foot === undefined ? null : <span className={css.kpiFoot}>{foot}</span>}
  </div>
}

function available(window: UsageWindow): boolean { return window.status === 'ok' }

export function OverviewPage({ state, actions, locale, go }: PageViewProps): ReactNode {
  const t = actions.t
  const usageStore = actions.readers?.usageStore
  const { entries: accounts } = state.accounts
  const [preview, setPreview] = useState<string>()
  const accountRef = preview && accounts.some(row => row.apiKeyEnv === preview) ? preview : state.accounts.activeRef
  const canRead = accounts.some(entry => entry.apiKeyEnv === accountRef && entry.enabled !== false)
  const pool = poolSummary(state.accounts, t)
  const revision = useUsageRevision(usageStore)
  const quota = useUsageSnapshot(usageStore, accountRef)
  // Re-render countdowns with the same revision signal used for quota refreshes.
  void revision
  const loadAccounts = actions.loadAccounts
  useEffect(() => { loadAccounts() }, [])
  useEffect(() => {
    if (accounts.length < 2) return
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') actions.refreshPool() }, 3000)
    return () => clearInterval(timer)
  }, [accounts.length, actions.refreshPool])
  const active = accounts.find(entry => entry.apiKeyEnv === accountRef)
  const currentName = active === undefined ? '' : (active.name || t('accountDefault'))
  const reading = usageStore ? quota?.reading : active
  const usage: GoUsage | undefined = active?.enabled === false ? undefined : reading?.usage
  const usageUpdatedAt = reading?.updatedAt ?? 0
  const windows = usage ? USAGE_WINDOWS.filter(key => available(usage[key])) : []
  const usageNote = active?.enabled === false ? t('poolOff') : !usageStore || quota?.failure || active?.failed
    ? t('usageUnavailable') : t('usageLoading')
  const modelEntries = state.models.status === 'ready' ? state.models.entries : undefined
  const enabledModels = modelEntries?.filter(model => isModelEnabled(model, state)).length ?? 0
  return <div>
    <section className={css.kpis} aria-busy={!usage}>
      <Kpi label={t('overviewPlanLabel')} value={usage?.planLabel ?? '—'} />
      <Kpi label={t('overviewQuotaAccount')} value={currentName || '—'} />
      <Kpi label={t('overviewActiveWindows')} value={usage ? String(windows.length) : '—'} />
      <Kpi label={t('overviewModelsAvailable')} value={modelEntries ? String(enabledModels) : '—'} />
    </section>
    <div className={css.mainGrid}>
      <section className={css.card}>
        <div className={css.cardHead}>
          <h2 className={css.cardTitle}>{t('poolPreview')}</h2>
          <div className={css.cardHeadActions}>
            {accounts.length > 1 ? <select className={css.accountSelect}
              aria-label={t('poolPreview')}
              value={accountRef}
              onChange={event => setPreview(event.target.value)}>
              {accounts.map(entry => <option key={entry.id} value={entry.apiKeyEnv}>
                {entry.name || t('accountDefault')}
              </option>)}
            </select> : null}
            <Button variant="outline" size="sm" onClick={() => { go('accounts') }}>{t('overviewManageAccounts')}</Button>
          </div>
        </div>
        {active === undefined ? <div className={css.onboard} data-overview-onboarding="">
          <h3 className={css.onboardTitle}>{t('overviewOnboardTitle')}</h3>
          <p className={css.onboardSub}>{t('overviewOnboardSub')}</p>
          <ol className={css.onboardSteps}>
            <li><span className={css.stepNum}>1</span><span>{t('overviewOnboardStep1')}</span></li>
            <li><span className={css.stepNum}>2</span><span>{t('overviewOnboardStep2')}</span></li>
            <li><span className={css.stepNum}>3</span><span>{t('overviewOnboardStep3')}</span></li>
          </ol>
          <div className={css.onboardActions}>
            <Button variant="primary" size="sm" onClick={() => { go('accounts') }}>{t('overviewOnboardCta')}</Button>
          </div>
        </div> : <>
          <div className={css.accountHead}>
            <span className={css.avatar} aria-hidden="true">{(active.name || t('accountDefault')).trim().charAt(0).toUpperCase()}</span>
            <div className={css.accountIdentity}>
              <div className={css.accountNameRow}><span className={css.accountName} title={currentName}>{currentName}</span></div>
              <span className={css.accountMeta}>
                {pool.availability} · {t(active.configured === undefined ? 'usageLoading' : active.configured ? 'keyConfigured' : 'keyMissing')}
              </span>
            </div>
          </div>
          {usage === undefined ? <p className={css.note}>{usageNote}</p> : windows.length === 0
            ? <p className={css.note}>{t('overviewNoQuotaWindows')}</p>
            : <div className={css.quotas}>
              {windows.map(window => {
                const item = usage[window]
                if (item.status !== 'ok') return null
                const level = quotaLevel(item)
                const percent = Math.min(100, item.percent)
                return <div key={window}>
                  <div className={css.quotaMeta}>
                    <span className={css.quotaName}>{t(`usage_${window}`)}</span>
                    <span className={css.quotaReset}>{resetCountdown(item.resetsAt, t)}</span>
                    <span className={css.quotaPct}>{item.percent}%</span>
                  </div>
                  <div className={css.bar} data-level={level} role="progressbar"
                    aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
                    aria-label={t(`usage_${window}`) + ' ' + item.percent + '%'}>
                    <span className={css.barFill} style={{ width: percent + '%' }} />
                  </div>
                </div>
              })}
            </div>}
          {usage?.requestWindow ? <p className={css.note}>
            {t('overviewRequestWindow', { model: usage.requestWindow.model ?? '', used: usage.requestWindow.used, limit: usage.requestWindow.limit })}
          </p> : null}
        </>}
        {active === undefined ? null : <>
          <div className={css.divider} />
          <div className={css.switchText}>
            {accounts.length > 1 ? <span className={css.switchTitle} title={t('poolRecent')}>{pool.activity}</span> : null}
            {accounts.length > 1 || !pool.enabled ? <span className={css.switchHint}>{pool.status}</span> : null}
          </div>
          <div className={css.cardActions}>
            {usageUpdatedAt === 0 ? null : <span className={css.stamp}>
              {t('usageLastUpdated')} {formatDateTime(usageUpdatedAt, locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>}
            <Button variant="outline" size="sm" disabled={!canRead || state.accounts.refreshing}
              onClick={() => { actions.loadAccounts() }}>{t(state.accounts.refreshing ? 'usageRefreshing' : 'usageRefresh')}</Button>
            <Button variant="outline" size="sm" onClick={() => { go('usage') }}>{t('overviewOpenUsage')}</Button>
          </div>
        </>}
      </section>
      <div className={css.stack}>
        <section className={css.card}>
          <div className={css.cardHead}><h2 className={css.cardTitle}>{t('overviewProviderStatus')}</h2></div>
          <div className={css.switchRow}>
            <div className={css.switchText}>
              <span className={css.switchTitle}>{t('enabledLabel')}</span>
              <span className={css.switchHint}>{state.enabled ? t('enabledHint') : t('enabledOff')}</span>
            </div>
            <Switch checked={state.enabled} label={t('enabledLabel')}
              disabled={!state.writable || state.saving || state.pickerSaving}
              onChange={next => { actions.setEnabled(next) }} />
          </div>
          {state.enabledFailed ? <p className={css.failed} role="alert">{t('enabledFailed')}</p> : null}
        </section>
        <section className={css.card}>
          <div className={css.cardHead}><h2 className={css.cardTitle}>{t('overviewWorkspaceTitle')}</h2></div>
          <div className={css.statRow}>
            <span className={css.statLabel}>{t('overviewWorkspaceModels')}</span>
            <span className={css.statValue}>{modelEntries ? t('overviewWorkspaceModelsCount', { enabled: enabledModels, total: modelEntries.length }) : t('aboutNa')}</span>
          </div>
          <div className={css.statRow}>
            <span className={css.statLabel}>{t('overviewWorkspaceTheme')}</span>
            <span className={css.statValue}>{t(`appearanceTheme_${state.appliedAppearanceTheme}`)}</span>
          </div>
          <div className={css.cardActions}>
            <Button variant="outline" size="sm" onClick={() => { go('models') }}>{t('tabModels')}</Button>
            <Button variant="outline" size="sm" onClick={() => { go('appearance') }}>{t('tabAppearance')}</Button>
          </div>
        </section>
      </div>
    </div>
    <p className={css.note}>{t('overviewQuotaFootnote')}</p>
  </div>
}
