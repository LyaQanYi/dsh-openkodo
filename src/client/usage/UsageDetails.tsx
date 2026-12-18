import css from './UsagePill.module.css'
import { type GoUsage } from '../../shared/contracts.ts'
import {
  activeUsageKeys,
  panelDateTime,
  resetCountdown,
  usageLevel,
  type QuotaSurfaceSharedProps,
} from './usage-shared.tsx'

export function UsageDetails({ usage, t, getLocale }:
  Pick<QuotaSurfaceSharedProps, 't' | 'getLocale'> & { usage: GoUsage }) {
  const keys = activeUsageKeys(usage)
  if (keys.length === 0) return <p className={css.hint}>{t('overviewNoQuotaWindows')}</p>
  return (
    <div className={css.windows}>
      {keys.map(key => <div className={css.win} key={key}>
        <div className={css.meta}>
          <span className={css.winLabel}>{t(`usage_${key}`)}</span>
          <span className={css.winReset} title={`${t('usageResets')} ${panelDateTime(usage[key].resetsAt, getLocale?.())}`}>{resetCountdown(usage[key].resetsAt, t)}</span>
          <strong className={css.winPercent}>{usage[key].percent}%</strong>
        </div>
        <progress className={[usageLevel(usage[key]), key === 'rolling' ? css.progressRolling : key === 'weekly' ? css.progressWeekly : css.progressMonthly].filter(Boolean).join(' ')}
          aria-label={t(`usage_${key}`)} max={100} value={Math.min(100, usage[key].percent)} />
      </div>)}
    </div>
  )
}
