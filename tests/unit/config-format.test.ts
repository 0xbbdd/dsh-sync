

import { afterEach, describe, expect, it } from 'vitest'
import { createFakeDsh, type FakeDsh } from '../integration/fake-dsh.js'
import { formatConfigContent, formatConfigFileRecords } from '../../src/core/config-format.js'
import { formatDshConfigFiles } from '../../src/collect/dsh-config.js'
import type { ConfigFileRecord } from '../../src/types.js'


const homes: FakeDsh[] = []

afterEach(async () => {
  while (homes.length > 0) {
    const home = homes.pop()
    if (home !== undefined) await home.cleanup()
  }
})


function file(kind: ConfigFileRecord['kind'], content: string): ConfigFileRecord {
  return {
    path: kind === 'profile-package' ? 'profiles/desktop/package.json' : 'profiles/desktop/cordis.patch.yml',
    kind,
    sha256: 'before',
    size: Buffer.byteLength(content, 'utf8'),
    content,
  }
}


describe('formatConfigContent', () => {
  it('formats YAML with the DSH !!js dialect intact', async () => {
    const source = [
      '- id: demo',
      '  config:',
      '    command: !!js process.execPath',
      '    values: [1,2,  3]',
      '',
    ].join('\n')

    const formatted = await formatConfigContent('profile-patch', source)

    expect(formatted).toContain('command: !!js process.execPath')
    expect(formatted).toContain('values: [1, 2, 3]')
    expect(formatted.endsWith('\n')).toBe(true)
  })

  it('formats package.json canonically with two-space indentation', async () => {
    const formatted = await formatConfigContent('profile-package', '{"name":"demo","dependencies":{"pkg":"1.0.0"}}')

    expect(formatted).toBe(
      '{\n  "name": "demo",\n  "dependencies": {\n    "pkg": "1.0.0"\n  }\n}\n',
    )
  })

  it('rejects malformed configuration instead of uploading it as-is without leaking secrets', async () => {
    const attempt = formatConfigContent('profile-patch', 'password: hunter2\n- id: [\n')

    await expect(attempt).rejects.toMatchObject({ code: 'invalid-config' })
    await expect(attempt).rejects.not.toThrow('hunter2')
  })
})


describe('formatConfigFileRecords', () => {
  it('recomputes size and digest only when the content changes', async () => {
    const original = file('profile-package', '{"name":"demo"}')
    const result = await formatConfigFileRecords([original])

    expect(result.changed).toBe(true)
    expect(result.files[0]?.content).toContain('"name": "demo"')
    expect(result.files[0]?.size).toBe(Buffer.byteLength(result.files[0]?.content ?? '', 'utf8'))
    expect(result.files[0]?.sha256).not.toBe(original.sha256)

    const stable = await formatConfigFileRecords(result.files)
    expect(stable.changed).toBe(false)
    expect(stable.files[0]).toBe(result.files[0])
  })
})


describe('formatDshConfigFiles', () => {
  it('formats every existing DSH configuration file before collection', async () => {
    const home = await createFakeDsh({
      homePatch: '- id: home\n  config: {enabled:true,list:[1,2]}\n',
      profilePatch: '- id: profile\n  name: "@deepseek-ai/demo"\n  config:\n    values: [1,2]\n',
      cordis: '[]\n',
    })
    homes.push(home)
    await home.write('profiles/desktop/package.json', '{"name":"demo","dependencies":{"pkg":"1.0.0"}}')

    const first = await formatDshConfigFiles({
      dshHome: home.root,
      profilesRoot: home.profilesRoot,
      profile: 'desktop',
    })

    expect(first.changed).toEqual([
      'cordis.patch.yml',
      'profiles/desktop/cordis.patch.yml',
      'profiles/desktop/package.json',
    ])
    expect(await home.read('profiles/desktop/package.json')).toBe(
      '{\n  "name": "demo",\n  "dependencies": {\n    "pkg": "1.0.0"\n  }\n}\n',
    )

    const second = await formatDshConfigFiles({
      dshHome: home.root,
      profilesRoot: home.profilesRoot,
      profile: 'desktop',
    })
    expect(second.changed).toEqual([])
  })
})
