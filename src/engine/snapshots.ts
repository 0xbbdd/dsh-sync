

import { SCHEMA_VERSION } from '../types.js'
import type { JsonValue, SectionId } from '../types.js'


export const SNAPSHOT_KEEP = 20


export interface SnapshotItem {
  value: JsonValue
  deleted?: boolean
  updatedAt: string
  updatedBy: string
}


export interface RollbackSnapshot {
  schemaVersion: number
  profile: string
  createdAt: string
  deviceId: string
  deviceName: string
  
  operation: string
  sections: Partial<Record<SectionId, Record<string, SnapshotItem>>>
}


export function snapshotPath(profile: string, deviceId: string, createdAt: string): string {
  const stamp = createdAt.replace(/[:.]/g, '-')
  return `snapshots/${profile}/${deviceId}/${stamp}.json`
}


export function createSnapshot(options: {
  profile: string
  deviceId: string
  deviceName: string
  operation: string
  sections: Partial<Record<SectionId, Record<string, SnapshotItem>>>
  createdAt: string
}): RollbackSnapshot {
  return {
    schemaVersion: SCHEMA_VERSION,
    profile: options.profile,
    createdAt: options.createdAt,
    deviceId: options.deviceId,
    deviceName: options.deviceName,
    operation: options.operation,
    sections: options.sections,
  }
}


export function encodeSnapshot(snapshot: RollbackSnapshot): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(snapshot, null, 2)}\n`)
}


export function parseSnapshot(bytes: Uint8Array): RollbackSnapshot | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const record = parsed as Partial<RollbackSnapshot>
    if (typeof record.createdAt !== 'string' || typeof record.profile !== 'string') return null
    if (record.sections === null || typeof record.sections !== 'object') return null
    return {
      schemaVersion: typeof record.schemaVersion === 'number' ? record.schemaVersion : SCHEMA_VERSION,
      profile: record.profile,
      createdAt: record.createdAt,
      deviceId: typeof record.deviceId === 'string' ? record.deviceId : 'unknown',
      deviceName: typeof record.deviceName === 'string' ? record.deviceName : 'unknown',
      operation: typeof record.operation === 'string' ? record.operation : 'unknown',
      sections: record.sections as RollbackSnapshot['sections'],
    }
  } catch {
    return null
  }
}


export function pruneSnapshotPaths(paths: readonly string[], profile: string, deviceId: string): string[] {
  const prefix = `snapshots/${profile}/${deviceId}/`
  const mine = paths.filter(path => path.startsWith(prefix) && path.endsWith('.json')).sort()
  if (mine.length <= SNAPSHOT_KEEP) return []
  return mine.slice(0, mine.length - SNAPSHOT_KEEP)
}
