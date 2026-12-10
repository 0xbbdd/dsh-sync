import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LEGACY_APP_DIR_NAME } from '../../src/constants.js'
import { migrateLegacyStoreDirectory, resolveStorePaths } from '../../src/state/store.js'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sync-store-migration-'))
  roots.push(root)
  return root
}

describe('legacy store migration', () => {
  it('renames the old app directory before the new directory is created', async () => {
    const root = await makeRoot()
    const legacy = join(root, LEGACY_APP_DIR_NAME)
    await mkdir(legacy, { recursive: true })
    await writeFile(join(legacy, 'config.json'), '{}\n')

    const paths = resolveStorePaths(root)
    const migration = await migrateLegacyStoreDirectory(paths, root)

    expect(migration).toEqual({ from: legacy, to: paths.dataDir })
    expect(await readFile(join(paths.dataDir, 'config.json'), 'utf8')).toBe('{}\n')
  })

  it('does not overwrite an existing new directory', async () => {
    const root = await makeRoot()
    const legacy = join(root, LEGACY_APP_DIR_NAME)
    const paths = resolveStorePaths(root)
    await mkdir(legacy, { recursive: true })
    await mkdir(paths.dataDir, { recursive: true })
    await writeFile(join(legacy, 'config.json'), 'legacy')
    await writeFile(join(paths.dataDir, 'config.json'), 'current')

    expect(await migrateLegacyStoreDirectory(paths, root)).toBeNull()
    expect(await readFile(join(legacy, 'config.json'), 'utf8')).toBe('legacy')
    expect(await readFile(join(paths.dataDir, 'config.json'), 'utf8')).toBe('current')
  })
})
