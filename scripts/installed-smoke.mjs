import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'

const consumer = resolve(process.argv[2] ?? '.')
const require = createRequire(resolve(consumer, 'package.json'))
const entry = require.resolve('dsh-openkodo')
const fromPlugin = createRequire(entry)
const load = id => import(pathToFileURL(fromPlugin.resolve(id)).href)
const { Context } = await load('@deepseek-ai/cordis')
const { default: Loader } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis-plugin-loader')).href)
const { createUserMessage } = await load('@deepseek-ai/dsh-llm')
const requests = []
const server = createServer((request, response) => {
  let body = ''
  request.on('data', chunk => { body += chunk })
  request.on('end', () => {
    requests.push({ path: request.url, headers: request.headers, body: body ? JSON.parse(body) : undefined })
    if (request.url === '/api/public/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ models: [{ code: 'deepseek-v4.1-flash-1017', name: 'Fixture chat', kind: 'chat', is_active: true, coming_soon: false, context_window: 1000000, max_output: 65536 }] }))
    } else if (request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ data: [{ id: 'deepseek-v4.1-flash-1017', object: 'model', name: 'Fixture chat',
        context_length: 1000000, max_output_tokens: 65536, reasoning_efforts: ['none', 'low', 'high'],
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['stream', 'tools'],
      }] }))
    } else {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const event of [
        { choices: [{ delta: { role: 'assistant', content: 'standalone-ok' }, index: 0, finish_reason: null }] },
        { choices: [{ delta: {}, index: 0, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
      ]) response.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash-1017', ...event })}\n\n`)
      response.end('data: [DONE]\n\n')
    }
  })
})
const ctx = new Context()
const use = ('use' in ctx ? ctx.use : ctx.plugin).bind(ctx)
const previous = { key: process.env.OPENKODO_INSTALL_TEST_KEY, home: process.env.DSH_HOME, fetch: globalThis.fetch }
const smokeHome = await mkdtemp(join(tmpdir(), 'dsh-go-installed-'))
process.env.DSH_HOME = smokeHome
process.env.OPENKODO_INSTALL_TEST_KEY = 'fixture-key'
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname !== '127.0.0.1') throw new Error(`Unexpected smoke request: ${url.origin}`)
  return previous.fetch(input, init)
}
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  ctx.baseUrl = pathToFileURL(resolve(consumer, 'package.json')).href
  await use(Loader)
  await ctx.loader.create({ name: '@deepseek-ai/dsh-llm' })
  const accounts = [{ id: 'smoke', name: 'Smoke', apiKeyEnv: 'OPENKODO_INSTALL_TEST_KEY' }]
  const adapterId = await ctx.loader.create({
    name: 'dsh-openkodo',
    config: { accounts, baseURL: `http://127.0.0.1:${server.address().port}/v1`, streamIdleTimeoutMs: 5000 },
  })
  await ctx.loader.await()
  const adapterEntry = ctx.loader.resolve(adapterId)
  assert.ok(adapterEntry.fiber, 'the installed adapter must mount')
  assert.deepEqual(ctx.llm.listProviders().map(provider => provider.id).sort(), ['dsh-openkodo'])
  const models = await ctx.llm.listModels('dsh-openkodo')
  assert.ok(models.some(model => model.id === 'deepseek-v4.1-flash-1017'))
  for (const sessionId of ['standalone-session-a', 'standalone-session-a', 'standalone-session-b']) {
    const chunks = []
    for await (const chunk of ctx.llm.stream({ provider: 'dsh-openkodo', model: 'deepseek-v4.1-flash-1017', messages: [createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'plugin', plugin: 'installed-smoke' } })], sessionId })) chunks.push(chunk)
    assert.equal(chunks.at(-1)?.reason?.kind, 'stop', JSON.stringify(chunks))
    assert.ok(chunks.some(chunk => chunk.type === 'text-delta' && chunk.text === 'standalone-ok'), JSON.stringify(chunks))
  }
  const completions = requests.filter(request => request.path === '/v1/chat/completions')
  assert.deepEqual(completions.map(request => request.headers['x-openkodo-session']), ['standalone-session-a', 'standalone-session-a', 'standalone-session-b'])
  assert.ok(completions.every(request => request.headers['user-agent'].startsWith('deepseek-harness/')))
  assert.ok(completions.every(request => request.headers.authorization === 'Bearer fixture-key'))
  await adapterEntry.fiber.dispose()
  assert.deepEqual(ctx.llm.listProviders(), [])
  console.log('PASS: installed package resolution, OpenKodo catalog and route, streamed text, session headers, attribution, authorization, unload')
} finally {
  await ctx.fiber.dispose()
  globalThis.fetch = previous.fetch
  if (previous.key === undefined) delete process.env.OPENKODO_INSTALL_TEST_KEY
  else process.env.OPENKODO_INSTALL_TEST_KEY = previous.key
  if (previous.home === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous.home
  await rm(smokeHome, { recursive: true, force: true })
  server.closeAllConnections()
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
}
