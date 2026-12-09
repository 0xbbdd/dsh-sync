import type { JsonValue, SecretsPayload, SyncLogger } from '../types.js';
export type MinimalYamlValue = string | number | boolean | null | MinimalYamlValue[] | {
    [key: string]: MinimalYamlValue;
};
export declare class MinimalYamlError extends Error {
    constructor(message: string);
}
export declare function parseMinimalYaml(text: string): MinimalYamlValue;
export interface StoredCredentialRecord {
    key: string;
    kind: 'api-key' | 'grant';
    payload: JsonValue;
}
export interface ParsedCredentialsDocument {
    version: number;
    refs: Map<string, string>;
    records: Map<string, StoredCredentialRecord>;
    extra: Map<string, MinimalYamlValue>;
    legacyFlat: boolean;
}
export declare function isCredentialReference(name: string): boolean;
export declare function isCredentialRecordKey(key: string): boolean;
export declare function parseCredentialsDocument(text: string): ParsedCredentialsDocument;
export declare function serializeCredentialsDocument(document: ParsedCredentialsDocument): string;
export interface SecretsReadOptions {
    dshHome?: string;
    credentialsPath?: string;
    credentials?: unknown;
    candidateRefs?: readonly string[];
    env?: NodeJS.ProcessEnv;
    logger?: SyncLogger;
}
export interface SecretsReadResult {
    payload: SecretsPayload;
    warnings: string[];
}
export declare function credentialsDocumentPath(options?: {
    dshHome?: string;
    credentialsPath?: string;
}): string;
export declare function readSecrets(options?: SecretsReadOptions): Promise<SecretsReadResult>;
export interface SecretsWriteOptions {
    credentials?: unknown;
    credentialsPath: string;
    logger?: SyncLogger;
}
export interface SecretsWriteResult {
    updatedRefs: string[];
    updatedRecords: string[];
    skipped: string[];
    warnings: string[];
}
export declare function writeSecrets(payload: SecretsPayload, options: SecretsWriteOptions): Promise<SecretsWriteResult>;
