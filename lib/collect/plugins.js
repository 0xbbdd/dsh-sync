import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { PACKAGE_NAME } from '../constants.js';
import { readTextFile } from '../core/fs.js';
import { parseJson, asJsonObject } from '../core/json.js';
import { redactText, sanitizeUrl } from '../core/redact.js';
const NPM_NAME_PATTERN = /^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/;
const EXACT_VERSION = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const NPM_TAG_SPEC = /^(?:latest|next|beta|alpha|rc|canary|stable|\*|x)$/i;
const NPM_RANGE_SPEC = /^(?:[\^~]|>=?|<=?|=)?\s*v?\d+(?:\.\d+){0,2}(?:[-+][0-9A-Za-z.-]+)?$/;
function isRecordObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function safeText(value) {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
}
function stripFileProtocol(spec) {
    return spec.replace(/^file:/i, '');
}
function isTarballSpec(spec) {
    const withoutQuery = stripFileProtocol(spec).split(/[?#]/)[0] ?? '';
    return /\.(?:tgz|tar\.gz)$/i.test(withoutQuery);
}
function isGitSpec(spec) {
    if (/^(?:git\+|git:|github:|gitlab:|bitbucket:)/i.test(spec))
        return true;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(spec))
        return /^(?:https?|ssh|git|git\+https|git\+ssh|sftp):/i.test(spec);
    if (/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+$/.test(spec))
        return true;
    if (/\.git(?:#.*)?$/i.test(spec))
        return true;
    return /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*(?:#.*)?$/.test(spec);
}
function isLocalSpec(spec) {
    if (/^(?:file|link|workspace):/i.test(spec))
        return true;
    if (isAbsolute(spec) || /^[A-Za-z]:[\\/]/.test(spec))
        return true;
    if (spec === '~' || spec.startsWith('~/') || spec.startsWith('~\\'))
        return true;
    if (spec === '.' || spec === '..')
        return true;
    if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('.\\') || spec.startsWith('..\\'))
        return true;
    return !NPM_NAME_PATTERN.test(spec) && /[\\/]/.test(spec);
}
function isNpmSpec(spec) {
    if (NPM_NAME_PATTERN.test(spec))
        return true;
    if (NPM_RANGE_SPEC.test(spec) || NPM_TAG_SPEC.test(spec))
        return true;
    const separator = spec.lastIndexOf('@');
    if (separator > 0) {
        const name = spec.slice(0, separator);
        const version = spec.slice(separator + 1);
        if (NPM_NAME_PATTERN.test(name) && (EXACT_VERSION.test(version) || NPM_TAG_SPEC.test(version)))
            return true;
    }
    return false;
}
function hasUrlCredentials(spec) {
    if (/^[a-z][a-z0-9+.-]*:\/\/[^/\s@]+:[^/\s@]+@/i.test(spec))
        return true;
    try {
        const url = new URL(spec);
        if (url.password !== '')
            return true;
        return /^(?:https?|git\+https?):$/.test(url.protocol) && url.username !== '';
    }
    catch {
        return false;
    }
}
function sanitizeSource(spec) {
    if (hasUrlCredentials(spec))
        return sanitizeUrl(spec);
    return redactText(spec);
}
function classifyGit(spec) {
    const credentialed = hasUrlCredentials(spec);
    return {
        origin: 'git',
        source: sanitizeSource(spec),
        installSpec: credentialed ? null : spec,
    };
}
function classifyTarball(spec, profileDir) {
    const path = stripFileProtocol(spec);
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) {
        const credentialed = hasUrlCredentials(path);
        return {
            origin: 'tarball',
            source: sanitizeSource(path),
            installSpec: credentialed ? null : path,
        };
    }
    const expanded = path.replace(/^~(?=$|[\\/])/, process.env['HOME'] ?? '~');
    if (isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded)) {
        return { origin: 'tarball', installSpec: null, localPath: resolve(expanded) };
    }
    return { origin: 'tarball', source: path, installSpec: path };
}
function classifyLocal(spec, profileDir) {
    if (/^workspace:/i.test(spec))
        return { origin: 'local-path', installSpec: null };
    const pathPart = stripFileProtocol(spec);
    const expanded = pathPart.replace(/^~(?=$|[\\/])/, process.env['HOME'] ?? '~');
    const absolute = isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded);
    const localPath = absolute
        ? resolve(expanded)
        : profileDir !== null
            ? resolve(profileDir, expanded)
            : undefined;
    const info = { origin: 'local-path', installSpec: null };
    if (/^(?:link|file|workspace):/i.test(spec))
        info.source = sanitizeSource(spec);
    else if (spec.startsWith('~') || spec.startsWith('./') || spec.startsWith('../'))
        info.source = spec;
    if (localPath !== undefined)
        info.localPath = localPath;
    return info;
}
function classifySource(specInput, options) {
    if (options.linkedDir !== null) {
        return { origin: 'local-path', installSpec: null, localPath: options.linkedDir };
    }
    const spec = safeText(specInput);
    if (spec === undefined)
        return { origin: 'unknown', installSpec: null };
    if (isTarballSpec(spec))
        return classifyTarball(spec, options.profileDir);
    if (isGitSpec(spec))
        return classifyGit(spec);
    if (isLocalSpec(spec))
        return classifyLocal(spec, options.profileDir);
    if (isNpmSpec(spec))
        return { origin: 'npm', installSpec: null };
    return { origin: 'unknown', installSpec: null };
}
async function resolveLinkedPackage(profileDir, name) {
    if (profileDir === null || !NPM_NAME_PATTERN.test(name))
        return null;
    const candidate = join(profileDir, 'node_modules', name);
    try {
        const info = await lstat(candidate);
        if (!info.isSymbolicLink())
            return null;
        try {
            return await realpath(candidate);
        }
        catch {
            return null;
        }
    }
    catch {
        return null;
    }
}
async function readInstalledVersion(context, name, localPath) {
    const candidates = [];
    if (localPath !== undefined)
        candidates.push(join(localPath, 'package.json'));
    if (context.profileDir !== null && NPM_NAME_PATTERN.test(name)) {
        candidates.push(join(context.profileDir, 'node_modules', name, 'package.json'));
    }
    for (const file of candidates) {
        const text = await readTextFile(file);
        if (text === null)
            continue;
        const parsed = asJsonObject(parseJson(text));
        if (parsed === null)
            continue;
        const version = safeText(parsed['version']);
        if (version !== undefined)
            return version;
    }
    return null;
}
function resolveInstallSpec(name, origin, version) {
    if (origin.origin === 'npm') {
        return version !== null && EXACT_VERSION.test(version) ? `${name}@${version}` : null;
    }
    if (origin.origin === 'git' || origin.origin === 'tarball')
        return origin.installSpec;
    return null;
}
function computeSyncable(args) {
    if (args.builtIn)
        return false;
    if (args.name === PACKAGE_NAME)
        return false;
    if (args.name.startsWith('cordis:'))
        return false;
    if (args.origin === 'local-path')
        return true;
    if (args.origin === 'official' || args.origin === 'unknown')
        return false;
    return args.installSpec !== null;
}
function titleOf(meta) {
    if (!isRecordObject(meta))
        return undefined;
    const title = meta['title'];
    const direct = safeText(title);
    if (direct !== undefined)
        return direct;
    if (!isRecordObject(title))
        return undefined;
    const english = safeText(title['en']);
    if (english !== undefined)
        return english;
    for (const value of Object.values(title)) {
        const text = safeText(value);
        if (text !== undefined)
            return text;
    }
    return undefined;
}
function findPluginInfo(plugins, query) {
    let byModule = null;
    for (const plugin of plugins) {
        const entryId = safeText(plugin.entryId);
        const moduleName = safeText(plugin.moduleName);
        if (query.entryId !== undefined && entryId === query.entryId)
            return plugin;
        if (query.patchId !== undefined && safeText(plugin.patchId) === query.patchId && moduleName === query.moduleName) {
            return plugin;
        }
        if (moduleName === query.moduleName && byModule === null)
            byModule = plugin;
    }
    return byModule;
}
function buildRows(bundle, plugins) {
    const rows = [];
    const bundleName = safeText(bundle.name) ?? '';
    const rawRows = Array.isArray(bundle.rows) ? bundle.rows : [];
    for (const rawRow of rawRows) {
        if (!isRecordObject(rawRow))
            continue;
        const moduleName = safeText(rawRow['moduleName']);
        if (moduleName === undefined)
            continue;
        const rowId = safeText(rawRow['rowId']);
        const declaredEntryId = safeText(rawRow['entryId']);
        const match = findPluginInfo(plugins, { moduleName, ...(declaredEntryId === undefined ? {} : { entryId: declaredEntryId }), ...(rowId === undefined ? {} : { patchId: rowId }) });
        const row = {
            moduleName,
            enabled: typeof match?.enabled === 'boolean' ? match.enabled : bundle.enabled === true,
        };
        if (declaredEntryId !== undefined)
            row.entryId = declaredEntryId;
        else {
            const matchedEntryId = match === null ? undefined : safeText(match.entryId);
            if (matchedEntryId !== undefined)
                row.entryId = matchedEntryId;
        }
        if (rowId !== undefined)
            row.rowId = rowId;
        rows.push(row);
    }
    if (rows.length === 0) {
        for (const plugin of plugins) {
            if (safeText(plugin.moduleName) !== bundleName)
                continue;
            const row = { moduleName: bundleName, enabled: plugin.enabled === true };
            const entryId = safeText(plugin.entryId);
            if (entryId !== undefined)
                row.entryId = entryId;
            rows.push(row);
        }
    }
    return rows;
}
function bundleErrorText(bundle) {
    if (isRecordObject(bundle.error)) {
        const code = safeText(bundle.error['code']) ?? 'unknown error';
        const diagnostic = safeText(bundle.error['diagnostic']);
        return diagnostic === undefined ? code : redactText(`${code}: ${diagnostic}`);
    }
    const readOnlyReason = safeText(bundle.readOnlyReason);
    if (readOnlyReason !== undefined)
        return redactText(readOnlyReason);
    if (bundle.availability === 'missing')
        return 'not installed';
    return undefined;
}
const execFileAsync = promisify(execFile);
async function gitText(cwd, args) {
    try {
        const result = await execFileAsync('git', ['-C', cwd, ...args], {
            maxBuffer: 1024 * 1024,
            timeout: 10_000,
        });
        return result.stdout;
    }
    catch {
        return null;
    }
}
export function parseGithubRemote(url) {
    const trimmed = url.trim();
    if (trimmed === '')
        return null;
    const match = /(?:^|@|\/\/)github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(trimmed);
    if (match === null)
        return null;
    const owner = match[1] ?? '';
    const repo = match[2] ?? '';
    if (owner === '' || repo === '')
        return null;
    return { owner, repo };
}
export async function inspectCheckout(pluginDir, options) {
    let root = resolve(pluginDir);
    let found = false;
    for (let depth = 0; depth < 12; depth += 1) {
        try {
            const info = await lstat(join(root, '.git'));
            if (info.isDirectory() || info.isFile()) {
                found = true;
                break;
            }
        }
        catch {
        }
        const parent = dirname(root);
        if (parent === root)
            break;
        root = parent;
    }
    if (!found)
        return null;
    const relativeDir = resolve(pluginDir) === root ? '' : resolve(pluginDir).slice(root.length + 1).split(/[\\/]/).join('/');
    const remotes = (await gitText(root, ['remote']))?.split('\n').map(line => line.trim()).filter(line => line !== '') ?? [];
    const commit = (await gitText(root, ['rev-parse', '--verify', '--quiet', 'HEAD']))?.trim() ?? null;
    if (commit === null || commit === '')
        return null;
    const branchRaw = (await gitText(root, ['rev-parse', '--abbrev-ref', 'HEAD']))?.trim() ?? '';
    const branch = branchRaw === '' || branchRaw === 'HEAD' ? null : branchRaw;
    let pushed = false;
    let remoteUrl = null;
    const candidates = [];
    for (const name of remotes) {
        const url = (await gitText(root, ['remote', 'get-url', name]))?.trim() ?? '';
        if (url === '')
            continue;
        let contains = false;
        if (branch !== null) {
            const upstream = (await gitText(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/${name}/${branch}`]))?.trim() ?? '';
            if (upstream !== '') {
                try {
                    await execFileAsync('git', ['-C', root, 'merge-base', '--is-ancestor', commit, upstream], { timeout: 10_000 });
                    contains = true;
                }
                catch {
                    contains = false;
                }
            }
        }
        candidates.push({ name, url, contains });
    }
    const chosen = candidates.find(candidate => candidate.contains && candidate.name === 'origin') ??
        candidates.find(candidate => candidate.contains) ??
        candidates.find(candidate => candidate.name === 'origin') ??
        candidates[0];
    if (chosen !== undefined) {
        remoteUrl = chosen.url;
        pushed = chosen.contains;
    }
    const mainFile = options.mainFile ?? 'lib/index.js';
    const mainPath = relativeDir === '' ? mainFile : `${relativeDir}/${mainFile}`;
    let hasMain = false;
    try {
        await execFileAsync('git', ['-C', root, 'cat-file', '-e', `${commit}:${mainPath}`], { timeout: 10_000 });
        hasMain = true;
    }
    catch {
        hasMain = false;
    }
    let rootPackage = false;
    if (relativeDir === '') {
        const manifest = parseJson((await readTextFile(join(root, 'package.json'))) ?? '');
        rootPackage =
            manifest !== null && manifest.name === options.packageName && manifest.private !== true;
    }
    return {
        root,
        relativeDir,
        remoteUrl,
        github: remoteUrl === null ? null : parseGithubRemote(remoteUrl),
        commit,
        branch,
        pushed,
        hasMain,
        rootPackage,
    };
}
async function finalizeRecord(args) {
    const installSpec = resolveInstallSpec(args.name, args.originInfo, args.version);
    const record = {
        id: args.id,
        name: args.name,
        version: args.version,
        origin: args.originInfo.origin,
        installSpec,
        enabled: args.enabled,
        builtIn: args.builtIn,
        syncable: computeSyncable({
            builtIn: args.builtIn,
            name: args.name,
            origin: args.originInfo.origin,
            installSpec,
        }),
        restorable: !args.builtIn && args.originInfo.origin !== 'local-path' && args.originInfo.origin !== 'unknown' && installSpec !== null,
        profile: args.context.profile,
        platform: args.context.platform,
        rows: args.rows,
    };
    if (args.displayName !== undefined)
        record.displayName = args.displayName;
    if (args.originInfo.source !== undefined)
        record.source = args.originInfo.source;
    if (args.error !== undefined)
        record.error = redactText(args.error);
    if (!args.builtIn && args.originInfo.origin === 'local-path' && args.originInfo.localPath !== undefined) {
        const checkout = await resolveRestorableCheckout(args.name, args.originInfo.localPath);
        if (checkout !== null) {
            record.origin = 'git';
            record.source = checkout.source;
            record.installSpec = checkout.installSpec;
            record.restorable = true;
            record.syncable = true;
            record.id = args.name;
        }
    }
    return record;
}
export async function resolveRestorableCheckout(name, localPath) {
    const manifest = parseJson((await readTextFile(join(localPath, 'package.json'))) ?? '');
    if (manifest === null || manifest.name !== name)
        return null;
    const mainFile = typeof manifest.main === 'string' && manifest.main.trim() !== ''
        ? manifest.main.trim()
        : typeof manifest.module === 'string' && manifest.module.trim() !== ''
            ? manifest.module.trim()
            : 'lib/index.js';
    const facts = await inspectCheckout(localPath, { packageName: name, mainFile });
    if (facts === null || facts.github === null)
        return null;
    if (!facts.pushed || !facts.hasMain)
        return null;
    const slug = `${facts.github.owner}/${facts.github.repo}`;
    if (facts.rootPackage) {
        return {
            source: facts.branch === null ? `github:${slug}` : `github:${slug}#${facts.branch}`,
            installSpec: `github:${slug}#${facts.commit}`,
        };
    }
    if (facts.relativeDir === '' || !/^[A-Za-z0-9._\/-]+$/.test(facts.relativeDir))
        return null;
    const subPath = `&path:/${facts.relativeDir}`;
    return {
        source: facts.branch === null ? `github:${slug}${subPath}` : `github:${slug}#${facts.branch}${subPath}`,
        installSpec: `github:${slug}#${facts.commit}${subPath}`,
    };
}
async function buildBundleRecord(bundle, plugins, context) {
    const name = safeText(bundle.name);
    if (name === undefined)
        return null;
    const builtIn = bundle.official === true || bundle.availability === 'installation' || name.startsWith('@deepseek-ai/');
    if (bundle.installed === false && builtIn === false)
        return null;
    const installTarget = isRecordObject(bundle.installTarget) ? bundle.installTarget : null;
    const installTargetSpec = installTarget === null ? undefined : safeText(installTarget['spec']);
    const dependencySpec = context.dependencies[name];
    const linkedDir = builtIn ? null : await resolveLinkedPackage(context.profileDir, name);
    const originInfo = builtIn
        ? { origin: 'official', installSpec: null }
        : classifySource(installTargetSpec ?? safeText(bundle.source) ?? dependencySpec ?? safeText(bundle.version), {
            linkedDir,
            profileDir: context.profileDir,
        });
    const bundleVersion = safeText(bundle.version);
    const installTargetVersion = installTarget === null ? undefined : safeText(installTarget['version']);
    const dependencyVersion = dependencySpec !== undefined && EXACT_VERSION.test(dependencySpec.trim()) ? dependencySpec.trim() : null;
    let version = bundleVersion ?? installTargetVersion ?? null;
    if (version === null && !builtIn) {
        version =
            originInfo.origin === 'local-path'
                ? (await readInstalledVersion(context, name, originInfo.localPath)) ?? dependencyVersion
                : dependencyVersion ?? (await readInstalledVersion(context, name, originInfo.localPath));
    }
    const id = originInfo.origin === 'local-path' ? `local:${name}` : name;
    const displayName = titleOf(bundle.meta) ?? titleOf(findPluginInfo(plugins, { moduleName: name })?.meta);
    return await finalizeRecord({
        id,
        name,
        version,
        originInfo,
        enabled: bundle.enabled === true,
        builtIn,
        rows: buildRows(bundle, plugins),
        context,
        displayName,
        error: bundleErrorText(bundle),
    });
}
async function buildOrphanRecord(plugin, context) {
    const moduleName = safeText(plugin.moduleName);
    const entryId = safeText(plugin.entryId);
    const name = moduleName ?? entryId;
    if (name === undefined)
        return null;
    const builtIn = name.startsWith('@deepseek-ai/') || name.startsWith('cordis:');
    const dependencySpec = context.dependencies[name];
    const linkedDir = builtIn ? null : await resolveLinkedPackage(context.profileDir, name);
    const originInfo = builtIn
        ? { origin: 'official', installSpec: null }
        : classifySource(dependencySpec, { linkedDir, profileDir: context.profileDir });
    const dependencyVersion = dependencySpec !== undefined && EXACT_VERSION.test(dependencySpec.trim()) ? dependencySpec.trim() : null;
    const version = builtIn
        ? null
        : dependencyVersion ?? (await readInstalledVersion(context, name, originInfo.localPath));
    const row = { moduleName: name, enabled: plugin.enabled === true };
    if (entryId !== undefined)
        row.entryId = entryId;
    return await finalizeRecord({
        id: originInfo.origin === 'local-path' ? `local:${name}` : name,
        name,
        version,
        originInfo,
        enabled: plugin.enabled === true,
        builtIn,
        rows: [row],
        context,
        displayName: titleOf(plugin.meta),
        error: 'no matching bundle metadata was found for this plugin entry',
    });
}
async function buildFromManager(bundles, plugins, context) {
    const pluginInfos = plugins.filter((plugin) => isRecordObject(plugin));
    const records = [];
    const covered = new Set();
    for (const bundle of bundles) {
        if (!isRecordObject(bundle))
            continue;
        const record = await buildBundleRecord(bundle, pluginInfos, context);
        if (record === null)
            continue;
        records.push(record);
        covered.add(record.name);
        for (const row of record.rows)
            covered.add(row.moduleName);
    }
    for (const plugin of pluginInfos) {
        const moduleName = safeText(plugin.moduleName);
        if (moduleName !== undefined && covered.has(moduleName))
            continue;
        const orphan = await buildOrphanRecord(plugin, context);
        if (orphan === null)
            continue;
        if (covered.has(orphan.name))
            continue;
        covered.add(orphan.name);
        records.push(orphan);
    }
    return records;
}
function entriesByModule(entries) {
    const byModule = new Map();
    for (const entry of entries) {
        const name = entry.name;
        if (name === undefined)
            continue;
        const list = byModule.get(name);
        if (list === undefined)
            byModule.set(name, [entry]);
        else
            list.push(entry);
    }
    return byModule;
}
function rowsFromEntries(name, entries) {
    const rows = [];
    for (const entry of entries) {
        if (entry.name !== name)
            continue;
        const row = { moduleName: name, enabled: entry.disabled !== true };
        row.entryId = entry.id;
        row.rowId = entry.patchId ?? entry.id;
        rows.push(row);
    }
    return rows;
}
async function buildFromProfileManifest(context) {
    const records = [];
    const byModule = entriesByModule(context.entries);
    for (const [name, spec] of Object.entries(context.dependencies)) {
        const trimmed = name.trim();
        if (trimmed === '')
            continue;
        const builtIn = trimmed.startsWith('@deepseek-ai/') || trimmed.startsWith('cordis:');
        const linkedDir = builtIn ? null : await resolveLinkedPackage(context.profileDir, trimmed);
        const originInfo = builtIn
            ? { origin: 'official', installSpec: null }
            : classifySource(spec, { linkedDir, profileDir: context.profileDir });
        const dependencyVersion = EXACT_VERSION.test(spec.trim()) ? spec.trim() : null;
        const version = dependencyVersion ?? (await readInstalledVersion(context, trimmed, originInfo.localPath));
        const rows = rowsFromEntries(trimmed, context.entries);
        const enabled = rows.length === 0 ? true : rows.some(row => row.enabled);
        if (rows.length === 0)
            rows.push({ moduleName: trimmed, enabled: true });
        records.push(await finalizeRecord({
            id: originInfo.origin === 'local-path' ? `local:${trimmed}` : trimmed,
            name: trimmed,
            version,
            originInfo,
            enabled,
            builtIn,
            rows,
            context,
        }));
    }
    const covered = new Set(Object.keys(context.dependencies));
    for (const entry of context.entries) {
        const name = entry.name;
        if (name === undefined || name === '' || covered.has(name))
            continue;
        if (name.startsWith('@deepseek-ai/') || name.startsWith('cordis:'))
            continue;
        covered.add(name);
        const linkedDir = await resolveLinkedPackage(context.profileDir, name);
        const originInfo = classifySource(name, { linkedDir, profileDir: context.profileDir });
        const version = await readInstalledVersion(context, name, originInfo.localPath);
        records.push(await finalizeRecord({
            id: originInfo.origin === 'local-path' ? `local:${name}` : name,
            name,
            version,
            originInfo,
            enabled: entry.disabled !== true,
            builtIn: false,
            rows: rowsFromEntries(name, context.entries),
            context,
        }));
    }
    return records;
}
function dedupeRecords(records) {
    const byId = new Map();
    for (const record of records) {
        const existing = byId.get(record.id);
        if (existing === undefined) {
            byId.set(record.id, record);
            continue;
        }
        for (const row of record.rows) {
            const duplicate = existing.rows.some(candidate => candidate.moduleName === row.moduleName && candidate.entryId === row.entryId);
            if (!duplicate)
                existing.rows.push(row);
        }
        if (existing.version === null && record.version !== null)
            existing.version = record.version;
        if (existing.installSpec === null && record.installSpec !== null)
            existing.installSpec = record.installSpec;
        if (existing.displayName === undefined && record.displayName !== undefined)
            existing.displayName = record.displayName;
        if (existing.source === undefined && record.source !== undefined)
            existing.source = record.source;
        if (existing.error === undefined && record.error !== undefined)
            existing.error = record.error;
        existing.syncable = existing.syncable || record.syncable;
        existing.restorable = existing.restorable || record.restorable;
    }
    return [...byId.values()];
}
function usableManager(manager) {
    if (!isRecordObject(manager))
        return null;
    const listBundles = manager['listBundles'];
    const listPlugins = manager['listPlugins'];
    if (typeof listBundles !== 'function' && typeof listPlugins !== 'function')
        return null;
    return manager;
}
export async function collectPlugins(options) {
    const warnings = [];
    const context = {
        profile: options.profile,
        profileDir: options.profileDir,
        dependencies: options.dependencies,
        platform: options.platform ?? process.platform,
        entries: options.entries ?? [],
    };
    const logWarn = (message) => {
        warnings.push(message);
        try {
            options.logger?.warn(message);
        }
        catch {
        }
    };
    const manager = usableManager(options.pluginManager);
    let records = null;
    if (manager !== null) {
        try {
            const [bundlesRaw, pluginsRaw] = await Promise.all([
                typeof manager.listBundles === 'function' ? manager.listBundles() : Promise.resolve([]),
                typeof manager.listPlugins === 'function' ? manager.listPlugins() : Promise.resolve([]),
            ]);
            throwIfAborted(options.signal);
            records = await buildFromManager(Array.isArray(bundlesRaw) ? bundlesRaw : [], Array.isArray(pluginsRaw) ? pluginsRaw : [], context);
        }
        catch (error) {
            if (isAbort(error))
                throw error;
            logWarn(`插件管理服务不可用，改用 profile 清单 / the plugin manager was unavailable; using the profile manifest`);
            records = null;
        }
    }
    const useFallback = records === null || (records.length === 0 && Object.keys(context.dependencies).length > 0);
    let source = 'plugin-manager';
    if (useFallback) {
        source = 'profile-manifest';
        try {
            records = await buildFromProfileManifest(context);
        }
        catch (error) {
            if (isAbort(error))
                throw error;
            logWarn('无法从 profile 清单构建插件列表 / could not build the inventory from the profile manifest');
            records = records ?? [];
        }
    }
    throwIfAborted(options.signal);
    const plugins = dedupeRecords(records ?? []).sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    return { plugins, warnings, source };
}
function isAbort(error) {
    return error instanceof Error && (error.name === 'AbortError' || error.message.includes('cancelled'));
}
function throwIfAborted(signal) {
    if (signal?.aborted === true) {
        const error = new Error('plugin inventory collection was cancelled');
        error.name = 'AbortError';
        throw error;
    }
}
