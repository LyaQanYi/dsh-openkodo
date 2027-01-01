import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { UsageTriggerContent } from '../../src/client/usage/UsageTrigger.tsx'
import { UsageDetails } from '../../src/client/usage/UsageDetails.tsx'
import { parseGoUsage, parseOpenKodoUsagePayload } from '../../src/shared/usage.ts'
const decode = (raw: unknown) => parseGoUsage(JSON.parse(JSON.stringify(parseOpenKodoUsagePayload(raw))))
import { en } from '../../src/client/i18n/en.ts'

const t = (key: string, params: Record<string, unknown> = {}) => {
  const template = (en as Record<string, string>)[key] ?? key
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
}

describe('OpenKodo quota surfaces', () => {
  it('shows only reported windows and renders a wallet-only account without 0% plan bars', () => {
    const usage = decode({ api_version: 1, plan: 'No plan', credits_remaining_micros: 0, credits_included_micros: 0, credits_per_5h_micros: 0, credits_per_7d_micros: 0 })
    render(<UsageDetails usage={usage} t={t} getLocale={() => 'en'} />)
    expect(screen.getByText(en.overviewNoQuotaWindows)).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })
  it('renders reported 5-hour and plan windows and tolerates a missing weekly window', () => {
    const usage = decode({ api_version: 1, plan: 'Pro', window_5h_used_pct: 16.8, plan_used_pct: 26.6, resets_5h_at: '2026-12-18T16:00:00Z', period_end: '2026-12-30T10:00:00Z' })
    const { container } = render(<UsageDetails usage={usage} t={t} getLocale={() => 'en'} />)
    expect(container.textContent).toContain('16.8')
    expect(container.textContent).toContain('26.6')
    expect(screen.getAllByRole('progressbar')).toHaveLength(2)
  })
  it('renders a badge trigger with one available window and a dash for the absent one', () => {
    const usage = decode({ api_version: 1, window_5h_used_pct: 95, plan: 'Go' })
    const { container } = render(<UsageTriggerContent style="badge" rolling={usage.rolling} rollingShort="5h" weekShort="week" />)
    expect(container.textContent).toContain('5h 95%')
    expect(container.textContent).toContain('week —')
  })
})
