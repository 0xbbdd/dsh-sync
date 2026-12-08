/**
 * Collector tests: config editor entries.
 *
 * Focus: a `configuration()` row inserted by a patch carries its config on
 * `entry.config` while `inherited`/`override` stay empty. Dropping that config
 * made inserted rows look unconfigured (for example `dsh-free-search`).
 */

import { describe, expect, it } from 'vitest'
import { readEntryRecords, readRawEntries } from '../../src/collect/entries.js'

describe('readRawEntries from configuration()', () => {
  it('keeps the config of an inserted patch row', () => {
    const editor = {
      configuration: () => [
        {
          entry: {
            id: 'dsh-free-search',
            name: '@deepseek-ai/dsh-free-search',
            config: { provider: 'deepseek', maxResults: 5 },
          },
          inherited: {},
          override: {},
        },
      ],
    }

    const result = readRawEntries({ configEditor: editor })

    expect(result.source).toBe('config-editor')
    expect(result.entries).toEqual([
      {
        id: 'dsh-free-search',
        name: '@deepseek-ai/dsh-free-search',
        config: { provider: 'deepseek', maxResults: 5 },
        source: 'config-editor',
      },
    ])
  })

  it('applies inherited and override layers after the entry config', () => {
    const editor = {
      configuration: () => [
        {
          entry: { id: 'plugin', config: { a: 1, nested: { fromOwn: true, shared: 'own' } } },
          inherited: { b: 2, nested: { fromInherited: true, shared: 'inherited' } },
          override: { b: 3, nested: { shared: 'override' } },
        },
      ],
    }

    const [entry] = readRawEntries({ configEditor: editor }).entries

    expect(entry?.config).toEqual({
      a: 1,
      b: 3,
      nested: { fromOwn: true, fromInherited: true, shared: 'override' },
    })
  })

  it('falls back to options.config when the entry has no direct config', () => {
    const editor = {
      configuration: () => [
        {
          entry: { id: 'legacy', options: { config: { flag: true } } },
          inherited: {},
          override: {},
        },
      ],
    }

    const [entry] = readRawEntries({ configEditor: editor }).entries

    expect(entry?.config).toEqual({ flag: true })
  })

  it('preserves !!js expressions in an inserted row', () => {
    const editor = {
      configuration: () => [
        {
          entry: {
            id: 'mcp-agenthub',
            config: {
              command: { __jsExpr: 'process.execPath' },
              args: [{ __jsExpr: "process.env.HOME + '/AgentHub/tools/mcp-memory-server.cjs'" }],
            },
          },
          inherited: {},
          override: {},
        },
      ],
    }

    const [record] = readEntryRecords({ configEditor: editor }).entries

    expect(record?.config).toEqual({
      command: '!!js process.execPath',
      args: ['!!js process.env.HOME + \'/AgentHub/tools/mcp-memory-server.cjs\''],
    })
  })
})
