import type { DshConfigRecord, SyncLogger } from '../types.js';
export interface ProfilePackageFacts {
    dependencies: Record<string, string>;
    bundles: string[];
}
export interface DshConfigReadOptions {
    dshHome: string;
    profilesRoot?: string;
    profile: string;
    configEditor?: unknown;
    logger?: SyncLogger;
    signal?: AbortSignal;
}
export interface DshConfigReadResult {
    record: DshConfigRecord;
    profileDir: string | null;
    dependencies: Record<string, string>;
    bundles: string[];
    entriesSource: 'config-editor' | 'patch' | 'none';
}
export declare function parseProfilePackage(text: string): ProfilePackageFacts | null;
export interface FormatDshConfigFilesOptions {
    dshHome: string;
    profilesRoot?: string;
    profile: string;
    signal?: AbortSignal;
}
export interface FormatDshConfigFilesResult {
    changed: string[];
}
export declare function formatDshConfigFiles(options: FormatDshConfigFilesOptions): Promise<FormatDshConfigFilesResult>;
export declare function collectDshConfig(options: DshConfigReadOptions): Promise<DshConfigReadResult>;
