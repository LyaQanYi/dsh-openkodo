import { describe, expect, it } from 'vitest'
import { PlainConfig, DEFAULT_CONFIG } from '../../src/host/config.ts'
import { removeRetiredSettings } from '../../src/host/migrations.ts'

describe('appearance and layout configuration', () => {
  it('defaults to host-following appearance and the standard quota layout', () => {
    expect(DEFAULT_CONFIG).toMatchObject({
      usagePanelStyle: 'precision',
      usagePillMonthlyBorder: 'alert',
      sidebarQuotaModules: [],
      sidebarQuotaStyle: 'segmented',
    })
    expect(DEFAULT_CONFIG).not.toHaveProperty('appearanceTheme')
    expect(PlainConfig({ sidebarQuotaModules: ['quota', 'tabs', 'content', 'pool', 'forecast'] }).sidebarQuotaModules)
      .toEqual(['quota', 'tabs', 'content', 'pool', 'forecast'])
    expect(() => PlainConfig({ sidebarQuotaModules: ['console'] })).toThrow()
    expect(() => PlainConfig({ usagePanelStyle: 'comic' })).toThrow()
    expect(() => PlainConfig({ usagePillMonthlyBorder: 'sometimes' })).toThrow()
  })

  it('drops retired theme preferences without touching live fields', () => {
    expect(removeRetiredSettings({ appearanceTheme: 'classic', usageDisplay: 'always' }))
      .toEqual({ usageDisplay: 'always' })
  })
})
