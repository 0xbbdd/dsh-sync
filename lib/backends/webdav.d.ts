import type { SyncBackend, WebdavBackendConfig } from '../types.js';
import type { BackendOptions } from './index.js';
export declare const WEBDAV_TIMEOUT_MS = 60000;
export declare function parseMultistatus(xml: string): Array<{
    href: string;
    isCollection: boolean;
    etag?: string;
    size?: number;
}>;
export declare function computeWebdavRevision(digests: ReadonlyMap<string, string>): string | null;
export declare function normalizeWebdavUrl(raw: string): URL;
export declare function describeWebdavDestination(config: Pick<WebdavBackendConfig, 'url'>, storePath?: string): string;
export declare function createWebdavBackend(config: WebdavBackendConfig, options: BackendOptions): SyncBackend;
