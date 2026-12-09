import type { ApiError } from './api-types.js';
import type { DshContext, DshDisposer } from '../dsh.js';
import type { SyncEngine } from '../engine/index.js';
import type { ConnectionTestResult, SyncConfig, SyncConfigView, SyncLogger } from '../types.js';
export declare function blankSecrets(view: SyncConfigView): SyncConfigView;
export declare function restoreBlankedSecrets(input: unknown, stored: SyncConfig): unknown;
export declare function registerHttpRoutes(options: {
    ctx: DshContext;
    engine: SyncEngine;
    logger: SyncLogger;
}): DshDisposer;
export declare function toErrorEnvelope(error: unknown): {
    ok: false;
    error: ApiError;
};
export declare function connectionFailure(kind: ConnectionTestResult['kind'], error: unknown): ConnectionTestResult;
