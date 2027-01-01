import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ComposerUsage } from '../../src/client/usage/ComposerUsage.tsx'
import { en } from '../../src/client/i18n/index.ts'
import { createConfigForm, defaultClientSettings, testUsageStore } from '../support/client.ts'
import type { OpenKodoSettings } from '../../src/client/settings/controller.ts'
import type { SessionUsageReport } from '../../src/shared/contracts.ts'

describe('composer usage task tree', () => {
  const t = (key: keyof typeof en) => en[key]
  const accounts = [
    { id: 'a', name: 'Primary', apiKeyEnv: 'ACCOUNT_A' },
    { id: 'b', name: 'Backup', apiKeyEnv: 'ACCOUNT_B' },
  ]
  const settings = (value: OpenKodoSettings = {}) => {
    const host = createConfigForm<OpenKodoSettings>()
    host.publish({ status: 'ready', value: { ...defaultClientSettings, ...value } })
    return host
  }
  const report = (overrides: Partial<SessionUsageReport> = {}): SessionUsageReport => ({
    sessionId: 'session-1',
    generatedAt: Date.UTC(2026, 11, 13, 10, 0, 0),
    startedAt: Date.UTC(2026, 11, 13, 9, 0, 0),
    requests: 8,
    turns: 3,
    totals: {
      requests: 8, inputTokens: 140_000, outputTokens: 94_000,
      cacheReadTokens: 2_100_000, cacheWriteTokens: 41_000,
      reasoningTokens: 0, tokens: 2_375_000,
    },
    byModel: [],
    byTurn: [
      { turn: 1, requests: 2, tokens: 500_000 },
      { turn: 2, requests: 3, tokens: 900_000 },
      { turn: 3, requests: 3, tokens: 975_000 },
    ],
    costMicroCents: 12_000_000,
    costComplete: true,
    ...overrides,
  })

  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 6, 12)) })
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

  it('renders Preset A task trigger, tree breakdown, compaction row, peak surcharge, gaps, and drills down with breadcrumb', async () => {
    const treeReport = report({
      sessionId: 'root',
      costMicroCents: 100_000_000,
      peakExtraMicroCents: 20_000_000,
      main: {
        assistant: { ...report().totals, requests: 6, tokens: 1_800_000, costMicroCents: 80_000_000, peakExtraMicroCents: 20_000_000, costComplete: true },
        compaction: { requests: 1, inputTokens: 100_000, outputTokens: 50_000, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 150_000, costMicroCents: 20_000_000, costComplete: true },
        total: { ...report().totals, requests: 7, tokens: 1_950_000, costMicroCents: 100_000_000, peakExtraMicroCents: 20_000_000, costComplete: true },
      },
      task: {
        total: { ...report().totals, requests: 12, tokens: 5_000_000, costMicroCents: 250_000_000, peakExtraMicroCents: 50_000_000, costComplete: false },
        compaction: { requests: 2, inputTokens: 200_000, outputTokens: 100_000, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 300_000, costMicroCents: 40_000_000, costComplete: true },
        sessions: 4,
        branchCount: 3,
      },
      team: {
        members: 1,
        sessions: 2,
        total: { ...report().totals, requests: 3, tokens: 2_000_000, costMicroCents: 100_000_000, costComplete: true },
      },
      subagents: {
        branches: 2,
        sessions: 1,
        total: { ...report().totals, requests: 2, tokens: 1_050_000, costMicroCents: 50_000_000, costComplete: false },
      },
      branches: [
        {
          sessionId: 'member-1',
          name: 'be-dev',
          label: 'Backend',
          mode: 'continuable',
          category: 'team',
          status: 'inactive',
          taskStatus: 'in_progress',
          taskTitle: 'Implement API',
          descendantCount: 1,
          own: { ...report().totals, requests: 2, tokens: 1_500_000, costMicroCents: 75_000_000, costComplete: true },
          subtree: { ...report().totals, requests: 3, tokens: 2_000_000, costMicroCents: 100_000_000, costComplete: true },
          compaction: { requests: 1, inputTokens: 100_000, outputTokens: 50_000, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 150_000, costMicroCents: 20_000_000, costComplete: true },
        },
        {
          sessionId: 'ext-1',
          name: 'ext-job',
          mode: 'external',
          category: 'subagent',
          status: 'external',
          descendantCount: 0,
          own: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 0, costComplete: false },
          subtree: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 0, costComplete: false },
          compaction: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 0, costComplete: true },
        },
      ],
      gaps: [
        { kind: 'external-subagent', count: 1 },
        { kind: 'unpriced-model', count: 1, detail: 'mystery-model' },
      ],
    })
    const childReport = report({
      sessionId: 'member-1',
      requests: 3,
      totals: { ...report().totals, tokens: 1_500_000 },
      branches: [],
      gaps: [],
    })
    const read = vi.fn(async (id: string) => id === 'member-1' ? childReport : treeReport)
    const host = settings({ accounts, apiKeyEnv: 'ACCOUNT_A', showComposerUsage: true, usageDisplay: 'off' })
    const view = render(<ComposerUsage settings={host.form} sessionId="root" readSessionUsage={read}
      usageStore={testUsageStore(vi.fn())} t={t} getLocale={() => 'en'}
      describeCredentials={vi.fn(async () => ({ ACCOUNT_A: { configured: true } }))} />)
    await advance(0)

    const trigger = screen.getByRole('button', { name: new RegExp(en.composerUsageTitle) })
    expect(within(trigger).getByText(en.composerUsageTaskLabel)).toBeTruthy()
    expect(within(trigger).getByText('5M')).toBeTruthy()
    expect(trigger.hasAttribute('data-incomplete')).toBe(true)

    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: en.composerUsageTitle })
    expect(dialog.style.height).toBe('480px')
    expect(within(dialog).getByText(en.composerUsageCompaction)).toBeTruthy()
    expect(within(dialog).getByText(en.composerUsageCompactionInclChildren)).toBeTruthy()
    expect(within(dialog).getByText(/Incl\. peak/)).toBeTruthy()
    expect(within(dialog).getAllByText(en.composerUsageTeamGroup)).toHaveLength(2)
    expect(within(dialog).getByText(en.composerUsageTaskInProgress)).toBeTruthy()
    expect(within(dialog).getByText('+1 nested')).toBeTruthy()
    expect(within(dialog).getByText(en.composerUsageBranchExternal)).toBeTruthy()
    expect(within(dialog).getByText(/mystery-model/)).toBeTruthy()
    expect(within(dialog).getByText(en.composerUsageMainDetails)).toBeTruthy()

    // External branch is read-only
    const extLabel = within(dialog).getByText('ext-job')
    expect(extLabel.closest('button')).toBeNull()

    // Click local team member branch -> drills down and pins
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /be-dev/ }))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(read).toHaveBeenCalledWith('member-1')
    expect(within(dialog).getByRole('navigation', { name: en.composerUsageBack })).toBeTruthy()
    expect(within(dialog).getByText('1.5M')).toBeTruthy()

    // Clicking Root breadcrumb returns to root report
    fireEvent.click(within(dialog).getByRole('button', { name: en.composerUsageBreadcrumbRoot }))
    expect(within(dialog).queryByRole('navigation', { name: en.composerUsageBack })).toBeNull()
    expect(within(dialog).getByText('5M')).toBeTruthy()

    // Closing resets drill stack
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /be-dev/ }))
      await vi.advanceTimersByTimeAsync(0)
    })
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(trigger)
    expect(screen.queryByRole('navigation', { name: en.composerUsageBack })).toBeNull()

    view.unmount()
  })

  it('falls back share bar to tokens on partial pricing, shows partial+peak together, disables cyclic drill-down, and folds >5 branches', async () => {
    const branches = Array.from({ length: 7 }, (_, index) => ({
      sessionId: index === 0 ? 'root-mix' : `sub-${index}`,
      name: index === 0 ? 'self-cycle' : `sub-${index}`,
      mode: 'one-shot' as const,
      category: 'subagent' as const,
      status: 'inactive' as const,
      descendantCount: 0,
      own: { ...report().totals, tokens: 100_000, costComplete: false },
      subtree: { ...report().totals, tokens: 100_000, costComplete: false },
      compaction: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 0, costComplete: true },
    }))
    const mixed = report({
      sessionId: 'root-mix',
      main: {
        assistant: { ...report().totals, tokens: 10_000, costMicroCents: 1_000_000, costComplete: true },
        compaction: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 0, costComplete: true },
        total: { ...report().totals, tokens: 10_000, costMicroCents: 1_000_000, costComplete: true },
      },
      subagents: {
        branches: 7,
        sessions: 7,
        total: { ...report().totals, tokens: 990_000, costComplete: false },
      },
      task: {
        total: { ...report().totals, tokens: 1_000_000, costMicroCents: 1_000_000, peakExtraMicroCents: 200_000, costComplete: false },
        compaction: { requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, tokens: 0, costComplete: true },
        sessions: 8,
        branchCount: 7,
      },
      branches,
      gaps: [{ kind: 'unpriced-model', count: 7, detail: 'unpriced-x' }],
    })
    const host = settings({ accounts, apiKeyEnv: 'ACCOUNT_A', showComposerUsage: true, usageDisplay: 'off' })
    render(<ComposerUsage settings={host.form} sessionId="root-mix" readSessionUsage={async () => mixed}
      usageStore={testUsageStore(vi.fn())} t={t} getLocale={() => 'en'}
      describeCredentials={vi.fn(async () => ({ ACCOUNT_A: { configured: true } }))} />)
    await advance(0)

    fireEvent.click(screen.getByRole('button', { name: new RegExp(en.composerUsageTitle) }))
    const dialog = screen.getByRole('dialog', { name: en.composerUsageTitle })
    // Share bar falls back to token share instead of 100%/0% cost skew
    expect(within(dialog).getByText(en.composerUsageShareTokens)).toBeTruthy()
    expect(within(dialog).getByText(en.composerUsageShareTokensPartial)).toBeTruthy()
    const shareBar = within(dialog).getByRole('img', { name: en.composerUsageShareTokens })
    const bars = Array.from(shareBar.querySelectorAll('i'))
    expect(bars).toHaveLength(2)
    expect(bars[0]!.style.flexGrow).toBe('10000')
    expect(bars[1]!.style.flexGrow).toBe('990000')
    // Both partial estimate and peak surcharge are visible together
    expect(within(dialog).getByText(en.composerUsagePartialCost)).toBeTruthy()
    expect(within(dialog).getByText(/Incl\. peak/)).toBeTruthy()
    // Branch pointing to current root is disabled with clear title
    const cycleBtn = within(dialog).getByRole<HTMLButtonElement>('button', { name: /self-cycle/ })
    expect(cycleBtn.disabled).toBe(true)
    expect(cycleBtn.title).toBe(en.composerUsageAlreadyViewing)
    // >5 branches fold to 5 with expand/collapse toggle
    expect(within(dialog).queryByText('sub-5')).toBeNull()
    const expandBtn = within(dialog).getByRole('button', { name: 'Show all (7)' })
    fireEvent.click(expandBtn)
    expect(within(dialog).getByText('sub-5')).toBeTruthy()
    expect(within(dialog).getByText('sub-6')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: en.composerUsageBranchesCollapse }))
    expect(within(dialog).queryByText('sub-6')).toBeNull()
  })
})
