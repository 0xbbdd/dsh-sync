import type { ConfigEntryRecord, ModelSelectionRecord, ProviderRecord } from '../types.js';
export interface ProvidersResult {
    providers: ProviderRecord[];
    defaultModel: ModelSelectionRecord | null;
    warnings: string[];
}
export declare function modelIds(value: unknown): string[];
export declare function collectProviders(entries: readonly ConfigEntryRecord[], warnings?: string[]): ProvidersResult;
