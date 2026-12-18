import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { SharedUsageStore } from '../usage/usage-store.ts'
import type { OpenKodoSectionState } from '../settings/controller.ts'
import type { en } from '../i18n/index.ts'
import type { OpenKodoSectionInjected } from '../settings/Section.tsx'

export const PAGE_TABS = ['overview', 'usage', 'accounts', 'models', 'appearance', 'advanced', 'about'] as const

export type PageTab = typeof PAGE_TABS[number]

export const TAB_COPY: Readonly<Record<PageTab, keyof typeof en>> = {
  overview: 'tabOverview',
  usage: 'tabUsage',
  accounts: 'tabAccounts',
  models: 'tabModels',
  appearance: 'tabAppearance',
  advanced: 'tabAdvanced',
  about: 'tabAbout',
}

export interface PageReaders {
  usageStore?: SharedUsageStore
}

export interface PageInjected extends OpenKodoSectionInjected {
  readers: PageReaders
}

export type PageShellProps = Partial<InjectFace<PageInjected>>

export interface PageActions extends Omit<OpenKodoSectionInjected, 'hooks' | 'openPage'> {
  readers?: PageReaders
}

export interface PageViewProps {
  state: OpenKodoSectionState
  actions: PageActions
  locale?: string
  go: (tab: PageTab) => void
}
