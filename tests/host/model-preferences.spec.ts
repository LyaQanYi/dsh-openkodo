import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, PlainConfig, validateGoConfig } from '../../src/host/config.ts'
import { removeRetiredSettings } from '../../src/host/migrations.ts'

describe('per-model preference configuration', () => {
  it('defaults to empty maps and accepts only positive integer context windows', () => {
    expect(DEFAULT_CONFIG.modelContextWindows).toEqual({})
    expect(DEFAULT_CONFIG.modelDefaultEffort).toEqual({})
    expect(PlainConfig({}).modelContextWindows).toEqual({})
    expect(PlainConfig({ modelContextWindows: { model: 200_000 } }).modelContextWindows).toEqual({ model: 200_000 })
    expect(() => PlainConfig({ modelContextWindows: { model: 0 } })).toThrow()
    expect(() => PlainConfig({ modelContextWindows: { model: 1.5 } })).toThrow()
    expect(() => validateGoConfig({ ...DEFAULT_CONFIG, modelContextWindows: { '': 200_000 } })).toThrow(/modelContextWindows/)
  })

  it('keeps preferences while cleaning retired settings', () => {
    expect(removeRetiredSettings({
      modelLimits: { model: { contextWindow: 1 } },
      modelCompactionManaged: { model: { headroomTokens: 40_000 } },
      modelContextWindows: { model: 200_000 },
      modelDefaultEffort: { model: 'high' },
    })).toEqual({
      modelContextWindows: { model: 200_000 },
      modelDefaultEffort: { model: 'high' },
    })
  })

  it('accepts valid default efforts and rejects malformed keys or values', () => {
    expect(PlainConfig({ modelDefaultEffort: { model: 'high' } }).modelDefaultEffort).toEqual({ model: 'high' })
    expect(() => validateGoConfig({ ...DEFAULT_CONFIG, modelDefaultEffort: { model: 'high' } })).not.toThrow()
    expect(() => validateGoConfig({ ...DEFAULT_CONFIG, modelDefaultEffort: { '': 'high' } })).toThrow(/modelDefaultEffort/)
    expect(() => validateGoConfig({ ...DEFAULT_CONFIG, modelDefaultEffort: { ['a'.repeat(513)]: 'high' } })).toThrow(/modelDefaultEffort/)
    expect(() => validateGoConfig({ ...DEFAULT_CONFIG, modelDefaultEffort: { model: 'x'.repeat(65) } })).toThrow(/modelDefaultEffort/)
    expect(() => validateGoConfig({ ...DEFAULT_CONFIG, modelDefaultEffort: { model: 'high\n' } })).toThrow(/modelDefaultEffort/)
  })
})
