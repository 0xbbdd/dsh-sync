import type { SyncConfig, SyncLogger } from './types.js';
import type { SyncEngine } from './engine/index.js';
export interface AutoSyncScheduler {
    applyConfig(config: SyncConfig): void;
    notifyPluginChange(): void;
    dispose(): void;
    status(): {
        scheduled: boolean;
        nextRunAt: string | null;
        failures: number;
    };
}
export interface SchedulerOptions {
    engine: SyncEngine;
    logger: SyncLogger;
    onFailure?: (message: string) => void;
    onSuccess?: () => void;
    now?: () => Date;
}
export declare function createScheduler(options: SchedulerOptions): AutoSyncScheduler;
