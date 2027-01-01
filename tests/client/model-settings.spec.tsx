import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ModelsSettings } from '../../src/client/settings/Models.tsx'
import { en } from '../../src/client/i18n/index.ts'
import { sectionStateOf, translator } from '../support/client.ts'
import type { GoModel } from '../../src/shared/contracts.ts'

afterEach(cleanup)

const model: GoModel = {
  id: 'model-a', name: 'Model A', contextWindow: 1_000_000, maxTokens: 100_000, efforts: ['low', 'high'],
}

describe('ModelsSettings model preferences UI', () => {
  it('renders filtered model preferences, default effort, and the custom budget editor', () => {
    const state = sectionStateOf({
      models: { status: 'ready', count: 1, preview: ['Model A'], entries: [model] },
      modelDefaultEffort: { 'model-a': 'high' },
      modelContextWindows: { 'model-a': 200_000 },
    })
    const setModelContextWindow = vi.fn(async () => true)
    render(<ModelsSettings
      state={state}
      t={translator('en')}
      locale='en-US'
      disabled={false}
      setAutoEnableNewModels={() => {}}
      setModelEnabled={async () => true}
      setModelDefaultEffort={async () => true}
      setModelContextWindow={setModelContextWindow}
      loadModels={() => {}}
    />)
    expect(screen.getAllByText('Model A').length).toBeGreaterThan(0)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^All/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.modelsFilterSortLabel }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Customized 1' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.modelsFilterSortLabel }))
    const effort = screen.getByLabelText<HTMLSelectElement>(en.modelDefaultEffortLabel)
    expect(effort.value).toBe('high')
    fireEvent.click(screen.getByRole('tab', { name: en.modelTabBudgetLabel }))
    expect(screen.getByLabelText<HTMLInputElement>(en.modelBudgetContextLabel).value).toBe('200')
    expect(screen.getByRole('button', { name: en.modelPreferences })).toBeTruthy()
  })
})
