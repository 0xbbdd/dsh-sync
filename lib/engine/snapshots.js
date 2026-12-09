import { SCHEMA_VERSION } from '../types.js';
export const SNAPSHOT_KEEP = 20;
export function snapshotPath(profile, deviceId, createdAt) {
    const stamp = createdAt.replace(/[:.]/g, '-');
    return `snapshots/${profile}/${deviceId}/${stamp}.json`;
}
export function createSnapshot(options) {
    return {
        schemaVersion: SCHEMA_VERSION,
        profile: options.profile,
        createdAt: options.createdAt,
        deviceId: options.deviceId,
        deviceName: options.deviceName,
        operation: options.operation,
        sections: options.sections,
    };
}
export function encodeSnapshot(snapshot) {
    return new TextEncoder().encode(`${JSON.stringify(snapshot, null, 2)}\n`);
}
export function parseSnapshot(bytes) {
    try {
        const parsed = JSON.parse(new TextDecoder().decode(bytes));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
            return null;
        const record = parsed;
        if (typeof record.createdAt !== 'string' || typeof record.profile !== 'string')
            return null;
        if (record.sections === null || typeof record.sections !== 'object')
            return null;
        return {
            schemaVersion: typeof record.schemaVersion === 'number' ? record.schemaVersion : SCHEMA_VERSION,
            profile: record.profile,
            createdAt: record.createdAt,
            deviceId: typeof record.deviceId === 'string' ? record.deviceId : 'unknown',
            deviceName: typeof record.deviceName === 'string' ? record.deviceName : 'unknown',
            operation: typeof record.operation === 'string' ? record.operation : 'unknown',
            sections: record.sections,
        };
    }
    catch {
        return null;
    }
}
export function pruneSnapshotPaths(paths, profile, deviceId) {
    const prefix = `snapshots/${profile}/${deviceId}/`;
    const mine = paths.filter(path => path.startsWith(prefix) && path.endsWith('.json')).sort();
    if (mine.length <= SNAPSHOT_KEEP)
        return [];
    return mine.slice(0, mine.length - SNAPSHOT_KEEP);
}
