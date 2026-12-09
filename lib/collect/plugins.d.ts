import type { ConfigEntryRecord, PluginRecord, SyncLogger } from '../types.js';
export interface PatchEntryRef {
    id: string;
    name?: string;
    disabled?: boolean;
}
export interface PluginsCollectOptions {
    profile: string;
    profileDir: string | null;
    dependencies: Record<string, string>;
    entries?: readonly ConfigEntryRecord[];
    pluginManager?: unknown;
    platform?: string;
    logger?: SyncLogger;
    signal?: AbortSignal;
}
export interface PluginsCollectResult {
    plugins: PluginRecord[];
    warnings: string[];
    source: 'plugin-manager' | 'profile-manifest';
}
export declare function parseGithubRemote(url: string): {
    owner: string;
    repo: string;
} | null;
export interface CheckoutFacts {
    root: string;
    relativeDir: string;
    remoteUrl: string | null;
    github: {
        owner: string;
        repo: string;
    } | null;
    commit: string | null;
    branch: string | null;
    pushed: boolean;
    hasMain: boolean;
    rootPackage: boolean;
}
export declare function inspectCheckout(pluginDir: string, options: {
    packageName: string;
    mainFile?: string | undefined;
}): Promise<CheckoutFacts | null>;
export declare function resolveRestorableCheckout(name: string, localPath: string): Promise<{
    source: string;
    installSpec: string;
} | null>;
export declare function collectPlugins(options: PluginsCollectOptions): Promise<PluginsCollectResult>;
