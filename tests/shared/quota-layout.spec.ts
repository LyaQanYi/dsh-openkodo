import { describe, expect, it } from 'vitest'
import { groups, layoutOf, parseModules, resolveQuotaLayout } from '../../src/shared/quota-layout.ts'

describe('sidebar quota layout', () => {
  it('only advertises modules implemented by OpenKodo', () => {
    expect(groups.tools).toEqual(['logo', 'account', 'refresh', 'float', 'settings'])
    expect(groups.pages).toEqual(['quota'])
    expect(groups.blocks).toEqual(['tabs', 'content', 'pool', 'forecast'])
    expect(parseModules(JSON.stringify(['quota', 'tabs', 'content', 'console']))).toBeUndefined()
    expect(parseModules(JSON.stringify(['quota', 'content']))).toBeUndefined()
    expect(parseModules(JSON.stringify(['quota', 'tabs', 'content', 'content']))).toBeUndefined()
    expect(parseModules(JSON.stringify(['quota', 'content', 'tabs']))).toEqual(['quota', 'content', 'tabs'])
  })

  it('uses the default layout when modules are empty and keeps custom order', () => {
    const standard = resolveQuotaLayout({ modules: [], style: 'segmented' })
    expect(standard.custom).toBe(false)
    expect(standard.tools).toEqual(['logo', 'account', 'refresh', 'float'])
    expect(standard.pages).toEqual(['quota'])
    expect(standard.visibleBlocks).toEqual(['content', 'pool', 'forecast'])
    const gauge = layoutOf([], true)
    expect(gauge.blocks).toEqual(['content', 'pool', 'forecast', 'tabs'])
    const custom = resolveQuotaLayout({
      modules: ['settings', 'logo', 'quota', 'tabs', 'content', 'forecast', 'pool'],
      style: 'compact',
    })
    expect(custom.custom).toBe(true)
    expect(custom.tools).toEqual(['settings', 'logo'])
    expect(custom.visibleBlocks).toEqual(['content', 'forecast', 'pool'])
    expect(custom.quickTabs).toBe(false)
  })
})
