

import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CollectorServices, JsonValue, SyncLogger } from '../../src/types.js'


export interface FakeNodeModuleSpec {
  version?: string
  
  fields?: Record<string, unknown>
}


export interface FakeDshOptions {
  
  profile?: string
  
  homePatch?: string | null
  
  profilePatch?: string | null
  
  cordis?: string | null
  
  packageJson?: Record<string, unknown> | null
  
  credentials?: string | null
  
  entries?: unknown[] | undefined
  
  bundles?: unknown[] | undefined
  
  plugins?: unknown[] | undefined
  
  nodeModules?: Record<string, FakeNodeModuleSpec>
  
  linkedModules?: Record<string, string>
  
  extraFiles?: Record<string, string>
}


export interface FakeDsh {
  
  root: string
  
  profilesRoot: string
  
  profile: string
  
  profileDir: string
  
  services: CollectorServices
  
  path(relative: string): string
  
  write(relative: string, content: string): Promise<void>
  
  read(relative: string): Promise<string | null>
  
  cleanup(): Promise<void>
}


async function writeText(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content, 'utf8')
}


async function writeJson(path: string, value: unknown): Promise<void> {
  await writeText(path, `${JSON.stringify(value, null, 2)}\n`)
}


export async function createFakeDsh(options: FakeDshOptions = {}): Promise<FakeDsh> {
  const root = await mkdtemp(join(tmpdir(), 'fake-dsh-'))
  const profile = options.profile ?? 'desktop'
  const profilesRoot = join(root, 'profiles')
  const profileDir = join(profilesRoot, profile)
  await mkdir(profileDir, { recursive: true })

  const homePatch = options.homePatch === undefined ? '# home patch\n' : options.homePatch
  if (homePatch !== null) await writeText(join(root, 'cordis.patch.yml'), homePatch)
  const profilePatch = options.profilePatch === undefined ? '[]\n' : options.profilePatch
  if (profilePatch !== null) await writeText(join(profileDir, 'cordis.patch.yml'), profilePatch)
  const cordis = options.cordis === undefined ? '# profile root\n[]\n' : options.cordis
  if (cordis !== null) await writeText(join(profileDir, 'cordis.yml'), cordis)

  const manifest =
    options.packageJson === undefined
      ? {
          name: `dsh-profile-${profile}`,
          private: true,
          dependencies: {},
          dsh: { profile: { bundles: [] } },
        }
      : options.packageJson
  if (manifest !== null) await writeJson(join(profileDir, 'package.json'), manifest)

  const credentials = options.credentials === undefined ? null : options.credentials
  if (credentials !== null) await writeText(join(root, '.credentials.yaml'), credentials)

  for (const [name, extra] of Object.entries(options.extraFiles ?? {})) {
    await writeText(join(root, ...name.split('/')), extra)
  }

  const nodeModulesDir = join(profileDir, 'node_modules')
  for (const [name, spec] of Object.entries(options.nodeModules ?? {})) {
    await writeJson(join(nodeModulesDir, ...name.split('/'), 'package.json'), {
      name,
      version: spec.version ?? '1.0.0',
      ...(spec.fields ?? {}),
    })
  }
  for (const [name, target] of Object.entries(options.linkedModules ?? {})) {
    const absoluteTarget = join(root, 'linked', ...target.split('/'))
    await mkdir(absoluteTarget, { recursive: true })
    await writeJson(join(absoluteTarget, 'package.json'), { name, version: '9.9.9-linked' })
    const linkPath = join(nodeModulesDir, ...name.split('/'))
    await mkdir(dirname(linkPath), { recursive: true })
    await symlink(absoluteTarget, linkPath, 'dir')
  }

  const services: CollectorServices = {}
  if (options.entries !== undefined) {
    services.configEditor = { entries: () => options.entries }
  }
  if (options.bundles !== undefined || options.plugins !== undefined) {
    services.pluginManager = {
      listBundles: async () => options.bundles ?? [],
      listPlugins: async () => options.plugins ?? [],
    }
  }

  const path = (relative: string): string => join(root, ...relative.split('/'))

  return {
    root,
    profilesRoot,
    profile,
    profileDir,
    services,
    path,
    write: (relative, content) => writeText(path(relative), content),
    read: async relative => {
      try {
        return await readFile(path(relative), 'utf8')
      } catch {
        return null
      }
    },
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}


export interface RecordingLogger extends SyncLogger {
  
  messages: string[]
  
  payloads: string[]
}


export function createRecordingLogger(): RecordingLogger {
  const messages: string[] = []
  const payloads: string[] = []
  const push = (level: string, message: string, details?: JsonValue): void => {
    messages.push(`${level}: ${message}`)
    if (details !== undefined) payloads.push(JSON.stringify(details))
  }
  return {
    messages,
    payloads,
    debug: (message, details) => push('debug', message, details),
    info: (message, details) => push('info', message, details),
    warn: (message, details) => push('warn', message, details),
    error: (message, details) => push('error', message, details),
    recent: () => [],
  }
}


export interface FakeEntrySeed {
  id: string
  name?: string
  patchId?: string
  disabled?: boolean
  config?: Record<string, unknown>
}


export function fakeEditorEntries(seeds: readonly FakeEntrySeed[]): unknown[] {
  return seeds.map(seed => ({ ...seed, config: seed.config ?? {} }))
}


export function loggerText(logger: RecordingLogger): string {
  return [...logger.messages, ...logger.payloads].join('\n')
}
