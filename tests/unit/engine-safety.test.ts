import { describe, expect, it } from 'vitest'
import { buildBaseline, rebuildSection } from '../../src/engine/index.js'
import { comparisonValue, localItemsFor, mergeItem, remoteItemsFor } from '../../src/engine/sections.js'
import { normalizeConfig } from '../../src/state/store.js'
import { sha256Json } from '../../src/core/hash.js'
import { SCHEMA_VERSION, type AnyRemoteSection, type DeviceInfo, type JsonValue, type PlanAction, type SectionId } from '../../src/types.js'
import { makeSnapshot } from '../helpers/snapshot.js'

const DEVICE: DeviceInfo = {
  id: 'dev_a',
  name: 'device-a',
  platform: 'linux',
  arch: 'x64',
  dshVersion: '0.2.2',
  pluginVersion: '0.2.1',
}

function remoteSection(
  section: SectionId,
  items: Record<string, { value: JsonValue; deleted?: boolean; updatedBy?: string }>,
  revision = 1,
): AnyRemoteSection {
  return {
    schemaVersion: SCHEMA_VERSION,
    profile: 'desktop',
    section,
    revision,
    updatedAt: '2026-01-01T00:00:00.000Z',
    items: Object.fromEntries(
      Object.entries(items).map(([id, entry]) => [
        id,
        {
          value: entry.value,
          ...(entry.deleted === true ? { deleted: true } : {}),
          updatedAt: '2026-01-01T00:00:00.000Z',
          updatedBy: entry.updatedBy ?? 'device-b',
        },
      ]),
    ),
  } as unknown as AnyRemoteSection
}

describe('rebuildSection', () => {
  it('preserves concurrent edits to other items in the same section', () => {
    const p1Old = { id: 'p1', entryId: 'llm', models: ['m1'] } as unknown as JsonValue
    const p2Old = { id: 'p2', entryId: 'llm', models: ['m1'] } as unknown as JsonValue
    const p1Mine = { id: 'p1', entryId: 'llm', models: ['m2'] } as unknown as JsonValue
    const p2Fresh = { id: 'p2', entryId: 'llm', models: ['m9'] } as unknown as JsonValue
    const p3Fresh = { id: 'p3', entryId: 'llm', models: ['m3'] } as unknown as JsonValue

    const previous = remoteSection('providers', {
      p1: { value: p1Old },
      p2: { value: p2Old },
    }, 1)
    const fresh = remoteSection('providers', {
      p1: { value: p1Old },
      p2: { value: p2Fresh, updatedBy: 'device-b' },
      p3: { value: p3Fresh, updatedBy: 'device-b' },
    }, 2)
    const actions: PlanAction[] = [
      { kind: 'push-provider', section: 'providers', id: 'p1', name: 'p1', detail: 'local', destructive: false, value: p1Mine },
    ]

    const rebuilt = rebuildSection({
      profile: 'desktop',
      section: 'providers',
      previous,
      fresh,
      actions,
      timestamp: '2026-01-02T00:00:00.000Z',
      device: DEVICE,
    })

    expect(rebuilt).not.toBeNull()
    expect(rebuilt?.revision).toBe(2)
    expect((rebuilt?.items as Record<string, { value: { models: string[] } }>).p1?.value.models).toEqual(['m2'])
    expect((rebuilt?.items as Record<string, { value: { models: string[] } }>).p2?.value.models).toEqual(['m9'])
    expect((rebuilt?.items as Record<string, { value: { models: string[] } }>).p3?.value.models).toEqual(['m3'])
  })

  it('returns null instead of clobbering when another device concurrently updated the same item', () => {
    const p1Old = { id: 'p1', entryId: 'llm', models: ['m1'] } as unknown as JsonValue
    const p1Mine = { id: 'p1', entryId: 'llm', models: ['m2'] } as unknown as JsonValue
    const p1Fresh = { id: 'p1', entryId: 'llm', models: ['m9'] } as unknown as JsonValue

    const previous = remoteSection('providers', { p1: { value: p1Old } }, 1)
    const fresh = remoteSection('providers', { p1: { value: p1Fresh } }, 2)
    const actions: PlanAction[] = [
      { kind: 'push-provider', section: 'providers', id: 'p1', name: 'p1', detail: 'local', destructive: false, value: p1Mine },
    ]

    const rebuilt = rebuildSection({
      profile: 'desktop',
      section: 'providers',
      previous,
      fresh,
      actions,
      timestamp: '2026-01-02T00:00:00.000Z',
      device: DEVICE,
    })

    expect(rebuilt).toBeNull()
  })

  it('returns null when another device concurrently tombstoned the item being pushed', () => {
    const p1Old = { id: 'p1', entryId: 'llm', models: ['m1'] } as unknown as JsonValue
    const p1Mine = { id: 'p1', entryId: 'llm', models: ['m2'] } as unknown as JsonValue

    const previous = remoteSection('providers', { p1: { value: p1Old } }, 1)
    const fresh = remoteSection('providers', { p1: { value: p1Old, deleted: true } }, 2)
    const actions: PlanAction[] = [
      { kind: 'push-provider', section: 'providers', id: 'p1', name: 'p1', detail: 'local', destructive: false, value: p1Mine },
    ]

    const rebuilt = rebuildSection({
      profile: 'desktop',
      section: 'providers',
      previous,
      fresh,
      actions,
      timestamp: '2026-01-02T00:00:00.000Z',
      device: DEVICE,
    })

    expect(rebuilt).toBeNull()
  })
})

describe('buildBaseline', () => {
  const config = normalizeConfig(null, 'desktop', ['desktop'])

  it('does not baseline a local item against a remote tombstone, preventing false deletion on next sync', () => {
    const snapshot = makeSnapshot({ providers: [{ id: 'tflow', displayName: 'tflow', models: ['m1'] }] })
    const localItem = localItemsFor(snapshot, 'providers').get('tflow')!
    const remote = new Map<SectionId, AnyRemoteSection>([
      ['providers', remoteSection('providers', { tflow: { value: localItem.value, deleted: true } })],
    ])

    const baseline = buildBaseline({
      profile: 'desktop',
      config,
      previous: {},
      snapshot,
      remote,
      revision: 'rev-1',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })

    expect(baseline.sections.providers?.tflow).toBeUndefined()
    const nextMerge = mergeItem(
      'providers',
      localItem,
      remoteItemsFor(remote.get('providers'), 'providers').get('tflow'),
      baseline.sections.providers?.tflow,
    )
    expect(nextMerge).toMatchObject({ take: 'none', conflict: false })
  })

  it('does not invent a baseline for a local-only item missing from remote', () => {
    const snapshot = makeSnapshot({ providers: [{ id: 'local-only', displayName: 'local-only', models: ['m1'] }] })
    const localItem = localItemsFor(snapshot, 'providers').get('local-only')!
    const remote = new Map<SectionId, AnyRemoteSection>()

    const baseline = buildBaseline({
      profile: 'desktop',
      config,
      previous: {},
      snapshot,
      remote,
      revision: 'rev-1',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })

    expect(baseline.sections.providers?.['local-only']).toBeUndefined()

    const laterRemote = remoteSection('providers', {
      'local-only': { value: { ...(localItem.value as object), models: ['remote-v2'] } as unknown as JsonValue },
    })
    const nextMerge = mergeItem(
      'providers',
      localItem,
      remoteItemsFor(laterRemote, 'providers').get('local-only'),
      baseline.sections.providers?.['local-only'],
    )
    expect(nextMerge.conflict).toBe(true)
  })

  it('preserves previous baseline for disabled sections, excluded items, skipped items, and unsynced one-way edits', () => {
    const baseSnapshot = makeSnapshot({
      providers: [
        { id: 'kept', displayName: 'kept', models: ['v1'] },
        { id: 'excluded-p', displayName: 'excluded-p', models: ['v1'] },
      ],
      mcp: [{ serverName: 'gh', command: 'npx' }],
    })
    const keptBase = localItemsFor(baseSnapshot, 'providers').get('kept')!
    const excludedBase = localItemsFor(baseSnapshot, 'providers').get('excluded-p')!
    const mcpBase = localItemsFor(baseSnapshot, 'mcp').get('mcp:gh')!

    const editedSnapshot = makeSnapshot({
      providers: [
        { id: 'kept', displayName: 'kept', models: ['v2-local'] },
        { id: 'excluded-p', displayName: 'excluded-p', models: ['v2-local'] },
      ],
    })
    const remote = new Map<SectionId, AnyRemoteSection>([
      [
        'providers',
        remoteSection('providers', {
          kept: { value: keptBase.value },
          'excluded-p': { value: excludedBase.value },
        }),
      ],
    ])

    const disabledMcpConfig = {
      ...config,
      scopes: { ...config.scopes, mcp: false },
      excluded: { ...config.excluded, providers: ['excluded-p'] },
    }
    const previous = {
      providers: {
        kept: { hash: keptBase.hash, value: keptBase.value },
        'excluded-p': { hash: excludedBase.hash, value: excludedBase.value },
      },
      mcp: {
        'mcp:gh': { hash: mcpBase.hash, value: mcpBase.value },
      },
    }

    const next = buildBaseline({
      profile: 'desktop',
      config: disabledMcpConfig,
      previous,
      snapshot: editedSnapshot,
      remote,
      revision: 'rev-2',
      updatedAt: '2026-01-02T00:00:00.000Z',
    })

    expect(next.sections.providers?.kept?.hash).toBe(keptBase.hash)
    expect(next.sections.providers?.['excluded-p']?.hash).toBe(excludedBase.hash)
    expect(next.sections.mcp?.['mcp:gh']?.hash).toBe(mcpBase.hash)
  })

  it('clears baseline entry once both sides agree an item is deleted', () => {
    const baseSnapshot = makeSnapshot({ providers: [{ id: 'gone', displayName: 'gone', models: ['v1'] }] })
    const goneBase = localItemsFor(baseSnapshot, 'providers').get('gone')!
    const emptySnapshot = makeSnapshot({})
    const remote = new Map<SectionId, AnyRemoteSection>([
      ['providers', remoteSection('providers', { gone: { value: goneBase.value, deleted: true } })],
    ])

    const next = buildBaseline({
      profile: 'desktop',
      config,
      previous: { providers: { gone: { hash: sha256Json(comparisonValue('providers', goneBase.value)), value: goneBase.value } } },
      snapshot: emptySnapshot,
      remote,
      revision: 'rev-3',
      updatedAt: '2026-01-03T00:00:00.000Z',
    })

    expect(next.sections.providers?.gone).toBeUndefined()
  })
})
