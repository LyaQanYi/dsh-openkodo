import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountsCard } from '../../src/client/settings/Accounts.tsx'
import { en } from '../../src/client/i18n/index.ts'
import { accountsStateOf, translator } from '../support/client.ts'

const actions = () => ({
  setAccountMode: vi.fn(async () => true),
  selectSingleAccount: vi.fn(async () => true),
  setAccountEnabled: vi.fn(async () => true),
  refreshPool: vi.fn(), loadAccounts: vi.fn(), addAccount: vi.fn(async () => true),
  resetAddition: vi.fn(), renameAccount: vi.fn(async () => true), removeAccount: vi.fn(async () => true),
  replaceAccountKey: vi.fn(async () => true),
})

describe('account mode selector', () => {
  afterEach(cleanup)

  it('shows single and smart routing modes and switches the global mode', () => {
    const a = actions()
    const state = accountsStateOf([
      { id: 'a', name: 'Primary', apiKeyEnv: 'ACCOUNT_A', enabled: true, configured: true },
      { id: 'b', name: 'Backup', apiKeyEnv: 'ACCOUNT_B', enabled: false, configured: true },
    ], { mode: 'single', activeRef: 'ACCOUNT_A' })
    const { container } = render(<AccountsCard state={state} actions={a} writable t={translator('en')} defaultOpen />)
    expect(screen.getByRole('group', { name: en.accountMode })).toBeTruthy()
    expect(screen.getByRole('button', { name: en.modeSingle }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: en.modeSmart }).getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('[data-account-row="ACCOUNT_A"]')?.getAttribute('data-active')).toBe('true')
    expect(screen.getByText(en.singleHint)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.modeSmart }))
    expect(a.setAccountMode).toHaveBeenCalledWith('smart')
  })

  it('selects an account globally in single mode', () => {
    const a = actions()
    const state = accountsStateOf([
      { id: 'a', name: 'Primary', apiKeyEnv: 'ACCOUNT_A', enabled: true, configured: true },
      { id: 'b', name: 'Backup', apiKeyEnv: 'ACCOUNT_B', enabled: true, configured: true },
    ], { mode: 'single', activeRef: 'ACCOUNT_A' })
    render(<AccountsCard state={state} actions={a} writable t={translator('en')} defaultOpen />)
    fireEvent.click(screen.getByRole('radio', { name: en.singleSelect.replace('{name}', 'Backup') }))
    expect(a.selectSingleAccount).toHaveBeenCalledWith('ACCOUNT_B')
  })
})
