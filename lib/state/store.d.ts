import type { AutoSyncConfig, DeviceInfo, LocalState, SectionScopes, SyncConfig } from '../types.js';
export interface StorePaths {
    dataDir: string;
    configPath: string;
    statePath: string;
    logPath: string;
    workDir: string;
    tempDir: string;
}
export declare function resolveStorePaths(dshHome: string): StorePaths;
export interface StoreMigration {
    from: string;
    to: string;
}
export declare function migrateLegacyStoreDirectory(paths: StorePaths, dshHome: string): Promise<StoreMigration | null>;
export declare function ensureStoreDirs(paths: StorePaths): Promise<void>;
export declare function defaultAutoSync(): AutoSyncConfig;
export declare function defaultSectionScopes(): SectionScopes;
export declare function defaultConfig(activeProfile: string, availableProfiles: readonly string[]): SyncConfig;
export declare function defaultDeviceName(): string;
export declare function createDeviceInfo(options: {
    existing: DeviceInfo | null;
    name: string;
    dshVersion: string;
    pluginVersion: string;
}): DeviceInfo;
export declare function defaultState(device: DeviceInfo): LocalState;
export declare function normalizeConfig(input: unknown, activeProfile: string, availableProfiles: readonly string[]): SyncConfig;
export declare class ConfigStore {
    readonly path: string;
    private readonly normalize;
    constructor(path: string, normalize: (input: unknown) => SyncConfig);
    read(): Promise<SyncConfig>;
    write(config: SyncConfig): Promise<void>;
    get displayPath(): string;
}
export declare class StateStore {
    readonly path: string;
    private readonly fresh;
    constructor(path: string, fresh: () => LocalState);
    read(): Promise<LocalState>;
    write(state: LocalState): Promise<void>;
}
export declare function normalizeEnvName(value: unknown, fallback: string): string;
export declare function profileDir(dshHome: string, profile: string): string;
export declare function profileNameOf(dir: string): string;
