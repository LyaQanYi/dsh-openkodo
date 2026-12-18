import type { en } from './en.ts'

export { en } from './en.ts'
export { zh } from './zh.ts'

export type OpenKodoKey = keyof typeof en
export type Translate = (key: OpenKodoKey, params?: Record<string, unknown>) => string
