

import type {
  ConfigEntryRecord,
  JsonObject,
  JsonValue,
  PluginConfigRecord,
  PluginRecord,
} from '../types.js'
import { asJsonObject, isJsonValue, sanitizeJson } from '../core/json.js'
import { splitSecrets } from '../core/redact.js'
import { PACKAGE_NAME } from '../constants.js'
import { isJsExpressionString } from './entries.js'


export interface PluginConfigsCollectOptions {
  
  warnings?: string[]
}


function isPlainObject(value: unknown): value is JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}


function mergeValue(target: JsonObject, key: string, value: JsonValue): void {
  const existing = target[key]
  if (isPlainObject(existing) && isPlainObject(value)) {
    const merged: JsonObject = { ...existing }
    for (const [childKey, childValue] of Object.entries(value)) mergeValue(merged, childKey, childValue)
    target[key] = merged
    return
  }
  target[key] = value
}


function mergeConfig(target: JsonObject, config: JsonObject): void {
  for (const [key, value] of Object.entries(config)) {
    if (!isJsonValue(value)) continue
    if (isJsExpressionString(value)) continue
    mergeValue(target, key, value)
  }
}


function pathTokens(path: string): string[] {
  return path.match(/[^.[\]]+|\[\d+\]/g) ?? []
}


function dropRedactedPath(root: JsonObject, path: string): void {
  const tokens = pathTokens(path)
  if (tokens.length === 0) return
  let last = tokens.length - 1
  if (/^\[\d+\]$/.test(tokens[last] ?? '')) last -= 1
  if (last < 0) return

  const parents: JsonValue[] = [root]
  let current: JsonValue = root
  for (let index = 0; index < last; index += 1) {
    const token = tokens[index] as string
    let next: JsonValue | undefined
    if (/^\[\d+\]$/.test(token)) {
      if (!Array.isArray(current)) return
      next = current[Number(token.slice(1, -1))]
    } else {
      if (current === null || typeof current !== 'object' || Array.isArray(current)) return
      next = (current as JsonObject)[token]
    }
    if (next === undefined) return
    parents.push(next)
    current = next
  }

  const finalToken = tokens[last] as string
  if (/^\[\d+\]$/.test(finalToken)) return
  if (current === null || typeof current !== 'object' || Array.isArray(current)) return
  delete (current as JsonObject)[finalToken]

  for (let depth = parents.length - 1; depth >= 1; depth -= 1) {
    const node = parents[depth]
    if (!isPlainObject(node) || Object.keys(node).length > 0) return
    const parent = parents[depth - 1]
    const token = tokens[depth - 1] as string
    if (/^\[\d+\]$/.test(token)) {
      if (!Array.isArray(parent)) return
      parent.splice(Number(token.slice(1, -1)), 1)
      continue
    }
    if (parent === null || typeof parent !== 'object' || Array.isArray(parent)) return
    delete (parent as JsonObject)[token]
  }
}


function entryMatchesPlugin(entry: ConfigEntryRecord, plugin: PluginRecord, entryIds: ReadonlySet<string>): boolean {
  if (entryIds.has(entry.id)) return true
  if (entry.patchId !== undefined && entryIds.has(entry.patchId)) return true
  const moduleNames = new Set<string>([plugin.name])
  for (const row of plugin.rows) moduleNames.add(row.moduleName)
  if (entry.name !== undefined && moduleNames.has(entry.name)) return true
  return false
}


export function collectPluginConfigs(
  plugins: readonly PluginRecord[],
  entries: readonly ConfigEntryRecord[],
  options: PluginConfigsCollectOptions = {},
): PluginConfigRecord[] {
  const warnings = options.warnings ?? []
  const records: PluginConfigRecord[] = []

  for (const plugin of plugins) {
    if (plugin.builtIn || plugin.origin === 'official') continue
    
    if (plugin.name === PACKAGE_NAME) continue

    const entryIds = new Set<string>()
    for (const row of plugin.rows) {
      if (row.entryId !== undefined) entryIds.add(row.entryId)
      if (row.rowId !== undefined) entryIds.add(row.rowId)
    }

    const matched = entries.filter(entry => entryMatchesPlugin(entry, plugin, entryIds))
    if (matched.length === 0) continue

    const values: JsonObject = {}
    const redacted = new Set<string>()
    for (const entry of matched) {
      for (const path of entry.redacted) redacted.add(path)
      const { clean, redacted: extra } = splitSecrets(entry.config)
      for (const path of extra) redacted.add(path)
      const sanitized = asJsonObject(sanitizeJson(clean))
      if (sanitized === null) continue
      mergeConfig(values, sanitized)
    }
    
    
    for (const path of redacted) dropRedactedPath(values, path)

    
    
    if (Object.keys(values).length === 0) continue

    const record: PluginConfigRecord = {
      pluginId: plugin.id,
      moduleName: plugin.name,
      entryIds: matched.map(entry => entry.id),
      values,
      redacted: [...redacted].sort(),
    }
    if (record.redacted.length > 0) {
      warnings.push(
        `插件 ${plugin.name} 的部分配置像密钥，未同步 / some configuration of ${plugin.name} looks like secret material and was not synchronized`,
      )
    }
    records.push(record)
  }

  
  return records.sort((left, right) => (left.pluginId < right.pluginId ? -1 : left.pluginId > right.pluginId ? 1 : 0))
}
