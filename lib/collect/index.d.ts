import { type CollectorServices, type DeviceInfo, type SnapshotCollector, type SyncLogger } from '../types.js';
export { collectDshConfig, parseProfilePackage } from './dsh-config.js';
export type { DshConfigReadOptions, DshConfigReadResult, ProfilePackageFacts } from './dsh-config.js';
export { JS_EXPRESSION_PREFIX, entryConfigToYamlValue, encodeJsExpressions, isJsExpressionString, readEntryRecords, readRawEntries, toConfigEntryRecord, toConfigEntryRecords, } from './entries.js';
export type { RawEntry, ReadEntriesOptions, ReadEntriesResult } from './entries.js';
export { collectMcpServers, findPackageSpec, inferInstallMethod, parsePackageSpec, redactArgs } from './mcp.js';
export type { McpCollectOptions, McpCollectResult } from './mcp.js';
export { collectPluginConfigs } from './plugin-configs.js';
export type { PluginConfigsCollectOptions } from './plugin-configs.js';
export { collectPlugins } from './plugins.js';
export type { PatchEntryRef, PluginsCollectOptions, PluginsCollectResult } from './plugins.js';
export { collectProviders, modelIds } from './providers.js';
export type { ProvidersResult } from './providers.js';
export { credentialsDocumentPath, isCredentialRecordKey, isCredentialReference, MinimalYamlError, parseCredentialsDocument, parseMinimalYaml, readSecrets, serializeCredentialsDocument, writeSecrets, } from './secrets.js';
export type { MinimalYamlValue, ParsedCredentialsDocument, SecretsReadOptions, SecretsReadResult, SecretsWriteOptions, SecretsWriteResult, StoredCredentialRecord, } from './secrets.js';
export interface SnapshotCollectorOptions {
    device?: DeviceInfo;
    services?: CollectorServices;
    logger?: SyncLogger;
    now?: () => Date;
}
export declare function createSnapshotCollector(options?: SnapshotCollectorOptions): SnapshotCollector;
