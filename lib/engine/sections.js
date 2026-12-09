import { SECTION_IDS } from '../types.js';
import { sha256Json, sha256Text } from '../core/hash.js';
import { sanitizeJson, stableStringify } from '../core/json.js';
import { patchEntryTexts, mergePatch } from '../core/patch.js';
import { compareVersions } from '../core/version.js';
export function toJson(value) {
    return value;
}
export function comparisonValue(section, value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return value;
    const record = value;
    switch (section) {
        case 'plugins': {
            const rows = Array.isArray(record.rows) ? record.rows : [];
            return toJson({
                id: record.id ?? null,
                name: record.name ?? null,
                displayName: record.displayName ?? null,
                version: record.version ?? null,
                origin: record.origin ?? 'unknown',
                source: record.source ?? null,
                installSpec: record.installSpec ?? null,
                installMethod: record.installMethod ?? null,
                enabled: record.enabled ?? true,
                builtIn: record.builtIn ?? false,
                syncable: record.syncable ?? true,
                restorable: record.restorable ?? true,
                rows: rows.map(row => {
                    const item = row !== null && typeof row === 'object' && !Array.isArray(row) ? row : {};
                    return { rowId: item.rowId ?? null, moduleName: item.moduleName ?? null, enabled: item.enabled ?? true };
                }),
            });
        }
        case 'providers': {
            const models = Array.isArray(record.models) ? record.models : [];
            const modelDefinitions = record.modelDefinitions ?? models.map(model => ({ id: model, name: model }));
            return toJson({ ...record, entryId: null, models, modelDefinitions });
        }
        case 'plugin-configs':
            return toJson({ ...record, entryIds: null });
        case 'mcp':
            return toJson({ ...record, entryId: null });
        default:
            return value;
    }
}
export function localItemsFor(snapshot, section) {
    const items = new Map();
    const put = (id, name, value) => {
        items.set(id, { id, name, value, hash: sha256Json(comparisonValue(section, value)) });
    };
    switch (section) {
        case 'dsh-config':
            for (const file of snapshot.dsh.files) {
                put(file.path, shortName(file.path), toJson(file));
            }
            return items;
        case 'providers':
            for (const provider of snapshot.providers) {
                put(provider.id, provider.displayName ?? provider.id, toJson(provider));
            }
            return items;
        case 'plugins':
            for (const plugin of snapshot.plugins) {
                if (!plugin.syncable || !plugin.restorable)
                    continue;
                put(plugin.id, plugin.displayName ?? plugin.name, toJson(plugin));
            }
            return items;
        case 'plugin-configs':
            for (const config of snapshot.pluginConfigs) {
                put(config.pluginId, config.moduleName, toJson(config));
            }
            return items;
        case 'mcp':
            for (const server of snapshot.mcp) {
                put(server.id, server.serverName, toJson(server));
            }
            return items;
        case 'secrets':
            return items;
        default:
            return items;
    }
}
export function remoteItemsFor(document, section) {
    const out = new Map();
    if (document === undefined)
        return out;
    for (const [id, entry] of Object.entries(document.items)) {
        const item = entry;
        out.set(id, {
            id,
            name: itemName(section, id, item.value),
            value: item.value,
            hash: sha256Json(comparisonValue(section, item.value)),
            deleted: item.deleted === true,
            updatedAt: item.updatedAt,
            updatedBy: item.updatedBy,
        });
    }
    return out;
}
export function baselineItemsFor(baseline) {
    const out = new Map();
    if (baseline === undefined)
        return out;
    for (const [id, entry] of Object.entries(baseline)) {
        out.set(id, { hash: entry.hash, value: entry.value });
    }
    return out;
}
function shortName(path) {
    const slash = path.lastIndexOf('/');
    return slash === -1 ? path : path.slice(slash + 1);
}
function itemName(section, id, value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return id;
    const record = value;
    const candidates = ['displayName', 'serverName', 'moduleName', 'name', 'path', 'pluginId'];
    for (const key of candidates) {
        const candidate = record[key];
        if (typeof candidate === 'string' && candidate !== '')
            return candidate;
    }
    return id;
}
export function changedFields(left, right, prefix = '', depth = 0) {
    if (depth > 6)
        return [prefix === '' ? '(value)' : prefix];
    if (stableStringify(left) === stableStringify(right))
        return [];
    if (isPlainObject(left) && isPlainObject(right)) {
        const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
        const out = [];
        for (const key of [...keys].sort()) {
            const path = prefix === '' ? key : `${prefix}.${key}`;
            const leftValue = key in left ? left[key] : null;
            const rightValue = key in right ? right[key] : null;
            out.push(...changedFields(leftValue, rightValue, path, depth + 1));
        }
        return out.slice(0, 20);
    }
    if (Array.isArray(left) && Array.isArray(right)) {
        return prefix === '' ? ['(list)'] : [prefix];
    }
    return [prefix === '' ? '(value)' : prefix];
}
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function mergeItem(section, local, remote, base) {
    const localPresent = local !== undefined;
    const remotePresent = remote !== undefined && !remote.deleted;
    const remoteKnown = remote !== undefined;
    const basePresent = base !== undefined;
    if (!localPresent && !remotePresent)
        return { take: 'none', conflict: false, fields: [] };
    if (localPresent && !remoteKnown) {
        return { take: 'local', conflict: false, fields: [] };
    }
    if (!localPresent && remotePresent) {
        if (!basePresent)
            return { take: 'remote', conflict: false, fields: [] };
        const baseItem = base;
        const remoteItem = remote;
        if (remoteItem.hash !== baseItem.hash) {
            return {
                take: 'none',
                conflict: true,
                fields: changedFields(comparisonValue(section, baseItem.value), comparisonValue(section, remoteItem.value)),
            };
        }
        return { take: 'local', localDeleted: true, conflict: false, fields: [] };
    }
    if (localPresent && !remotePresent) {
        if (!basePresent)
            return { take: 'none', conflict: false, fields: [] };
        const baseItem = base;
        const localItem = local;
        if (localItem.hash !== baseItem.hash) {
            return {
                take: 'none',
                conflict: true,
                fields: changedFields(comparisonValue(section, baseItem.value), comparisonValue(section, localItem.value)),
            };
        }
        return { take: 'remote', remoteDeleted: true, conflict: false, fields: [] };
    }
    const localItem = local;
    const remoteItem = remote;
    if (localItem.hash === remoteItem.hash)
        return { take: 'none', conflict: false, fields: [] };
    const fields = changedFields(comparisonValue(section, localItem.value), comparisonValue(section, remoteItem.value));
    if (!basePresent) {
        const merged = tryAutoMergeWithoutBase(section, localItem.value, remoteItem.value);
        if (merged !== null)
            return { take: 'local', merged, conflict: false, fields };
        return { take: 'none', conflict: true, fields };
    }
    const baseItem = base;
    const localChanged = localItem.hash !== baseItem.hash;
    const remoteChanged = remoteItem.hash !== baseItem.hash;
    if (!localChanged && remoteChanged)
        return { take: 'remote', conflict: false, fields };
    if (localChanged && !remoteChanged)
        return { take: 'local', conflict: false, fields };
    const merged = tryAutoMerge(section, localItem.value, remoteItem.value, baseItem.value);
    if (merged !== null)
        return { take: 'local', merged, conflict: false, fields };
    return { take: 'none', conflict: true, fields };
}
export function tryAutoMerge(section, local, remote, base) {
    if (section !== 'dsh-config')
        return null;
    const localFile = asConfigFile(local);
    const remoteFile = asConfigFile(remote);
    const baseFile = asConfigFile(base);
    if (localFile === null || remoteFile === null || baseFile === null)
        return null;
    if (localFile.kind !== remoteFile.kind)
        return null;
    if (localFile.kind === 'profile-package')
        return mergePackageJson(localFile, remoteFile, baseFile);
    if (localFile.kind === 'home-patch' || localFile.kind === 'profile-patch') {
        return mergePatchFile(localFile, remoteFile, baseFile);
    }
    return null;
}
export function tryAutoMergeWithoutBase(section, local, remote) {
    if (section !== 'dsh-config')
        return null;
    const localFile = asConfigFile(local);
    const remoteFile = asConfigFile(remote);
    if (localFile === null || remoteFile === null)
        return null;
    if (localFile.kind !== remoteFile.kind || localFile.path !== remoteFile.path)
        return null;
    const emptyBase = {
        ...localFile,
        content: localFile.kind === 'profile-package' ? '{}\n' : '',
        size: 0,
        sha256: sha256Text(''),
    };
    return tryAutoMerge(section, local, remote, toJson(emptyBase));
}
function patchEntryMap(text) {
    return patchEntryTexts(text);
}
function mergePatchFile(local, remote, base) {
    const localMap = patchEntryMap(local.content);
    const remoteMap = patchEntryMap(remote.content);
    const baseMap = patchEntryMap(base.content);
    const ids = new Set([...localMap.keys(), ...remoteMap.keys(), ...baseMap.keys()]);
    const localChanged = [];
    const remoteChanged = [];
    for (const id of ids) {
        const baseText = baseMap.get(id);
        if (localMap.get(id) !== baseText)
            localChanged.push(id);
        if (remoteMap.get(id) !== baseText)
            remoteChanged.push(id);
    }
    if (base.content === '') {
        if (localMap.size === 0 && remoteMap.size === 0)
            return null;
    }
    else {
        if (local.content !== base.content && localChanged.length === 0)
            return null;
        if (remote.content !== base.content && remoteChanged.length === 0)
            return null;
    }
    const overlap = localChanged.filter(id => remoteChanged.includes(id) && (localMap.get(id) ?? null) !== (remoteMap.get(id) ?? null));
    if (overlap.length > 0)
        return null;
    const remoteUpserts = remoteChanged.filter(id => remoteMap.has(id));
    const remoteDrops = remoteChanged.filter(id => !remoteMap.has(id) && !localChanged.includes(id));
    const merged = mergePatch(local.content, remote.content, {
        takeIds: remoteUpserts,
        dropIds: remoteDrops,
    });
    if (merged.addedIds.length === 0 && merged.changedIds.length === 0 && merged.removedIds.length === 0) {
        return toJson(local);
    }
    const record = {
        ...local,
        content: merged.text,
        size: Buffer.byteLength(merged.text, 'utf8'),
        sha256: sha256Text(merged.text),
    };
    return toJson(record);
}
function mergeObjectKeys(localDoc, remoteDoc, baseDoc, skipKeys) {
    const merged = { ...localDoc };
    const keys = new Set([...Object.keys(localDoc), ...Object.keys(remoteDoc), ...Object.keys(baseDoc)]);
    for (const key of keys) {
        if (skipKeys.has(key))
            continue;
        const baseValue = baseDoc[key] ?? null;
        const localValue = localDoc[key] ?? null;
        const remoteValue = remoteDoc[key] ?? null;
        const localChanged = stableStringify(localValue) !== stableStringify(baseValue);
        const remoteChanged = stableStringify(remoteValue) !== stableStringify(baseValue);
        if (localChanged && remoteChanged && stableStringify(localValue) !== stableStringify(remoteValue))
            return null;
        if (!remoteChanged)
            continue;
        if (key in remoteDoc)
            merged[key] = remoteDoc[key];
        else
            delete merged[key];
    }
    return merged;
}
function mergeBundlesThreeWay(localBundles, remoteBundles, baseBundles) {
    const bundles = [];
    for (const bundle of localBundles) {
        const removedByRemote = baseBundles.includes(bundle) && !remoteBundles.includes(bundle);
        if (!removedByRemote && !bundles.includes(bundle))
            bundles.push(bundle);
    }
    for (const bundle of remoteBundles) {
        const removedByLocal = baseBundles.includes(bundle) && !localBundles.includes(bundle);
        if (!removedByLocal && !bundles.includes(bundle))
            bundles.push(bundle);
    }
    return bundles;
}
function mergePackageJson(local, remote, base) {
    const localDoc = parseJsonObject(local.content);
    const remoteDoc = parseJsonObject(remote.content);
    const baseDoc = parseJsonObject(base.content);
    if (localDoc === null || remoteDoc === null || baseDoc === null)
        return null;
    const merged = mergeObjectKeys(localDoc, remoteDoc, baseDoc, new Set(['dependencies', 'dsh']));
    if (merged === null)
        return null;
    const localDeps = objectOrEmpty(localDoc.dependencies);
    const remoteDeps = objectOrEmpty(remoteDoc.dependencies);
    const baseDeps = objectOrEmpty(baseDoc.dependencies);
    const dependencies = { ...localDeps };
    for (const name of new Set([...Object.keys(localDeps), ...Object.keys(remoteDeps), ...Object.keys(baseDeps)])) {
        const baseSpec = baseDeps[name];
        const localSpec = localDeps[name];
        const remoteSpec = remoteDeps[name];
        const localChanged = localSpec !== baseSpec;
        const remoteChanged = remoteSpec !== baseSpec;
        if (localChanged && remoteChanged && localSpec !== remoteSpec)
            return null;
        if (!remoteChanged)
            continue;
        if (remoteSpec === undefined)
            delete dependencies[name];
        else
            dependencies[name] = remoteSpec;
    }
    merged.dependencies = dependencies;
    const localDsh = objectOrEmpty(localDoc.dsh);
    const remoteDsh = objectOrEmpty(remoteDoc.dsh);
    const baseDsh = objectOrEmpty(baseDoc.dsh);
    const mergedDsh = mergeObjectKeys(localDsh, remoteDsh, baseDsh, new Set(['profile']));
    if (mergedDsh === null)
        return null;
    const localProfile = objectOrEmpty(localDsh.profile);
    const remoteProfile = objectOrEmpty(remoteDsh.profile);
    const baseProfile = objectOrEmpty(baseDsh.profile);
    const mergedProfile = mergeObjectKeys(localProfile, remoteProfile, baseProfile, new Set(['bundles']));
    if (mergedProfile === null)
        return null;
    const bundles = mergeBundlesThreeWay(readBundles(localDoc), readBundles(remoteDoc), readBundles(baseDoc));
    merged.dsh = { ...mergedDsh, profile: { ...mergedProfile, bundles: sanitizeJson(bundles) } };
    const content = `${JSON.stringify(merged, null, 2)}\n`;
    return toJson({
        ...local,
        content,
        size: Buffer.byteLength(content, 'utf8'),
        sha256: sha256Text(content),
    });
}
export function asConfigFile(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return null;
    const record = value;
    if (typeof record.path !== 'string' || typeof record.content !== 'string' || typeof record.kind !== 'string') {
        return null;
    }
    return record;
}
function objectOrEmpty(value) {
    if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value))
        return {};
    return value;
}
function readBundles(doc) {
    const dsh = objectOrEmpty(doc.dsh);
    const profile = objectOrEmpty(dsh.profile);
    const bundles = profile.bundles;
    return Array.isArray(bundles) ? bundles.filter((item) => typeof item === 'string') : [];
}
function parseJsonObject(text) {
    try {
        const parsed = JSON.parse(text);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
            return null;
        return parsed;
    }
    catch {
        return null;
    }
}
export function hashOf(value) {
    return sha256Json(value);
}
export function buildPlan(input) {
    const now = input.now ?? (() => new Date());
    const resolutionMap = new Map();
    for (const resolution of input.resolutions)
        resolutionMap.set(`${resolution.section}\u0000${resolution.id}`, resolution);
    const actions = [];
    const conflicts = [];
    const diffs = [];
    const warnings = [];
    let localItemCount = 0;
    let remoteItemCount = 0;
    const direction = input.direction;
    const canPush = direction === 'push' || direction === 'two-way';
    const canPull = direction === 'pull' || direction === 'two-way';
    for (const section of SECTION_IDS) {
        if (!input.enabled[section])
            continue;
        const excluded = new Set(input.excluded[section] ?? []);
        const localItems = section === 'secrets' ? secretLocalItems(input) : localItemsFor(input.snapshot, section);
        const remoteItems = remoteItemsFor(input.remote.get(section), section);
        const baseline = baselineItemsFor(input.baseline[section]);
        localItemCount += localItems.size;
        remoteItemCount += [...remoteItems.values()].filter(item => !item.deleted).length;
        if (section === 'secrets' && input.enabled.secrets) {
            const remoteEntry = remoteItems.get('secrets');
            const remotePresent = remoteEntry !== undefined && remoteEntry.deleted !== true;
            const state = input.secretsState ?? null;
            if (state !== null) {
                if (state.remoteDecryptFailed === true)
                    continue;
                const baseHash = baseline.get('secrets')?.hash;
                const localHash = state.localHash;
                const remoteHash = state.remoteHash;
                const localEnvelope = state.localEnvelope;
                const fields = state.changedKeys ?? [];
                const resolution = resolutionMap.get('secrets\u0000secrets');
                if (!state.hasLocal && !remotePresent)
                    continue;
                if (state.hasLocal && !remotePresent) {
                    diffs.push({ section, id: 'secrets', name: 'secrets', kind: 'local-only', fields, destructive: false });
                    if (canPush && localEnvelope !== null) {
                        actions.push({
                            kind: 'push-secret',
                            section,
                            id: 'secrets',
                            name: 'secrets',
                            detail: '加密后的密钥包 / encrypted secret envelope',
                            destructive: false,
                            value: toJson(localEnvelope),
                        });
                    }
                    else if (!canPush) {
                        warnings.push('secrets: 仅本地修改，未推送 / local-only change, not pushed');
                    }
                    continue;
                }
                if (!state.hasLocal && remotePresent) {
                    diffs.push({ section, id: 'secrets', name: 'secrets', kind: 'remote-only', fields, destructive: false });
                    if (canPull) {
                        actions.push({
                            kind: 'write-secret',
                            section,
                            id: 'secrets',
                            name: 'secrets',
                            detail: '从存储恢复加密密钥包 / restore the encrypted secret envelope',
                            destructive: false,
                            value: remoteEntry?.value ?? null,
                        });
                    }
                    else {
                        warnings.push('secrets: 仅远端修改，未拉取 / remote-only change, not pulled');
                    }
                    continue;
                }
                if (localHash !== null && remoteHash !== null && localHash === remoteHash) {
                    continue;
                }
                const localChanged = baseHash === undefined || localHash !== baseHash;
                const remoteChanged = baseHash === undefined || remoteHash !== baseHash;
                if (baseHash !== undefined && localChanged && !remoteChanged) {
                    diffs.push({ section, id: 'secrets', name: 'secrets', kind: 'changed', fields, destructive: false });
                    if (canPush && localEnvelope !== null) {
                        actions.push({
                            kind: 'push-secret',
                            section,
                            id: 'secrets',
                            name: 'secrets',
                            detail: '加密后的密钥包 / encrypted secret envelope',
                            destructive: false,
                            value: toJson(localEnvelope),
                        });
                    }
                    else if (!canPush) {
                        warnings.push('secrets: 仅本地修改，未推送 / local-only change, not pushed');
                    }
                    continue;
                }
                if (baseHash !== undefined && !localChanged && remoteChanged) {
                    diffs.push({ section, id: 'secrets', name: 'secrets', kind: 'changed', fields, destructive: false });
                    if (canPull) {
                        actions.push({
                            kind: 'write-secret',
                            section,
                            id: 'secrets',
                            name: 'secrets',
                            detail: '从存储恢复加密密钥包 / restore the encrypted secret envelope',
                            destructive: false,
                            value: remoteEntry?.value ?? null,
                        });
                    }
                    else {
                        warnings.push('secrets: 仅远端修改，未拉取 / remote-only change, not pulled');
                    }
                    continue;
                }
                const conflict = {
                    section,
                    id: 'secrets',
                    name: 'secrets',
                    reason: baseHash === undefined
                        ? '两端密钥内容不同，且没有共同基线 / both sides have different secrets and no shared baseline exists'
                        : '两端都修改了密钥包 / both sides modified the secret envelope',
                    fields,
                    local: state.localSummary === null ? null : toJson(state.localSummary),
                    remote: state.remoteSummary === null ? null : toJson(state.remoteSummary),
                    base: baseHash === undefined ? null : toJson({ synced: true }),
                    remoteDevice: remoteEntry?.updatedBy,
                    remoteUpdatedAt: remoteEntry?.updatedAt,
                };
                diffs.push({ section, id: 'secrets', name: 'secrets', kind: 'changed', fields, destructive: false, conflict });
                if (resolution === undefined) {
                    conflicts.push(conflict);
                    continue;
                }
                if (resolution.choice === 'skip')
                    continue;
                if (resolution.choice === 'local') {
                    if (canPush && localEnvelope !== null) {
                        actions.push({
                            kind: 'push-secret',
                            section,
                            id: 'secrets',
                            name: 'secrets',
                            detail: '加密后的密钥包（以本地为准）/ encrypted secret envelope (resolved locally)',
                            destructive: false,
                            value: toJson(localEnvelope),
                        });
                    }
                    else if (!canPush) {
                        warnings.push('secrets: 当前方向不支持推送本地冲突裁决 / current direction cannot push local conflict choice');
                    }
                    continue;
                }
                if (canPull) {
                    actions.push({
                        kind: 'write-secret',
                        section,
                        id: 'secrets',
                        name: 'secrets',
                        detail: '从存储恢复加密密钥包（以远端为准）/ restore the encrypted secret envelope (resolved remotely)',
                        destructive: false,
                        value: remoteEntry?.value ?? null,
                    });
                }
                else {
                    warnings.push('secrets: 当前方向不支持拉取远端冲突裁决 / current direction cannot pull remote conflict choice');
                }
                continue;
            }
            const localEnvelope = input.secretsEnvelope ?? null;
            if (localEnvelope !== null && canPush) {
                const same = remoteEntry !== undefined && remoteEntry.hash === sha256Json(toJson(localEnvelope));
                if (!same) {
                    actions.push({
                        kind: 'push-secret',
                        section,
                        id: 'secrets',
                        name: 'secrets',
                        detail: '加密后的密钥包 / encrypted secret envelope',
                        destructive: false,
                        value: toJson(localEnvelope),
                    });
                }
            }
            if (remotePresent && canPull && (localEnvelope === null || remoteEntry?.hash !== sha256Json(toJson(localEnvelope)))) {
                actions.push({
                    kind: 'write-secret',
                    section,
                    id: 'secrets',
                    name: 'secrets',
                    detail: '从存储恢复加密密钥包 / restore the encrypted secret envelope',
                    destructive: false,
                    value: remoteEntry?.value ?? null,
                });
            }
            if (remotePresent && localEnvelope !== null && remoteEntry?.hash !== sha256Json(toJson(localEnvelope))) {
                warnings.push('密钥包两端不同，本次不做自动合并 / the two secret envelopes differ; not merged automatically');
            }
            continue;
        }
        const ids = new Set([...localItems.keys(), ...remoteItems.keys(), ...baseline.keys()]);
        for (const id of [...ids].sort()) {
            if (excluded.has(id))
                continue;
            const local = localItems.get(id);
            const remote = remoteItems.get(id);
            const base = baseline.get(id);
            const merge = mergeItem(section, local, remote, base);
            const name = local?.name ?? remote?.name ?? id;
            const key = `${section}\u0000${id}`;
            const resolution = resolutionMap.get(key);
            if (merge.conflict) {
                const conflict = {
                    section,
                    id,
                    name,
                    reason: base === undefined
                        ? '两端都有不同内容，且没有共同基线 / both sides differ and no shared baseline exists'
                        : '两端都修改了该条目 / both sides changed this item',
                    fields: merge.fields,
                    local: local?.value ?? null,
                    remote: remote?.value ?? null,
                    base: base?.value ?? null,
                    remoteDevice: remote?.updatedBy,
                    remoteUpdatedAt: remote?.updatedAt,
                };
                diffs.push({ section, id, name, kind: 'changed', fields: merge.fields, destructive: false, conflict });
                if (resolution === undefined) {
                    conflicts.push(conflict);
                    continue;
                }
                if (resolution.choice === 'skip')
                    continue;
                if (resolution.choice === 'local') {
                    if (!canPush) {
                        warnings.push(`${name}: 当前方向不支持推送本地冲突裁决 / current direction cannot push local conflict choice`);
                        continue;
                    }
                    if (local !== undefined) {
                        actions.push(pushAction(section, id, name, local.value, 'conflict resolved locally'));
                    }
                    else if (base !== undefined) {
                        actions.push({
                            kind: 'remove-remote-item',
                            section,
                            id,
                            name,
                            detail: '冲突以本地删除为准，写入墓碑 / resolved as a local deletion; record a tombstone',
                            destructive: true,
                        });
                    }
                    continue;
                }
                if (!canPull) {
                    warnings.push(`${name}: 当前方向不支持拉取远端冲突裁决 / current direction cannot pull remote conflict choice`);
                    continue;
                }
                if (remote === undefined || remote.deleted === true) {
                    if (local !== undefined) {
                        if (section === 'plugins') {
                            actions.push({
                                kind: 'remove-plugin',
                                section,
                                id,
                                name,
                                detail: '冲突以远程删除为准，移除本地插件 / resolved as a remote deletion; remove the local plugin',
                                destructive: true,
                                value: local.value,
                            });
                        }
                        else if (section === 'secrets') {
                            warnings.push(`${name}: 远程删除无法自动应用 / a remote deletion cannot be applied automatically`);
                        }
                        else {
                            actions.push({
                                kind: 'remove-local-item',
                                section,
                                id,
                                name,
                                detail: '冲突以远程删除为准，移除本地条目 / resolved as a remote deletion; remove the local item',
                                destructive: true,
                                value: local.value,
                            });
                        }
                    }
                    continue;
                }
                actions.push(...pullActions(section, id, name, remote.value, 'conflict resolved remotely', { preferRemote: true }));
                continue;
            }
            const kind = merge.take === 'none'
                ? 'identical'
                : merge.localDeleted === true
                    ? 'deleted-local'
                    : merge.remoteDeleted === true
                        ? 'deleted-remote'
                        : merge.take === 'remote'
                            ? local === undefined
                                ? 'remote-only'
                                : 'changed'
                            : remote === undefined
                                ? 'local-only'
                                : 'changed';
            if (kind !== 'identical') {
                diffs.push({
                    section,
                    id,
                    name,
                    kind,
                    fields: merge.fields,
                    destructive: kind === 'deleted-remote' || kind === 'deleted-local',
                });
            }
            if (merge.take === 'local') {
                if (merge.merged !== undefined && section === 'dsh-config') {
                    if (canPull) {
                        actions.push({
                            kind: 'write-dsh-config',
                            section,
                            id,
                            name,
                            detail: '合并后的配置文件 / merged configuration file',
                            destructive: false,
                            value: merge.merged,
                        });
                    }
                    if (canPush)
                        actions.push(pushAction(section, id, name, merge.merged, 'merged document'));
                    continue;
                }
                if (merge.localDeleted === true) {
                    if (canPush) {
                        actions.push({
                            kind: 'remove-remote-item',
                            section,
                            id,
                            name,
                            detail: '本地已删除，写入墓碑 / the item was removed locally; record a tombstone',
                            destructive: true,
                        });
                    }
                    continue;
                }
                if (!canPush) {
                    if (kind !== 'identical')
                        warnings.push(`${name}: 仅本地修改，未推送 / local-only change, not pushed`);
                    continue;
                }
                const value = merge.merged ?? local?.value;
                if (value === undefined)
                    continue;
                actions.push(pushAction(section, id, name, value, 'local change'));
                continue;
            }
            if (merge.take === 'remote') {
                if (merge.remoteDeleted === true) {
                    if (canPull) {
                        if (section === 'plugins') {
                            actions.push({
                                kind: 'remove-plugin',
                                section,
                                id,
                                name,
                                detail: '远程已删除插件，将同时移除本地 / removed remotely; remove it locally too',
                                destructive: true,
                                ...(remote === undefined ? {} : { value: remote.value }),
                            });
                        }
                        else if (section === 'secrets') {
                            warnings.push(`${name}: 远程已删除，本地不会自动删除 / removed remotely; not removed locally automatically`);
                        }
                        else {
                            actions.push({
                                kind: 'remove-local-item',
                                section,
                                id,
                                name,
                                detail: '远程已删除，将同时移除本地 / removed remotely; remove it locally too',
                                destructive: true,
                                ...(remote === undefined ? {} : { value: remote.value }),
                            });
                        }
                    }
                    continue;
                }
                if (!canPull) {
                    if (kind !== 'identical')
                        warnings.push(`${name}: 仅远端修改，未拉取 / remote-only change, not pulled`);
                    continue;
                }
                actions.push(...pullActions(section, id, name, remote?.value ?? null, 'remote change'));
                continue;
            }
        }
    }
    const requiresConfirmation = actions.some(action => action.destructive) || conflicts.length > 0;
    return {
        direction,
        profile: input.profile,
        generatedAt: now().toISOString(),
        actions,
        conflicts,
        diffs,
        requiresConfirmation,
        warnings,
        localItemCount,
        remoteItemCount,
    };
}
function secretLocalItems(input) {
    const items = new Map();
    if (input.secretsState !== undefined && input.secretsState !== null) {
        if (!input.secretsState.hasLocal)
            return items;
        const hash = input.secretsState.localHash ?? '';
        const value = toJson(input.secretsState.localSummary ?? { refCount: 0, recordCount: 0 });
        items.set('secrets', { id: 'secrets', name: 'secrets', value, hash });
        return items;
    }
    const envelope = input.secretsEnvelope ?? null;
    if (envelope === null)
        return items;
    const value = toJson(envelope);
    items.set('secrets', { id: 'secrets', name: 'secrets', value, hash: sha256Json(value) });
    return items;
}
function pushAction(section, id, name, value, detail) {
    const base = { section, id, name, detail, destructive: false, value };
    switch (section) {
        case 'dsh-config':
            return { ...base, kind: 'push-dsh-config' };
        case 'providers':
            return { ...base, kind: 'push-provider' };
        case 'plugins': {
            const plugin = value;
            return {
                ...base,
                kind: 'push-plugin',
                installSpec: plugin.installSpec ?? undefined,
                version: plugin.version ?? undefined,
                enabled: plugin.enabled,
                detail: `${plugin.name}${plugin.version === null ? '' : `@${plugin.version}`}`,
            };
        }
        case 'plugin-configs':
            return { ...base, kind: 'push-plugin-config', values: asObject(value) };
        case 'mcp':
            return { ...base, kind: 'push-mcp' };
        case 'secrets':
            return { ...base, kind: 'push-secret' };
        default:
            return { ...base, kind: 'push-plugin' };
    }
}
function pullActions(section, id, name, value, detail, options = {}) {
    if (value === null)
        return [];
    const base = { section, id, name, destructive: false, value };
    switch (section) {
        case 'dsh-config':
            return [{ ...base, kind: 'write-dsh-config', detail, ...(options.preferRemote === true ? { preferRemote: true } : {}) }];
        case 'providers':
            return [{ ...base, kind: 'write-provider', detail }];
        case 'plugins': {
            const plugin = value;
            const actions = [
                {
                    ...base,
                    kind: 'install-plugin',
                    detail: `${plugin.name}${plugin.version === null ? '' : `@${plugin.version}`}`,
                    installSpec: plugin.installSpec ?? undefined,
                    version: plugin.version ?? undefined,
                    enabled: plugin.enabled,
                },
            ];
            return actions;
        }
        case 'plugin-configs':
            return [{ ...base, kind: 'write-plugin-config', detail, values: asObject(value) }];
        case 'mcp':
            return [{ ...base, kind: 'write-mcp', detail }];
        case 'secrets':
            return [{ ...base, kind: 'write-secret', detail }];
        default:
            return [];
    }
}
function asObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return undefined;
    return value;
}
export function versionDirection(remoteVersion, localVersion) {
    if (remoteVersion === null || localVersion === null)
        return null;
    const comparison = compareVersions(remoteVersion, localVersion);
    if (comparison === 0)
        return null;
    return comparison > 0 ? 'upgrade' : 'downgrade';
}
export function countSectionActions(plan, section) {
    return plan.actions.filter(action => action.section === section).length;
}
export function sectionValuesFromSnapshot(snapshot, section) {
    const out = {};
    for (const [id, item] of localItemsFor(snapshot, section))
        out[id] = item.value;
    return out;
}
export function dshSectionValue(snapshot) {
    return {
        files: snapshot.dsh.files,
        entries: snapshot.dsh.entries,
        bundles: snapshot.dsh.bundles,
        dependencies: snapshot.dsh.dependencies,
    };
}
export function asPluginConfigRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return null;
    const record = value;
    if (typeof record.pluginId !== 'string' || typeof record.moduleName !== 'string')
        return null;
    return record;
}
export function asProviderRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return null;
    const record = value;
    if (typeof record.id !== 'string')
        return null;
    return record;
}
export function asMcpRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return null;
    const record = value;
    if (typeof record.id !== 'string' || typeof record.serverName !== 'string')
        return null;
    return record;
}
export function asPluginRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return null;
    const record = value;
    if (typeof record.id !== 'string' || typeof record.name !== 'string')
        return null;
    return record;
}
