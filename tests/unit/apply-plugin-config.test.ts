import { describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApplier, providerToConfig } from '../../src/engine/apply.js'
import { createNullLogger } from '../../src/core/logger.js'
import type { PlanAction } from '../../src/types.js'

function fakeEditor(entries: Array<{ id: string; name?: string; config: Record<string, unknown> }>): {
  state: Map<string, { id: string; name?: string; config: Record<string, unknown> }>
  editor: { entries(): unknown[]; edit(entry: unknown, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<void> }
} {
  const state = new Map(entries.map(entry => [entry.id, { ...entry, config: structuredClone(entry.config) }]))
  return {
    state,
    editor: {
      entries: () => [...state.values()].map(entry => ({ ...entry, config: structuredClone(entry.config) })),
      edit: async (entry, change) => {
        const target = entry as { id: string }
        const current = structuredClone(state.get(target.id)?.config ?? {})
        state.set(target.id, { ...(state.get(target.id) ?? target), config: change(current, {}) })
      },
    },
  }
}

const action: PlanAction = {
  kind: 'write-plugin-config',
  section: 'plugin-configs',
  id: 'demo-plugin',
  name: 'demo-plugin',
  detail: 'demo',
  destructive: false,
  value: {
    pluginId: 'demo-plugin',
    moduleName: 'demo-plugin',
    entryIds: ['device-a-entry'],
    values: { feature: 'on' },
    redacted: [],
  },
}

describe('write-plugin-config', () => {
  it('falls back to the package name when the remote entry id does not exist locally', async () => {
    const { state, editor } = fakeEditor([{ id: 'device-b-entry', name: 'demo-plugin', config: { keep: true } }])
    const applier = createApplier({
      dshHome: '/tmp/dsh-review',
      profile: 'desktop',
      profileDir: '/tmp/dsh-review/profiles/desktop',
      logger: createNullLogger(),
      configEditor: editor as never,
    })
    const outcome = await applier.apply(action)
    expect(outcome.ok).toBe(true)
    expect(state.get('device-b-entry')?.config).toEqual({ feature: 'on' })
  })

  it('replaces the configuration but keeps values the record redacted', async () => {
    const { state, editor } = fakeEditor([
      { id: 'device-b-entry', name: 'demo-plugin', config: { stale: true, apiKey: 'local-secret' } },
    ])
    const applier = createApplier({
      dshHome: '/tmp/dsh-review',
      profile: 'desktop',
      profileDir: '/tmp/dsh-review/profiles/desktop',
      logger: createNullLogger(),
      configEditor: editor as never,
    })
    const withSecret: PlanAction = {
      ...action,
      value: {
        pluginId: 'demo-plugin',
        moduleName: 'demo-plugin',
        entryIds: ['device-a-entry'],
        values: { feature: 'on' },
        redacted: ['apiKey'],
      },
    }
    const outcome = await applier.apply(withSecret)
    expect(outcome.ok).toBe(true)
    expect(state.get('device-b-entry')?.config).toEqual({ feature: 'on', apiKey: 'local-secret' })
  })

  it('fails cleanly when no entry names the module', async () => {
    const { editor } = fakeEditor([{ id: 'unrelated', name: 'other-plugin', config: {} }])
    const applier = createApplier({
      dshHome: '/tmp/dsh-review',
      profile: 'desktop',
      profileDir: '/tmp/dsh-review/profiles/desktop',
      logger: createNullLogger(),
      configEditor: editor as never,
    })
    const outcome = await applier.apply(action)
    expect(outcome.ok).toBe(false)
    expect(outcome.error).toContain('entry not found')
  })
})

describe('providerToConfig', () => {
  it('keeps the original model declarations instead of flattening them', () => {
    const config = providerToConfig({
      id: 'p',
      entryId: 'e',
      models: ['m'],
      modelDefinitions: [{ id: 'm', name: 'Model M', contextTokens: 123 }],
      extra: {},
    })
    expect(config.models).toEqual([{ id: 'm', name: 'Model M', contextTokens: 123 }])
  })

  it('falls back to id/name pairs for a record written before modelDefinitions existed', () => {
    const config = providerToConfig({ id: 'p', entryId: 'e', models: ['m'], extra: {} })
    expect(config.models).toEqual([{ id: 'm', name: 'm' }])
  })
})

describe('write-provider target selection', () => {
  const providerAction: PlanAction = {
    kind: 'write-provider',
    section: 'providers',
    id: 'tflow',
    name: 'tflow',
    detail: 'tflow',
    destructive: false,
    value: { id: 'tflow', entryId: 'entry-that-does-not-exist', api: 'openai-completions', models: ['m'], extra: {} },
  }

  it('picks the entry whose providers use the same API dialect', async () => {
    const { state, editor } = fakeEditor([
      { id: 'llm-other', name: '@deepseek-ai/dsh-llm-other', config: { providers: { other: { api: 'anthropic-messages' } } } },
      { id: 'llm-openai', name: '@deepseek-ai/dsh-llm-openai', config: { providers: { existing: { api: 'openai-completions' } } } },
    ])
    const applier = createApplier({
      dshHome: '/tmp/dsh-review',
      profile: 'desktop',
      profileDir: '/tmp/dsh-review/profiles/desktop',
      logger: createNullLogger(),
      configEditor: editor as never,
    })
    const outcome = await applier.apply(providerAction)
    expect(outcome.ok).toBe(true)
    const openai = state.get('llm-openai')?.config.providers as Record<string, unknown>
    const other = state.get('llm-other')?.config.providers as Record<string, unknown>
    expect(openai.tflow).toBeDefined()
    expect(other.tflow).toBeUndefined()
  })

  it('refuses to guess when several entries are equally plausible', async () => {
    const { editor } = fakeEditor([
      { id: 'llm-a', name: 'llm-a', config: { providers: { a: { api: 'openai-completions' } } } },
      { id: 'llm-b', name: 'llm-b', config: { providers: { b: { api: 'openai-completions' } } } },
    ])
    const applier = createApplier({
      dshHome: '/tmp/dsh-review',
      profile: 'desktop',
      profileDir: '/tmp/dsh-review/profiles/desktop',
      logger: createNullLogger(),
      configEditor: editor as never,
    })
    const outcome = await applier.apply(providerAction)
    expect(outcome.ok).toBe(false)
    expect(outcome.error).toContain('cannot uniquely locate')
  })
})

describe('remove-local-item for a configuration file', () => {
  it('deletes the local file a remote tombstone refers to', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-remove-'))
    try {
      const profileDir = join(root, 'profiles', 'desktop')
      await mkdir(profileDir, { recursive: true })
      const path = 'profiles/desktop/cordis.patch.yml'
      const absolute = join(root, 'profiles', 'desktop', 'cordis.patch.yml')
      await writeFile(absolute, '[]\n', 'utf8')
      const applier = createApplier({ dshHome: root, profile: 'desktop', profileDir, logger: createNullLogger() })
      const outcome = await applier.apply({
        kind: 'remove-local-item',
        section: 'dsh-config',
        id: path,
        name: 'cordis.patch.yml',
        detail: 'removed',
        destructive: true,
        value: { path, kind: 'profile-patch', sha256: '', size: 0, content: '[]\n' },
      })
      expect(outcome.ok).toBe(true)
      await expect(readFile(absolute, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
