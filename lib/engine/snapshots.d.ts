import type { JsonValue, SectionId } from '../types.js';
export declare const SNAPSHOT_KEEP = 20;
export interface SnapshotItem {
    value: JsonValue;
    deleted?: boolean;
    updatedAt: string;
    updatedBy: string;
}
export interface RollbackSnapshot {
    schemaVersion: number;
    profile: string;
    createdAt: string;
    deviceId: string;
    deviceName: string;
    operation: string;
    sections: Partial<Record<SectionId, Record<string, SnapshotItem>>>;
}
export declare function snapshotPath(profile: string, deviceId: string, createdAt: string): string;
export declare function createSnapshot(options: {
    profile: string;
    deviceId: string;
    deviceName: string;
    operation: string;
    sections: Partial<Record<SectionId, Record<string, SnapshotItem>>>;
    createdAt: string;
}): RollbackSnapshot;
export declare function encodeSnapshot(snapshot: RollbackSnapshot): Uint8Array;
export declare function parseSnapshot(bytes: Uint8Array): RollbackSnapshot | null;
export declare function pruneSnapshotPaths(paths: readonly string[], profile: string, deviceId: string): string[];
