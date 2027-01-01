import { afterEach, describe, expect, it } from 'vitest'
import { createGoAccountRouter } from '../../src/host/accounts/index.ts'
import { OpenKodoAdapter } from '../../src/host/llm/adapter.ts'
import { accountModeOf, defaultGoRetryPolicy, enabledAccounts, parseAccountCommand, parseSessionAccount, previewRefOf } from '../../src/shared/contracts.ts'
import { accountHarness, drain, requestOf } from '../support/host.ts'
import { closeMockGateways, listingBody, mockGateway, textEvents } from '../support/gateway.ts'

const accounts = ['A', 'B', 'C'].map(id => ({ id, name: id, apiKeyEnv: 'KEY_' + id, enabled: id !== 'B' }))
const single = { kind: 'set-account-mode', mode: 'single' } as const
const smart = { kind: 'set-account-mode', mode: 'smart' } as const
const choose = (id: string) => ({ kind: 'select-single-account' as const, ref: 'KEY_' + id })
const chat = (id: string) => requestOf({ sessionId: id as never })
afterEach(closeMockGateways)

async function fixture() {
  const descriptor = {
    id: requestOf().model, name: 'DeepSeek V4.1 Flash',
    context_length: 1_000_000, max_output_tokens: 65_536,
    reasoning_efforts: ['none', 'low', 'high', 'max'],
    architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    supported_parameters: ['stream', 'tools'],
  }
  const gateway = await mockGateway({ status: 200, body: { object: 'list', data: [descriptor] } })
  const host = accountHarness({
    accounts, baseURL: gateway.url, accountMode: 'single', singleAccountId: 'B',
    retryPolicy: { ...defaultGoRetryPolicy(), maxRetries: 0 },
  })
  const adapter = new OpenKodoAdapter({
    config: host.value, accountRouter: createGoAccountRouter(host.manager), resolveApiKey: async cfg => cfg.apiKeyEnv,
  })
  const sent = () => gateway.headers.flatMap((header, index) =>
    gateway.paths[index]?.endsWith('/chat/completions') && header.authorization ? [header.authorization] : [])
  return { ...host, adapter, gateway, sent }
}

describe('account modes', () => {
  it('selects only the first new account and keeps existing profiles in smart mode', async () => {
    const host = accountHarness()
    expect(accountModeOf(host.value())).toBe('single')
    for (const id of ['a', 'b']) {
      expect(await host.manager.execute({ kind: 'add', name: id, key: 'test-' + id, id: id.repeat(32) })).toBe('applied')
    }
    expect(host.value()).toMatchObject({ accountMode: 'single', singleAccountId: 'a'.repeat(32) })
    expect(enabledAccounts(host.value()).map(row => row.name)).toEqual(['a'])
    expect(accountModeOf({ accounts })).toBe('smart')
    expect(() => parseAccountCommand({ ...single, mode: 'invalid' })).toThrow()
    expect(() => parseAccountCommand({ ...choose('A'), mode: 'smart' })).toThrow()
  })

  it('preserves smart membership and session choices and pauses after the global account is removed', async () => {
    const { manager, value } = accountHarness({ accounts })
    manager.selectSession('chat', 'KEY_C')
    expect(await manager.execute(single)).toBe('applied')
    expect(await manager.execute(choose('B'))).toBe('applied')
    expect(manager.sessionAccount('chat').ref).toBe('KEY_B')
    expect(manager.sessionAccount('other').ref).toBe('KEY_B')
    expect(() => manager.selectSession('chat', 'KEY_A')).toThrow()
    expect(await manager.execute(smart)).toBe('applied')
    expect(enabledAccounts(value()).map(row => row.id)).toEqual(['A', 'C'])
    expect(manager.sessionAccount('chat').ref).toBe('KEY_C')
    expect(await manager.execute(choose('A'))).toBe('rejected')
    expect(await manager.execute(single)).toBe('applied')
    expect(previewRefOf(value())).toBe('KEY_B')
    expect(await manager.execute({ kind: 'remove', ref: 'KEY_B' })).toBe('applied')
    expect(enabledAccounts(value())).toEqual([])
    expect(parseSessionAccount(manager.sessionAccount('chat'))).toEqual({ ref: '', paused: true })
    expect(manager.health.candidates(value(), value().baseURL)).toEqual([])
    expect(await manager.execute(choose('C'))).toBe('applied')
    expect(manager.sessionAccount('chat').ref).toBe('KEY_C')
  })

  it.each([
    [429, 'RateLimitError', 'RATE_LIMIT'],
    [403, 'BudgetLimitError', 'QUOTA'],
    [401, 'AuthError', 'INVALID_CREDENTIAL'],
  ] as const)('does not send another key on %s %s', async (status, type) => {
    const { manager, adapter, gateway, sent } = await fixture()
    try {
      gateway.pushCompletions({ status, body: JSON.stringify({ error: { type, message: 'denied' } }) })
      const first = (await drain(adapter.stream(chat('chat')))).at(-1)
      expect(first).toMatchObject({ type: 'finish', reason: { kind: 'error' } })
      expect(sent()).toEqual(['Bearer KEY_B'])
      expect(manager.sessionAccount('chat')).toMatchObject({ ref: 'KEY_B' })
      expect(manager.sessionAccount('chat').notice).toBeUndefined()
      gateway.pushCompletions({ events: textEvents })
      await drain(adapter.stream(requestOf()))
      expect(sent().every(value => value === 'Bearer KEY_B')).toBe(true)
      await manager.execute(choose('A'))
      gateway.pushCompletions({ events: textEvents })
      await drain(adapter.stream(chat('chat')))
      expect(sent().at(-1)).toBe('Bearer KEY_A')
    } finally { await adapter.dispose() }
  })

  it('uses the live choice for prepared, auxiliary, child, and sessionless calls without interrupting an active response', async () => {
    const { manager, adapter, gateway, sent } = await fixture()
    try {
      const prepared = await adapter.prepareCall(requestOf().provider, requestOf().model)
      gateway.pushCompletions({ events: textEvents, delayMs: 15 })
      const stream = prepared.stream(chat('main'))[Symbol.asyncIterator]()
      await stream.next()
      await manager.execute(choose('C'))
      const rest = await drain({ [Symbol.asyncIterator]: () => stream })
      expect(rest.at(-1)).toMatchObject({ reason: { kind: 'stop' } })
      for (const req of [requestOf(), chat('child'), { ...chat('main'), purpose: 'title' } as never]) {
        gateway.pushCompletions({ events: textEvents })
        await drain(prepared.stream(req))
      }
      expect(sent()).toEqual(['Bearer KEY_B', 'Bearer KEY_C', 'Bearer KEY_C', 'Bearer KEY_C'])
      await manager.execute({ kind: 'remove', ref: 'KEY_C' })
      await expect(drain(prepared.stream(chat('main')))).rejects.toMatchObject({ code: 'MISSING_CREDENTIAL' })
      expect(sent()).toHaveLength(4)
      await manager.execute(smart)
      gateway.pushCompletions({ events: textEvents })
      await drain(prepared.stream(chat('main')))
      expect(sent().at(-1)).toBe('Bearer KEY_A')
    } finally { await adapter.dispose() }
  })
})
