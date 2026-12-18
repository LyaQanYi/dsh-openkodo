// Compiled against the package exports after rollup generates the declarations.
import type { Context } from '@deepseek-ai/cordis'
import {
  Config, PlainConfig, NS, inject, name, apply, PROVIDER_ID, DISPLAY_NAME, DEFAULT_BASE_URL,
  assertBaseURL, assertProxyURL, type OpenKodoConfig,
} from 'dsh-openkodo'
import type { OpenKodoSettings, PageTab, setPageTab } from 'dsh-openkodo/client'

const config: OpenKodoConfig = PlainConfig({
  accounts: [{ id: 'test', name: 'Test', apiKeyEnv: 'GO_TEST_KEY' }],
})
Config(config)

export function mount(ctx: Context) {
  apply(ctx, config)
  return { name, inject, NS, PROVIDER_ID, DISPLAY_NAME, baseURL: assertBaseURL(DEFAULT_BASE_URL), proxy: assertProxyURL(config.proxyURL) }
}

export function openAccounts(open: typeof setPageTab, settings: OpenKodoSettings) {
  const tab: PageTab = 'accounts'
  open(tab, settings.accounts?.[0]?.apiKeyEnv)
}
