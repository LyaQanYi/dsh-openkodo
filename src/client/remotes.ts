import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import {
  sessionAccountCodec,
  type ConnectionProbeInput, type GoSessionAccount, type OpenKodoSettings,
} from '../shared/contracts.ts'
import type { PageReaders } from './pages/types.ts'
import type { ExecuteAccountCommand } from './settings/account-actions.ts'
import { createSharedModelCatalog, endpointKeyOf } from './models/model-catalog-store.ts'
import { createSharedUsageStore } from './usage/usage-store.ts'

function unwrap<T>(result: RemoteResult<T>): T {
  if (!result.ok) throw result.error
  return result.value
}

export function createGoRemotes(ctx: Context, mounted: Promise<unknown>, settings: () => OpenKodoSettings | undefined) {
  let live = true
  ctx.effect(() => () => { live = false })
  const ready = async () => {
    await mounted
    if (!live) throw new DOMException('OpenKodo disconnected', 'AbortError')
  }

  const execute: ExecuteAccountCommand = async command => {
    await mounted
    if (!live) return 'unknown'
    const result = await ctx.remote.openKodoAccounts.execute(command)
    return result.ok ? result.value : 'unknown'
  }
  const readPool = async () => {
    await ready()
    return ctx.remote.openKodoAccounts.readPool()
  }
  const readModels = async () => {
    await ready()
    return unwrap(await ctx.remote.openKodoModels.read())
  }
  const probeConnection = async (input: ConnectionProbeInput) => {
    await ready()
    return unwrap(await ctx.remote.openKodoModels.probe(input))
  }
  const usage = createSharedUsageStore({
    settings,
    readActive: async () => {
      await ready()
      return unwrap(await ctx.remote.openKodoUsage.read())
    },
    readAccount: async ref => {
      await ready()
      return unwrap(await ctx.remote.openKodoUsage.readAccount(ref))
    },
  })

  const readers = {
    // Account-wide history is not provided by OpenKodo's documented API.
    usageStore: usage,
  } satisfies PageReaders
  const describeCredentials: Context['remote']['credentials']['describe'] = refs => ctx.remote.credentials.describe(refs)
  return {
    readers, usage, catalog: createSharedModelCatalog(readModels, () => endpointKeyOf(settings())),
    probeConnection, describeCredentials, readPool, execute, sessions: createSessionRemote(ctx, mounted),
  }
}

export type WatchSessionUsage = (id: string, changed: () => void, unavailable: () => void) => () => void

export function createUsageWatcher(ctx: Context, mounted: Promise<unknown>): WatchSessionUsage {
  return (id, changed, unavailable) => {
    let closed = false
    let stream: import('@deepseek-ai/dsh-api-gateway/client').RemoteStream<string> | undefined
    const consume = async () => {
      await mounted
      if (closed) return
      stream = ctx.remote.$stream({
        name: 'OpenKodo usage',
        open: signal => ctx.remote.openKodoSessionUsage.changes(id, signal),
        ended: () => new Error('OpenKodo usage stream ended'),
        carrierFailed: () => { if (!closed) unavailable() },
      })
      for await (const frame of stream) {
        if (closed || frame.signal.aborted) continue
        if (frame.value !== id) throw new Error('Session identity mismatch')
        frame.accept()
        changed()
      }
    }
    void consume().catch(() => { if (!closed) unavailable() })
    return () => {
      closed = true
      void stream?.dispose()
    }
  }
}

export function createSessionRemote(ctx: Context, mounted: Promise<unknown>) {
  function follow(sessionId: string, receive: (snapshot?: GoSessionAccount) => void): () => void {
    let closed = false
    let stream: import('@deepseek-ai/dsh-api-gateway/client').RemoteStream<GoSessionAccount> | undefined
    const consume = async () => {
      await mounted
      if (closed) return
      stream = ctx.remote.$stream({
        name: 'OpenKodo session',
        open: signal => ctx.remote.openKodoAccounts.followSession(sessionId, signal),
        // Gateway reopens on carrier loss. A normal end means the owner service stopped.
        ended: () => new Error('OpenKodo session stream ended'),
        carrierFailed: () => { if (!closed) receive() },
      })
      for await (const frame of stream) {
        if (closed || frame.signal.aborted) continue
        // Stream frames bypass Typert's unary decoder. Validate before acknowledging.
        const snapshot = sessionAccountCodec.decode(frame.value)
        frame.accept()
        receive(snapshot)
      }
    }
    void consume().catch(() => { if (!closed) receive() })
    return () => {
      closed = true
      void stream?.dispose()
    }
  }
  async function select(sessionId: string, ref: string): Promise<boolean> {
    await mounted
    const result = await ctx.remote.openKodoAccounts.selectSession(sessionId, ref)
    // Only the stream may publish a selection. A late acknowledgement can be obsolete.
    return result.ok && result.value.ref === ref
  }
  async function changeGlobal(command: { kind: 'select-single-account'; ref: string } | { kind: 'set-account-mode'; mode: 'smart' }): Promise<boolean> {
    await mounted
    const result = await ctx.remote.openKodoAccounts.execute(command)
    return result.ok && result.value === 'applied'
  }
  return { follow, select, changeGlobal }
}
