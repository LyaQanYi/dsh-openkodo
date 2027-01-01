import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AppearanceSettings } from '../../src/client/settings/Appearance.tsx'
import { en } from '../../src/client/i18n/index.ts'
import { sectionStateOf, translator } from '../support/client.ts'
import {
  OpenKodoSectionController,
  TEXT_FIELDS,
  type OpenKodoSettings,
} from '../../src/client/settings/controller.ts'
import { sectionController, acceptFormWrites, createConfigForm } from '../support/client.ts'

const controllers: OpenKodoSectionController[] = []
afterEach(() => { cleanup(); for (const controller of controllers.splice(0)) controller.dispose() })

function setup(initial: { value?: OpenKodoSettings; base?: OpenKodoSettings; user?: OpenKodoSettings } = {}) {
  const host = createConfigForm<OpenKodoSettings>()
  acceptFormWrites(host)
  host.publish({ status: 'ready', writable: true, value: initial.value ?? {}, base: initial.base ?? {}, user: initial.user ?? {} })
  const controller = sectionController(host.form)
  controllers.push(controller)
  const actions = controller.inject()
  return { controller, actions, form: host.form, set: host.set, unset: host.unset, mutate: host.mutate,
    snapshot: actions.hooks.openKodo.getSnapshot }
}

describe('appearance settings', () => {
  it('ignores the retired theme preference while preserving appearance choices', () => {
    const value = { appearanceTheme: 'classic', usagePanelStyle: 'tonal' as const, usagePillMonthlyBorder: 'always' as const }
    const { snapshot, set, unset } = setup({ value: value as OpenKodoSettings, user: value as OpenKodoSettings })
    expect(TEXT_FIELDS).not.toContain('appearanceTheme')
    expect(snapshot()).not.toHaveProperty('appearanceTheme')
    expect(snapshot().usagePanelStyle).toMatchObject({ text: 'tonal', overridden: true })
    expect(snapshot().usagePillMonthlyBorder).toMatchObject({ text: 'always', overridden: true })
    expect(set).not.toHaveBeenCalled()
    expect(unset).not.toHaveBeenCalled()
  })

  it('tracks panel style, monthly border and border independently', async () => {
    const { actions, set, snapshot } = setup({
      value: { usagePillStyle: 'badge', usagePillBorder: false, usagePanelStyle: 'precision', usagePillMonthlyBorder: 'alert' },
      user: { usagePillStyle: 'badge', usagePillBorder: false, usagePanelStyle: 'precision', usagePillMonthlyBorder: 'alert' },
    })
    expect(snapshot()).toMatchObject({
      usagePillStyle: { text: 'badge', overridden: true, invalid: false },
      usagePillBorder: { text: 'false', overridden: true, invalid: false },
      usagePanelStyle: { text: 'precision', overridden: true, invalid: false },
      usagePillMonthlyBorder: { text: 'alert', overridden: true, invalid: false },
    })
    actions.edit('usagePillBorder', 'true')
    expect(set).toHaveBeenCalledWith('usagePillBorder', true)
    await vi.waitFor(() => {
      expect(snapshot().usagePillBorder).toMatchObject({ text: 'true', overridden: true, invalid: false })
    })
    actions.edit('usagePanelStyle', 'tonal')
    expect(set).toHaveBeenCalledWith('usagePanelStyle', 'tonal')
    actions.edit('usagePillMonthlyBorder', 'off')
    expect(set).toHaveBeenCalledWith('usagePillMonthlyBorder', 'off')
  })

  it('rejects unsupported layout modules and batches quota layout edits atomically', async () => {
    const { actions, mutate, set, snapshot } = setup({
      value: { sidebarQuotaModules: [], sidebarQuotaStyle: 'segmented' },
    })
    actions.edit('sidebarQuotaModules', JSON.stringify(['console', 'quota', 'tabs', 'content']))
    expect(snapshot().writeFailed).toBe('sidebarQuotaModules')
    expect(set).not.toHaveBeenCalled()

    const onSaved = vi.fn()
    actions.editMany?.([
      ['sidebarQuotaModules', JSON.stringify(['logo', 'account', 'refresh', 'float', 'quota', 'tabs', 'content', 'pool', 'forecast', 'settings'])],
      ['sidebarQuotaStyle', 'compact'],
    ], onSaved)
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(mutate).toHaveBeenCalledWith([
      { op: 'set', path: ['sidebarQuotaModules'], value: ['logo', 'account', 'refresh', 'float', 'quota', 'tabs', 'content', 'pool', 'forecast', 'settings'] },
      { op: 'set', path: ['sidebarQuotaStyle'], value: 'compact' },
    ], 0)
    await vi.waitFor(() => expect(snapshot().sidebarQuotaStyle.text).toBe('compact'))
    expect(snapshot().sidebarQuotaModules.text).toContain('"forecast"')
  })
})


describe('appearance settings surface', () => {
  it('renders the follow-host appearance controls and the quota layout editor summary', () => {
    const onEdit = vi.fn()
    render(<AppearanceSettings
      state={sectionStateOf({
        usageDisplay: { text: 'auto', overridden: false, invalid: false },
        usagePillStyle: { text: 'badge', overridden: false, invalid: false },
        usagePanelStyle: { text: 'tonal', overridden: true, invalid: false },
        usagePillBorder: { text: 'true', overridden: false, invalid: false },
        usagePillMonthlyBorder: { text: 'always', overridden: true, invalid: false },
        showComposerUsage: { text: 'true', overridden: false, invalid: false },
        showSidebarQuota: { text: 'true', overridden: false, invalid: false },
        sidebarQuotaStyle: { text: 'segmented', overridden: false, invalid: false },
        sidebarQuotaModules: { text: '[]', overridden: false, invalid: false },
        showModelMultiplier: { text: 'true', overridden: false, invalid: false },
      })}
      t={translator('en')} disabled={false} saving={false}
      onEdit={onEdit} onEditMany={vi.fn()} resetField={vi.fn()} setSidebarEntry={vi.fn()} />)
    expect(screen.getByText(en.appearanceGroupComposer)).toBeTruthy()
    expect(screen.getByText(en.appearanceGroupWorkspace)).toBeTruthy()
    expect(screen.getByText(en.appearanceGroupPicker)).toBeTruthy()
    expect(screen.queryByText(/Classic/)).toBeNull()
    expect(screen.getByRole('button', { name: en.editor_customize })).toBeTruthy()
    expect(screen.getByRole('switch', { name: en.sidebarEntryLabel })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: en.usagePanelStyle_segmented }))
    expect(onEdit).toHaveBeenCalledWith('usagePanelStyle', 'segmented')
    fireEvent.click(screen.getByRole('radio', { name: en.usagePillStyle_rings }))
    expect(onEdit).toHaveBeenCalledWith('usagePillStyle', 'rings')
  })
})
