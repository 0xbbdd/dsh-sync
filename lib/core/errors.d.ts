export type SyncErrorCode = 'not-configured' | 'invalid-config' | 'unsupported-backend' | 'auth-required' | 'auth-failed' | 'network' | 'not-found' | 'conflict' | 'conflict-present' | 'confirmation-required' | 'passphrase-required' | 'passphrase-invalid' | 'read-only' | 'busy' | 'cancelled' | 'unsupported' | 'internal';
export declare class SyncError extends Error {
    readonly code: SyncErrorCode;
    readonly details?: unknown;
    constructor(code: SyncErrorCode, message: string, details?: unknown);
}
export declare function errorMessage(error: unknown): string;
export declare function toSyncError(error: unknown): SyncError;
export declare function isSyncErrorCode(value: string): value is SyncErrorCode;
