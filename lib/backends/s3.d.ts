import type { S3BackendConfig, SyncBackend } from '../types.js';
import type { BackendOptions } from './index.js';
import { type AwsCredentials } from './sigv4.js';
export declare const S3_TIMEOUT_MS = 60000;
export declare const S3_LIST_PAGE_SIZE = 1000;
export interface S3Settings {
    endpoint: string;
    region: string;
    bucket: string;
    forcePathStyle: boolean;
    rootPrefix: string;
    storePath: string;
    credentials: AwsCredentials;
}
export interface S3Address {
    endpoint: string;
    bucket: string;
    key: string;
    forcePathStyle: boolean;
}
export declare function joinS3Key(...parts: ReadonlyArray<string | undefined>): string;
export declare function buildS3ObjectUrl(address: S3Address): URL;
export declare function computeS3Revision(digests: ReadonlyMap<string, string>): string | null;
export declare function normalizeS3Config(config: S3BackendConfig, storePath?: string): S3Settings;
export declare function describeS3Destination(config: Pick<S3BackendConfig, 'endpoint' | 'bucket' | 'prefix'>, storePath?: string): string;
export declare function createS3Backend(config: S3BackendConfig, options: BackendOptions): SyncBackend;
