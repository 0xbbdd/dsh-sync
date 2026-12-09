export declare const SCHEMA_VERSION = 1;
export type JsonValue = null | boolean | number | string | JsonValue[] | {
    [key: string]: JsonValue;
};
export type JsonObject = {
    [key: string]: JsonValue;
};
export type SectionId = 'dsh-config' | 'providers' | 'plugins' | 'plugin-configs' | 'secrets' | 'mcp';
export declare const SECTION_IDS: readonly SectionId[];
export declare const SECTION_LABELS: Record<SectionId, string>;
export interface SectionScopes {
    dshConfig: boolean;
    providers: boolean;
    plugins: boolean;
    pluginConfigs: boolean;
    secrets: boolean;
    mcp: boolean;
}
export declare function defaultScopes(): SectionScopes;
export interface DeviceInfo {
    id: string;
    name: string;
    platform: string;
    arch: string;
    dshVersion: string;
    pluginVersion: string;
}
export type ConfigFileKind = 'home-patch' | 'profile-patch' | 'profile-cordis' | 'profile-package';
export interface ConfigFileRecord {
    path: string;
    kind: ConfigFileKind;
    sha256: string;
    size: number;
    content: string;
}
export interface ConfigEntryRecord {
    id: string;
    name?: string;
    patchId?: string;
    disabled?: boolean;
    config: JsonObject;
    redacted: string[];
}
export interface DshConfigRecord {
    profile: string;
    files: ConfigFileRecord[];
    entries: ConfigEntryRecord[];
    bundles: string[];
    dependencies: Record<string, string>;
    warnings: string[];
}
export interface ProviderRecord {
    id: string;
    entryId: string;
    displayName?: string;
    api?: string;
    baseURL?: string;
    apiKeyEnv?: string;
    models: string[];
    modelDefinitions?: JsonValue;
    extra: JsonObject;
}
export interface ModelSelectionRecord {
    provider?: string;
    model?: string;
    entryId?: string;
}
export type PluginOrigin = 'npm' | 'git' | 'local-path' | 'tarball' | 'official' | 'unknown';
export interface PluginRowRecord {
    entryId?: string;
    rowId?: string;
    moduleName: string;
    enabled: boolean;
}
export interface PluginRecord {
    id: string;
    name: string;
    displayName?: string;
    version: string | null;
    origin: PluginOrigin;
    source?: string;
    installSpec: string | null;
    installMethod?: McpInstallMethod;
    enabled: boolean;
    builtIn: boolean;
    syncable: boolean;
    restorable: boolean;
    profile: string;
    platform: string;
    rows: PluginRowRecord[];
    error?: string;
}
export type McpInstallMethod = 'npx' | 'uvx' | 'pip' | 'npm' | 'binary' | 'http' | 'docker' | 'unknown';
export interface PluginConfigRecord {
    pluginId: string;
    moduleName: string;
    entryIds: string[];
    values: JsonObject;
    redacted: string[];
}
export interface SecretRefRecord {
    ref: string;
    source: 'store' | 'environment' | 'unknown';
}
export interface SecretRecordEntry {
    key: string;
    kind: 'api-key' | 'grant';
    payload: JsonValue;
}
export interface SecretsPayload {
    refs: SecretRefRecord[];
    values: Record<string, string>;
    records: SecretRecordEntry[];
}
export interface SecretsEnvelope {
    v: number;
    kdf: {
        name: 'scrypt';
        N: number;
        r: number;
        p: number;
        salt: string;
    };
    cipher: {
        name: 'aes-256-gcm';
        iv: string;
        tag: string;
    };
    data: string;
    createdAt: string;
    deviceId: string;
    refCount: number;
}
export interface SecretsSection {
    envelope: SecretsEnvelope | null;
}
export interface McpServerRecord {
    id: string;
    serverName: string;
    entryId: string;
    transport: 'stdio' | 'streamable-http' | 'sse' | 'unknown';
    installMethod: McpInstallMethod;
    packageName?: string;
    packageVersion?: string;
    command?: string;
    args: string[];
    cwd?: string;
    url?: string;
    headerNames: string[];
    envNames: string[];
    config: JsonObject;
    enabled: boolean;
}
export interface ProfileSnapshot {
    schemaVersion: number;
    profile: string;
    device: DeviceInfo;
    generatedAt: string;
    dsh: DshConfigRecord;
    providers: ProviderRecord[];
    defaultModel: ModelSelectionRecord | null;
    plugins: PluginRecord[];
    pluginConfigs: PluginConfigRecord[];
    mcp: McpServerRecord[];
}
export interface Provenance {
    updatedAt: string;
    updatedBy: string;
}
export interface RemoteItem<T> extends Provenance {
    value: T;
    deleted?: boolean;
}
export interface RemoteSection<T> {
    schemaVersion: number;
    profile: string;
    section: SectionId;
    revision: number;
    updatedAt: string;
    items: Record<string, RemoteItem<T>>;
}
export type AnyRemoteSection = RemoteSection<DshSectionValue> | RemoteSection<ProviderRecord> | RemoteSection<PluginRecord> | RemoteSection<PluginConfigRecord> | RemoteSection<McpServerRecord> | RemoteSection<SecretsEnvelope>;
export interface DshSectionValue {
    files: ConfigFileRecord[];
    entries: ConfigEntryRecord[];
    bundles: string[];
    dependencies: Record<string, string>;
}
export interface StoreManifest {
    schemaVersion: number;
    generator: {
        name: string;
        version: string;
    };
    createdAt: string;
    updatedAt: string;
    revision: number;
    devices: string[];
    profiles: Record<string, ProfileSummary>;
    digests: Record<string, string>;
}
export interface ProfileSummary extends Provenance {
    sections: Partial<Record<SectionId, {
        revision: number;
        count: number;
    }>>;
}
export interface DeviceSnapshotDocument {
    schemaVersion: number;
    device: DeviceInfo;
    profiles: Record<string, ProfileSnapshot>;
    updatedAt: string;
}
export type BackendKind = 'git' | 'webdav' | 's3';
export type GitAuthMode = 'credential-helper' | 'ssh' | 'https-token';
export interface GitBackendConfig {
    kind: 'git';
    repoUrl: string;
    branch: string;
    authMode: GitAuthMode;
    tokenEnvVar: string;
    username: string;
}
export interface WebdavBackendConfig {
    kind: 'webdav';
    url: string;
    username: string;
    password: string;
    token: string;
}
export interface S3BackendConfig {
    kind: 's3';
    endpoint: string;
    region: string;
    bucket: string;
    prefix: string;
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
    forcePathStyle: boolean;
}
export type BackendConfig = GitBackendConfig | WebdavBackendConfig | S3BackendConfig;
export type AutoSyncMode = 'two-way' | 'backup' | 'restore';
export interface AutoSyncConfig {
    enabled: boolean;
    mode: AutoSyncMode;
    intervalMinutes: number;
    startupDelayMs: number;
    onStartup: boolean;
    onPluginChange: boolean;
    debounceMs: number;
}
export interface SyncConfig {
    backendKind: BackendKind;
    git: GitBackendConfig;
    webdav: WebdavBackendConfig;
    s3: S3BackendConfig;
    profiles: string[];
    scopes: SectionScopes;
    passphraseEnvVar: string;
    excluded: Record<SectionId, string[]>;
    autoSync: AutoSyncConfig;
    deviceName: string;
}
export interface SyncConfigView extends SyncConfig {
    passphraseAvailable: boolean;
    passphraseSource?: 'env' | 'file' | 'explicit' | null;
    tokenAvailable: boolean;
    device: DeviceInfo;
    activeProfile: string;
    availableProfiles: string[];
    dataDir: string;
}
export type DiffKind = 'identical' | 'local-only' | 'remote-only' | 'changed' | 'deleted-remote' | 'deleted-local' | 'unsupported';
export interface ItemDiff {
    section: SectionId;
    id: string;
    name: string;
    kind: DiffKind;
    fields: string[];
    destructive: boolean;
    conflict?: ConflictInfo;
}
export interface ConflictInfo {
    section: SectionId;
    id: string;
    name: string;
    reason: string;
    fields: string[];
    local?: JsonValue;
    remote?: JsonValue;
    base?: JsonValue;
    remoteDevice?: string;
    remoteUpdatedAt?: string;
}
export type ConflictChoice = 'local' | 'remote' | 'skip';
export interface ConflictResolution {
    section: SectionId;
    id: string;
    choice: ConflictChoice;
}
export type PlanActionKind = 'install-plugin' | 'upgrade-plugin' | 'downgrade-plugin' | 'enable-plugin' | 'disable-plugin' | 'remove-plugin' | 'remove-local-item' | 'write-plugin-config' | 'write-provider' | 'write-dsh-config' | 'write-mcp' | 'write-secret' | 'push-plugin' | 'push-plugin-config' | 'push-provider' | 'push-dsh-config' | 'push-mcp' | 'push-secret' | 'remove-remote-item';
export interface PlanAction {
    kind: PlanActionKind;
    section: SectionId;
    id: string;
    name: string;
    detail: string;
    destructive: boolean;
    installSpec?: string;
    version?: string;
    enabled?: boolean;
    values?: JsonObject;
    value?: JsonValue;
    from?: string;
    preferRemote?: boolean;
}
export interface SyncPlan {
    direction: 'push' | 'pull' | 'two-way';
    profile: string;
    generatedAt: string;
    actions: PlanAction[];
    conflicts: ConflictInfo[];
    diffs: ItemDiff[];
    requiresConfirmation: boolean;
    warnings: string[];
    localItemCount: number;
    remoteItemCount: number;
}
export interface ActionOutcome {
    action: PlanAction;
    ok: boolean;
    skipped?: boolean;
    detail?: string;
    error?: string;
}
export interface OperationResult {
    ok: boolean;
    operation: 'backup' | 'restore' | 'sync' | 'rollback';
    startedAt: string;
    finishedAt: string;
    revision: string | null;
    pushed: boolean;
    noChanges: boolean;
    actionOutcomes: ActionOutcome[];
    warnings: string[];
    error?: string;
    restartRequired?: boolean;
}
export type SyncState = 'not-configured' | 'synced' | 'ahead' | 'behind' | 'diverged' | 'conflict' | 'error' | 'syncing' | 'unknown';
export interface LastOperation {
    operation: 'backup' | 'restore' | 'sync' | 'rollback';
    at: string;
    ok: boolean;
    error?: string;
    revision?: string | null;
    changedItems?: number;
}
export interface StatusView {
    state: SyncState;
    config: SyncConfigView;
    branch: string;
    lastSyncAt: string | null;
    lastRevision: string | null;
    lastOperation: LastOperation | null;
    localItemCount: number;
    remoteItemCount: number | null;
    pendingUploads: number;
    pendingDownloads: number;
    conflictCount: number;
    lastError: string | null;
    warnings: string[];
    autoSyncFailures: number;
    busy: boolean;
    connection: ConnectionTestResult | null;
    sections: SectionStatus[];
}
export interface SectionStatus {
    section: SectionId;
    enabled: boolean;
    localCount: number;
    remoteCount: number | null;
    changedCount: number;
    conflictCount: number;
    lastUpdatedAt: string | null;
    blocked?: string;
}
export interface ConnectionTestResult {
    ok: boolean;
    at: string;
    kind: BackendKind;
    revision: string | null;
    message: string;
    authMethod?: string;
}
export interface HistoryEntry {
    commit: string;
    shortCommit: string;
    date: string;
    author: string;
    subject: string;
    operation: string;
    deviceId?: string;
    deviceName?: string;
    profile?: string;
    itemCount?: number;
    result?: string;
}
export interface CommitTrailers {
    operation: string;
    deviceId: string;
    deviceName: string;
    profile: string;
    result: string;
    itemCount: string;
    [key: string]: string;
}
export interface BaselineEntry {
    hash: string;
    value: JsonValue;
}
export interface SyncBaseline {
    profile: string;
    revision: string | null;
    updatedAt: string;
    sections: Record<string, Record<string, BaselineEntry>>;
}
export interface PendingConflict {
    section: SectionId;
    conflict: ConflictInfo;
    detectedAt: string;
}
export interface LocalState {
    schemaVersion: number;
    device: DeviceInfo;
    lastSyncAt: string | null;
    lastRevision: string | null;
    lastOperation: LastOperation | null;
    lastError: string | null;
    baselines: Record<string, SyncBaseline>;
    conflicts: PendingConflict[];
    connection: ConnectionTestResult | null;
    autoSyncFailures: number;
}
export interface LogEntry {
    at: string;
    level: 'debug' | 'info' | 'warn' | 'error';
    message: string;
    details?: JsonValue;
}
export interface SyncLogger {
    debug(message: string, details?: JsonValue): void;
    info(message: string, details?: JsonValue): void;
    warn(message: string, details?: JsonValue): void;
    error(message: string, details?: JsonValue): void;
    recent(limit?: number): LogEntry[];
}
export interface StoreSnapshot {
    revision: string | null;
    files: Map<string, Uint8Array>;
}
export interface StoreWriteRequest {
    files: Map<string, Uint8Array>;
    deletions: string[];
    message: string;
    trailers: CommitTrailers;
    expectedRevision: string | null;
    signal?: AbortSignal;
}
export interface StoreWriteResult {
    changed: boolean;
    revision: string | null;
    changedFiles: string[];
    retried: boolean;
}
export interface SyncBackend {
    readonly kind: BackendKind;
    readonly destination: string;
    read(signal?: AbortSignal): Promise<StoreSnapshot>;
    write(request: StoreWriteRequest): Promise<StoreWriteResult>;
    history(options?: {
        limit?: number;
        signal?: AbortSignal;
    }): Promise<HistoryEntry[]>;
    testConnection(signal?: AbortSignal): Promise<ConnectionTestResult>;
}
export interface CollectorServices {
    pluginManager?: unknown;
    configEditor?: unknown;
    settings?: unknown;
    credentials?: unknown;
    profileContext?: unknown;
}
export interface CollectorContext {
    dshHome: string;
    profilesRoot: string;
    profile: string;
    services: CollectorServices;
    logger: SyncLogger;
    pluginVersion: string;
    dshVersion: string;
    signal?: AbortSignal;
}
export interface SnapshotCollector {
    collect(context: CollectorContext, scopes: SectionScopes): Promise<ProfileSnapshot>;
}
export interface LocalApplier {
    apply(action: PlanAction, context: CollectorContext): Promise<ActionOutcome>;
    installSpecFor(pluginId: string): string | null;
}
