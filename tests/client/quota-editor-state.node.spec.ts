import { describe, expect, it } from 'vitest'
import {
  PRESETS, groupOf, matchingPreset, moveModuleToSlotInLayout, replaceToolInLayout,
  toggleModuleInLayout,
} from '../../src/client/settings/quota-editor/state.ts'
import { resolveQuotaLayout } from '../../src/shared/quota-layout.ts'

describe('quota editor state helpers', () => {
  it('matches the supported presets', () => {
    expect(Object.keys(PRESETS)).toEqual(['standard', 'quotaOnly', 'pool'])
    expect(matchingPreset([])).toBe('standard')
    expect(matchingPreset(PRESETS.quotaOnly)).toBe('quotaOnly')
    expect(matchingPreset(PRESETS.pool)).toBe('pool')
    expect(matchingPreset(['quota', 'content', 'tabs'])).toBeUndefined()
  })

  it('toggles and moves modules within their group only', () => {
    const layout = resolveQuotaLayout({ modules: [], style: 'segmented' })
    const removed = toggleModuleInLayout(layout, 'forecast')
    expect(removed.added).toBe(false)
    expect(removed.next).not.toContain('forecast')
    const added = toggleModuleInLayout(resolveQuotaLayout({ modules: removed.next, style: 'segmented' }), 'forecast')
    expect(added.added).toBe(true)
    expect(added.next.at(-1)).toBe('forecast')
    const moved = moveModuleToSlotInLayout(layout, ['logo', 'account', 'refresh', 'float'], 'float', 'logo')
    expect(moved?.next.slice(0, 4)).toEqual(['float', 'logo', 'account', 'refresh'])
    expect(moved?.newPosition).toBe(1)
    expect(groupOf('quota')).toBe('pages')
    expect(groupOf('pool')).toBe('blocks')
    expect(replaceToolInLayout(layout, 'logo', 'settings').slice(0, 4)).toEqual(['settings', 'account', 'refresh', 'float'])
  })
})
