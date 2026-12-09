import type { SyncLogger } from '../types.js';
interface HostLogger {
    debug(...args: unknown[]): void;
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
}
export interface LoggerOptions {
    filePath: string;
    host?: HostLogger | undefined;
    ringSize?: number;
    maxDetailChars?: number;
}
export interface FileSyncLogger extends SyncLogger {
    readonly filePath: string;
    flush(): Promise<void>;
}
export declare function createLogger(options: LoggerOptions): FileSyncLogger;
export declare function createNullLogger(): FileSyncLogger;
export {};
