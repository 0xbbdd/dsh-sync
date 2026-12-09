import type { DshContext, DshDisposer } from '../dsh.js';
import type { SyncEngine } from '../engine/index.js';
import type { SyncLogger } from '../types.js';
interface TextContent {
    type: 'text';
    text: string;
}
interface ToolDefinitionLike {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    output: {
        schema: Record<string, unknown>;
        render: (args: unknown, value: unknown) => TextContent[];
    };
    timeoutMs?: number;
    execute: (args: unknown, exec: {
        signal?: AbortSignal;
    }) => Promise<unknown>;
    isConcurrencySafe?: (args: unknown) => boolean;
}
export declare function buildToolDefinitions(engine: SyncEngine): ToolDefinitionLike[];
export declare function registerTools(options: {
    ctx: DshContext;
    engine: SyncEngine;
    logger: SyncLogger;
}): DshDisposer;
export {};
