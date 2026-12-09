export type DshService = Record<string, unknown>;
export interface DshLogger {
    debug(...args: unknown[]): void;
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
}
export type DshDisposer = () => void | Promise<void>;
export interface DshContext {
    logger: DshLogger;
    get(name: string): DshService | undefined;
    inject(deps: readonly string[], callback: (ctx: DshContext) => void): DshDisposer;
    effect(callback: () => DshDisposer | void, label?: string): DshDisposer;
    on(event: string, callback: (...args: never[]) => void): DshDisposer;
    timeout(callback: () => void, delayMs: number): DshDisposer;
    interval(callback: () => void, delayMs: number): DshDisposer;
    provide?(name: string, value: unknown): void;
}
export type DshLocalizedText = string | {
    en: string;
    [locale: string]: string;
};
export interface DshPluginMeta {
    title?: DshLocalizedText;
    description?: DshLocalizedText;
    icon?: string;
    error?: string;
}
export interface DshPluginInfo {
    entryId: string;
    moduleName: string;
    meta?: DshPluginMeta;
    enabled: boolean;
    fiberPhase?: 'pending' | 'loading' | 'active' | 'failed' | 'unloading' | null;
    diagnostic?: string;
    patchId?: string;
    readOnlyReason?: string;
}
export interface DshBundleRowInfo {
    rowId: string;
    moduleName: string;
    meta?: DshPluginMeta;
    entryId?: string;
}
export interface DshBundleInfo {
    name: string;
    official: boolean;
    availability: 'installation' | 'profile' | 'missing';
    installTarget?: {
        spec: string;
        version: string;
    };
    version?: string;
    meta?: DshPluginMeta;
    description?: string;
    enabled: boolean;
    installed: boolean;
    source?: string;
    optional: boolean;
    removable: boolean;
    updatable?: boolean;
    readOnlyReason?: string;
    error?: {
        code: string;
        diagnostic?: string;
    };
    rows: DshBundleRowInfo[];
    overrides: string[];
}
export interface DshPackageResult {
    exitCode: number;
    output: string;
    truncated: boolean;
    logPath: string;
    kind?: string;
    timedOut?: boolean;
}
export interface DshChangeResult {
    changed: boolean;
    application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled';
    restartReason?: string;
    stage: 'install' | 'enable' | 'remove';
    target: string;
    enabled?: boolean;
    error?: {
        code: string;
        diagnostic?: string;
    };
    warnings?: string[];
    packageResult?: DshPackageResult;
    bundle?: string;
    version?: string;
    pendingBuilds?: string[];
    approvedBuilds?: string[];
}
export type DshPluginSpecInspection = {
    status: 'accepted';
    kind: 'registry' | 'path' | 'git' | 'tarball';
    name?: string;
    version?: string;
    description?: string;
    bundle: boolean | null;
    registry?: string | null;
    host?: string;
} | {
    status: 'refused';
    problem: string;
    reason: string;
    registries?: readonly string[];
};
export interface DshPluginManager {
    listPlugins(): Promise<DshPluginInfo[]>;
    listBundles(): Promise<DshBundleInfo[]>;
    inspect(spec: string, options?: {
        registry?: string | null;
    }, signal?: AbortSignal): Promise<DshPluginSpecInspection>;
    installBundle(spec: string, options?: {
        enabled?: boolean;
        saveExact?: boolean;
        requestId?: string;
        approvedBuilds?: string[];
        registry?: string | null;
    }): Promise<DshChangeResult>;
    removeBundle(name: string): Promise<DshChangeResult>;
    setBundleEnabled(name: string, enabled: boolean): Promise<DshChangeResult>;
    setPluginEnabled(id: string, enabled: boolean): Promise<DshChangeResult>;
    listVersions?(name: string, options?: {
        registry?: string | null;
    }, signal?: AbortSignal): Promise<unknown>;
    registries?(): Promise<{
        registry?: string | null;
        fallbackRegistries?: readonly string[];
    }>;
}
export interface DshSettingsDescriptor {
    ns: string;
    autoGenerate: boolean;
    schema: unknown;
    value: unknown;
    revision: number;
    base?: unknown;
    user?: unknown;
    applies: 'live';
    secrets?: {
        path: string[];
        set: boolean;
    }[];
}
export type DshSettingsPathOp = {
    op: 'set';
    path: readonly string[];
    value: unknown;
} | {
    op: 'unset';
    path: readonly string[];
};
export interface DshSettingsService {
    describe(options?: {
        redactSecrets?: boolean;
    }): DshSettingsDescriptor[];
    update(ns: string, patch: object, expectedRevision?: number): Promise<void>;
    replace(ns: string, section: object, expectedRevision?: number): Promise<void>;
    mutate(ns: string, ops: readonly DshSettingsPathOp[], expectedRevision?: number): Promise<void>;
    prepareDocument?(): Promise<string | undefined>;
}
export interface DshLoaderEntry {
    id: string;
    name?: string;
    patchId?: string;
    config?: Record<string, unknown>;
    disabled?: boolean;
    [key: string]: unknown;
}
export interface DshConfigEditor {
    entries(): DshLoaderEntry[];
    configuration(): Array<{
        entry: DshLoaderEntry;
        inherited: Record<string, unknown>;
        override: Record<string, unknown>;
    }>;
    edit(entry: DshLoaderEntry, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<void>;
}
export interface DshApiKeyRecord {
    readonly kind: 'api-key';
    readonly key?: string;
    readonly env?: Readonly<Record<string, string>>;
}
export interface DshGrantRecord {
    readonly kind: 'grant';
    readonly payload: unknown;
}
export type DshCredentialRecord = DshApiKeyRecord | DshGrantRecord;
export interface DshCredentials {
    resolve(ref: string): Promise<{
        value: string;
        source: string;
    } | undefined>;
    describe(ref: string): Promise<{
        configured: boolean;
        source?: string;
        writable: boolean;
    }>;
    set(ref: string, value: string): Promise<void>;
    unset(ref: string): Promise<void>;
    listRecords?(): Promise<readonly {
        key: string;
        kind: DshCredentialRecord['kind'];
    }[]>;
    readRecord?(key: string): Promise<DshCredentialRecord | undefined>;
    modifyRecord?(key: string, mutate: (current: DshCredentialRecord | undefined) => Promise<DshCredentialRecord | undefined>): Promise<DshCredentialRecord | undefined>;
    deleteRecord?(key: string): Promise<void>;
}
export interface DshConnection {
    fetch?: {
        register(route: {
            path: string;
            methods: readonly string[];
            requestBody: 'buffered' | 'streaming';
            fetch: (request: Request) => Promise<Response>;
        }): DshDisposer;
    };
}
export interface DshProfileContext {
    name?: string;
    dir?: string;
    installAnchor?: string;
}
export interface DshToolRegistry {
    register(definition: unknown): DshDisposer;
}
