import type { BackendConfig, BackendKind, GitBackendConfig, SyncBackend, SyncLogger } from '../types.js';
import { createGitBackend, describeGitDestination } from './git.js';
import { createS3Backend, describeS3Destination } from './s3.js';
import { createWebdavBackend, describeWebdavDestination } from './webdav.js';
export interface GitTokenCredentials {
    username: string;
    token: string;
}
export interface BackendOptions {
    workDir: string;
    storePath: string;
    logger: SyncLogger;
    tokenProvider?: () => Promise<GitTokenCredentials | null>;
    backupDir?: string;
}
export interface BackendDescription {
    kind: BackendKind;
    destination: string;
    supportsHistory: boolean;
}
export declare function describeGitConfiguration(config: GitBackendConfig, storePath: string): BackendDescription;
export declare function describeBackend(config: BackendConfig, storePath?: string): BackendDescription;
export declare function createBackend(config: BackendConfig, options: BackendOptions): SyncBackend;
export { createGitBackend, createS3Backend, createWebdavBackend };
export { describeGitDestination, describeS3Destination, describeWebdavDestination };
export { formatCommitTrailers, parseCommitTrailers, parseHistoryLog } from './git.js';
export { computeWebdavRevision, parseMultistatus } from './webdav.js';
export { AWS_SIGNATURE_ALGORITHM, amzDateString, canonicalQueryString, canonicalUri, sha256Hex, signAwsV4, uriEncode } from './sigv4.js';
