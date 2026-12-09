

import type {
  ConfigEntryRecord,
  JsonObject,
  ModelSelectionRecord,
  ProviderRecord,
} from '../types.js'
import { asJsonObject, sanitizeJson, stringField } from '../core/json.js'
import { isSecretKey, redactText, sanitizeUrl, splitSecrets } from '../core/redact.js'


export interface ProvidersResult {
  
  providers: ProviderRecord[]
  
  defaultModel: ModelSelectionRecord | null
  
  warnings: string[]
}


const PROVIDER_KNOWN_FIELDS = new Set([
  'displayName',
  'name',
  'api',
  'baseURL',
  'baseUrl',
  'apiKeyEnv',
  'apiKeyRef',
  'models',
  'headers',
  'id',
  'provider',
  'route',
])


function looksLikeLlmEntry(entry: ConfigEntryRecord): boolean {
  const haystack = `${entry.id} ${entry.name ?? ''}`.toLowerCase()
  return (
    haystack.includes('llm') ||
    haystack.includes('provider') ||
    haystack.includes('model-adapter') ||
    haystack.includes('pi-ai') ||
    haystack.includes('openai') ||
    haystack.includes('anthropic')
  )
}


export function modelIds(value: unknown): string[] {
  const out: string[] = []
  const push = (item: unknown): void => {
    if (typeof item === 'string') {
      const trimmed = item.trim()
      if (trimmed !== '' && !out.includes(trimmed)) out.push(trimmed)
      return
    }
    const record = asJsonObject(item)
    if (record === null) return
    const id = stringField(record, 'id') ?? stringField(record, 'model') ?? stringField(record, 'name')
    if (id !== undefined && id !== '' && !out.includes(id)) out.push(id)
  }
  if (Array.isArray(value)) {
    for (const item of value) push(item)
    return out
  }
  const record = asJsonObject(value)
  if (record !== null) {
    
    for (const [id, item] of Object.entries(record)) {
      if (item === null || item === undefined) continue
      push(id)
    }
  }
  return out
}


function cleanBaseUrl(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === '***') return undefined
  const hasUserInfo = /^[a-z][a-z0-9+.-]*:\/\/[^/\s@]+:[^/\s@]+@/i.test(trimmed)
  if (!hasUserInfo) {
    
    return redactText(trimmed) === trimmed ? trimmed : undefined
  }
  const sanitized = sanitizeUrl(trimmed)
  if (!sanitized.includes('***')) return sanitized
  
  
  try {
    const url = new URL(trimmed)
    url.username = ''
    url.password = ''
    const stripped = url.toString()
    return stripped.includes('***') ? undefined : stripped
  } catch {
    return undefined
  }
}


function normalizeProviderProfile(
  id: string,
  entryId: string,
  raw: unknown,
  warnings: string[],
): { record: ProviderRecord; redacted: string[] } | null {
  const rawObject = asJsonObject(raw)
  if (rawObject === null) {
    warnings.push(`provider “${id}” 的定义不是对象 / provider “${id}” is not an object`)
    return null
  }
  
  
  const { clean, redacted } = splitSecrets(rawObject)
  const profile = asJsonObject(sanitizeJson(clean)) ?? {}
  const displayName = stringField(profile, 'displayName') ?? stringField(profile, 'name')
  const api = stringField(profile, 'api')
  const baseURL = cleanBaseUrl(stringField(profile, 'baseURL') ?? stringField(profile, 'baseUrl'))
  const apiKeyEnv = stringField(profile, 'apiKeyEnv') ?? stringField(profile, 'apiKeyRef')
  const models = modelIds(profile['models'])
  const modelDefinitions = profile['models'] === undefined ? undefined : sanitizeJson(profile['models'])
  const extra: JsonObject = {}
  for (const [key, value] of Object.entries(profile)) {
    if (PROVIDER_KNOWN_FIELDS.has(key)) continue
    if (isSecretKey(key)) continue
    extra[key] = value
  }
  if (redacted.length > 0) {
    warnings.push(`provider “${id}” 的敏感字段未同步 / secret-looking fields were not synchronized: ${redacted.join(', ')}`)
  }
  const record: ProviderRecord = { id, entryId, models, extra }
  if (modelDefinitions !== undefined) record.modelDefinitions = modelDefinitions
  if (displayName !== undefined) record.displayName = displayName
  if (api !== undefined) record.api = api
  if (baseURL !== undefined) record.baseURL = baseURL
  if (apiKeyEnv !== undefined) record.apiKeyEnv = apiKeyEnv
  return { record, redacted }
}


function isFlatProviderConfig(config: JsonObject): boolean {
  return (
    config['apiKeyEnv'] !== undefined ||
    config['apiKeyRef'] !== undefined ||
    config['api'] !== undefined ||
    config['baseURL'] !== undefined ||
    config['baseUrl'] !== undefined ||
    (Array.isArray(config['models']) && config['models'].length > 0)
  )
}


function flatProviderId(entry: ConfigEntryRecord, config: JsonObject): string {
  for (const key of ['id', 'provider', 'route'] as const) {
    const candidate = stringField(config, key)
    if (candidate !== undefined) return candidate
  }
  return entry.id
}


function readEntryProviders(
  entry: ConfigEntryRecord,
  byId: Map<string, ProviderRecord>,
  warnings: string[],
): void {
  const providers = configObjectOf(entry.config, 'providers')
  if (providers !== null) {
    for (const [id, raw] of Object.entries(providers)) {
      const normalized = normalizeProviderProfile(id, entry.id, raw, warnings)
      if (normalized === null) continue
      
      byId.set(id, normalized.record)
    }
    return
  }
  if (!looksLikeLlmEntry(entry) || !isFlatProviderConfig(entry.config)) return
  const id = flatProviderId(entry, entry.config)
  const normalized = normalizeProviderProfile(id, entry.id, entry.config, warnings)
  if (normalized === null) return
  byId.set(id, normalized.record)
}


function configObjectOf(config: JsonObject, key: string): JsonObject | null {
  return asJsonObject(config[key])
}


function isDefaultModelEntry(entry: ConfigEntryRecord): boolean {
  const haystack = `${entry.id} ${entry.name ?? ''}`.toLowerCase()
  return haystack.includes('default-model') || haystack.includes('defaultmodel') || haystack.includes('agent-default')
}


function readDefaultModel(entry: ConfigEntryRecord): ModelSelectionRecord | null {
  const config = entry.config
  const nested = configObjectOf(config, 'defaultModel') ?? configObjectOf(config, 'modelSelection')
  const source = nested ?? config
  const provider = stringField(source, 'provider')
  const model = stringField(source, 'model')
  if (provider === undefined && model === undefined) return null
  const record: ModelSelectionRecord = { entryId: entry.id }
  if (provider !== undefined) record.provider = provider
  if (model !== undefined) record.model = model
  return record
}


export function collectProviders(
  entries: readonly ConfigEntryRecord[],
  warnings: string[] = [],
): ProvidersResult {
  const byId = new Map<string, ProviderRecord>()
  let defaultModel: ModelSelectionRecord | null = null

  for (const entry of entries) {
    readEntryProviders(entry, byId, warnings)
    if (isDefaultModelEntry(entry)) {
      const selection = readDefaultModel(entry)
      if (selection !== null) defaultModel = selection
    }
  }

  if (defaultModel !== null && defaultModel.provider !== undefined && !byId.has(defaultModel.provider)) {
    warnings.push(
      `默认模型指向未声明的 provider / the default model names an undeclared provider: ${defaultModel.provider}`,
    )
  }

  const providers = [...byId.values()].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  return { providers, defaultModel, warnings }
}
