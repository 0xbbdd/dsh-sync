import type { AnyRemoteSection, AutoSyncConfig, ConnectionTestResult, DeviceInfo, HistoryEntry, LogEntry, OperationResult, PlanAction, ProfileSnapshot, SectionId, StatusView, SyncBackend, SyncConfig, SyncConfigView, SyncLogger, SyncPlan, SyncBaseline, BaselineEntry } from '../types.js';
import { hashOf, asConfigFile } from './sections.js';
import { parseContents } from './repository.js';
import type { CollectorServices, SnapshotCollector } from '../types.js';
import type { ConfigStore, StateStore, StorePaths } from '../state/store.js';
export interface SyncEngineDeps {
    logger: SyncLogger;
    configStore: ConfigStore;
    stateStore: StateStore;
    paths: StorePaths;
    dshHome: string;
    profilesRoot: string;
    activeProfile: string;
    availableProfiles: readonly string[];
    pluginVersion: string;
    dshVersion: string;
    device: DeviceInfo;
    env: NodeJS.ProcessEnv;
    collector: SnapshotCollector;
    services: CollectorServices;
    createBackend: (config: SyncConfig) => SyncBackend;
    onConfigChanged?: (config: SyncConfig) => void;
    now?: () => Date;
}
export interface PlanOptions {
    profile?: string | undefined;
    refresh?: boolean | undefined;
    signal?: AbortSignal | undefined;
}
export interface MutateOptions extends PlanOptions {
    confirmDestructive?: boolean | undefined;
    resolutions?: import('../types.js').ConflictResolution[] | undefined;
    itemIds?: string[] | undefined;
    message?: string | undefined;
}
export interface SyncEngine {
    status(options?: PlanOptions): Promise<StatusView>;
    saveConfig(input: unknown): Promise<SyncConfigView>;
    configView(): Promise<SyncConfigView>;
    testConnection(options?: {
        config?: SyncConfig | undefined;
        signal?: AbortSignal | undefined;
    }): Promise<ConnectionTestResult>;
    inventory(profile?: string): Promise<InventoryView>;
    diff(options: MutateOptions & {
        direction?: 'push' | 'pull' | 'two-way';
    }): Promise<{
        plan: SyncPlan;
        revision: string | null;
    }>;
    backup(options: MutateOptions): Promise<OperationResult>;
    previewRestore(options: PlanOptions): Promise<{
        plan: SyncPlan;
        revision: string | null;
        source: 'head' | 'snapshot';
    }>;
    restore(options: MutateOptions): Promise<OperationResult>;
    previewSync(options?: PlanOptions): Promise<{
        plan: SyncPlan;
        revision: string | null;
    }>;
    sync(options: MutateOptions): Promise<OperationResult>;
    history(options?: {
        limit?: number | undefined;
        signal?: AbortSignal | undefined;
    }): Promise<{
        entries: HistoryEntry[];
    }>;
    listSnapshots(options?: PlanOptions): Promise<SnapshotSummary[]>;
    rollback(options: MutateOptions & {
        revision: string;
    }): Promise<OperationResult>;
    setAutoSync(patch: Partial<AutoSyncConfig>): Promise<SyncConfigView>;
    logs(options?: {
        limit?: number | undefined;
    }): Promise<{
        entries: LogEntry[];
    }>;
    secretsStatus(options?: PlanOptions): Promise<SecretsStatusView>;
    unlockSecrets(options: {
        passphrase?: string | undefined;
        signal?: AbortSignal | undefined;
    }): Promise<{
        ok: boolean;
        refCount: number;
        createdAt: string;
    }>;
    setPassphrase(passphrase: string): Promise<{
        stored: boolean;
        source: 'file';
    }>;
    clearPassphrase(): Promise<{
        stored: boolean;
    }>;
    inspectPlugin(spec: string): Promise<PluginInspectView>;
    invalidate(): void;
    busy(): boolean;
    config(): Promise<SyncConfig>;
}
export interface InventoryView {
    profile: string;
    plugins: Array<{
        id: string;
        name: string;
        version: string | null;
        origin: string;
        enabled: boolean;
        restorable: boolean;
        installSpec: string | null;
        builtIn: boolean;
        syncable: boolean;
    }>;
    providers: Array<{
        id: string;
        displayName?: string;
        api?: string;
        baseURL?: string;
        models: number;
    }>;
    mcp: Array<{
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
    }>;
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
    pluginConfigs: number;
    hiddenOfficialPlugins: number;
    defaultModel: {
        provider?: string;
        model?: string;
    } | null;
    warnings: string[];
}
export interface SnapshotSummary {
    path: string;
    createdAt: string;
    deviceName: string;
    deviceId: string;
    operation: string;
    itemCount: number;
}
export interface SecretsStatusView {
    stored: boolean;
    createdAt?: string;
    refCount?: number;
    passphraseAvailable: boolean;
    passphraseSource?: 'env' | 'file' | 'explicit' | null;
    localRefs: string[];
    localRecords: string[];
}
export interface PluginInspectView {
    accepted: boolean;
    kind?: string;
    name?: string;
    version?: string;
    reason?: string;
}
export declare function createEngine(deps: SyncEngineDeps): SyncEngine;
export declare function isOfficialPlugin(plugin: {
    builtIn?: boolean;
    origin?: string;
}): boolean;
export declare function sectionEnabled(config: SyncConfig, section: SectionId): boolean;
export declare function isLocalAction(kind: PlanAction['kind']): boolean;
export declare function isPushAction(kind: PlanAction['kind']): boolean;
export declare function rebuildSection(input: {
    profile: string;
    section: SectionId;
    previous: AnyRemoteSection | undefined;
    fresh: AnyRemoteSection | undefined;
    actions: readonly PlanAction[];
    timestamp: string;
    device: DeviceInfo;
}): AnyRemoteSection | null;
export declare function buildBaseline(input: {
    profile: string;
    config: SyncConfig;
    previous: Record<string, Record<string, BaselineEntry>>;
    snapshot: ProfileSnapshot;
    remote: Map<SectionId, AnyRemoteSection>;
    revision: string | null;
    updatedAt: string;
    skippedKeys?: ReadonlySet<string>;
    secretsBaselineHash?: string | null | undefined;
}): SyncBaseline;
export declare const ENGINE_TITLES: {
    readonly zh: "DSH 配置与插件同步";
    readonly en: "DSH Config & Plugin Sync";
};
export { parseContents, hashOf, asConfigFile };
