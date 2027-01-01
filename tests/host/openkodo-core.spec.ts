import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { ReasoningEffortId, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { OpenKodoAdapter } from '../../src/host/llm/adapter.ts'
import { PROVIDER_ID } from '../../src/shared/contracts.ts'
import { parseGoUsage, parseOpenKodoUsagePayload } from '../../src/shared/usage.ts'
import { readModelDirectory, readPublicDirectory } from '../../src/host/llm/directory.ts'
import { DEFAULT_CONFIG } from '../../src/host/config.ts'

const chats = [
  { id: 'deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash 1017', context_length: 1_000_000, max_output_tokens: 65_536, reasoning_efforts: ['none', 'low', 'high', 'max'], architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['stream', 'tools'] },
  { id: 'glm-5.3', name: 'GLM-5.3', context_length: 1_000_000, max_output_tokens: 131_072, reasoning_efforts: ['low', 'medium', 'high'], architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['stream', 'tools'] },
]
const publicChats = [
  { code: 'deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash 1017', kind: 'chat', is_active: true, coming_soon: false, context_window: 1_000_000, max_output: 65_536, provider: 'deepseek', capabilities: ['tools', 'reasoning', 'vision'], reasoning_efforts: ['none', 'low', 'high', 'max'], input_price_micros_per_mtok: 300000, output_price_micros_per_mtok: 1200000, cached_input_price_micros_per_mtok: 30000, cache_write_price_micros_per_mtok: 0, high_rate_threshold_tokens: 0, offpeak_input_price_micros_per_mtok: 150000, offpeak_output_price_micros_per_mtok: 600000, offpeak_cached_input_price_micros_per_mtok: 15000 },
  { code: 'glm-5.3', name: 'GLM-5.3', kind: 'chat', is_active: true, coming_soon: false, context_window: 1_000_000, max_output: 131_072, provider: 'glm', capabilities: ['tools', 'reasoning'], input_price_micros_per_mtok: 1400000, output_price_micros_per_mtok: 4400000, cached_input_price_micros_per_mtok: 260000, cache_write_price_micros_per_mtok: 0 },
]

async function gateway(handler?: (req: IncomingMessage, res: ServerResponse, body: unknown) => boolean) {
  const requests: { url: string; auth?: string; body?: unknown }[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')
    const body = raw ? JSON.parse(raw) : undefined
    requests.push({ url: req.url ?? '', auth: req.headers.authorization, ...(body === undefined ? {} : { body }) })
    if (handler?.(req, res, body)) return
    if (req.url === '/api/public/models') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ models: publicChats })); return }
    if (req.url === '/v1/models') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ object: 'list', data: chats })); return }
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const event of [
        { id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash-1017', choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello' }, finish_reason: null }] },
        { id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash-1017', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
        { id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash-1017', choices: [], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } },
      ]) res.write('data: ' + JSON.stringify(event) + '\n\n')
      res.end('data: [DONE]\n\n'); return
    }
    res.writeHead(404); res.end('not found')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no address')
  return { url: `http://127.0.0.1:${address.port}/v1`, requests, close: () => new Promise<void>(resolve => server.close(() => resolve())) }
}

function request(model: string, extra: Partial<GenerateOptions> = {}): GenerateOptions {
  return { provider: PROVIDER_ID, model, messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'plugin', plugin: 'test' } })], ...extra }
}
async function drain(stream: AsyncIterable<StreamChunk>) { const out: StreamChunk[] = []; for await (const c of stream) out.push(c); return out }
const closers: (() => Promise<void>)[] = []
afterEach(async () => { while (closers.length) await closers.pop()!() })

describe('OpenKodo core contracts', () => {
  it('parses live windows without treating credits as cash and omits a missing plan', () => {
    const normalized = parseOpenKodoUsagePayload({ api_version: 1, plan: 'Go', plan_used_pct: 26.6, window_5h_used_pct: 16.8, window_7d_used_pct: 37.8, resets_5h_at: '2026-12-18T16:00:00Z', resets_7d_at: '2026-12-21T10:00:00Z', period_end: '2026-12-30T10:00:00Z', credits_remaining_micros: 73300000, credits_included_micros: 120000000 })
    const u = parseGoUsage(JSON.parse(JSON.stringify(normalized)))
    expect(u).toEqual(normalized)
    expect(u.planLabel).toBe('Go'); expect(u.rolling).toMatchObject({ status: 'ok', percent: 16.8 }); expect(u.monthly.percent).toBe(26.6)
    const w = parseOpenKodoUsagePayload({ api_version: 1, plan: 'No plan', credits_remaining_micros: 0, credits_included_micros: 0, credits_per_5h_micros: 0, cost_5h_micros: 0, credits_per_week_micros: 0, cost_7d_micros: 0 })
    expect(parseGoUsage(JSON.parse(JSON.stringify(w)))).toEqual(w)
    expect(() => parseGoUsage({ plan: 'Pro' })).toThrow(/window/)
    expect(w.rolling.status).toBe('unavailable'); expect(w.weekly.status).toBe('unavailable'); expect(w.monthly.status).toBe('unavailable')
  })
  it('orders public and descriptor metadata and filters media', () => {
    const d = readModelDirectory({ data: [...chats, { id: 'kling-3.0', context_length: 1_000_000, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['stream'] }] }, { models: [...publicChats, { code: 'kling-3.0', kind: 'video' }] })
    expect([...d.models.keys()]).toEqual(['deepseek-v4.1-flash-1017', 'glm-5.3'])
    const ds = d.models.get('deepseek-v4.1-flash-1017')!
    expect(ds).toMatchObject({ efforts: ['none', 'low', 'high', 'max'], input: ['text', 'image'], price: { input: 0.3, output: 1.2, cacheRead: 0.03 } })
    expect(ds.pricingMultipliers).toHaveLength(1)
    expect(readPublicDirectory({ models: publicChats }).models.has('glm-5.3')).toBe(true)
  })

  it('derives legacy percentages with truncation and keeps missing resets unknown', () => {
    const normalized = parseOpenKodoUsagePayload({ api_version: 1, plan: 'Pro', credits_remaining_micros: 999_500_000, credits_included_micros: 1_000_000_000,
      credits_per_5h_micros: 100_000_000, cost_5h_micros: 1, credits_per_week_micros: 200_000_000, cost_7d_micros: 50_000_000,
      oldest_5h: '2026-12-18T10:00:00Z', requests_5h: 12, requests_limit_5h: 100, model_window: { model: 'deepseek-v4.1-flash-1017', used: 12, limit: 100 } })
    const u = parseGoUsage(JSON.parse(JSON.stringify(normalized)))
    expect(u.monthly.percent).toBe(0.05)
    expect(u.rolling.percent).toBe(0)
    expect(u.rolling.resetsAt).toBe('2026-12-18T15:00:00.000Z')
    expect(u.weekly).toMatchObject({ status: 'ok', percent: 25, resetsAt: '' })
    expect(u.requestWindow).toEqual({ model: 'deepseek-v4.1-flash-1017', used: 12, limit: 100, percent: 12 })
    expect(u).not.toHaveProperty('credits')
  })
  it('filters media structurally when the optional public catalog is unavailable', () => {
    const body = { data: [
      ...chats,
      { id: 'kling-3.0', context_length: 1_000_000, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['stream'] },
      { id: 'qwen-image-3.0', context_length: 1_000_000, max_output_tokens: 1000, architecture: { input_modalities: ['text'], output_modalities: ['image'] }, supported_parameters: ['stream', 'tools'] },
    ] }
    expect([...readModelDirectory(body).models.keys()]).toEqual(['deepseek-v4.1-flash-1017', 'glm-5.3'])
    expect(() => readModelDirectory({ nope: true })).toThrow(/data/)
  })
  it('streams through Chat Completions and sends models requests with the account key only', async () => {
    const gw = await gateway(); closers.push(gw.close)
    const config = { ...DEFAULT_CONFIG, baseURL: gw.url, refreshMinutes: 60 }
    const adapter = new OpenKodoAdapter({ config: () => config, resolveApiKey: async () => 'ok_live_test' })
    const listed = await adapter.listModels(PROVIDER_ID)
    expect(listed.map(m => m.id)).toEqual(['deepseek-v4.1-flash-1017', 'glm-5.3'])
    const chunks = await drain(adapter.stream(request('deepseek-v4.1-flash-1017', { reasoningEffort: 'none' as never, sessionId: 'test-session' as never })))
    expect(chunks.some(c => c.type === 'text-delta' && c.text === 'Hello')).toBe(true)
    expect(chunks.find(c => c.type === 'finish')).toMatchObject({ reason: { kind: 'stop' } })
    expect(chunks.find(c => c.type === 'usage')).toMatchObject({ usage: { inputTokens: 12, outputTokens: 3, totalTokens: 15 } })
    const pub = gw.requests.find(r => r.url === '/api/public/models')!; expect(pub.auth).toBeUndefined()
    const models = gw.requests.find(r => r.url === '/v1/models')!; expect(models.auth).toBe('Bearer ok_live_test')
    const chatReq = gw.requests.find(r => r.url === '/v1/chat/completions')!; expect(chatReq.auth).toBe('Bearer ok_live_test')
    expect(chatReq.body).toMatchObject({ model: 'deepseek-v4.1-flash-1017', stream: true, stream_options: { include_usage: true }, thinking: { type: 'disabled' } })
    await adapter.dispose()
  })
  it('normalizes reasoning, streamed tool arguments and effort/body choices', async () => {
    const gw = await gateway((req, res) => {
      if (req.url !== '/v1/chat/completions') return false
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const frames = [
        { choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: 'Thinking' }, finish_reason: null }] },
        { choices: [{ index: 0, delta: { content: 'Checking' }, finish_reason: null }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{\"city\":' } }] }, finish_reason: null }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '\"Paris\"}' } }] }, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
        { choices: [], usage: { prompt_tokens: 20, completion_tokens: 9, total_tokens: 29, prompt_tokens_details: { cached_tokens: 4 } } },
      ]
      for (const frame of frames) res.write('data: ' + JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash-1017', ...frame }) + '\n\n')
      res.end('data: [DONE]\n\n'); return true
    }); closers.push(gw.close)
    const config = { ...DEFAULT_CONFIG, baseURL: gw.url, refreshMinutes: 60 }
    const adapter = new OpenKodoAdapter({ config: () => config, resolveApiKey: async () => 'ok_live_test' })
    const chunks = await drain(adapter.stream(request('deepseek-v4.1-flash-1017', {
      reasoningEffort: 'low' as never,
      tools: [{ name: 'lookup', description: 'Lookup city', parameters: { type: 'object', properties: { city: { type: 'string' } } } }],
    })))
    expect(chunks.some(c => c.type === 'reasoning-delta' && c.text === 'Thinking')).toBe(true)
    expect(chunks.some(c => c.type === 'tool-call-delta' && c.argumentsDelta.includes('Paris'))).toBe(true)
    expect(chunks.some(c => c.type === 'block-end' && c.block.type === 'tool-call' && c.block.name === 'lookup' && JSON.parse(c.block.arguments).city === 'Paris')).toBe(true)
    expect(chunks.find(c => c.type === 'finish')).toMatchObject({ reason: { kind: 'tool-calls' } })
    expect(chunks.find(c => c.type === 'usage')).toMatchObject({ usage: { inputTokens: 16, cacheReadTokens: 4, outputTokens: 9, totalTokens: 29 } })
    const body = gw.requests.find(r => r.url === '/v1/chat/completions')!.body as Record<string, unknown>
    expect(body).toMatchObject({ reasoning_effort: 'low', max_tokens: 65536 })
    expect(Array.isArray(body.tools)).toBe(true)
    await adapter.dispose()
  })

  it.each([
    [401, 'invalid_api_key', 'INVALID_CREDENTIAL'],
    [402, 'insufficient_credits', 'QUOTA'],
    [403, 'model_not_in_plan', 'PERMISSION_DENIED'],
    [404, 'model_not_found', 'UNKNOWN_MODEL'],
    [429, 'five_hour_credit_limit', 'RATE_LIMIT'],
    [502, 'upstream_error', 'AI_ERROR'],
    [503, 'service_unavailable', 'SERVER'],
  ] as [number, string, string][])('maps HTTP %i %s without replaying after dispatch', async (status, code, expected) => {
    const gw = await gateway((req, res) => {
      if (req.url !== '/v1/chat/completions') return false
      res.writeHead(status, { 'content-type': 'application/json', ...(status === 429 ? { 'retry-after': '7' } : {}) })
      res.end(JSON.stringify({ error: { message: 'OpenKodo failure', type: code, code } }))
      return true
    }); closers.push(gw.close)
    const config = { ...DEFAULT_CONFIG, baseURL: gw.url, refreshMinutes: 60 }
    const adapter = new OpenKodoAdapter({ config: () => config, resolveApiKey: async () => 'ok_live_test' })
    const chunks = await drain(adapter.stream(request('deepseek-v4.1-flash-1017')))
    const finish = chunks.find(c => c.type === 'finish') as Extract<StreamChunk, { type: 'finish' }>
    expect(finish.reason.kind).toBe('error')
    if (finish.reason.kind === 'error') expect(finish.reason.failure.code).toBe(expected)
    expect(gw.requests.filter(r => r.url === '/v1/chat/completions')).toHaveLength(1)
    await adapter.dispose()
  })

  it('fails over to another explicit account before output and sticks to the session route', async () => {
    const gw = await gateway((req, res, body) => {
      if (req.url !== '/v1/chat/completions') return false
      if (req.headers.authorization === 'Bearer ok_live_first') {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '7' })
        res.end(JSON.stringify({ error: { code: 'five_hour_credit_limit', message: 'window is full' } })); return true
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const frame = { id: 'c2', object: 'chat.completion.chunk', created: 1, model: 'glm-5.3', choices: [{ index: 0, delta: { role: 'assistant', content: 'second' }, finish_reason: null }] }
      res.write('data: ' + JSON.stringify(frame) + '\n\n')
      res.write('data: ' + JSON.stringify({ ...frame, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n')
      res.write('data: ' + JSON.stringify({ ...frame, choices: [], usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 } }) + '\n\ndata: [DONE]\n\n')
      res.end(); return true
    }); closers.push(gw.close)
    const config = { ...DEFAULT_CONFIG, baseURL: gw.url, refreshMinutes: 60, accounts: [
      { id: 'first', name: 'First', apiKeyEnv: 'KODO_TEST_FIRST', enabled: true },
      { id: 'second', name: 'Second', apiKeyEnv: 'KODO_TEST_SECOND', enabled: true },
    ] }
    const adapter = new OpenKodoAdapter({ config: () => config, resolveApiKey: async cfg => cfg.apiKeyEnv === 'KODO_TEST_FIRST' ? 'ok_live_first' : 'ok_live_second' })
    const chunks = await drain(adapter.stream(request('glm-5.3', { sessionId: 'sticky-session' as never })))
    expect(chunks.some(c => c.type === 'text-delta' && c.text === 'second')).toBe(true)
    const chats = gw.requests.filter(r => r.url === '/v1/chat/completions')
    expect(chats.map(r => r.auth)).toEqual(['Bearer ok_live_first', 'Bearer ok_live_second'])
    const next = await drain(adapter.stream(request('glm-5.3', { sessionId: 'sticky-session' as never })))
    expect(next.find(c => c.type === 'finish')).toMatchObject({ reason: { kind: 'stop' } })
    expect(gw.requests.filter(r => r.url === '/v1/chat/completions').at(-1)?.auth).toBe('Bearer ok_live_second')
    await adapter.dispose()
  })
  it('never dispatches a second account after partial output', async () => {
    const gw = await gateway((req, res) => {
      if (req.url !== '/v1/chat/completions') return false
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: ' + JSON.stringify({ id: 'c3', object: 'chat.completion.chunk', created: 1, model: 'glm-5.3', choices: [{ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }] }) + '\n\n')
      setTimeout(() => res.destroy(new Error('upstream dropped after output')), 30); return true
    }); closers.push(gw.close)
    const config = { ...DEFAULT_CONFIG, baseURL: gw.url, refreshMinutes: 60, accounts: [
      { id: 'first', name: 'First', apiKeyEnv: 'KODO_TEST_FIRST', enabled: true },
      { id: 'second', name: 'Second', apiKeyEnv: 'KODO_TEST_SECOND', enabled: true },
    ] }
    const adapter = new OpenKodoAdapter({ config: () => config, resolveApiKey: async cfg => cfg.apiKeyEnv === 'KODO_TEST_FIRST' ? 'ok_live_first' : 'ok_live_second' })
    const chunks = await drain(adapter.stream(request('glm-5.3', { sessionId: 'partial-session' as never })))
    expect(chunks.some(c => c.type === 'text-delta' && c.text === 'partial')).toBe(true)
    expect(gw.requests.filter(r => r.url === '/v1/chat/completions').map(r => r.auth)).toEqual(['Bearer ok_live_first'])
    await adapter.dispose()
  })

  it('applies per-model default reasoning effort and effective context window', async () => {
    const gw = await gateway()
    closers.push(gw.close)
    let config = {
      ...DEFAULT_CONFIG, baseURL: gw.url, refreshMinutes: 60,
      modelDefaultEffort: { 'deepseek-v4.1-flash-1017': 'high' },
      modelContextWindows: { 'deepseek-v4.1-flash-1017': 200_000 },
    }
    const adapter = new OpenKodoAdapter({ config: () => config, resolveApiKey: async () => 'ok_live_test' })

    const resolved = await adapter.resolveModel(PROVIDER_ID, 'deepseek-v4.1-flash-1017')
    expect(resolved.context?.contextWindow).toBe(200_000)
    expect(resolved.reasoning?.defaultEffort).toBe(ReasoningEffortId('high'))

    const prepared = await adapter.prepareCall(PROVIDER_ID, 'deepseek-v4.1-flash-1017')
    expect(prepared.model.context?.contextWindow).toBe(200_000)
    expect(prepared.model.reasoning?.defaultEffort).toBe(ReasoningEffortId('high'))

    await drain(adapter.stream(request('deepseek-v4.1-flash-1017')))
    const body = gw.requests.find(r => r.url === '/v1/chat/completions')!.body as Record<string, unknown>
    expect(body).toMatchObject({ reasoning_effort: 'high', max_tokens: 65_536 })

    config = { ...config, modelContextWindows: { 'deepseek-v4.1-flash-1017': 5_000_000 } }
    expect((await adapter.resolveModel(PROVIDER_ID, 'deepseek-v4.1-flash-1017')).context?.contextWindow).toBe(1_000_000)
    await adapter.dispose()
  })

})
