import type { AnyRemoteSection, ConfigFileRecord, DshSectionValue, JsonValue, McpServerRecord, PluginConfigRecord, PluginRecord, ProfileSnapshot, ProviderRecord, SecretsEnvelope, SectionId, SyncPlan, ConflictResolution } from '../types.js';
export interface LocalItem {
    id: string;
    name: string;
    value: JsonValue;
    hash: string;
}
export interface RemoteItemView {
    id: string;
    name: string;
    value: JsonValue;
    hash: string;
    deleted: boolean;
    updatedAt: string;
    updatedBy: string;
}
export interface BaselineItem {
    hash: string;
    value: JsonValue;
}
export declare function toJson(value: unknown): JsonValue;
export declare function comparisonValue(section: SectionId, value: JsonValue): JsonValue;
export declare function localItemsFor(snapshot: ProfileSnapshot, section: SectionId): Map<string, LocalItem>;
export declare function remoteItemsFor(document: AnyRemoteSection | undefined, section: SectionId): Map<string, RemoteItemView>;
export declare function baselineItemsFor(baseline: Record<string, {
    hash: string;
    value: JsonValue;
}> | undefined): Map<string, BaselineItem>;
export declare function changedFields(left: JsonValue, right: JsonValue, prefix?: string, depth?: number): string[];
export interface ItemMerge {
    take: 'local' | 'remote' | 'none';
    merged?: JsonValue;
    localDeleted?: boolean;
    remoteDeleted?: boolean;
    conflict: boolean;
    fields: string[];
}
export declare function mergeItem(section: SectionId, local: LocalItem | undefined, remote: RemoteItemView | undefined, base: BaselineItem | undefined): ItemMerge;
export declare function tryAutoMerge(section: SectionId, local: JsonValue, remote: JsonValue, base: JsonValue): JsonValue | null;
export declare function tryAutoMergeWithoutBase(section: SectionId, local: JsonValue, remote: JsonValue): JsonValue | null;
export declare function asConfigFile(value: JsonValue): ConfigFileRecord | null;
export declare function hashOf(value: JsonValue): string;
export interface SecretsSummary {
    refCount: number;
    recordCount: number;
}
export interface SecretsSyncState {
    hasLocal: boolean;
    localHash: string | null;
    localSummary: SecretsSummary | null;
    remoteHash: string | null;
    remoteSummary: SecretsSummary | null;
    remoteDecryptFailed?: boolean;
    changedKeys?: string[];
    localEnvelope: SecretsEnvelope | null;
}
export interface PlanInput {
    direction: 'push' | 'pull' | 'two-way';
    profile: string;
    snapshot: ProfileSnapshot;
    remote: Map<SectionId, AnyRemoteSection>;
    baseline: Record<string, Record<string, BaselineItem>>;
    enabled: Record<SectionId, boolean>;
    excluded: Record<SectionId, string[]>;
    resolutions: ConflictResolution[];
    secretsEnvelope?: SecretsEnvelope | null;
    secretsState?: SecretsSyncState | null;
    now?: () => Date;
}
export declare function buildPlan(input: PlanInput): SyncPlan;
export declare function versionDirection(remoteVersion: string | null, localVersion: string | null): 'upgrade' | 'downgrade' | null;
export declare function countSectionActions(plan: SyncPlan, section: SectionId): number;
export declare function sectionValuesFromSnapshot(snapshot: ProfileSnapshot, section: SectionId): Record<string, JsonValue>;
export declare function dshSectionValue(snapshot: ProfileSnapshot): DshSectionValue;
export declare function asPluginConfigRecord(value: JsonValue): PluginConfigRecord | null;
export declare function asProviderRecord(value: JsonValue): ProviderRecord | null;
export declare function asMcpRecord(value: JsonValue): McpServerRecord | null;
export declare function asPluginRecord(value: JsonValue): PluginRecord | null;
