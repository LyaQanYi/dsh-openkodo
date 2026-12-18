import { USAGE_WINDOWS } from '../../shared/contracts.ts'
import { useEffect } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { quotaLevel, resetCountdown, useQuotaPolling, useUsageSnapshot } from '../usage/usage-shared.tsx'
import { consumeUsageAccount, useUsageNavigation } from './nav.ts'
import type { PageViewProps } from './types.ts'
import css from './Page.module.css'

export function UsagePage(props: PageViewProps) {
  const { state, actions, go } = props
  const usageStore = actions.readers?.usageStore
  const request = useUsageNavigation()
  useEffect(() => { consumeUsageAccount(request) }, [request])
  const ref = request.accountRef ?? state.accounts.activeRef
  const account = state.accounts.entries.find(row => row.apiKeyEnv === ref)
  const snapshot = useUsageSnapshot(usageStore, ref)
  const polling = useQuotaPolling(usageStore, ref, false)
  if (!usageStore || !account) return <div className={css.usagePage}>
    <section className={css.usageUnavailable} role="status"><p>{actions.t('overviewNoQuotaAccounts')}</p></section>
  </div>
  const usage = polling.usage
  const windows = usage ? USAGE_WINDOWS.filter(key => usage[key].status === 'ok') : []
  return <div className={css.usagePage} data-usage-page="">
    <section className={css.usageUnavailable} style={{ display: 'block', textAlign: 'left' }}>
      <h2>{account.name || actions.t('accountDefault')}{usage?.planLabel ? ` · ${usage.planLabel}` : ''}</h2>
      <p>{actions.t('usagePageHint')}</p>
      {!usageStore || snapshot?.failure || account.failed ? <p role="status">{actions.t('usageUnavailable')}</p> : null}
      {!usage && !account.failed ? <p role="status">{actions.t('usageLoading')}</p> : null}
      {usage && windows.length === 0 ? <p>{actions.t('overviewNoQuotaWindows')}</p> : null}
      {usage ? windows.map(key => {
        const item = usage[key]
        if (item.status !== 'ok') return null
        return <div key={key} style={{ margin: '14px 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <strong>{actions.t(`usage_${key}`)}</strong>
            <span>{item.percent}% · {resetCountdown(item.resetsAt, actions.t)}</span>
          </div>
          <progress max={100} value={Math.min(100, item.percent)} data-level={quotaLevel(item)}
            aria-label={actions.t(`usage_${key}`)} style={{ width: '100%' }} />
        </div>
      }) : null}
      {usage?.requestWindow ? <p>{actions.t('overviewRequestWindow', {
        model: usage.requestWindow.model ?? '', used: usage.requestWindow.used, limit: usage.requestWindow.limit,
      })}</p> : null}
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <Button variant="outline" size="sm" disabled={polling.refreshing} onClick={() => { polling.refresh() }}>
          {actions.t(polling.refreshing ? 'usageRefreshing' : 'usageRefresh')}
        </Button>
        <Button variant="outline" size="sm" onClick={() => { go('accounts') }}>{actions.t('tabAccounts')}</Button>
      </div>
      <p>{actions.t('usageSessionFootnote')}</p>
    </section>
  </div>
}
