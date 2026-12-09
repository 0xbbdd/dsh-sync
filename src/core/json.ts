

import type { JsonObject, JsonValue } from '../types.js'


export function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > 64) return false
  if (value === null) return true
  const type = typeof value
  if (type === 'string' || type === 'boolean') return true
  if (type === 'number') return Number.isFinite(value as number)
  if (type !== 'object') return false
  if (Array.isArray(value)) return value.every(item => isJsonValue(item, depth + 1))
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  for (const item of Object.values(value as Record<string, unknown>)) {
    if (!isJsonValue(item, depth + 1)) return false
  }
  return true
}


export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}


export function sanitizeJson(value: unknown): JsonValue {
  if (value === null) return null
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value as JsonValue
  if (type === 'number') return Number.isFinite(value as number) ? (value as number) : null
  if (Array.isArray(value)) return value.map(item => sanitizeJson(item))
  if (type !== 'object') return null
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return null
  const out: JsonObject = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === undefined) continue
    out[key] = sanitizeJson(item)
  }
  return out
}


export function stableJson(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(item => stableJson(item))
  if (value === null || typeof value !== 'object') return value
  const out: JsonObject = {}
  for (const key of Object.keys(value).sort()) {
    out[key] = stableJson(value[key] as JsonValue)
  }
  return out
}


export function stableStringify(value: JsonValue): string {
  return JSON.stringify(stableJson(value))
}


export function jsonEqual(left: unknown, right: unknown): boolean {
  return stableStringify(sanitizeJson(left)) === stableStringify(sanitizeJson(right))
}


export function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}


export function asJsonObject(value: unknown): JsonObject | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return null
  return sanitizeJson(value) as JsonObject
}


export function stringField(value: unknown, key: string): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const raw = (value as Record<string, unknown>)[key]
  return typeof raw === 'string' ? raw : undefined
}


export function booleanField(value: unknown, key: string): boolean | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const raw = (value as Record<string, unknown>)[key]
  return typeof raw === 'boolean' ? raw : undefined
}
