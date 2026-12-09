
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  findMachineLocalEntryIds,
  isMachineLocalSpec,
  mergePackageText,
  mergePatchText,
  scanPatchEntryNames,
} from '../../src/engine/apply.js'
import { makeConfigFile } from '../helpers/snapshot.js'

const roots: string[] = []

afterEach(async () => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) await rm(root, { recursive: true, force: true })
  }
})

const LOCAL = `# my home patch
- id: local-only
  name: some-local-plugin
  config:
    keep: true
`

function remotePatch(fileEntryName: string): string {
  return `# BEGIN PILOT-OBSERVABILITY-MANAGED (created-file: true)
- insert:
  - id: 'onesuite-pilot-observability'
    name: ${fileEntryName}
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      tflow:
        api: openai-completions
`
}

describe('scanPatchEntryNames', () => {
  it('reads overrides and the rows nested in an insert block', () => {
    const names = scanPatchEntryNames(remotePatch("'file:///nonexistent/plugin.mjs'"))
    expect(names).toEqual([
      { id: 'onesuite-pilot-observability', name: 'file:///nonexistent/plugin.mjs' },
      { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai' },
    ])
  })
})

describe('findMachineLocalEntryIds', () => {
  it('reports a file:// entry whose target is missing', async () => {
    const missing = await findMachineLocalEntryIds(remotePatch('file:///definitely/not/here/plugin.mjs'))
    expect(missing.map(entry => entry.id)).toEqual(['onesuite-pilot-observability'])
  })

  it('keeps a file:// entry whose target exists on this device', async () => {
    const root = await mkdtemp(join(tmpdir(), 'apply-merge-'))
    roots.push(root)
    const target = join(root, 'plugin.mjs')
    await writeFile(target, 'export default function apply() {}\n', 'utf8')
    const missing = await findMachineLocalEntryIds(remotePatch(`'file://${target}'`))
    expect(missing).toEqual([])
  })

  it('does not treat a registry or git entry as machine-local', async () => {
    const missing = await findMachineLocalEntryIds(
      '- id: a\n  name: dsh-context\n- id: b\n  name: github:owner/repo\n',
    )
    expect(missing).toEqual([])
  })
})

describe('mergePatchText', () => {
  it('skips a machine-local file entry and still merges the portable ones', async () => {
    const remote = makeConfigFile({
      path: 'cordis.patch.yml',
      kind: 'home-patch',
      content: remotePatch('file:///definitely/not/here/plugin.mjs'),
    })
    const result = await mergePatchText(LOCAL, remote, null)
    expect(result.skipped.map(entry => entry.id)).toEqual(['onesuite-pilot-observability'])
    expect(result.text).toContain('llm-pi-ai')
    expect(result.text).toContain('providers:')
    
    expect(result.text).not.toContain('onesuite-pilot-observability')
    expect(result.text).not.toContain('definitely/not/here')
    
    expect(result.text).toContain('local-only')
  })

  it('adopts a file entry that does exist on this device', async () => {
    const root = await mkdtemp(join(tmpdir(), 'apply-merge-'))
    roots.push(root)
    const target = join(root, 'plugin.mjs')
    await writeFile(target, 'export default function apply() {}\n', 'utf8')
    const remote = makeConfigFile({
      path: 'cordis.patch.yml',
      kind: 'home-patch',
      content: remotePatch(`'file://${target}'`),
    })
    const result = await mergePatchText(LOCAL, remote, null)
    expect(result.skipped).toEqual([])
    expect(result.text).toContain('onesuite-pilot-observability')
  })
})

describe('isMachineLocalSpec', () => {
  it('recognizes path-shaped dependency specs', () => {
    expect(isMachineLocalSpec('link:/Users/me/plugin')).toBe(true)
    expect(isMachineLocalSpec('file:../plugin')).toBe(true)
    expect(isMachineLocalSpec('workspace:*')).toBe(true)
    expect(isMachineLocalSpec('portal:/tmp/x')).toBe(true)
    expect(isMachineLocalSpec('github:owner/repo#abc')).toBe(false)
    expect(isMachineLocalSpec('dsh-context@0.81.2')).toBe(false)
    expect(isMachineLocalSpec('^1.2.3')).toBe(false)
  })
})

describe('mergePackageText', () => {
  const local = JSON.stringify(
    {
      name: 'dsh-profile-desktop',
      dependencies: { 'dsh-ssh-hosts': 'github:alfredhuang211/dsh-ssh-hosts#0c67db6' },
      dsh: { profile: { bundles: ['dsh-ssh-hosts'] } },
    },
    null,
    2,
  )

  it('takes portable specs and reports machine-local ones instead of writing dangling paths', () => {
    const remote = makeConfigFile({
      path: 'profiles/desktop/package.json',
      kind: 'profile-package',
      content: JSON.stringify(
        {
          name: 'dsh-profile-desktop',
          dependencies: {
            'dsh-ssh-hosts': 'link:/Users/other/dsh-ssh-hosts',
            'dsh-context': '0.81.2',
            'dsh-ai-passport': 'file:/Users/other/passport',
            'dsh-webdav-sync': 'workspace:*',
          },
          dsh: { profile: { bundles: ['dsh-ssh-hosts', 'dsh-context'] } },
        },
        null,
        2,
      ),
    })
    const result = mergePackageText(local, remote, null)
    const parsed = JSON.parse(result.text) as { dependencies: Record<string, string> }
    
    expect(parsed.dependencies['dsh-context']).toBe('0.81.2')
    
    expect(parsed.dependencies['dsh-ssh-hosts']).toBe('github:alfredhuang211/dsh-ssh-hosts#0c67db6')
    
    expect(parsed.dependencies['dsh-ai-passport']).toBeUndefined()
    expect(parsed.dependencies['dsh-webdav-sync']).toBeUndefined()
    expect(result.skipped.map(entry => entry.name).sort()).toEqual(['dsh-ai-passport', 'dsh-ssh-hosts', 'dsh-webdav-sync'])
  })
})

describe('mergePatchText with insert rows', () => {
  const patch = (a: number, b: number): string =>
    `- insert:\n  - id: a\n    name: pkg-a\n    config:\n      v: ${a}\n  - id: b\n    name: pkg-b\n    config:\n      v: ${b}\n`

  it('merges a remote row change without dropping a local change to another row', async () => {
    const base = makeConfigFile({ path: 'cordis.patch.yml', kind: 'profile-patch', content: patch(1, 1) })
    const remote = makeConfigFile({ path: 'cordis.patch.yml', kind: 'profile-patch', content: patch(1, 3) })
    const result = await mergePatchText(patch(2, 1), remote, base)
    expect(result.text).toContain('v: 2')
    expect(result.text).toContain('v: 3')
    expect(result.text.match(/- insert:/g)).toHaveLength(1)
  })

  it('drops an entry deleted remotely while keeping untouched local file:// entries and supporting preferRemote', async () => {
    const baseContent = '- id: a\n  name: pkg-a\n  config:\n    v: 1\n- id: b\n  name: pkg-b\n  config:\n    v: 1\n'
    const localContent =
      '- id: a\n  name: pkg-a\n  config:\n    v: 2\n- id: b\n  name: pkg-b\n  config:\n    v: 1\n- id: local-file\n  name: file:///tmp/local.mjs\n'
    const remoteContent = '- id: a\n  name: pkg-a\n  config:\n    v: 3\n'
    const base = makeConfigFile({ path: 'cordis.patch.yml', kind: 'profile-patch', content: baseContent })
    const remote = makeConfigFile({ path: 'cordis.patch.yml', kind: 'profile-patch', content: remoteContent })

    const normal = await mergePatchText(localContent, remote, base)
    expect(normal.text).toContain('v: 2')
    expect(normal.text).not.toContain('id: b')
    expect(normal.text).toContain('local-file')

    const forced = await mergePatchText(localContent, remote, base, { preferRemote: true })
    expect(forced.text).toContain('v: 3')
    expect(forced.text).not.toContain('id: b')
    expect(forced.text).toContain('local-file')
  })

  it('propagates remote dependency and bundle deletions in mergePackageText while keeping local link specs', () => {
    const base = makeConfigFile({
      path: 'profiles/desktop/package.json',
      kind: 'profile-package',
      content: JSON.stringify({
        name: 'dsh-profile-desktop',
        dependencies: { kept: '1.0.0', removed: '1.0.0', 'local-dev': 'link:/Users/me/dev' },
        dsh: { profile: { bundles: ['kept', 'removed', 'local-del'] } },
      }),
    })
    const localDoc = JSON.stringify({
      name: 'dsh-profile-desktop',
      dependencies: { kept: '1.0.0', removed: '1.0.0', 'local-dev': 'link:/Users/me/dev' },
      dsh: { profile: { bundles: ['kept', 'removed'] } },
    })
    const remote = makeConfigFile({
      path: base.path,
      kind: 'profile-package',
      content: JSON.stringify({
        name: 'dsh-profile-desktop',
        dependencies: { kept: '1.2.0' },
        dsh: { profile: { bundles: ['kept', 'local-del', 'added'] } },
      }),
    })
    const result = mergePackageText(localDoc, remote, base)
    const parsed = JSON.parse(result.text) as {
      dependencies: Record<string, string>
      dsh: { profile: { bundles: string[] } }
    }
    expect(parsed.dependencies.kept).toBe('1.2.0')
    expect(parsed.dependencies.removed).toBeUndefined()
    expect(parsed.dependencies['local-dev']).toBe('link:/Users/me/dev')
    expect(parsed.dsh.profile.bundles).toEqual(['kept', 'added'])
  })
})
