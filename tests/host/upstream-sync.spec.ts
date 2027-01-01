import { describe, expect, it } from 'vitest'
import { assertBaseURL } from '../../src/host/config.ts'
import { removeRetiredSettings } from '../../src/host/migrations.ts'
import { diagnosticURL, redact } from '../../src/host/redaction.ts'
import { assertProxyURL, isValidAccountApiKey, parseAccountCommand } from '../../src/shared/contracts.ts'

describe('upstream compatibility guards', () => {
  it.each(['https://gateway.example/v1?', 'https://gateway.example/v1#', 'https://gateway.example/v1?#'])('rejects empty trailing URL delimiters in %s', address => {
    expect(() => assertBaseURL(address)).toThrow(/must not carry a query or fragment/)
  })

  it('rejects trailing delimiters in proxy URLs', () => {
    expect(() => assertProxyURL('http://proxy.example:8080/?')).toThrow(/without a path, query or fragment/)
    expect(() => assertProxyURL('http://proxy.example:8080/#')).toThrow(/without a path, query or fragment/)
  })

  it('rejects illegal account keys before a command reaches credential storage', () => {
    expect(isValidAccountApiKey('ok_live_fixture')).toBe(true)
    expect(isValidAccountApiKey('bad key with spaces')).toBe(false)
    expect(() => parseAccountCommand({ kind: 'add', id: 'a'.repeat(32), name: 'A', key: 'bad key' })).toThrow(/Invalid account credential/)
  })

  it('redacts bearer tokens with trailing punctuation and non-http diagnostic schemes', () => {
    expect(redact('Bearer abc:def.ghi.', { apiKey: 'unused' })).toBe('Bearer [REDACTED].')
    expect(diagnosticURL('wss://user:secret@gw.example/v1/ws?sig=tok123#frag')).toBe('wss://gw.example/v1/ws')
    expect(diagnosticURL('socks5h://user:pass@proxy.invalid:1080?x=1#frag')).toBe('socks5h://proxy.invalid:1080')
  })

  it('ignores non-record input and retires protocolOverrides', () => {
    expect(removeRetiredSettings(null as never)).toBeNull()
    expect(removeRetiredSettings({ protocolOverrides: { x: 1 }, keep: true } as never)).toEqual({ keep: true })
  })
})
