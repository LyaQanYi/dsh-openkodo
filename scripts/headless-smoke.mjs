import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { resolve, join } from 'node:path'
import { writeFile, rm, mkdtemp, mkdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'

const consumer = process.argv[2]
if (consumer === undefined || consumer.trim() === '') {
  console.error('Usage: node scripts/headless-smoke.mjs <consumer>')
  console.error('  <consumer> is the directory of an installed consumer that contains the official DSH CLI (node_modules/.bin/dsh) and dsh-openkodo.')
  process.exit(2)
}
const root = resolve(consumer)
const scratch = await mkdtemp(join(tmpdir(), 'dsh-go-headless-'))
const patch = join(scratch, 'smoke.patch.yml')
const requests = []
const server = createServer((request, response) => {
  request.resume()
  request.on('end', () => {
    if (request.url === '/api/public/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ models: [{ code: 'deepseek-v4.1-flash-1017', name: 'Fixture chat', kind: 'chat', is_active: true, coming_soon: false, context_window: 1000000, max_output: 65536 }] }))
      return
    }
    if (request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ data: [{ id: 'deepseek-v4.1-flash-1017', object: 'model', name: 'Fixture chat',
        context_length: 1000000, max_output_tokens: 65536, reasoning_efforts: ['none', 'low', 'high'],
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['stream', 'tools'] }] }))
      return
    }
    requests.push(request.headers)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const event of [
      { choices: [{ delta: { role: 'assistant', content: 'standalone-ok' }, index: 0, finish_reason: null }] },
      { choices: [{ delta: {}, index: 0, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
    ]) response.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4.1-flash-1017', ...event })}\n\n`)
    response.end('data: [DONE]\n\n')
  })
})
let child
try {
  await mkdir(join(scratch, 'home'))
  await symlink(resolve(root, 'node_modules'), join(scratch, 'home', 'node_modules'), 'junction')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  await writeFile(patch, `- insert:\n    - id: openkodo-smoke\n      name: dsh-openkodo\n      config:\n        accounts:\n          - id: smoke\n            name: Smoke\n            apiKeyEnv: OPENKODO_INSTALL_TEST_KEY\n        baseURL: http://127.0.0.1:${server.address().port}/v1\n- id: agent-default-model\n  config:\n    provider: dsh-openkodo\n    model: deepseek-v4.1-flash-1017\n- id: session-title-llm\n  disabled: true\n`)
  child = spawn(resolve(root, 'node_modules/.bin/dsh'), ['--profile', 'headless', '--patch', patch, 'Say standalone-ok'], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DSH_HOME: join(scratch, 'home'), OPENKODO_INSTALL_TEST_KEY: 'fixture-key' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = '', stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const timeout = setTimeout(() => child.kill('SIGKILL'), 60000)
  try {
    const [code] = await once(child, 'exit')
    assert.equal(code, 0, stderr)
    assert.match(stdout, /standalone-ok/)
    assert.ok(requests.length > 0)
    assert.ok(requests.every(headers => headers['x-openkodo-session']?.length > 0))
    console.log('PASS: official dsh headless profile completes a task through the installed OpenKodo plugin')
  } finally { clearTimeout(timeout) }
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await once(child, 'exit')
  }
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await rm(scratch, { recursive: true, force: true })
}
