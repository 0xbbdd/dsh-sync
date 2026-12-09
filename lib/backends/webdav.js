import { MAX_DOCUMENT_BYTES, MAX_STORE_FILES } from '../constants.js';
import { SyncError, errorMessage } from '../core/errors.js';
import { sha256Bytes, sha256Text } from '../core/hash.js';
import { normalizeStorePath } from '../core/paths.js';
import { redactText, sanitizeUrl } from '../core/redact.js';
export const WEBDAV_TIMEOUT_MS = 60_000;
function isAborted(signal) {
    return signal?.aborted === true;
}
const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getetag/>
    <d:getcontentlength/>
  </d:prop>
</d:propfind>`;
function decodeXmlText(value) {
    return value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number.parseInt(code, 10)))
        .replace(/&amp;/g, '&');
}
function stripXmlPrefixes(xml) {
    return xml.replace(/<(\/?)[A-Za-z0-9_.-]+:/g, '<$1');
}
function xmlTag(xml, tag) {
    const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
    return match === null ? undefined : decodeXmlText((match[1] ?? '').trim());
}
export function parseMultistatus(xml) {
    const normalized = stripXmlPrefixes(xml);
    const responses = normalized.match(/<response\b[\s\S]*?<\/response>/gi) ?? [];
    const out = [];
    for (const block of responses) {
        const href = xmlTag(block, 'href');
        if (href === undefined || href === '')
            continue;
        const isCollection = /<resourcetype\b[^>]*>[\s\S]*?<collection\b/i.test(block);
        const rawEtag = xmlTag(block, 'getetag');
        const etag = rawEtag === undefined || rawEtag.trim() === '' ? undefined : rawEtag.trim();
        const rawLength = xmlTag(block, 'getcontentlength');
        const parsedLength = rawLength === undefined ? Number.NaN : Number.parseInt(rawLength, 10);
        const size = Number.isFinite(parsedLength) && parsedLength >= 0 ? parsedLength : undefined;
        out.push({ href, isCollection, ...(etag === undefined ? {} : { etag }), ...(size === undefined ? {} : { size }) });
    }
    return out;
}
export function computeWebdavRevision(digests) {
    if (digests.size === 0)
        return null;
    const lines = [...digests.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([path, digest]) => `${path}\u0000${digest}`);
    return `sha256:${sha256Text(lines.join('\n'))}`;
}
export function normalizeWebdavUrl(raw) {
    const trimmed = (raw ?? '').trim();
    if (trimmed === '') {
        throw new SyncError('not-configured', '尚未配置 WebDAV 地址 / the WebDAV URL is not configured');
    }
    let url;
    try {
        url = new URL(trimmed);
    }
    catch {
        throw new SyncError('invalid-config', `WebDAV 地址无效 / invalid WebDAV URL: ${redactText(trimmed)}`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new SyncError('invalid-config', `WebDAV 地址必须是 http(s) / the WebDAV URL must be http(s): ${url.protocol}`);
    }
    if (url.username !== '' || url.password !== '') {
        throw new SyncError('invalid-config', 'WebDAV 地址不能内嵌凭据，请使用认证设置 / the WebDAV URL must not embed credentials; use the authentication settings');
    }
    url.search = '';
    url.hash = '';
    return url;
}
export function describeWebdavDestination(config, storePath = '') {
    const rawUrl = (config.url ?? '').trim();
    const url = rawUrl === '' ? '(未配置 / not configured)' : sanitizeUrl(rawUrl).replace(/\/+$/, '');
    let path = '';
    try {
        path = normalizeStorePath(storePath === '' || storePath === '.' ? '' : storePath);
    }
    catch {
        path = '';
    }
    return `webdav ${url}${path === '' ? '' : `/${path}`}`;
}
function encodeSegment(segment) {
    let raw = segment;
    try {
        raw = decodeURIComponent(segment);
    }
    catch {
    }
    return encodeURIComponent(raw);
}
function safeStorePath(path) {
    try {
        return normalizeStorePath(path);
    }
    catch (error) {
        throw new SyncError('invalid-config', redactText(errorMessage(error)));
    }
}
export function createWebdavBackend(config, options) {
    const logger = options.logger;
    const kind = 'webdav';
    let cachedSettings = null;
    const settings = () => {
        if (cachedSettings !== null)
            return cachedSettings;
        const url = normalizeWebdavUrl(config.url);
        const rawStorePath = (options.storePath ?? '').trim();
        let storePath = '';
        if (rawStorePath !== '' && rawStorePath !== '.') {
            try {
                storePath = normalizeStorePath(rawStorePath);
            }
            catch (error) {
                throw new SyncError('invalid-config', redactText(errorMessage(error)));
            }
        }
        const base = url.toString().replace(/\/+$/, '');
        const baseUrl = `${base}/`;
        const rootUrl = `${base}${storePath === '' ? '' : `/${storePath.split('/').map(encodeSegment).join('/')}`}/`;
        const token = (config.token ?? '').trim();
        const username = config.username ?? '';
        const password = config.password ?? '';
        let authorization = null;
        let authMethod = 'none';
        if (token !== '') {
            authorization = `Bearer ${token}`;
            authMethod = 'bearer';
        }
        else if (username !== '' || password !== '') {
            authorization = `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
            authMethod = 'basic';
        }
        cachedSettings = { baseUrl, rootUrl, storePath, authorization, authMethod };
        return cachedSettings;
    };
    const collectionUrl = (relativePath) => {
        const { rootUrl } = settings();
        if (relativePath === '')
            return rootUrl;
        return `${rootUrl}${relativePath.split('/').map(encodeSegment).join('/')}/`;
    };
    const fileUrl = (relativePath) => {
        const { rootUrl } = settings();
        return `${rootUrl}${relativePath.split('/').map(encodeSegment).join('/')}`;
    };
    const baseHeaders = () => {
        const headers = {
            'user-agent': 'dsh-configandplugin-sync',
            accept: 'application/xml, text/xml, */*',
        };
        const { authorization } = settings();
        if (authorization !== null)
            headers.authorization = authorization;
        return headers;
    };
    const request = async (method, url, requestOptions = {}) => {
        const callerSignal = requestOptions.signal;
        if (isAborted(callerSignal)) {
            throw new SyncError('cancelled', '操作已取消 / operation cancelled');
        }
        const timeout = AbortSignal.timeout(WEBDAV_TIMEOUT_MS);
        const signal = callerSignal === undefined ? timeout : AbortSignal.any([callerSignal, timeout]);
        const headers = { ...baseHeaders(), ...(requestOptions.headers ?? {}) };
        try {
            return await fetch(url, {
                method,
                headers,
                ...(requestOptions.body === undefined ? {} : { body: requestOptions.body }),
                signal,
                redirect: 'follow',
                cache: 'no-store',
            });
        }
        catch (error) {
            if (isAborted(callerSignal)) {
                throw new SyncError('cancelled', '操作已取消 / operation cancelled');
            }
            const name = error?.name;
            if (name === 'TimeoutError') {
                throw new SyncError('network', `${method} 请求超时 / ${method} request timed out`);
            }
            throw new SyncError('network', redactText(`${method} 请求失败 / ${method} request failed: ${errorMessage(error)}`));
        }
    };
    const statusError = (method, status, context) => {
        const safeContext = redactText(context);
        if (status === 401) {
            return new SyncError('auth-failed', `WebDAV 认证失败 / WebDAV authentication failed (${method} ${safeContext})`);
        }
        if (status === 403) {
            return new SyncError('auth-failed', `WebDAV 拒绝访问 / WebDAV access denied (${method} ${safeContext})`);
        }
        if (status === 404 || status === 410) {
            return new SyncError('not-found', `WebDAV 资源不存在 / WebDAV resource not found (${method} ${safeContext})`);
        }
        if (status === 412) {
            return new SyncError('conflict', `存储已被其他设备修改 / the store was changed by another device (${method} ${safeContext})`);
        }
        if (status === 423) {
            return new SyncError('busy', `WebDAV 资源被锁定 / the WebDAV resource is locked (${method} ${safeContext})`);
        }
        if (status === 507) {
            return new SyncError('internal', `WebDAV 存储空间不足 / the WebDAV server is out of space (${method} ${safeContext})`);
        }
        if (status === 405 || status === 501) {
            return new SyncError('unsupported', `WebDAV 服务器不支持该操作 / unsupported WebDAV operation (${method} ${safeContext})`);
        }
        if (status >= 500) {
            return new SyncError('network', `WebDAV 服务器错误 / WebDAV server error ${status} (${method} ${safeContext})`);
        }
        return new SyncError('internal', `WebDAV 请求失败 / WebDAV request failed ${status} (${method} ${safeContext})`);
    };
    const propfind = async (url, depth, signal) => {
        const response = await request('PROPFIND', url, {
            headers: { depth, 'content-type': 'application/xml; charset=utf-8' },
            body: PROPFIND_BODY,
            signal,
        });
        if (response.status !== 207 && response.status !== 200 && !response.ok) {
            return { status: response.status, entries: [] };
        }
        const text = await response.text();
        return { status: response.status, entries: parseMultistatus(text) };
    };
    const hrefToRelative = (href) => {
        const { rootUrl } = settings();
        let base;
        let target;
        try {
            base = new URL(rootUrl);
            target = new URL(href, base);
        }
        catch {
            return null;
        }
        const basePath = base.pathname;
        const targetPath = target.pathname;
        if (targetPath === basePath || targetPath === basePath.replace(/\/$/, ''))
            return '';
        const prefix = basePath.endsWith('/') ? basePath : `${basePath}/`;
        if (!targetPath.startsWith(prefix))
            return null;
        const relativeEncoded = targetPath.slice(prefix.length);
        if (relativeEncoded === '')
            return '';
        let relative;
        try {
            relative = relativeEncoded
                .split('/')
                .map(segment => decodeURIComponent(segment))
                .join('/');
        }
        catch {
            return null;
        }
        if (relative.includes('..') || relative.includes('\\') || relative.includes('\u0000'))
            return null;
        return relative;
    };
    const listStore = async (signal) => {
        const root = await propfind(collectionUrl(''), '1', signal);
        if (root.status === 404 || root.status === 410)
            return { exists: false, files: [], collections: [] };
        if (root.status !== 207 && root.status !== 200)
            throw statusError('PROPFIND', root.status, '/');
        const files = [];
        const collections = [];
        const seen = new Set();
        const queue = [];
        const record = (entry) => {
            if (entry.path === '' || seen.has(entry.path))
                return;
            seen.add(entry.path);
            if (entry.isCollection) {
                collections.push(entry);
                queue.push(entry.path);
            }
            else {
                files.push(entry);
            }
        };
        for (const entry of root.entries) {
            const relative = hrefToRelative(entry.href);
            if (relative === null)
                continue;
            record({
                path: relative,
                isCollection: entry.isCollection,
                ...(entry.etag === undefined ? {} : { etag: entry.etag }),
                ...(entry.size === undefined ? {} : { size: entry.size }),
            });
        }
        while (queue.length > 0) {
            if (isAborted(signal))
                throw new SyncError('cancelled', '操作已取消 / operation cancelled');
            const directory = queue.shift() ?? '';
            const listing = await propfind(collectionUrl(directory), '1', signal);
            if (listing.status === 404 || listing.status === 410)
                continue;
            if (listing.status !== 207 && listing.status !== 200) {
                throw statusError('PROPFIND', listing.status, directory === '' ? '/' : directory);
            }
            for (const entry of listing.entries) {
                const relative = hrefToRelative(entry.href);
                if (relative === null || relative === directory)
                    continue;
                record({
                    path: relative,
                    isCollection: entry.isCollection,
                    ...(entry.etag === undefined ? {} : { etag: entry.etag }),
                    ...(entry.size === undefined ? {} : { size: entry.size }),
                });
            }
        }
        return { exists: true, files, collections };
    };
    const getFile = async (path, signal) => {
        const response = await request('GET', fileUrl(path), { signal });
        if (response.status === 404 || response.status === 410)
            return null;
        if (!response.ok)
            throw statusError('GET', response.status, path);
        const declared = response.headers.get('content-length');
        if (declared !== null && /^\d+$/.test(declared) && Number.parseInt(declared, 10) > MAX_DOCUMENT_BYTES) {
            throw new SyncError('invalid-config', `文档超过大小上限 / document exceeds the size limit: ${path}`);
        }
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > MAX_DOCUMENT_BYTES) {
            throw new SyncError('invalid-config', `文档超过大小上限 / document exceeds the size limit: ${path}`);
        }
        return new Uint8Array(buffer);
    };
    const ensureParentCollections = async (path, signal) => {
        await mkcol('', signal);
        const segments = path.split('/').slice(0, -1);
        for (let index = 1; index <= segments.length; index += 1) {
            await mkcol(segments.slice(0, index).join('/'), signal);
        }
    };
    const mkcol = async (relativePath, signal) => {
        const response = await request('MKCOL', collectionUrl(relativePath), {
            headers: { 'content-type': 'application/xml; charset=utf-8' },
            body: '',
            signal,
        });
        if (response.status === 201 || response.status === 200 || response.status === 204)
            return;
        if (response.status === 405)
            return;
        if (response.status === 301 || response.status === 302 || response.status === 307 || response.status === 308)
            return;
        if (response.status === 409) {
            throw new SyncError('not-found', `WebDAV 父集合不存在，无法创建 ${relativePath === '' ? '/' : relativePath} / the parent collection does not exist`);
        }
        throw statusError('MKCOL', response.status, relativePath === '' ? '/' : relativePath);
    };
    let cache = null;
    const read = async (signal) => {
        const listing = await listStore(signal);
        if (!listing.exists) {
            cache = { revision: null, digests: new Map(), etags: new Map() };
            return { revision: null, files: new Map() };
        }
        if (listing.files.length > MAX_STORE_FILES) {
            throw new SyncError('invalid-config', `存储文件数量超过上限 ${MAX_STORE_FILES} / the store has more files than the limit (${MAX_STORE_FILES})`);
        }
        const files = new Map();
        const digests = new Map();
        const etags = new Map();
        for (const entry of listing.files) {
            if (isAborted(signal))
                throw new SyncError('cancelled', '操作已取消 / operation cancelled');
            const path = safeStorePath(entry.path);
            if (entry.size !== undefined && entry.size > MAX_DOCUMENT_BYTES) {
                throw new SyncError('invalid-config', `文档超过大小上限 / document exceeds the size limit: ${path}`);
            }
            const bytes = await getFile(path, signal);
            if (bytes === null) {
                logger.warn('a store document disappeared while reading', { path });
                continue;
            }
            const digest = sha256Bytes(bytes);
            files.set(path, bytes);
            digests.set(path, digest);
            const etag = entry.etag;
            if (etag !== undefined && !etag.startsWith('W/'))
                etags.set(path, etag);
        }
        cache = { revision: computeWebdavRevision(digests), digests, etags };
        logger.info('store read', { documents: files.size, revision: cache.revision });
        return { revision: cache.revision, files };
    };
    const normalizeFiles = (files) => {
        if (!(files instanceof Map)) {
            throw new SyncError('invalid-config', '待写入文件必须是映射 / files must be a Map');
        }
        if (files.size > MAX_STORE_FILES) {
            throw new SyncError('invalid-config', `文件数量超过上限 ${MAX_STORE_FILES} / too many files (limit ${MAX_STORE_FILES})`);
        }
        const out = [];
        const seen = new Set();
        for (const [rawPath, bytes] of files) {
            const path = safeStorePath(rawPath);
            if (seen.has(path))
                throw new SyncError('invalid-config', `重复的文件路径 / duplicate store path: ${path}`);
            seen.add(path);
            if (!(bytes instanceof Uint8Array)) {
                throw new SyncError('invalid-config', `文件内容必须是字节 / file content must be bytes: ${path}`);
            }
            if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
                throw new SyncError('invalid-config', `文档超过大小上限 / document exceeds the size limit: ${path}`);
            }
            out.push({ path, bytes, digest: sha256Bytes(bytes) });
        }
        out.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
        return out;
    };
    const normalizeDeletions = (deletions) => {
        if (!Array.isArray(deletions)) {
            throw new SyncError('invalid-config', 'deletions 必须是数组 / deletions must be an array');
        }
        if (deletions.length > MAX_STORE_FILES) {
            throw new SyncError('invalid-config', `删除数量超过上限 ${MAX_STORE_FILES} / too many deletions (limit ${MAX_STORE_FILES})`);
        }
        const out = [];
        const seen = new Set();
        for (const rawPath of deletions) {
            const path = safeStorePath(rawPath);
            if (seen.has(path))
                continue;
            seen.add(path);
            out.push(path);
        }
        return out;
    };
    const putFile = async (path, bytes, conditional, signal) => {
        const send = async () => await request('PUT', fileUrl(path), {
            headers: { 'content-type': 'application/octet-stream', ...conditional },
            body: bytes,
            signal,
        });
        let response = await send();
        if (response.status === 404 || response.status === 409) {
            await ensureParentCollections(path, signal);
            response = await send();
        }
        if (!response.ok)
            throw statusError('PUT', response.status, path);
        const etag = response.headers.get('etag');
        if (etag === null || etag.trim() === '' || etag.startsWith('W/'))
            return undefined;
        return etag.trim();
    };
    const deleteFile = async (path, conditional, signal) => {
        const response = await request('DELETE', fileUrl(path), { headers: conditional, signal });
        if (response.status === 404 || response.status === 410)
            return;
        if (!response.ok)
            throw statusError('DELETE', response.status, path);
    };
    const write = async (request_) => {
        if (isAborted(request_.signal))
            throw new SyncError('cancelled', '操作已取消 / operation cancelled');
        const files = normalizeFiles(request_.files);
        const deletions = normalizeDeletions(request_.deletions);
        if (request_.expectedRevision !== null || cache === null)
            await read(request_.signal);
        const snapshot = cache;
        if (snapshot === null)
            throw new SyncError('internal', '存储状态不可用 / the store state is unavailable');
        if (request_.expectedRevision !== null && request_.expectedRevision !== snapshot.revision) {
            throw new SyncError('conflict', '存储已被其他设备更新，请重新读取后再写入 / the store changed since it was read; read it again before writing', { expectedRevision: request_.expectedRevision, actualRevision: snapshot.revision });
        }
        const changedFiles = [];
        const digests = new Map(snapshot.digests);
        const etags = new Map(snapshot.etags);
        const pendingWrites = files.filter(file => snapshot.digests.get(file.path) !== file.digest);
        const pendingDeletions = deletions.filter(path => snapshot.digests.has(path) || snapshot.etags.has(path));
        for (const deletion of pendingDeletions) {
            if (isAborted(request_.signal))
                throw new SyncError('cancelled', '操作已取消 / operation cancelled');
            const etag = snapshot.etags.get(deletion);
            await deleteFile(deletion, etag === undefined ? {} : { 'if-match': etag }, request_.signal);
            digests.delete(deletion);
            etags.delete(deletion);
            changedFiles.push(deletion);
        }
        for (const file of pendingWrites) {
            if (isAborted(request_.signal))
                throw new SyncError('cancelled', '操作已取消 / operation cancelled');
            const etag = snapshot.etags.get(file.path);
            const conditional = etag !== undefined
                ? { 'if-match': etag }
                : snapshot.digests.has(file.path)
                    ? {}
                    : { 'if-none-match': '*' };
            const newEtag = await putFile(file.path, file.bytes, conditional, request_.signal);
            digests.set(file.path, file.digest);
            if (newEtag === undefined)
                etags.delete(file.path);
            else
                etags.set(file.path, newEtag);
            changedFiles.push(file.path);
        }
        changedFiles.sort();
        const revision = computeWebdavRevision(digests);
        cache = { revision, digests, etags };
        if (changedFiles.length === 0) {
            logger.debug('store write made no changes');
            return { changed: false, revision, changedFiles: [], retried: false };
        }
        logger.info('store written', { changedFiles: changedFiles.length, revision });
        return { changed: true, revision, changedFiles, retried: false };
    };
    const history = async (_historyOptions = {}) => {
        return [];
    };
    const testConnection = async (signal) => {
        const at = new Date().toISOString();
        let label = 'none';
        try {
            const current = settings();
            label = current.authMethod;
            const probe = async (url) => await request('PROPFIND', url, {
                headers: { depth: '0', 'content-type': 'application/xml; charset=utf-8' },
                body: PROPFIND_BODY,
                signal,
            });
            let response = await probe(current.rootUrl);
            let storeExists = response.status === 207 || response.status === 200 || response.status === 201;
            if (!storeExists && (response.status === 404 || response.status === 410)) {
                const parent = await probe(current.baseUrl);
                if (parent.status === 207 || parent.status === 200 || parent.status === 201) {
                    logger.info('webdav connection test succeeded; store collection not created yet', { authMethod: label });
                    return {
                        ok: true,
                        at,
                        kind,
                        revision: null,
                        message: '已连接 WebDAV 服务器，同步目录尚未创建 / connected; the sync collection does not exist yet',
                        authMethod: label,
                    };
                }
                response = parent;
            }
            if (storeExists) {
                logger.info('webdav connection test succeeded', { authMethod: label });
                return {
                    ok: true,
                    at,
                    kind,
                    revision: cache?.revision ?? null,
                    message: '已连接 WebDAV 存储 / connected to the WebDAV store',
                    authMethod: label,
                };
            }
            const error = statusError('PROPFIND', response.status, '/');
            logger.warn('webdav connection test failed', { code: error.code });
            return { ok: false, at, kind, revision: null, message: redactText(error.message), authMethod: label };
        }
        catch (error) {
            const message = error instanceof SyncError ? error.message : errorMessage(error);
            logger.warn('webdav connection test failed', { code: error instanceof SyncError ? error.code : 'internal' });
            return { ok: false, at, kind, revision: null, message: redactText(message), authMethod: label };
        }
    };
    return {
        kind,
        destination: describeWebdavDestination(config, options.storePath ?? ''),
        read,
        write,
        history,
        testConnection,
    };
}
