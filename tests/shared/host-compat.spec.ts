import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { satisfies } from 'semver'

const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string
  engines: { node: string, dsh: string }
  peerDependencies: Record<string, string>
  devDependencies: Record<string, string>
}
const clientIndex = readFileSync(new URL('../../src/client/index.ts', import.meta.url), 'utf8')
const buildInfo = readFileSync(new URL('../../src/client/build-info.ts', import.meta.url), 'utf8')

const accepts = (version: string, range: string) => satisfies(version, range, { includePrerelease: true })
const acceptsPeer = (version: string, range: string) => satisfies(version, range)

describe('DSH 0.3 and 0.4 dual support', () => {
  it('declares an engines.dsh range that covers the 0.3 line and the 0.4 line', () => {
    const { dsh } = manifest.engines
    for (const version of ['0.3.0-rc.1', '0.3.0-rc.4', '0.3.0', '0.3.9', '0.4.0-alpha.1', '0.4.0-alpha.3', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.1', '0.4.1', '0.4.9']) {
      expect(accepts(version, dsh), `${version} should be supported`).toBe(true)
    }
    // 0.2.x predates the plugin's own compatibility baseline, and 0.5 is a new line.
    for (const version of ['0.2.3-alpha.3', '0.5.0-alpha.1', '0.5.0']) {
      expect(accepts(version, dsh), `${version} should be refused`).toBe(false)
    }
  })

  it('covers every supported DSH line in every @deepseek-ai/dsh-* peer under npm prerelease rules', () => {
    const dshPeers = Object.entries(manifest.peerDependencies).filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))
    expect(dshPeers.length).toBeGreaterThan(20)
    for (const [name, range] of dshPeers) {
      for (const version of ['0.3.0-rc.1', '0.3.0-rc.4', '0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1']) {
        expect(acceptsPeer(version, range), `${name}@${version}`).toBe(true)
      }
      for (const version of ['0.2.3-alpha.3', '0.4.0-alpha.0', '0.5.0-alpha.1', '0.5.0']) {
        expect(acceptsPeer(version, range), `${name}@${version}`).toBe(false)
      }
      expect(range, name).toBe(manifest.engines.dsh + ' || ~0.4.1-alpha.1')
    }
  })

  it('keeps the Cordis and Schemastery peers resolvable on both DSH lines', () => {
    const cordis = manifest.peerDependencies['@deepseek-ai/cordis']
    expect(accepts('4.2.1', cordis)).toBe(true)
    expect(accepts('4.2.2-alpha.3', cordis)).toBe(true)
    expect(accepts('4.3.0', cordis)).toBe(true)
    expect(acceptsPeer('4.3.1-alpha.1', cordis)).toBe(true)
    expect(accepts('4.1.9', cordis)).toBe(false)
    expect(accepts('4.4.0', cordis)).toBe(false)

    const schemastery = manifest.peerDependencies['@deepseek-ai/schemastery']
    expect(accepts('3.20.1', schemastery)).toBe(true)
    expect(accepts('3.20.2-alpha.3', schemastery)).toBe(true)
    expect(accepts('3.21.0', schemastery)).toBe(true)
    expect(acceptsPeer('3.21.1-alpha.1', schemastery)).toBe(true)
    expect(accepts('3.22.0', schemastery)).toBe(false)
  })

  it('declares the development baseline inside engines.dsh', () => {
    expect(accepts(manifest.devDependencies['@deepseek-ai/dsh-llm'], manifest.engines.dsh)).toBe(true)
  })

  it('spells associated client service keys with dots so Cordis 4.2.1 also resolves them', () => {
    // Cordis 4.2.1 (DSH 0.3) matches "remote.<name>" literally; Cordis 4.2.2 and 4.3
    // normalize dots to colons. A colon spelling therefore breaks DSH 0.3 silently: the inject
    // callback never fires and the OpenKodo UI disappears without any error.
    for (const key of ['remote.credentials', 'remote.openKodoModels', 'remote.openKodoAccounts',
      'remote.openKodoUsage', 'remote.openKodoSessionUsage']) {
      expect(clientIndex, `missing ${key}`).toContain(key)
    }
    const injectionKeys = [...clientIndex.matchAll(/'(remote[:.][A-Za-z]+)'/g)].map(([, key]) => key)
    expect(injectionKeys.length).toBeGreaterThan(0)
    expect(injectionKeys.filter(key => key.includes(':'))).toEqual([])
  })

  it('reports the dual range in the client build info', () => {
    expect(buildInfo).toContain(`supportedHosts: '${manifest.engines.dsh.replaceAll(' || ', ' / ')}'`)
    expect(buildInfo).toContain(`version: '${manifest.version}'`)
  })
})
