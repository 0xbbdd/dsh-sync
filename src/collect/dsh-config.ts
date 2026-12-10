

import { join, resolve } from 'node:path'
import {
  HOME_PATCH_FILE,
  PROFILE_CORDIS_FILE,
  PROFILE_PACKAGE_FILE,
  PROFILE_PATCH_FILE,
} from '../constants.js'
import { readTextFile, writeFileIfChanged } from '../core/fs.js'
import { SyncError } from '../core/errors.js'
import { sha256Text } from '../core/hash.js'
import { maskYamlSecrets } from '../core/redact.js'
import { parseJson, asJsonObject } from '../core/json.js'
import { redactText } from '../core/redact.js'
import { isInside } from '../core/paths.js'
import type {
  ConfigEntryRecord,
  ConfigFileKind,
  ConfigFileRecord,
  DshConfigRecord,
  SyncLogger,
} from '../types.js'
import { readRawEntries, toConfigEntryRecords } from './entries.js'
import { formatConfigContent } from '../core/config-format.js'


const SAFE_PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/


interface ConfigFileTarget {
  kind: ConfigFileKind
  
  relativePath: string
  
  absolutePath: string
  
  warnWhenMissing: boolean
}


export interface ProfilePackageFacts {
  
  dependencies: Record<string, string>
  
  bundles: string[]
}


export interface DshConfigReadOptions {
  
  dshHome: string
  
  profilesRoot?: string
  
  profile: string
  
  configEditor?: unknown
  
  logger?: SyncLogger
  
  signal?: AbortSignal
}


export interface DshConfigReadResult {
  
  record: DshConfigRecord
  
  profileDir: string | null
  
  dependencies: Record<string, string>
  
  bundles: string[]
  
  entriesSource: 'config-editor' | 'patch' | 'none'
}


function normalizeDependencies(value: unknown): Record<string, string> {
  const dependencies: Record<string, string> = {}
  const record = asJsonObject(value)
  if (record === null) return dependencies
  for (const [name, spec] of Object.entries(record)) {
    if (typeof spec !== 'string') continue
    const trimmedName = name.trim()
    const trimmedSpec = spec.trim()
    if (trimmedName === '' || trimmedSpec === '') continue
    dependencies[trimmedName] = trimmedSpec
  }
  return dependencies
}


function normalizeBundles(value: unknown): string[] {
  const out: string[] = []
  const push = (item: unknown): void => {
    if (typeof item === 'string') {
      const trimmed = item.trim()
      if (trimmed !== '' && !out.includes(trimmed)) out.push(trimmed)
      return
    }
    const record = asJsonObject(item)
    if (record !== null) push(record['name'])
  }
  const dsh = asJsonObject(value)
  if (dsh === null) return out
  const profileSection = asJsonObject(dsh['profile'])
  const candidates: unknown[] = []
  if (profileSection !== null && Array.isArray(profileSection['bundles'])) {
    candidates.push(...(profileSection['bundles'] as unknown[]))
  }
  if (Array.isArray(dsh['bundles'])) candidates.push(...(dsh['bundles'] as unknown[]))
  if (Array.isArray(dsh['bundle'])) candidates.push(...(dsh['bundle'] as unknown[]))
  else if (dsh['bundle'] !== undefined) candidates.push(dsh['bundle'])
  for (const item of candidates) push(item)
  return out
}


export function parseProfilePackage(text: string): ProfilePackageFacts | null {
  const parsed = parseJson<unknown>(text)
  const record = asJsonObject(parsed)
  if (record === null) return null
  return {
    dependencies: normalizeDependencies(record['dependencies']),
    bundles: normalizeBundles(record['dsh']),
  }
}


function resolveProfileDir(dshHome: string, profilesRoot: string, profile: string): string | null {
  const name = profile.trim()
  if (name === '' || !SAFE_PROFILE_NAME.test(name)) return null
  const dir = resolve(profilesRoot, name)
  if (!isInside(dshHome, dir)) return null
  return dir
}


export interface FormatDshConfigFilesOptions {
  dshHome: string
  profilesRoot?: string
  profile: string
  signal?: AbortSignal
}


export interface FormatDshConfigFilesResult {
  changed: string[]
}


export async function formatDshConfigFiles(options: FormatDshConfigFilesOptions): Promise<FormatDshConfigFilesResult> {
  const profileDir = resolveProfileDir(
    options.dshHome,
    options.profilesRoot ?? join(options.dshHome, 'profiles'),
    options.profile,
  )
  const changed: string[] = []
  for (const target of configFileTargets(options.dshHome, options.profile, profileDir)) {
    throwIfAborted(options.signal)
    const before = await readTextFile(target.absolutePath)
    if (before === null) continue
    const after = await formatConfigContent(target.kind, before)
    if (await writeFileIfChanged(target.absolutePath, after)) changed.push(target.relativePath)
  }
  return { changed }
}


function configFileTargets(dshHome: string, profile: string, profileDir: string | null): ConfigFileTarget[] {
  const targets: ConfigFileTarget[] = [
    {
      kind: 'home-patch',
      relativePath: HOME_PATCH_FILE,
      absolutePath: join(dshHome, HOME_PATCH_FILE),
      warnWhenMissing: false,
    },
  ]
  if (profileDir === null) return targets
  const profileRoot = `profiles/${profile}`
  targets.push(
    {
      kind: 'profile-patch',
      relativePath: `${profileRoot}/${PROFILE_PATCH_FILE}`,
      absolutePath: join(profileDir, PROFILE_PATCH_FILE),
      warnWhenMissing: true,
    },
    {
      kind: 'profile-cordis',
      relativePath: `${profileRoot}/${PROFILE_CORDIS_FILE}`,
      absolutePath: join(profileDir, PROFILE_CORDIS_FILE),
      warnWhenMissing: true,
    },
    {
      kind: 'profile-package',
      relativePath: `${profileRoot}/${PROFILE_PACKAGE_FILE}`,
      absolutePath: join(profileDir, PROFILE_PACKAGE_FILE),
      warnWhenMissing: true,
    },
  )
  return targets
}


function scanForPlaintextCredentials(target: ConfigFileTarget, content: string, warnings: string[]): void {
  const lines = content.split('\n')
  const hits: number[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.trim() === '') continue
    if (redactText(line) === line) continue
    hits.push(index + 1)
    if (hits.length >= 3) break
  }
  if (hits.length === 0) return
  warnings.push(
    `${target.relativePath} 第 ${hits.join(', ')} 行疑似明文密钥，建议改用环境变量或凭证存储 / ${target.relativePath} looks like it contains a plaintext credential at line ${hits.join(', ')}; prefer an environment variable or the credential store`,
  )
}


function toFileRecord(target: ConfigFileTarget, content: string, warnings: string[]): ConfigFileRecord {
  let text = content
  if (target.kind === 'home-patch' || target.kind === 'profile-patch') {
    const masked = maskYamlSecrets(content)
    if (masked.masked.length > 0) {
      text = masked.text
      const keys = [...new Set(masked.masked.map(item => item.key))].slice(0, 5)
      warnings.push(
        `${target.relativePath} 中 ${masked.masked.length} 处敏感值已用 *** 标记，不会同步其内容（${keys.join(', ')}）/ ${masked.masked.length} secret value(s) in ${target.relativePath} are masked in the synchronized copy (${keys.join(', ')}); move them to the credential store to synchronize them safely`,
      )
    }
  }
  return {
    path: target.relativePath,
    kind: target.kind,
    sha256: sha256Text(text),
    size: Buffer.byteLength(text, 'utf8'),
    content: text,
  }
}


export async function collectDshConfig(options: DshConfigReadOptions): Promise<DshConfigReadResult> {
  const warnings: string[] = []
  const dshHome = resolve(options.dshHome)
  const profilesRoot = resolve(options.profilesRoot ?? join(dshHome, 'profiles'))
  const profile = options.profile.trim()
  const empty: DshConfigRecord = {
    profile,
    files: [],
    entries: [],
    bundles: [],
    dependencies: {},
    warnings,
  }

  if (profile === '') {
    warnings.push('未指定 DSH profile / no DSH profile was given')
    return { record: empty, profileDir: null, dependencies: {}, bundles: [], entriesSource: 'none' }
  }

  const profileDir = resolveProfileDir(dshHome, profilesRoot, profile)
  if (profileDir === null) {
    warnings.push(`profile 名称无效 / invalid profile name: ${profile}`)
  }

  const targets = configFileTargets(dshHome, profile, profileDir)
  const contents = new Map<ConfigFileKind, string>()
  const files: ConfigFileRecord[] = []
  for (const target of targets) {
    throwIfAborted(options.signal)
    let text: string | null
    try {
      text = await readTextFile(target.absolutePath)
    } catch {
      text = null
    }
    if (text === null) {
      if (target.warnWhenMissing) {
        warnings.push(`配置文件缺失或不可读 / configuration file is missing or unreadable: ${target.relativePath}`)
      }
      continue
    }
    contents.set(target.kind, text)
    files.push(toFileRecord(target, text, warnings))
    if (target.kind !== 'profile-cordis') scanForPlaintextCredentials(target, text, warnings)
  }

  
  
  let dependencies: Record<string, string> = {}
  let bundles: string[] = []
  const packageText = contents.get('profile-package')
  if (packageText !== undefined) {
    const facts = parseProfilePackage(packageText)
    if (facts === null) {
      warnings.push(`profile 的 package.json 无法解析 / the profile package.json could not be parsed`)
    } else {
      dependencies = facts.dependencies
      bundles = facts.bundles
    }
  }

  throwIfAborted(options.signal)

  
  
  const read = readRawEntries({
    configEditor: options.configEditor,
    patchTexts: [contents.get('home-patch'), contents.get('profile-patch')],
    warnings,
  })
  const entries: ConfigEntryRecord[] = toConfigEntryRecords(read.entries, warnings)

  const record: DshConfigRecord = {
    profile,
    files,
    entries,
    bundles,
    dependencies,
    warnings,
  }

  try {
    options.logger?.debug('collected DSH configuration', {
      profile,
      files: files.length,
      entries: entries.length,
      entrySource: read.source,
    })
  } catch {
    // Logging must never break collection.
  }

  return { record, profileDir, dependencies, bundles, entriesSource: read.source }
}


function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new SyncError('cancelled', '配置采集已取消 / configuration collection was cancelled')
  }
}
