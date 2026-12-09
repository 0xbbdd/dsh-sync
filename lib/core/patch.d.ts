import type { Emittable } from './yaml.js';
export type PatchBlockKind = 'override' | 'insert' | 'unknown';
export interface PatchBlock {
    kind: PatchBlockKind;
    id: string | null;
    insertIds: string[];
    name: string | null;
    disabled: boolean | null;
    text: string;
}
export interface SplitPatch {
    preamble: string;
    blocks: PatchBlock[];
}
export declare function splitPatch(text: string): SplitPatch;
export declare function patchEntryIds(split: SplitPatch): Set<string>;
export declare function findBlockForId(split: SplitPatch, id: string): PatchBlock | null;
export interface PatchMergePlan {
    takeIds: readonly string[];
    additions?: ReadonlyArray<{
        id: string;
        entry: {
            [key: string]: Emittable;
        };
    }>;
    dropIds?: readonly string[];
}
export interface PatchMergeResult {
    text: string;
    changedIds: string[];
    addedIds: string[];
    removedIds: string[];
}
export declare function patchEntryTexts(text: string): Map<string, string>;
export declare function mergePatch(localText: string, incomingText: string, plan: PatchMergePlan): PatchMergeResult;
export declare function upsertBlock(text: string, id: string, entry: {
    [key: string]: Emittable;
}): string;
export declare function removeBlock(text: string, id: string): string;
export interface MaskRestoreResult {
    text: string;
    restored: string[];
    unresolved: string[];
}
export declare function preserveMaskedValues(localText: string, mergedText: string): MaskRestoreResult;
