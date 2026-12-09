import type { AnyRemoteSection, DeviceSnapshotDocument, SectionId, StoreManifest, StoreSnapshot, StoreWriteResult, SyncBackend, SyncLogger } from '../types.js';
export declare const STORE_FILES: {
    readonly manifest: "manifest.json";
    readonly devicePrefix: "devices/";
    readonly profilePrefix: "profiles/";
};
export interface StoreContents {
    revision: string | null;
    files: Map<string, Uint8Array>;
    manifest: StoreManifest | null;
    profiles: Map<string, Map<SectionId, AnyRemoteSection>>;
    devices: Map<string, DeviceSnapshotDocument>;
}
export interface StoreChange {
    profile: string;
    sections: Partial<Record<SectionId, AnyRemoteSection>>;
    device?: DeviceSnapshotDocument;
    extraFiles?: Map<string, Uint8Array>;
    extraDeletions?: string[];
    message: string;
    trailers: Record<string, string>;
    rebuild?: (contents: StoreContents) => Promise<StoreChange | null>;
    dryRun?: boolean;
    signal?: AbortSignal;
}
export interface Repository {
    read(signal?: AbortSignal): Promise<StoreContents>;
    write(change: StoreChange): Promise<StoreWriteResult>;
}
export declare function createRepository(options: {
    backend: SyncBackend;
    logger: SyncLogger;
    generator: {
        name: string;
        version: string;
    };
    now?: () => Date;
}): Repository;
export declare function parseContents(snapshot: StoreSnapshot, logger: SyncLogger): StoreContents;
export declare function sectionPath(profile: string, section: SectionId): string;
export declare function contentsDigest(contents: StoreContents): string;
export declare function sectionItems<T>(document: AnyRemoteSection | undefined): Record<string, {
    value: T;
    deleted?: boolean;
    updatedAt: string;
    updatedBy: string;
}>;
