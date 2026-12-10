import { join, resolve } from 'node:path';
import { HOME_PATCH_FILE, PROFILE_CORDIS_FILE, PROFILE_PACKAGE_FILE, PROFILE_PATCH_FILE, } from '../constants.js';
import { readTextFile, writeFileIfChanged } from '../core/fs.js';
import { SyncError } from '../core/errors.js';
import { sha256Text } from '../core/hash.js';
import { maskYamlSecrets } from '../core/redact.js';
import { parseJson, asJsonObject } from '../core/json.js';
import { redactText } from '../core/redact.js';
import { isInside } from '../core/paths.js';
import { readRawEntries, toConfigEntryRecords } from './entries.js';
import { formatConfigContent } from '../core/config-format.js';
const SAFE_PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
function normalizeDependencies(value) {
    const dependencies = {};
    const record = asJsonObject(value);
    if (record === null)
        return dependencies;
    for (const [name, spec] of Object.entries(record)) {
        if (typeof spec !== 'string')
            continue;
        const trimmedName = name.trim();
        const trimmedSpec = spec.trim();
        if (trimmedName === '' || trimmedSpec === '')
            continue;
        dependencies[trimmedName] = trimmedSpec;
    }
    return dependencies;
}
function normalizeBundles(value) {
    const out = [];
    const push = (item) => {
        if (typeof item === 'string') {
            const trimmed = item.trim();
            if (trimmed !== '' && !out.includes(trimmed))
                out.push(trimmed);
            return;
        }
        const record = asJsonObject(item);
        if (record !== null)
            push(record['name']);
    };
    const dsh = asJsonObject(value);
    if (dsh === null)
        return out;
    const profileSection = asJsonObject(dsh['profile']);
    const candidates = [];
    if (profileSection !== null && Array.isArray(profileSection['bundles'])) {
        candidates.push(...profileSection['bundles']);
    }
    if (Array.isArray(dsh['bundles']))
        candidates.push(...dsh['bundles']);
    if (Array.isArray(dsh['bundle']))
        candidates.push(...dsh['bundle']);
    else if (dsh['bundle'] !== undefined)
        candidates.push(dsh['bundle']);
    for (const item of candidates)
        push(item);
    return out;
}
export function parseProfilePackage(text) {
    const parsed = parseJson(text);
    const record = asJsonObject(parsed);
    if (record === null)
        return null;
    return {
        dependencies: normalizeDependencies(record['dependencies']),
        bundles: normalizeBundles(record['dsh']),
    };
}
function resolveProfileDir(dshHome, profilesRoot, profile) {
    const name = profile.trim();
    if (name === '' || !SAFE_PROFILE_NAME.test(name))
        return null;
    const dir = resolve(profilesRoot, name);
    if (!isInside(dshHome, dir))
        return null;
    return dir;
}
export async function formatDshConfigFiles(options) {
    const profileDir = resolveProfileDir(options.dshHome, options.profilesRoot ?? join(options.dshHome, 'profiles'), options.profile);
    const changed = [];
    for (const target of configFileTargets(options.dshHome, options.profile, profileDir)) {
        throwIfAborted(options.signal);
        const before = await readTextFile(target.absolutePath);
        if (before === null)
            continue;
        const after = await formatConfigContent(target.kind, before);
        if (await writeFileIfChanged(target.absolutePath, after))
            changed.push(target.relativePath);
    }
    return { changed };
}
function configFileTargets(dshHome, profile, profileDir) {
    const targets = [
        {
            kind: 'home-patch',
            relativePath: HOME_PATCH_FILE,
            absolutePath: join(dshHome, HOME_PATCH_FILE),
            warnWhenMissing: false,
        },
    ];
    if (profileDir === null)
        return targets;
    const profileRoot = `profiles/${profile}`;
    targets.push({
        kind: 'profile-patch',
        relativePath: `${profileRoot}/${PROFILE_PATCH_FILE}`,
        absolutePath: join(profileDir, PROFILE_PATCH_FILE),
        warnWhenMissing: true,
    }, {
        kind: 'profile-cordis',
        relativePath: `${profileRoot}/${PROFILE_CORDIS_FILE}`,
        absolutePath: join(profileDir, PROFILE_CORDIS_FILE),
        warnWhenMissing: true,
    }, {
        kind: 'profile-package',
        relativePath: `${profileRoot}/${PROFILE_PACKAGE_FILE}`,
        absolutePath: join(profileDir, PROFILE_PACKAGE_FILE),
        warnWhenMissing: true,
    });
    return targets;
}
function scanForPlaintextCredentials(target, content, warnings) {
    const lines = content.split('\n');
    const hits = [];
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? '';
        if (line.trim() === '')
            continue;
        if (redactText(line) === line)
            continue;
        hits.push(index + 1);
        if (hits.length >= 3)
            break;
    }
    if (hits.length === 0)
        return;
    warnings.push(`${target.relativePath} 第 ${hits.join(', ')} 行疑似明文密钥，建议改用环境变量或凭证存储 / ${target.relativePath} looks like it contains a plaintext credential at line ${hits.join(', ')}; prefer an environment variable or the credential store`);
}
function toFileRecord(target, content, warnings) {
    let text = content;
    if (target.kind === 'home-patch' || target.kind === 'profile-patch') {
        const masked = maskYamlSecrets(content);
        if (masked.masked.length > 0) {
            text = masked.text;
            const keys = [...new Set(masked.masked.map(item => item.key))].slice(0, 5);
            warnings.push(`${target.relativePath} 中 ${masked.masked.length} 处敏感值已用 *** 标记，不会同步其内容（${keys.join(', ')}）/ ${masked.masked.length} secret value(s) in ${target.relativePath} are masked in the synchronized copy (${keys.join(', ')}); move them to the credential store to synchronize them safely`);
        }
    }
    return {
        path: target.relativePath,
        kind: target.kind,
        sha256: sha256Text(text),
        size: Buffer.byteLength(text, 'utf8'),
        content: text,
    };
}
export async function collectDshConfig(options) {
    const warnings = [];
    const dshHome = resolve(options.dshHome);
    const profilesRoot = resolve(options.profilesRoot ?? join(dshHome, 'profiles'));
    const profile = options.profile.trim();
    const empty = {
        profile,
        files: [],
        entries: [],
        bundles: [],
        dependencies: {},
        warnings,
    };
    if (profile === '') {
        warnings.push('未指定 DSH profile / no DSH profile was given');
        return { record: empty, profileDir: null, dependencies: {}, bundles: [], entriesSource: 'none' };
    }
    const profileDir = resolveProfileDir(dshHome, profilesRoot, profile);
    if (profileDir === null) {
        warnings.push(`profile 名称无效 / invalid profile name: ${profile}`);
    }
    const targets = configFileTargets(dshHome, profile, profileDir);
    const contents = new Map();
    const files = [];
    for (const target of targets) {
        throwIfAborted(options.signal);
        let text;
        try {
            text = await readTextFile(target.absolutePath);
        }
        catch {
            text = null;
        }
        if (text === null) {
            if (target.warnWhenMissing) {
                warnings.push(`配置文件缺失或不可读 / configuration file is missing or unreadable: ${target.relativePath}`);
            }
            continue;
        }
        contents.set(target.kind, text);
        files.push(toFileRecord(target, text, warnings));
        if (target.kind !== 'profile-cordis')
            scanForPlaintextCredentials(target, text, warnings);
    }
    let dependencies = {};
    let bundles = [];
    const packageText = contents.get('profile-package');
    if (packageText !== undefined) {
        const facts = parseProfilePackage(packageText);
        if (facts === null) {
            warnings.push(`profile 的 package.json 无法解析 / the profile package.json could not be parsed`);
        }
        else {
            dependencies = facts.dependencies;
            bundles = facts.bundles;
        }
    }
    throwIfAborted(options.signal);
    const read = readRawEntries({
        configEditor: options.configEditor,
        patchTexts: [contents.get('home-patch'), contents.get('profile-patch')],
        warnings,
    });
    const entries = toConfigEntryRecords(read.entries, warnings);
    const record = {
        profile,
        files,
        entries,
        bundles,
        dependencies,
        warnings,
    };
    try {
        options.logger?.debug('collected DSH configuration', {
            profile,
            files: files.length,
            entries: entries.length,
            entrySource: read.source,
        });
    }
    catch {
    }
    return { record, profileDir, dependencies, bundles, entriesSource: read.source };
}
function throwIfAborted(signal) {
    if (signal?.aborted === true) {
        throw new SyncError('cancelled', '配置采集已取消 / configuration collection was cancelled');
    }
}
