import type { ActionOutcome, ConfigFileRecord, JsonObject, JsonValue, McpServerRecord, PlanAction, ProviderRecord, SyncLogger } from '../types.js';
import type { DshConfigEditor, DshCredentials, DshLoaderEntry, DshPluginManager } from '../dsh.js';
export interface ApplierOptions {
    dshHome: string;
    profile: string;
    profileDir: string;
    logger: SyncLogger;
    pluginManager?: DshPluginManager | undefined;
    configEditor?: DshConfigEditor | undefined;
    credentials?: DshCredentials | undefined;
    passphrase?: string | undefined;
    env?: NodeJS.ProcessEnv;
    setRestartRequired?: (reason: string) => void;
}
export interface ApplyOptions {
    base?: JsonValue;
    preferRemote?: boolean;
}
export interface Applier {
    apply(action: PlanAction, options?: ApplyOptions): Promise<ActionOutcome>;
}
export declare function createApplier(options: ApplierOptions): Applier;
export declare function providerToConfig(provider: ProviderRecord): JsonObject;
export declare function mcpToConfig(server: McpServerRecord): JsonObject;
export declare function scanPatchEntryNames(text: string): Array<{
    id: string;
    name: string;
}>;
export declare function findMachineLocalEntryIds(text: string): Promise<Array<{
    id: string;
    name: string;
}>>;
export declare function mergePatchText(localText: string, remote: ConfigFileRecord, base: ConfigFileRecord | null, options?: {
    preferRemote?: boolean;
}): Promise<{
    text: string;
    skipped: Array<{
        id: string;
        name: string;
    }>;
}>;
export declare function isMachineLocalSpec(spec: string): boolean;
export declare function mergePackageText(localText: string | null, remote: ConfigFileRecord, base: ConfigFileRecord | null, options?: {
    preferRemote?: boolean;
}): {
    text: string;
    skipped: Array<{
        name: string;
        spec: string;
    }>;
};
export declare function describeDestination(kind: string, destination: string): string;
export declare function entryYaml(entry: {
    id: string;
    name: string;
    config: JsonObject;
}): string;
export type { DshLoaderEntry };
