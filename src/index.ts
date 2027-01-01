import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-typert-registry'
import type { Context } from '@deepseek-ai/cordis'
import { resolveImageAttachmentAccess } from '@deepseek-ai/dsh-llm'
import { registerGoRemotes } from './host/remotes.ts'
import { SessionAffinity } from './host/accounts/affinity.ts'
import { OpenKodoAdapter } from './host/llm/adapter.ts'
import type {} from '@deepseek-ai/dsh-session'
import { GoSessionUsageService, type SessionModelPrice } from './host/session-usage.ts'
import { catalogGoModel, GoModelsService, GoCatalogManager } from './host/llm/catalog.ts'
import {
  Config,
  readConfig,
  type LiveConfig,
  type OpenKodoConfig,
  installHostSettings,
  validateGoConfig,
} from './host/config.ts'
import { GoUsageService } from './host/usage.ts'
import { createGoAccountRouter, GoAccountManager, GoAccountsService } from './host/accounts/index.ts'
import { accountGateway, GoAccountHealth } from './host/accounts/health.ts'
import { installDshGoConsole } from './host/dsh-go/console.ts'
import { installRouteSync, PLUGIN_NAME, resolveGoApiKey } from './host/route-sync.ts'
import { accountsOf, enabledAccounts, previewRefOf, PROFILE_ENTRY_ID, SETTINGS_NAMESPACE } from './shared/contracts.ts'
import { ProxyTransport } from './host/transport.ts'
import type { Branded } from '@deepseek-ai/dsh-brand'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'api-session/removed'(sessionId: Branded<'SessionId'>): void
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
    'llm/models-updated'(provider: string): void
  }
}

export { DEFAULT_BASE_URL, DISPLAY_NAME, PROVIDER_ID, assertProxyURL } from './shared/contracts.ts'
export { Config, PlainConfig, assertBaseURL } from './host/config.ts'

export type { OpenKodoConfig } from './host/config.ts'

export const name = PLUGIN_NAME

export const inject = ['llm']

export const NS = SETTINGS_NAMESPACE

export function apply(ctx: Context, raw?: OpenKodoConfig | LiveConfig): void {
  const config = raw && typeof raw.enabled === 'object' ? raw as LiveConfig : Config(raw)
  const current = (): OpenKodoConfig => readConfig(config)
  validateGoConfig(current())

  const resolveApiKey = (cfg: OpenKodoConfig) => resolveGoApiKey(ctx, cfg)
  // Cordis 4.3.1 renamed plugin() to use(). Older hosts expose only plugin().
  // Check membership first: older injected contexts throw on unknown property reads.
  const use = ('use' in ctx ? ctx.use as Context['plugin'] : ctx.plugin).bind(ctx)
  registerGoRemotes(ctx)
  const affinity = new SessionAffinity()
  ctx.effect(() => () => affinity.flush())
  const accountManager = new GoAccountManager(current, ctx.logger, new GoAccountHealth(), id => adapter.closeSession(id), affinity)
  ctx.on('api-session/removed', sessionId => { accountManager.removeSession(String(sessionId)); adapter.closeSession(String(sessionId)) })
  use(GoAccountsService, { manager: accountManager })
  ctx.inject(['settings', 'credentials'], ready => {
    ready.effect(() => accountManager.connect(ready.settings, ready.credentials))
    ready.on('settings/document-updated', ns => { if (ns === PROFILE_ENTRY_ID) accountManager.settingsChanged() })
  })
  const transport = new ProxyTransport()
  ctx.effect(() => () => transport.dispose())
  const accountServiceOptions = {
    baseURL: () => current().baseURL,
    proxyURL: () => current().proxyURL,
    transport,
    resolveApiKey: (ref?: string) => {
      const cfg = current()
      return resolveApiKey(ref === undefined ? cfg : { ...cfg, apiKeyEnv: ref })
    },
    accountRefs: () => accountsOf(current()).map(account => account.apiKeyEnv),
  }
  use(GoUsageService, {
    ...accountServiceOptions,
    activeRef: () => previewRefOf(current()),
    onUsage: (ref, key, gateway, usage) => {
      if (gateway === accountGateway(current()) && accountManager.health.hasKey(ref, key)) {
        accountManager.health.load.update(ref, usage)
      }
    },
    lastSwitch: () => accountManager.lastSwitch(),
  })
  installDshGoConsole(ctx, { current, accountManager })
  const logger = {
    fallback: ({ url, error }: { url: string; error: unknown; kept: number }): void => {
      ctx.logger.warn(`llm-openkodo: could not refresh ${url}; using last-known model data (${String(error)})`)
    },
    omitted: (ids: readonly string[]): void => {
      ctx.logger.warn(`llm-openkodo: gateway models with unusable declarations: ${ids.join(', ')}`)
    },
  }
  const catalogs = new GoCatalogManager({
    transport, onFallback: logger.fallback, onOmitted: logger.omitted,
    onWarning: warning => { ctx.logger.warn(`llm-openkodo: ${warning}`) },
    onRefresh: () => refreshPickers(),
    onPricesReady: () => ctx.emit('openkodo/prices-ready'),
  })
  const adapter = new OpenKodoAdapter({
    transport,
    config: current,
    resolveApiKey,
    accountRouter: createGoAccountRouter(accountManager),
    catalog: (config, apiKey) => catalogs.forConfig(config, apiKey),
    imageAccess: {
      resolveAttachments: () => ctx.get('attachments'),
      resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(
        attachments,
        hostPath => ctx.get('fs')?.processPathFromHostPath(hostPath),
        ref,
      ),
    },
    onTiming: process.env.DSH_GO_TIMING === '1'
      ? record => ctx.logger.info('llm-openkodo timing ' + record) : undefined,
    onReplayDegrade: reason => {
      ctx.logger.warn(`llm-openkodo: unusable replay state on assistant history; sending provider-neutral content (${reason})`)
    },
    onBadgeStale: () => refreshPickers(),
  })
  ctx.on('session/event', (session, event) => {
    // Compaction events are supplied by an optional DSH plugin.
    if (String(event.type) === 'compaction/end') adapter.clearImageLimits(session.id)
  })
  const refreshPickers = installRouteSync(ctx, { current, adapter, accountManager, catalogs })
  use(GoModelsService, {
    catalog: () => catalogs.forConfig(current()),
    withKey: key => catalogs.forConfig(current(), key),
    resolveApiKey: () => resolveApiKey(current()),
    catalogs: async () => {
      const cfg = current()
      const list = []
      for (const account of enabledAccounts(cfg)) {
        try {
          const key = await resolveApiKey({ ...cfg, apiKeyEnv: account.apiKeyEnv })
          if (key) list.push(catalogs.forConfig(cfg, key))
        } catch { /* Missing/invalid credentials simply do not contribute models. */ }
      }
      return list
    },
    config: current,
    transport,
    onRefresh: refreshPickers,
  })
  const priceOf = (modelId: string): SessionModelPrice | undefined => {
    const prices = catalogs.forConfig(current())
    let snapshot = prices.peek()
    if (snapshot === undefined) { snapshot = undefined; void prices.snapshot().catch(() => {}) }
    const model = snapshot?.models.get(modelId)
    if (snapshot === undefined || model === undefined) return undefined
    const entry = catalogGoModel(snapshot, model)
    return entry.price === undefined ? undefined : {
      price: entry.price,
      ...(entry.pricingMultipliers === undefined ? {} : { multipliers: entry.pricingMultipliers }),
    }
  }
  use(GoSessionUsageService, {
    sessions: () => ctx.get('sessions'),
    sessionPersistence: () => (ctx as unknown as { get(name: string): unknown }).get('sessionPersistence') as never,
    priceOf,
  })
  installHostSettings(ctx)
}
