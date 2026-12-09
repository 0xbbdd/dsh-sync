

import { hostname } from 'node:os'
import { SyncError } from '../core/errors.js'
import {
  SCHEMA_VERSION,
  type CollectorContext,
  type CollectorServices,
  type DeviceInfo,
  type DshConfigRecord,
  type ProfileSnapshot,
  type SectionScopes,
  type SnapshotCollector,
  type SyncLogger,
} from '../types.js'
import { collectDshConfig } from './dsh-config.js'
import { collectMcpServers } from './mcp.js'
import { collectPluginConfigs } from './plugin-configs.js'
import { collectPlugins } from './plugins.js'
import { collectProviders } from './providers.js'

export { collectDshConfig, parseProfilePackage } from './dsh-config.js'
export type { DshConfigReadOptions, DshConfigReadResult, ProfilePackageFacts } from './dsh-config.js'
export {
  JS_EXPRESSION_PREFIX,
  entryConfigToYamlValue,
  encodeJsExpressions,
  isJsExpressionString,
  readEntryRecords,
  readRawEntries,
  toConfigEntryRecord,
  toConfigEntryRecords,
} from './entries.js'
export type { RawEntry, ReadEntriesOptions, ReadEntriesResult } from './entries.js'
export { collectMcpServers, findPackageSpec, inferInstallMethod, parsePackageSpec, redactArgs } from './mcp.js'
export type { McpCollectOptions, McpCollectResult } from './mcp.js'
export { collectPluginConfigs } from './plugin-configs.js'
export type { PluginConfigsCollectOptions } from './plugin-configs.js'
export { collectPlugins } from './plugins.js'
export type { PatchEntryRef, PluginsCollectOptions, PluginsCollectResult } from './plugins.js'
export { collectProviders, modelIds } from './providers.js'
export type { ProvidersResult } from './providers.js'
export {
  credentialsDocumentPath,
  isCredentialRecordKey,
  isCredentialReference,
  MinimalYamlError,
  parseCredentialsDocument,
  parseMinimalYaml,
  readSecrets,
  serializeCredentialsDocument,
  writeSecrets,
} from './secrets.js'
export type {
  MinimalYamlValue,
  ParsedCredentialsDocument,
  SecretsReadOptions,
  SecretsReadResult,
  SecretsWriteOptions,
  SecretsWriteResult,
  StoredCredentialRecord,
} from './secrets.js'


export interface SnapshotCollectorOptions {
  
  device?: DeviceInfo
  
  services?: CollectorServices
  
  logger?: SyncLogger
  
  now?: () => Date
}


function fallbackDevice(context: CollectorContext): DeviceInfo {
  return {
    id: 'unknown-device',
    name: safeHostname(),
    platform: process.platform,
    arch: process.arch,
    dshVersion: safeText(context.dshVersion) ?? 'unknown',
    pluginVersion: safeText(context.pluginVersion) ?? 'unknown',
  }
}


function safeHostname(): string {
  try {
    return hostname() || 'DSH Device'
  } catch {
    return 'DSH Device'
  }
}


function safeText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}


function mergeServices(context: CollectorServices | undefined, fallback: CollectorServices | undefined): CollectorServices {
  const out: CollectorServices = { ...(fallback ?? {}) }
  if (context !== undefined) {
    for (const key of Object.keys(context) as (keyof CollectorServices)[]) {
      const value = context[key]
      if (value !== undefined) out[key] = value
    }
  }
  return out
}


function emptyDshRecord(profile: string): DshConfigRecord {
  return { profile, files: [], entries: [], bundles: [], dependencies: {}, warnings: [] }
}


function warn(logger: SyncLogger | undefined, message: string): void {
  try {
    logger?.warn(message)
  } catch {
    // Logging must never break collection.
  }
}


function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new SyncError('cancelled', '快照采集已取消 / snapshot collection was cancelled')
  }
}


export function createSnapshotCollector(options: SnapshotCollectorOptions = {}): SnapshotCollector {
  const now = options.now ?? (() => new Date())

  const collect = async (context: CollectorContext, scopes: SectionScopes): Promise<ProfileSnapshot> => {
    throwIfAborted(context.signal)
    const logger = context.logger ?? options.logger
    const services = mergeServices(context.services, options.services)
    const warnings: string[] = []
    const recordWarning = (message: string): void => {
      if (warnings.includes(message)) return
      warnings.push(message)
      warn(logger, message)
    }

    const profile = context.profile
    const facts = await collectDshConfig({
      dshHome: context.dshHome,
      profilesRoot: context.profilesRoot,
      profile,
      configEditor: services.configEditor,
      logger,
      signal: context.signal,
    })
    for (const message of facts.record.warnings) recordWarning(message)
    const entries = facts.record.entries

    throwIfAborted(context.signal)
    const providerWarnings: string[] = []
    const providersResult = collectProviders(entries, providerWarnings)

    throwIfAborted(context.signal)
    const pluginsResult = await collectPlugins({
      profile,
      profileDir: facts.profileDir,
      dependencies: facts.dependencies,
      entries,
      pluginManager: services.pluginManager,
      platform: options.device?.platform ?? process.platform,
      logger,
      signal: context.signal,
    })
    for (const message of pluginsResult.warnings) recordWarning(message)

    throwIfAborted(context.signal)
    const configWarnings: string[] = []
    const mcpWarnings: string[] = []
    const pluginConfigs = collectPluginConfigs(pluginsResult.plugins, entries, { warnings: configWarnings })
    const mcp = collectMcpServers(entries, { warnings: mcpWarnings })
    for (const message of [...providerWarnings, ...configWarnings, ...mcpWarnings]) recordWarning(message)

    const snapshot: ProfileSnapshot = {
      schemaVersion: SCHEMA_VERSION,
      profile,
      device: options.device ?? fallbackDevice(context),
      generatedAt: now().toISOString(),
      dsh: scopes.dshConfig
        ? {
            profile: facts.record.profile,
            files: facts.record.files,
            entries,
            bundles: facts.bundles,
            dependencies: facts.dependencies,
            warnings: [...facts.record.warnings],
          }
        : emptyDshRecord(profile),
      providers: scopes.providers ? providersResult.providers : [],
      defaultModel: scopes.providers ? providersResult.defaultModel : null,
      plugins: scopes.plugins ? pluginsResult.plugins : [],
      pluginConfigs: scopes.pluginConfigs ? pluginConfigs : [],
      mcp: scopes.mcp ? mcp.servers : [],
    }

    try {
      logger?.info('collected the profile snapshot', {
        profile,
        files: snapshot.dsh.files.length,
        entries: snapshot.dsh.entries.length,
        providers: snapshot.providers.length,
        plugins: snapshot.plugins.length,
        pluginConfigs: snapshot.pluginConfigs.length,
        mcp: snapshot.mcp.length,
      })
    } catch {
      // Logging must never break collection.
    }
    return snapshot
  }

  return { collect }
}
