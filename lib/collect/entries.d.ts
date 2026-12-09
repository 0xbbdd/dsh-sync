import type { Emittable } from '../core/yaml.js';
import type { ConfigEntryRecord, JsonObject } from '../types.js';
export interface RawEntry {
    id: string;
    name?: string;
    patchId?: string;
    disabled?: boolean;
    config: Record<string, unknown>;
    source: 'config-editor' | 'patch';
}
export interface ReadEntriesResult {
    entries: RawEntry[];
    source: 'config-editor' | 'patch' | 'none';
    warnings: string[];
}
export interface ReadEntriesOptions {
    configEditor?: unknown;
    patchTexts?: readonly (string | null | undefined)[];
    warnings?: string[];
}
export declare const JS_EXPRESSION_PREFIX = "!!js ";
export declare function encodeJsExpressions(value: unknown): unknown;
export declare function isJsExpressionString(value: unknown): value is string;
export declare function entryConfigToYamlValue(config: JsonObject | null | undefined): {
    [key: string]: Emittable;
};
export declare function jsonToEmittable(value: unknown, depth?: number): Emittable | undefined;
export declare function readRawEntries(options?: ReadEntriesOptions): ReadEntriesResult;
export declare function isCredentialBearingText(text: string): boolean;
export declare function toConfigEntryRecord(entry: RawEntry): ConfigEntryRecord;
export declare function toConfigEntryRecords(entries: readonly RawEntry[], warnings?: string[]): ConfigEntryRecord[];
export declare function readEntryRecords(options?: ReadEntriesOptions): {
    entries: ConfigEntryRecord[];
    source: ReadEntriesResult['source'];
    warnings: string[];
};
export declare function configObject(record: ConfigEntryRecord, key: string): JsonObject | null;
