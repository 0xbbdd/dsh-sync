

import { splitPatch } from '../core/patch.js'
import { sanitizeJson, asJsonObject, isJsonValue } from '../core/json.js'
import { redactText, splitSecrets } from '../core/redact.js'
import type { Emittable } from '../core/yaml.js'
import { RawExpression } from '../core/yaml.js'
import type { ConfigEntryRecord, JsonObject } from '../types.js'


export interface RawEntry {
  
  id: string
  
  name?: string
  
  patchId?: string
  
  disabled?: boolean
  
  config: Record<string, unknown>
  
  source: 'config-editor' | 'patch'
}


export interface ReadEntriesResult {
  entries: RawEntry[]
  source: 'config-editor' | 'patch' | 'none'
  warnings: string[]
}


export interface ReadEntriesOptions {
  
  configEditor?: unknown
  
  patchTexts?: readonly (string | null | undefined)[]
  
  warnings?: string[]
}


export const JS_EXPRESSION_PREFIX = '!!js '


function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}


function safeText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}


function isJsExpressionNode(value: unknown): value is { __jsExpr: string } {
  if (!isRecordObject(value)) return false
  const expression = (value as Record<string, unknown>)['__jsExpr']
  return typeof expression === 'string'
}


export function encodeJsExpressions(value: unknown): unknown {
  if (isJsExpressionNode(value)) return `${JS_EXPRESSION_PREFIX}${value.__jsExpr}`
  if (Array.isArray(value)) return value.map(item => encodeJsExpressions(item))
  if (!isRecordObject(value)) return value
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) out[key] = encodeJsExpressions(item)
  return out
}


export function isJsExpressionString(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(JS_EXPRESSION_PREFIX)
}


export function entryConfigToYamlValue(config: JsonObject | null | undefined): { [key: string]: Emittable } {
  const out: { [key: string]: Emittable } = {}
  if (config === null || config === undefined) return out
  for (const [key, value] of Object.entries(config)) {
    const converted = jsonToEmittable(value)
    if (converted !== undefined) out[key] = converted
  }
  return out
}


export function jsonToEmittable(value: unknown, depth = 0): Emittable | undefined {
  if (depth > 64) return undefined
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') {
    return isJsExpressionString(value) ? new RawExpression(value.slice(JS_EXPRESSION_PREFIX.length)) : value
  }
  if (Array.isArray(value)) {
    const items: Emittable[] = []
    for (const item of value) {
      const converted = jsonToEmittable(item, depth + 1)
      if (converted !== undefined) items.push(converted)
    }
    return items
  }
  if (isRecordObject(value)) {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return undefined
    const out: { [key: string]: Emittable } = {}
    for (const [key, item] of Object.entries(value)) {
      const converted = jsonToEmittable(item, depth + 1)
      if (converted !== undefined) out[key] = converted
    }
    return out
  }
  return undefined
}


function entriesFromEditor(editor: unknown, warnings: string[]): RawEntry[] | null {
  if (!isRecordObject(editor)) return null
  
  
  
  
  const composed = configurationEntries(editor, warnings)
  if (composed !== null) return composed

  const read = (editor as { entries?: unknown }).entries
  if (typeof read !== 'function') return null
  let raw: unknown
  try {
    raw = (read as () => unknown).call(editor)
  } catch {
    warnings.push('配置编辑服务读取失败 / the config editor could not list the Loader entries')
    return null
  }
  if (!Array.isArray(raw)) {
    warnings.push('配置编辑服务返回了无效条目 / the config editor returned no entry list')
    return null
  }
  const entries: RawEntry[] = []
  for (const item of raw) {
    const identity = entryIdentity(item)
    if (identity === null) continue
    entries.push({ ...identity, config: entryConfigValue(item), source: 'config-editor' })
  }
  return entries
}


function entryConfigValue(value: unknown): Record<string, unknown> {
  if (!isRecordObject(value)) return {}
  const record = value as Record<string, unknown>
  if (isRecordObject(record.config)) return { ...(record.config as Record<string, unknown>) }
  const options = isRecordObject(record.options) ? (record.options as Record<string, unknown>) : {}
  return isRecordObject(options.config) ? { ...(options.config as Record<string, unknown>) } : {}
}


function configurationEntries(editor: unknown, warnings: string[]): RawEntry[] | null {
  const read = (editor as { configuration?: unknown }).configuration
  if (typeof read !== 'function') return null
  let raw: unknown
  try {
    raw = (read as () => unknown).call(editor)
  } catch {
    warnings.push('配置编辑服务无法读取有效配置 / the config editor could not read effective configuration')
    return null
  }
  if (!Array.isArray(raw)) return null
  const entries: RawEntry[] = []
  for (const item of raw) {
    if (!isRecordObject(item)) continue
    const identity = entryIdentity(item.entry)
    if (identity === null) continue
    const inherited = isRecordObject(item.inherited) ? item.inherited : {}
    const override = isRecordObject(item.override) ? item.override : {}
    // A row inserted by a patch carries its config on the entry itself and
    // leaves `inherited`/`override` empty, so start from the effective entry
    // config and then apply the composed layers.
    const own = entryConfigValue(item.entry)
    entries.push({ ...identity, config: deepMergeConfig(deepMergeConfig(own, inherited), override), source: 'config-editor' })
  }
  return entries.length > 0 ? entries : null
}


function entryIdentity(value: unknown): Omit<RawEntry, 'config' | 'source'> | null {
  if (!isRecordObject(value)) return null
  const record = value as Record<string, unknown>
  const options = isRecordObject(record.options) ? (record.options as Record<string, unknown>) : {}
  const id = safeText(record.id) ?? safeText(options.id)
  if (id === undefined) return null
  const name = safeText(record.name) ?? safeText(options.name)
  const patchId = safeText(record.patchId) ?? safeText(options.patchId)
  const disabled = typeof record.disabled === 'boolean' ? record.disabled : options.disabled
  const identity: Omit<RawEntry, 'config' | 'source'> = { id }
  if (name !== undefined) identity.name = name
  if (patchId !== undefined) identity.patchId = patchId
  if (typeof disabled === 'boolean') identity.disabled = disabled
  return identity
}


function deepMergeConfig(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    const existing = base[key]
    out[key] = isRecordObject(value) && isRecordObject(existing) ? deepMergeConfig(existing, value) : value
  }
  return out
}


function entriesFromPatches(
  patchTexts: readonly (string | null | undefined)[],
  warnings: string[],
): RawEntry[] {
  const entries: RawEntry[] = []
  for (const text of patchTexts) {
    if (typeof text !== 'string' || text.trim() === '') continue
    let split: ReturnType<typeof splitPatch>
    try {
      split = splitPatch(text)
    } catch {
      warnings.push('补丁文件无法解析 / a patch file could not be split into entries')
      continue
    }
    for (const block of split.blocks) {
      if (block.kind === 'insert') {
        for (const row of insertRows(block.text)) {
          entries.push({ ...row, config: {}, source: 'patch' })
        }
        continue
      }
      if (block.id !== null) {
        const entry: RawEntry = { id: block.id, config: {}, patchId: block.id, source: 'patch' }
        if (block.name !== null) entry.name = block.name
        if (block.disabled !== null) entry.disabled = block.disabled
        entries.push(entry)
      }
    }
  }
  return entries
}


export function readRawEntries(options: ReadEntriesOptions = {}): ReadEntriesResult {
  const warnings = options.warnings ?? []
  const fromEditor = entriesFromEditor(options.configEditor, warnings)
  if (fromEditor !== null) {
    return { entries: dedupeRawEntries(fromEditor), source: 'config-editor', warnings }
  }
  const fromPatches = entriesFromPatches(options.patchTexts ?? [], warnings)
  if (fromPatches.length > 0) {
    return { entries: dedupeRawEntries(fromPatches), source: 'patch', warnings }
  }
  return { entries: [], source: 'none', warnings }
}


function insertRows(blockText: string): RawEntry[] {
  const rows: RawEntry[] = []
  let current: RawEntry | null = null
  for (const line of blockText.split('\n')) {
    const idMatch = /^\s{2,8}-\s+id:\s*(.+?)\s*$/.exec(line)
    if (idMatch !== null) {
      const raw = (idMatch[1] ?? '').trim()
      const id = raw.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1')
      if (id === '') {
        current = null
        continue
      }
      current = { id, config: {}, source: 'patch' }
      rows.push(current)
      continue
    }
    if (current === null) continue
    const nameMatch = /^\s{4,10}name:\s*(.+?)\s*$/.exec(line)
    if (nameMatch !== null) {
      const raw = (nameMatch[1] ?? '').trim()
      current.name = raw.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1')
      continue
    }
    const disabledMatch = /^\s{4,10}disabled:\s*(true|false)\s*$/.exec(line)
    if (disabledMatch !== null) current.disabled = disabledMatch[1] === 'true'
  }
  return rows
}


function dedupeRawEntries(entries: readonly RawEntry[]): RawEntry[] {
  const byId = new Map<string, RawEntry>()
  for (const entry of entries) {
    const existing = byId.get(entry.id)
    if (existing === undefined) {
      byId.set(entry.id, entry)
      continue
    }
    const merged: RawEntry = {
      ...existing,
      config: { ...existing.config, ...entry.config },
      source: entry.source,
    }
    if (entry.name !== undefined) merged.name = entry.name
    if (entry.patchId !== undefined) merged.patchId = entry.patchId
    if (entry.disabled !== undefined) merged.disabled = entry.disabled
    byId.set(entry.id, merged)
  }
  return [...byId.values()]
}


export function isCredentialBearingText(text: string): boolean {
  return redactText(text) !== text
}


function maskCredentialText(text: string): string {
  try {
    const url = new URL(text)
    if (url.username !== '' || url.password !== '') {
      url.username = ''
      url.password = ''
      const sanitized = url.toString()
      
      return redactText(sanitized) === sanitized ? sanitized : '***'
    }
  } catch {
    // Not a URL.
  }
  return '***'
}


function scrubCredentialValues(value: unknown, prefix: string, redacted: string[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => {
      const path = `${prefix}[${index}]`
      if (typeof item === 'string') {
        if (isCredentialBearingText(item)) {
          redacted.push(path)
          return maskCredentialText(item)
        }
        return item
      }
      return scrubCredentialValues(item, path, redacted)
    })
  }
  if (value === null || typeof value !== 'object') return value
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return null
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (typeof item === 'string') {
      if (isCredentialBearingText(item)) {
        redacted.push(path)
        out[key] = maskCredentialText(item)
        continue
      }
      out[key] = item
      continue
    }
    out[key] = scrubCredentialValues(item, path, redacted)
  }
  return out
}


const NAME_ONLY_MAPPING = /^(?:env|environment|envs|headers|headerMap)$/i


function nullNameOnlyMappings(value: unknown, prefix: string, redacted: string[]): unknown {
  if (Array.isArray(value)) return value.map((item, index) => nullNameOnlyMappings(item, `${prefix}[${index}]`, redacted))
  if (value === null || typeof value !== 'object') return value
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (NAME_ONLY_MAPPING.test(key) && isRecordObject(item) && !Array.isArray(item)) {
      const mapping: Record<string, unknown> = {}
      for (const name of Object.keys(item)) {
        const childPath = `${path}.${name}`
        redacted.push(childPath)
        mapping[name] = null
      }
      out[key] = mapping
      continue
    }
    out[key] = nullNameOnlyMappings(item, path, redacted)
  }
  return out
}


export function toConfigEntryRecord(entry: RawEntry): ConfigEntryRecord {
  const encoded = encodeJsExpressions(entry.config)
  const asObject = isRecordObject(encoded) ? encoded : {}
  const redacted: string[] = []
  const prepared = nullNameOnlyMappings(asObject, '', redacted)
  const { clean, redacted: keyRedacted } = splitSecrets(prepared)
  redacted.push(...keyRedacted)
  const scrubbed = scrubCredentialValues(clean, '', redacted)
  const sanitized = sanitizeJson(scrubbed)
  const config = asJsonObject(sanitized) ?? {}
  const record: ConfigEntryRecord = {
    id: entry.id,
    config,
    redacted: [...redacted],
  }
  if (entry.name !== undefined) record.name = entry.name
  if (entry.patchId !== undefined) record.patchId = entry.patchId
  if (entry.disabled !== undefined) record.disabled = entry.disabled
  return record
}


export function toConfigEntryRecords(entries: readonly RawEntry[], warnings: string[] = []): ConfigEntryRecord[] {
  const records: ConfigEntryRecord[] = []
  for (const entry of entries) {
    if (!entry.id || entry.id.includes('\u0000')) {
      warnings.push('跳过了一个没有有效 id 的条目 / skipped an entry with an unusable id')
      continue
    }
    records.push(toConfigEntryRecord(entry))
  }
  return records
}


export function readEntryRecords(options: ReadEntriesOptions = {}): {
  entries: ConfigEntryRecord[]
  source: ReadEntriesResult['source']
  warnings: string[]
} {
  const result = readRawEntries(options)
  const warnings = result.warnings
  return { entries: toConfigEntryRecords(result.entries, warnings), source: result.source, warnings }
}


export function configObject(record: ConfigEntryRecord, key: string): JsonObject | null {
  const value = record.config[key]
  if (!isJsonValue(value)) return null
  return asJsonObject(value)
}
