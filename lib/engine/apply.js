import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SyncError, errorMessage } from '../core/errors.js';
import { asJsonObject, sanitizeJson, stableStringify } from '../core/json.js';
import { isInside } from '../core/paths.js';
import { sanitizeUrl } from '../core/redact.js';
import { pathExists, readTextFile, removeFile, writePrivateFile } from '../core/fs.js';
import { mergePatch, patchEntryTexts, preserveMaskedValues, removeBlock, splitPatch, upsertBlock } from '../core/patch.js';
import { emitPatchEntry } from '../core/yaml.js';
import { decryptSecrets } from './crypto.js';
import { asConfigFile, asMcpRecord, asPluginConfigRecord, asPluginRecord, asProviderRecord } from './sections.js';
import { writeSecrets } from '../collect/secrets.js';
export function createApplier(options) {
    const logger = options.logger;
    const apply = async (action, applyOptions = {}) => {
        try {
            const detail = await dispatch(action, applyOptions);
            return { action, ok: true, ...(detail === undefined ? {} : { detail }) };
        }
        catch (error) {
            const syncError = error instanceof SyncError ? error : new SyncError('internal', errorMessage(error));
            if (syncError.code === 'unsupported') {
                logger.warn(`跳过不受支持的操作 / skipping an unsupported action: ${action.kind} ${action.name}`, {
                    reason: syncError.message,
                });
                return { action, ok: true, skipped: true, detail: syncError.message };
            }
            logger.error(`本地应用失败 / local apply failed: ${action.kind} ${action.name}: ${syncError.message}`);
            return { action, ok: false, error: syncError.message };
        }
    };
    const dispatch = async (action, applyOptions) => {
        switch (action.kind) {
            case 'install-plugin':
            case 'upgrade-plugin':
            case 'downgrade-plugin':
                return installPlugin(action);
            case 'enable-plugin':
            case 'disable-plugin':
                return setPluginEnabled(action);
            case 'remove-plugin':
                return removePlugin(action);
            case 'remove-local-item':
                return removeLocalItem(action);
            case 'write-plugin-config':
                return writePluginConfig(action);
            case 'write-provider':
                return writeProvider(action);
            case 'write-mcp':
                return writeMcp(action);
            case 'write-dsh-config':
                return writeDshConfig(action, applyOptions);
            case 'write-secret':
                return writeSecret(action);
            case 'push-plugin':
            case 'push-plugin-config':
            case 'push-provider':
            case 'push-dsh-config':
            case 'push-mcp':
            case 'push-secret':
            case 'remove-remote-item':
                return 'store-side action';
            default:
                throw new SyncError('unsupported', `未知操作 / unknown action: ${String(action.kind)}`);
        }
    };
    const installPlugin = async (action) => {
        const manager = options.pluginManager;
        if (manager === undefined)
            throw new SyncError('unsupported', '当前环境没有插件管理服务 / no plugin manager service');
        const plugin = asPluginRecord(action.value ?? null);
        if (plugin === null)
            throw new SyncError('invalid-config', '插件记录无效 / invalid plugin record');
        if (plugin.builtIn || plugin.origin === 'official') {
            return '内置插件由 DSH 提供，无需安装 / provided by DSH, nothing to install';
        }
        if (plugin.installSpec === null || plugin.installSpec.trim() === '') {
            throw new SyncError('unsupported', `${plugin.name} 没有可复现的安装来源，请在设置页手动安装 / no reproducible install spec for ${plugin.name}`);
        }
        if (plugin.origin === 'local-path' && plugin.restorable === false) {
            throw new SyncError('unsupported', `${plugin.name} 是本地目录插件，不复制代码，请在目标设备本地安装 / a local-directory plugin is not copied`);
        }
        const installed = await findInstalled(manager, plugin.name);
        if (installed !== null && installed.version === plugin.version && plugin.version !== null) {
            const enabled = await ensureEnabled(action, installed.moduleName, plugin.enabled);
            return `已安装 ${plugin.name}@${plugin.version}${enabled}`;
        }
        let result = await manager.installBundle(plugin.installSpec, {
            enabled: plugin.enabled,
            saveExact: true,
        });
        if (result.application === 'failed' && result.error?.code === 'already-installed') {
            const removal = await manager.removeBundle(plugin.name);
            if (removal.application === 'failed') {
                throw new SyncError('unsupported', `无法替换已安装插件 / cannot replace the installed plugin: ${removal.error?.diagnostic ?? ''}`);
            }
            result = await manager.installBundle(plugin.installSpec, { enabled: plugin.enabled, saveExact: true });
        }
        if (result.application === 'failed') {
            throw new SyncError('unsupported', `安装失败 / install failed: ${result.error?.code ?? 'unknown'} ${result.error?.diagnostic ?? ''}`.trim());
        }
        noteApplication(result);
        const enabled = await ensureEnabled(action, plugin.name, plugin.enabled);
        return `${plugin.name}${plugin.version === null ? '' : `@${plugin.version}`} ${result.application}${enabled}`;
    };
    const ensureEnabled = async (action, moduleName, enabled) => {
        const manager = options.pluginManager;
        if (manager === undefined)
            return '';
        const rows = await listRows(manager, moduleName);
        if (rows.length === 0)
            return '';
        let changed = false;
        for (const row of rows) {
            if (row.enabled === enabled)
                continue;
            const result = await manager.setPluginEnabled(row.entryId, enabled);
            if (result.application === 'failed') {
                throw new SyncError('unsupported', `无法切换启用状态 / cannot change enablement: ${result.error?.diagnostic ?? ''}`);
            }
            noteApplication(result);
            changed = true;
        }
        return changed ? (enabled ? '，已启用' : '，已停用') : '';
    };
    const setPluginEnabled = async (action) => {
        const manager = options.pluginManager;
        if (manager === undefined)
            throw new SyncError('unsupported', '当前环境没有插件管理服务 / no plugin manager service');
        const enabled = action.enabled ?? action.kind === 'enable-plugin';
        const moduleName = action.installSpec ?? action.name;
        const rows = await listRows(manager, moduleName);
        if (rows.length === 0)
            throw new SyncError('not-found', `未找到插件 / plugin not installed: ${moduleName}`);
        for (const row of rows) {
            const result = await manager.setPluginEnabled(row.entryId, enabled);
            if (result.application === 'failed') {
                throw new SyncError('unsupported', `无法切换启用状态 / cannot change enablement: ${result.error?.diagnostic ?? ''}`);
            }
            noteApplication(result);
        }
        return `${moduleName} → ${enabled ? 'enabled' : 'disabled'}`;
    };
    const removePlugin = async (action) => {
        const manager = options.pluginManager;
        if (manager === undefined)
            throw new SyncError('unsupported', '当前环境没有插件管理服务 / no plugin manager service');
        const plugin = asPluginRecord(action.value ?? null);
        const name = plugin?.name ?? action.id;
        const result = await manager.removeBundle(name);
        if (result.application === 'failed') {
            throw new SyncError('unsupported', `移除失败 / remove failed: ${result.error?.diagnostic ?? ''}`);
        }
        noteApplication(result);
        return `已移除 / removed ${name}`;
    };
    const removeLocalItem = async (action) => {
        if (action.section === 'dsh-config') {
            const file = asConfigFile(action.value ?? null);
            const relative = file?.path ?? action.id;
            if (relative.trim() === '' || relative.includes('\\')) {
                throw new SyncError('invalid-config', `非法配置路径 / invalid configuration path: ${relative}`);
            }
            const target = join(options.dshHome, ...relative.split('/'));
            if (!isInside(options.dshHome, target)) {
                throw new SyncError('invalid-config', `配置路径越界 / configuration path escapes the DSH home: ${relative}`);
            }
            await removeFile(target);
            options.setRestartRequired?.(`${relative} removed`);
            return `${relative} 已删除 / removed`;
        }
        if (action.section === 'providers') {
            const provider = asProviderRecord(action.value ?? null);
            if (provider === null)
                throw new SyncError('invalid-config', 'provider 记录无效 / invalid provider record');
            const editor = options.configEditor;
            if (editor === undefined) {
                throw new SyncError('unsupported', '当前环境没有配置编辑服务 / no config editor service');
            }
            const target = findProviderTarget(editor.entries(), provider);
            if (target === undefined) {
                throw new SyncError('not-found', `找不到 provider ${provider.id} 所属的条目 / no entry hosts provider ${provider.id}`);
            }
            await editor.edit(target.entry, current => {
                if (target.flat) {
                    const next = { ...current };
                    for (const key of Object.keys(providerToConfig(provider)))
                        delete next[key];
                    return next;
                }
                const providers = asJsonObject(current.providers ?? null) ?? {};
                const next = { ...providers };
                delete next[provider.id];
                return { ...current, providers: sanitizeJson(next) };
            });
            options.setRestartRequired?.('provider removal applied through the Loader');
            return `${provider.id} 已删除 / removed`;
        }
        if (action.section === 'plugin-configs') {
            const record = asPluginConfigRecord(action.value ?? null);
            const moduleName = record?.moduleName ?? action.id;
            await writeEntryConfig(record?.entryIds ?? [], moduleName, {}, record?.redacted ?? []);
            return `${moduleName} 配置已清空 / configuration cleared`;
        }
        if (action.section === 'mcp') {
            const server = asMcpRecord(action.value ?? null);
            const serverName = server?.serverName ?? action.id;
            const editorEntry = options.configEditor
                ?.entries()
                .find(entry => {
                if (server !== null && entry.id === server.entryId)
                    return true;
                const config = asJsonObject(entry.config ?? null);
                return config !== null && config.serverName === serverName;
            });
            const entryId = editorEntry?.id ?? server?.entryId ?? action.id;
            const candidates = [join(options.profileDir, 'cordis.patch.yml'), join(options.dshHome, 'cordis.patch.yml')];
            let removed = false;
            for (const patchPath of candidates) {
                const current = await readTextFile(patchPath);
                if (current === null)
                    continue;
                const present = splitPatch(current).blocks.some(block => block.id === entryId || block.insertIds.includes(entryId));
                if (!present)
                    continue;
                await writePrivateFile(patchPath, removeBlock(current, entryId));
                removed = true;
            }
            if (!removed)
                throw new SyncError('not-found', `补丁中找不到 MCP 条目 / no patch entry for MCP server ${serverName}`);
            options.setRestartRequired?.(`MCP entry ${entryId} removed`);
            return `${serverName} 已删除 / removed`;
        }
        throw new SyncError('unsupported', `无法删除该 section 的条目 / cannot remove an item in section ${action.section}`);
    };
    const writePluginConfig = async (action) => {
        const record = asPluginConfigRecord(action.value ?? null);
        if (record === null)
            throw new SyncError('invalid-config', '插件配置记录无效 / invalid plugin config record');
        const removed = await writeEntryConfig(record.entryIds, record.moduleName, record.values, record.redacted);
        const suffix = removed.length === 0 ? '' : `（保留本地敏感字段 / kept local secret keys: ${removed.join(', ')}）`;
        return `${record.moduleName} 配置已写入 / configuration written${suffix}`;
    };
    const writeProvider = async (action) => {
        const provider = asProviderRecord(action.value ?? null);
        if (provider === null)
            throw new SyncError('invalid-config', 'provider 记录无效 / invalid provider record');
        const editor = options.configEditor;
        if (editor === undefined) {
            throw new SyncError('unsupported', '当前环境没有配置编辑服务 / no config editor service');
        }
        const target = findProviderTarget(editor.entries(), provider);
        if (target === undefined) {
            throw new SyncError('not-found', `无法唯一定位 provider ${provider.id} 所属的条目 / cannot uniquely locate the entry that hosts provider ${provider.id}`);
        }
        await editor.edit(target.entry, current => {
            const config = providerToConfig(provider);
            if (target.flat) {
                return { ...current, ...config };
            }
            const providers = asJsonObject(current.providers ?? null) ?? {};
            const next = { ...providers };
            next[provider.id] = config;
            return { ...current, providers: sanitizeJson(next) };
        });
        options.setRestartRequired?.('provider configuration applied through the Loader');
        return `${provider.id} → ${provider.displayName ?? provider.id}`;
    };
    const writeMcp = async (action) => {
        const server = asMcpRecord(action.value ?? null);
        if (server === null)
            throw new SyncError('invalid-config', 'MCP 记录无效 / invalid MCP record');
        const config = mcpToConfig(server);
        const editor = options.configEditor;
        if (editor !== undefined) {
            const entries = editor.entries();
            const existing = entries.find(entry => entry.id === server.entryId) ??
                entries.find(entry => {
                    const candidate = asJsonObject(entry.config ?? null);
                    return candidate !== null && candidate.serverName === server.serverName;
                });
            if (existing !== undefined) {
                await editor.edit(existing, current => ({ ...current, ...config }));
                options.setRestartRequired?.('MCP configuration applied through the Loader');
                return `${server.serverName} 已更新 / updated`;
            }
        }
        const entryId = safeEntryId(server.entryId === '' ? `mcp-${server.serverName}` : server.entryId);
        await insertPatchEntry(entryId, config);
        options.setRestartRequired?.(`MCP entry ${entryId} inserted into the profile patch`);
        return `${server.serverName} 需要重启后生效 / restart required`;
    };
    const writeDshConfig = async (action, applyOptions) => {
        const file = asConfigFile(action.value ?? null);
        if (file === null)
            throw new SyncError('invalid-config', '配置文件记录无效 / invalid config file record');
        const remote = file;
        let content = remote.content;
        if (remote.kind === 'profile-patch' || remote.kind === 'home-patch') {
            const targetPath = join(options.dshHome, ...remote.path.split('/'));
            const current = (await readTextFile(targetPath)) ?? '';
            const base = asConfigFile(applyOptions.base ?? null);
            const merged = await mergePatchText(current, remote, base, {
                preferRemote: applyOptions.preferRemote === true,
            });
            content = merged.text;
            const masked = preserveMaskedValues(current, content);
            content = masked.text;
            if (content === current)
                return `${remote.path} 已是最新 / already up to date`;
            await writePrivateFile(targetPath, content);
            options.setRestartRequired?.(`${remote.path} updated`);
            const skippedNote = merged.skipped.length === 0
                ? ''
                : `，跳过 ${merged.skipped.length} 个本机路径插件条目（${merged.skipped.map(entry => entry.id).join(', ')}）/ skipped ${merged.skipped.length} machine-local file:// entr(ies)`;
            if (merged.skipped.length > 0) {
                logger.warn(`跳过仅存在于其他设备的本机路径插件 / skipping entries that point at a file only the other device has`, {
                    entries: merged.skipped.map(entry => entry.id),
                });
            }
            const kept = masked.restored.length === 0 ? '' : `，保留本地敏感值 / kept local secrets: ${masked.restored.join(', ')}`;
            const missing = masked.unresolved.length === 0
                ? ''
                : `，${masked.unresolved.length} 个敏感值需手动补全（${masked.unresolved.join(', ')}）/ fill in ${masked.unresolved.length} masked value(s) manually`;
            if (masked.unresolved.length > 0) {
                logger.warn(`恢复后仍有敏感值被掩码 / masked values remain after restore: ${remote.path}`, {
                    keys: masked.unresolved,
                });
            }
            return `${remote.path} 已合并 / merged${kept}${missing}${skippedNote}`;
        }
        if (remote.kind === 'profile-package') {
            const targetPath = join(options.profileDir, 'package.json');
            const current = (await readTextFile(targetPath)) ?? null;
            const mergedPackage = mergePackageText(current, remote, asConfigFile(applyOptions.base ?? null), {
                preferRemote: applyOptions.preferRemote === true,
            });
            content = mergedPackage.text;
            if (mergedPackage.skipped.length > 0) {
                logger.warn('跳过其他设备的本机路径依赖 / skipping machine-local dependency specs from another device', {
                    names: mergedPackage.skipped.map(entry => entry.name),
                });
            }
            const skippedNote = mergedPackage.skipped.length === 0
                ? ''
                : `，跳过 ${mergedPackage.skipped.length} 个本机路径依赖（${mergedPackage.skipped.map(entry => entry.name).join(', ')}） / skipped ${mergedPackage.skipped.length} machine-local dependency spec(s)`;
            if (current === content)
                return `package.json 已是最新 / already up to date${skippedNote}`;
            await writePrivateFile(targetPath, content);
            options.setRestartRequired?.('profile package.json updated');
            return `package.json 已合并 / merged${skippedNote}`;
        }
        const targetPath = join(options.profileDir, 'cordis.yml');
        const current = (await readTextFile(targetPath)) ?? null;
        if (current === content)
            return 'cordis.yml 已是最新 / already up to date';
        await writePrivateFile(targetPath, content);
        options.setRestartRequired?.('profile cordis.yml updated');
        return 'cordis.yml 已写入 / written';
    };
    const writeSecret = async (action) => {
        const envelope = action.value;
        if (envelope === undefined || envelope === null)
            throw new SyncError('invalid-config', '密钥包无效 / invalid secret envelope');
        const passphrase = options.passphrase ?? '';
        const payload = await decryptSecrets(envelope, { passphrase });
        await writeSecrets(payload, {
            credentials: options.credentials,
            credentialsPath: join(options.dshHome, '.credentials.yaml'),
            logger,
        });
        return `已恢复 ${payload.refs.length} 个密钥引用 / restored ${payload.refs.length} secret references`;
    };
    const writeEntryConfig = async (candidateIds, moduleName, values, redacted = []) => {
        const editor = options.configEditor;
        if (editor === undefined) {
            throw new SyncError('unsupported', '当前环境没有配置编辑服务 / no config editor service');
        }
        const entries = editor.entries();
        const entry = candidateIds.map(id => entries.find(candidate => candidate.id === id)).find(candidate => candidate !== undefined) ??
            entries.find(candidate => candidate.name === moduleName);
        if (entry === undefined) {
            throw new SyncError('not-found', `未找到条目 / entry not found: ${candidateIds.join(', ') || moduleName} (${moduleName})`);
        }
        const kept = [];
        await editor.edit(entry, current => {
            const merged = { ...sanitizeJson(values) };
            const local = sanitizeJson(current);
            for (const path of redacted) {
                const tokens = configPathTokens(path);
                if (tokens.length === 0)
                    continue;
                if (/^\[\d+\]$/.test(tokens[tokens.length - 1] ?? ''))
                    tokens.pop();
                if (tokens.length === 0)
                    continue;
                const value = readConfigPath(local, tokens);
                if (value === undefined)
                    continue;
                writeConfigPath(merged, tokens, value);
                kept.push(tokens.join('.'));
            }
            return merged;
        });
        options.setRestartRequired?.('entry configuration applied through the Loader');
        return [...new Set(kept)];
    };
    const insertPatchEntry = async (entryId, config) => {
        const patchPath = join(options.profileDir, 'cordis.patch.yml');
        const current = (await readTextFile(patchPath)) ?? '[]\n';
        const existing = splitPatch(current).blocks.find(block => block.id === entryId);
        const entry = existing === undefined
            ? { id: entryId, name: MCP_ENTRY_MODULE, config: config }
            : { id: entryId, config: config };
        const next = upsertBlock(current, entryId, entry);
        await writePrivateFile(patchPath, next);
    };
    const noteApplication = (result) => {
        if (result.application === 'restart-required') {
            options.setRestartRequired?.(result.restartReason ?? 'plugin change needs a restart');
        }
    };
    return { apply };
}
const MCP_ENTRY_MODULE = '@deepseek-ai/dsh-mcp-client';
async function findInstalled(manager, moduleName) {
    const plugins = await manager.listPlugins();
    const match = plugins.find(plugin => plugin.moduleName === moduleName);
    if (match === undefined)
        return null;
    const bundles = await manager.listBundles().catch(() => []);
    const bundle = bundles.find(candidate => candidate.name === moduleName);
    return {
        entryId: match.entryId,
        moduleName: match.moduleName,
        version: bundle?.version ?? null,
        enabled: match.enabled,
    };
}
async function listRows(manager, moduleName) {
    const plugins = await manager.listPlugins();
    return plugins
        .filter(plugin => plugin.moduleName === moduleName)
        .map(plugin => ({ entryId: plugin.entryId, enabled: plugin.enabled }));
}
export function providerToConfig(provider) {
    const config = { ...provider.extra };
    if (provider.displayName !== undefined)
        config.displayName = provider.displayName;
    if (provider.api !== undefined)
        config.api = provider.api;
    if (provider.baseURL !== undefined)
        config.baseURL = provider.baseURL;
    if (provider.apiKeyEnv !== undefined)
        config.apiKeyEnv = provider.apiKeyEnv;
    config.models =
        provider.modelDefinitions === undefined
            ? provider.models.map(id => ({ id, name: id }))
            : provider.modelDefinitions;
    return sanitizeJson(config);
}
export function mcpToConfig(server) {
    const config = { ...server.config };
    config.serverName = server.serverName;
    config.transport = server.transport === 'unknown' ? 'stdio' : server.transport;
    if (server.command !== undefined)
        config.command = server.command;
    if (server.args.length > 0)
        config.args = [...server.args];
    if (server.cwd !== undefined)
        config.cwd = server.cwd;
    if (server.url !== undefined)
        config.url = server.url;
    return sanitizeJson(config);
}
function isFlatProviderEntry(entry) {
    const config = asJsonObject(entry.config ?? null);
    if (config === null)
        return false;
    if (asJsonObject(config.providers ?? null) !== null)
        return false;
    const shaped = 'api' in config ||
        'apiKeyEnv' in config ||
        'baseURL' in config ||
        'baseUrl' in config ||
        Array.isArray(config.models);
    if (!shaped)
        return false;
    const name = `${entry.id} ${entry.name ?? ''}`.toLowerCase();
    return name.includes('llm') || name.includes('provider') || name.includes('model');
}
function findProviderTarget(entries, provider) {
    const byId = entries.find(entry => entry.id === provider.entryId);
    if (byId !== undefined) {
        return { entry: byId, flat: isFlatProviderEntry(byId) };
    }
    const dicts = entries.flatMap(entry => {
        const providers = asJsonObject(entry.config?.providers ?? null);
        return providers === null ? [] : [{ entry, providers }];
    });
    const named = dicts.find(candidate => provider.id in candidate.providers);
    if (named !== undefined)
        return { entry: named.entry, flat: false };
    const apiMatches = dicts.filter(candidate => Object.values(candidate.providers).some(value => asJsonObject(value)?.api === provider.api));
    if (apiMatches.length === 1)
        return { entry: apiMatches[0].entry, flat: false };
    if (dicts.length === 1)
        return { entry: dicts[0].entry, flat: false };
    const flat = entries.filter(isFlatProviderEntry);
    if (flat.length === 1)
        return { entry: flat[0], flat: true };
    return undefined;
}
function configPathTokens(path) {
    return path.match(/[^.[\]]+|\[\d+\]/g) ?? [];
}
function readConfigPath(root, tokens) {
    let current = root;
    for (const token of tokens) {
        const index = /^\[(\d+)\]$/.exec(token);
        if (index !== null) {
            if (!Array.isArray(current))
                return undefined;
            current = current[Number(index[1])];
            continue;
        }
        if (current === null || current === undefined || typeof current !== 'object' || Array.isArray(current)) {
            return undefined;
        }
        current = current[token];
    }
    return current;
}
function writeConfigPath(root, tokens, value) {
    let current = root;
    for (let index = 0; index < tokens.length - 1; index += 1) {
        const token = tokens[index];
        const nextIsIndex = /^\[\d+\]$/.test(tokens[index + 1] ?? '');
        const arrayIndex = /^\[(\d+)\]$/.exec(token);
        if (arrayIndex !== null) {
            if (!Array.isArray(current))
                return;
            const position = Number(arrayIndex[1]);
            let next = current[position] ?? null;
            if (next === null || next === undefined || typeof next !== 'object') {
                next = nextIsIndex ? [] : {};
                current[position] = next;
            }
            current = next;
            continue;
        }
        if (current === null || typeof current !== 'object' || Array.isArray(current))
            return;
        const record = current;
        let next = record[token] ?? null;
        if (next === null || next === undefined || typeof next !== 'object') {
            next = nextIsIndex ? [] : {};
            record[token] = next;
        }
        current = next;
    }
    const last = tokens[tokens.length - 1];
    const lastIndex = /^\[(\d+)\]$/.exec(last);
    if (lastIndex !== null) {
        if (!Array.isArray(current))
            return;
        current[Number(lastIndex[1])] = value;
        return;
    }
    if (current === null || typeof current !== 'object' || Array.isArray(current))
        return;
    current[last] = value;
}
export function scanPatchEntryNames(text) {
    const out = [];
    let current = null;
    let itemIndent = 0;
    for (const line of text.split('\n')) {
        const idMatch = /^(\s*)-\s+id:\s*(.+?)\s*$/.exec(line);
        if (idMatch !== null) {
            itemIndent = (idMatch[1] ?? '').length;
            const id = unquoteScalar(idMatch[2] ?? '');
            current = id === '' ? null : { id, name: '' };
            if (current !== null)
                out.push(current);
            continue;
        }
        if (current === null)
            continue;
        const nameMatch = /^(\s+)name:\s*(.+?)\s*$/.exec(line);
        if (nameMatch !== null && (nameMatch[1] ?? '').length > itemIndent && current.name === '') {
            current.name = unquoteScalar(nameMatch[2] ?? '');
        }
    }
    return out.filter(entry => entry.name !== '');
}
function unquoteScalar(value) {
    const trimmed = value.trim();
    if (trimmed.length >= 2) {
        const first = trimmed[0];
        const last = trimmed[trimmed.length - 1];
        if ((first === '"' && last === '"') || (first === "'" && last === "'"))
            return trimmed.slice(1, -1);
    }
    return trimmed;
}
export async function findMachineLocalEntryIds(text) {
    const missing = [];
    for (const entry of scanPatchEntryNames(text)) {
        if (!entry.name.startsWith('file://'))
            continue;
        let target;
        try {
            target = fileURLToPath(entry.name);
        }
        catch {
            missing.push(entry);
            continue;
        }
        if (!(await pathExists(target)))
            missing.push(entry);
    }
    return missing;
}
export async function mergePatchText(localText, remote, base, options = {}) {
    const preferRemote = options.preferRemote === true;
    const skipped = await findMachineLocalEntryIds(remote.content);
    const skipIds = new Set(skipped.map(entry => entry.id));
    const remoteIds = new Set();
    for (const block of splitPatch(remote.content).blocks) {
        if (block.id !== null && !skipIds.has(block.id))
            remoteIds.add(block.id);
        for (const id of block.insertIds) {
            if (!skipIds.has(id))
                remoteIds.add(id);
        }
    }
    if (base === null) {
        if (remoteIds.size === 0)
            return { text: localText, skipped };
        return { text: mergePatch(localText, remote.content, { takeIds: [...remoteIds] }).text, skipped };
    }
    const baseMap = patchEntryTexts(base.content);
    const localMap = patchEntryTexts(localText);
    const remoteMap = patchEntryTexts(remote.content);
    const localFileIds = new Set(scanPatchEntryNames(localText)
        .filter(entry => entry.name.startsWith('file://'))
        .map(entry => entry.id));
    const take = [];
    for (const id of remoteIds) {
        if (skipIds.has(id))
            continue;
        const remoteText = remoteMap.get(id);
        if (remoteText === undefined)
            continue;
        const baseText = baseMap.get(id);
        const localTouched = localMap.get(id) !== baseText;
        if (!preferRemote && localTouched)
            continue;
        if (preferRemote ? localMap.get(id) !== remoteText : remoteText !== baseText)
            take.push(id);
    }
    const drop = [];
    for (const [id, baseText] of baseMap) {
        if (remoteMap.has(id))
            continue;
        if (!localMap.has(id))
            continue;
        if (localFileIds.has(id))
            continue;
        const localTouched = localMap.get(id) !== baseText;
        if (!preferRemote && localTouched)
            continue;
        drop.push(id);
    }
    if (take.length === 0 && drop.length === 0)
        return { text: localText, skipped };
    return { text: mergePatch(localText, remote.content, { takeIds: take, dropIds: drop }).text, skipped };
}
export function isMachineLocalSpec(spec) {
    return /^(?:link|file|workspace|portal):/i.test(spec.trim());
}
export function mergePackageText(localText, remote, base, options = {}) {
    const preferRemote = options.preferRemote === true;
    const skipped = [];
    const remoteDoc = parseObject(remote.content);
    if (remoteDoc === null)
        return { text: remote.content, skipped };
    const localDoc = localText === null ? null : parseObject(localText);
    if (localDoc === null)
        return { text: remote.content, skipped };
    const baseDoc = base === null ? null : parseObject(base.content);
    const merged = { ...localDoc };
    if (baseDoc !== null) {
        const keys = new Set([...Object.keys(localDoc), ...Object.keys(remoteDoc), ...Object.keys(baseDoc)]);
        for (const key of keys) {
            if (key === 'dependencies' || key === 'dsh')
                continue;
            const baseValue = baseDoc[key] ?? null;
            const localValue = localDoc[key] ?? null;
            const remoteValue = remoteDoc[key] ?? null;
            const localChanged = stableStringify(localValue) !== stableStringify(baseValue);
            const remoteChanged = stableStringify(remoteValue) !== stableStringify(baseValue);
            if (!preferRemote && localChanged)
                continue;
            if (!preferRemote && !remoteChanged)
                continue;
            if (preferRemote && stableStringify(localValue) === stableStringify(remoteValue))
                continue;
            if (key in remoteDoc)
                merged[key] = remoteDoc[key];
            else
                delete merged[key];
        }
    }
    const localDeps = asJsonObject(localDoc.dependencies ?? null) ?? {};
    const remoteDeps = asJsonObject(remoteDoc.dependencies ?? null) ?? {};
    const baseDeps = baseDoc === null ? null : asJsonObject(baseDoc.dependencies ?? null) ?? {};
    const deps = { ...localDeps };
    for (const [name, spec] of Object.entries(remoteDeps)) {
        if (typeof spec === 'string' && isMachineLocalSpec(spec)) {
            skipped.push({ name, spec });
            continue;
        }
        const baseSpec = baseDeps === null ? undefined : baseDeps[name];
        const localSpec = localDeps[name];
        if (baseDeps !== null && !preferRemote && localSpec !== baseSpec && localSpec !== undefined)
            continue;
        if (localSpec === spec)
            continue;
        if (baseDeps !== null && !preferRemote && spec === baseSpec)
            continue;
        deps[name] = spec;
    }
    if (baseDeps !== null) {
        for (const [name, baseSpec] of Object.entries(baseDeps)) {
            if (name in remoteDeps)
                continue;
            if (!(name in localDeps))
                continue;
            const localSpec = localDeps[name];
            if (typeof localSpec === 'string' && isMachineLocalSpec(localSpec))
                continue;
            if (!preferRemote && localSpec !== baseSpec)
                continue;
            delete deps[name];
        }
    }
    merged.dependencies = deps;
    const localBundles = readBundles(localDoc);
    const remoteBundles = readBundles(remoteDoc);
    const baseBundles = baseDoc === null ? null : readBundles(baseDoc);
    const bundles = [];
    if (baseBundles === null) {
        for (const bundle of localBundles) {
            if (!bundles.includes(bundle))
                bundles.push(bundle);
        }
        for (const bundle of remoteBundles) {
            if (!bundles.includes(bundle))
                bundles.push(bundle);
        }
    }
    else if (preferRemote) {
        for (const bundle of remoteBundles) {
            if (!bundles.includes(bundle))
                bundles.push(bundle);
        }
        for (const bundle of localBundles) {
            if (!baseBundles.includes(bundle) && !bundles.includes(bundle))
                bundles.push(bundle);
        }
    }
    else {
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
    }
    const dsh = asJsonObject(merged.dsh ?? null) ?? {};
    const profile = asJsonObject(dsh.profile ?? null) ?? {};
    dsh.profile = { ...profile, bundles: sanitizeJson(bundles) };
    merged.dsh = dsh;
    return { text: `${JSON.stringify(merged, null, 2)}\n`, skipped };
}
function readBundles(doc) {
    const dsh = asJsonObject(doc.dsh ?? null);
    const profile = dsh === null ? null : asJsonObject(dsh.profile ?? null);
    const bundles = profile === null ? null : profile.bundles;
    return Array.isArray(bundles) ? bundles.filter((item) => typeof item === 'string') : [];
}
function parseObject(text) {
    try {
        const parsed = JSON.parse(text);
        return asJsonObject(parsed);
    }
    catch {
        return null;
    }
}
function safeEntryId(value) {
    const cleaned = value.replace(/[^A-Za-z0-9._:-]+/g, '-').replace(/^-+|-+$/g, '');
    return cleaned === '' ? `mcp-${Date.now()}` : cleaned;
}
export function describeDestination(kind, destination) {
    return `${kind}: ${sanitizeUrl(destination)}`;
}
export function entryYaml(entry) {
    return emitPatchEntry({ id: entry.id, name: entry.name, config: entry.config });
}
