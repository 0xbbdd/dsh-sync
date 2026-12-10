import type { BackendKind, ConflictResolution, ConnectionTestResult, HistoryEntry, JsonObject, LogEntry, OperationResult, SectionId, StatusView, SyncConfig, SyncPlan } from '../types.js';
export declare const API_PREFIX = "/api/dsh-sync";
export declare const LEGACY_API_PREFIX = "/api/dsh-configandplugin-sync";
export interface ApiOk<T> {
    ok: true;
    value: T;
}
export interface ApiError {
    code: string;
    message: string;
    details?: unknown;
}
export interface ApiFailure {
    ok: false;
    error: ApiError;
}
export type ApiEnvelope<T> = ApiOk<T> | ApiFailure;
export type ApiRoute = 'status' | 'config/save' | 'connection/test' | 'sections/list' | 'inventory' | 'diff' | 'backup' | 'restore/preview' | 'restore' | 'sync/preview' | 'sync' | 'history' | 'rollback' | 'auto-sync' | 'logs' | 'secrets/status' | 'secrets/unlock' | 'secrets/passphrase' | 'plugin/inspect';
export interface StatusRequest {
    refresh?: boolean;
}
export interface ConfigSaveRequest {
    config: SyncConfig;
}
export interface ConnectionTestRequest {
    backendKind?: BackendKind;
    config?: SyncConfig;
}
export interface DiffRequest {
    direction?: 'push' | 'pull' | 'two-way';
    profile?: string;
}
export interface RestorePreviewRequest {
    profile?: string;
    refresh?: boolean;
}
export interface SyncPreviewRequest {
    profile?: string;
    refresh?: boolean;
}
export interface DiffResponse {
    plan: SyncPlan;
    revision: string | null;
}
export interface BackupRequest {
    message?: string;
    confirmDestructive?: boolean;
    profile?: string;
}
export interface RestoreRequest {
    resolutions?: ConflictResolution[];
    confirmDestructive?: boolean;
    profile?: string;
    itemIds?: string[];
}
export interface SyncRequest {
    resolutions?: ConflictResolution[];
    confirmDestructive?: boolean;
    profile?: string;
}
export interface HistoryRequest {
    limit?: number;
}
export interface RollbackRequest {
    revision: string;
    resolutions?: ConflictResolution[];
    confirmDestructive?: boolean;
}
export interface AutoSyncRequest {
    enabled?: boolean;
    mode?: 'two-way' | 'backup' | 'restore';
    intervalMinutes?: number;
    startupDelayMs?: number;
    onStartup?: boolean;
    onPluginChange?: boolean;
    debounceMs?: number;
}
export interface AutoSyncResponse {
    config: StatusView['config'];
}
export interface LogsRequest {
    limit?: number;
}
export interface LogsResponse {
    entries: LogEntry[];
}
export interface HistoryResponse {
    entries: HistoryEntry[];
}
export interface ConfigSaveResponse {
    config: StatusView['config'];
}
export interface SecretsStatusResponse {
    stored: boolean;
    createdAt?: string;
    refCount?: number;
    passphraseAvailable: boolean;
    passphraseSource?: 'env' | 'file' | 'explicit' | null;
    localRefs: string[];
    localRecords: string[];
}
export interface SecretsUnlockRequest {
    passphrase?: string;
}
export interface SecretsUnlockResponse {
    ok: boolean;
    refCount: number;
    createdAt: string;
}
export interface PassphraseSaveRequest {
    passphrase?: string;
    clear?: boolean;
}
export interface PassphraseSaveResponse {
    stored: boolean;
}
export interface PluginInspectRequest {
    spec: string;
}
export interface PluginInspectResponse {
    accepted: boolean;
    kind?: string;
    name?: string;
    version?: string;
    reason?: string;
}
export interface SectionsListResponse {
    sections: StatusView['sections'];
}
export interface InventoryPluginRow {
    id: string;
    name: string;
    version: string | null;
    origin: string;
    enabled: boolean;
    installSpec: string | null;
    restorable: boolean;
    builtIn: boolean;
    syncable: boolean;
}
export interface InventoryProviderRow {
    id: string;
    displayName?: string;
    api?: string;
    baseURL?: string;
    models: number;
}
export interface InventoryMcpRow {
    id: string;
    serverName: string;
    transport: string;
    installMethod: string;
    packageName?: string;
    packageVersion?: string;
    command?: string;
    url?: string;
    headerNames: string[];
    envNames: string[];
    enabled: boolean;
}
export interface InventoryResponse {
    profile: string;
    plugins: InventoryPluginRow[];
    providers: InventoryProviderRow[];
    mcp: InventoryMcpRow[];
    secrets: {
        refs: number;
        records: number;
        encrypted: boolean;
    };
    dsh: {
        files: number;
        entries: number;
        bundles: number;
    };
    pluginConfigs?: number;
    hiddenOfficialPlugins?: number;
    defaultModel?: {
        provider?: string;
        model?: string;
    } | null;
    warnings?: string[];
}
export interface OperationResponse {
    result: OperationResult;
}
export type JsonRecord = JsonObject;
export type WireSectionId = SectionId;
export type ConnectionTestResponse = ConnectionTestResult;
