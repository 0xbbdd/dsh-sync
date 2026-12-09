import { asJsonObject, isJsonValue, sanitizeJson, stringField } from '../core/json.js';
import { isSecretKey, redactText, sanitizeUrl } from '../core/redact.js';
export const MCP_CLIENT_MODULE = '@deepseek-ai/dsh-mcp-client';
const KNOWN_TRANSPORTS = new Set(['stdio', 'streamable-http', 'sse']);
const COMMAND_METHODS = {
    npx: 'npx',
    bunx: 'npx',
    pnpx: 'npx',
    uvx: 'uvx',
    pip: 'pip',
    pip3: 'pip',
    npm: 'npm',
    docker: 'docker',
};
const HANDLED_KEYS = new Set([
    'serverName',
    'transport',
    'command',
    'args',
    'env',
    'cwd',
    'url',
    'headers',
]);
function safeText(value) {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
}
function isMcpEntry(entry) {
    const name = entry.name ?? '';
    if (name === MCP_CLIENT_MODULE || name.includes('mcp-client'))
        return true;
    const config = entry.config;
    if (typeof config['serverName'] !== 'string')
        return false;
    return config['transport'] !== undefined || config['command'] !== undefined || config['url'] !== undefined;
}
function readTransport(config) {
    const declared = stringField(config, 'transport');
    if (declared !== undefined && KNOWN_TRANSPORTS.has(declared)) {
        return declared;
    }
    if (declared !== undefined)
        return 'unknown';
    if (stringField(config, 'url') !== undefined)
        return 'streamable-http';
    if (stringField(config, 'command') !== undefined)
        return 'stdio';
    return 'unknown';
}
function isFlag(token) {
    return token.startsWith('-') && token !== '-';
}
function executableName(command) {
    const file = command.split(/[\\/]/).pop() ?? command;
    return file.replace(/\.(?:exe|cmd|bat|ps1)$/i, '').toLowerCase();
}
export function inferInstallMethod(transport, config) {
    if (transport !== 'stdio')
        return 'http';
    const command = stringField(config, 'command');
    if (command === undefined)
        return 'unknown';
    const base = executableName(command);
    const mapped = COMMAND_METHODS[base];
    if (mapped !== undefined)
        return mapped;
    if (/^python[0-9.]*$/.test(base)) {
        const args = readStringArray(config['args']);
        if (args.some(arg => arg === '-m') && args.includes('pip'))
            return 'pip';
        return 'binary';
    }
    return 'binary';
}
function readStringArray(value) {
    if (!Array.isArray(value))
        return [];
    const out = [];
    for (const item of value) {
        if (typeof item === 'string')
            out.push(item);
    }
    return out;
}
function isPinnedVersion(version) {
    if (version === '' || version === '*' || version === 'latest' || version === 'next')
        return false;
    if (/[\s^~<>=|]/.test(version))
        return false;
    if (/^x$/i.test(version))
        return false;
    return true;
}
export function parsePackageSpec(specInput) {
    const spec = specInput.trim();
    if (spec === '' || isFlag(spec))
        return null;
    if (spec.includes('==')) {
        const separator = spec.indexOf('==');
        const name = spec.slice(0, separator);
        const version = spec.slice(separator + 2);
        if (name === '')
            return null;
        const parsed = { name };
        if (isPinnedVersion(version))
            parsed.version = version;
        return parsed;
    }
    const at = spec.lastIndexOf('@');
    if (at > 0) {
        const name = spec.slice(0, at);
        const version = spec.slice(at + 1);
        if (name === '')
            return null;
        const parsed = { name };
        if (isPinnedVersion(version))
            parsed.version = version;
        return parsed;
    }
    const lastSlash = spec.lastIndexOf('/');
    const lastColon = spec.lastIndexOf(':');
    if (lastColon > lastSlash) {
        const name = spec.slice(0, lastColon);
        const version = spec.slice(lastColon + 1);
        if (name !== '') {
            const parsed = { name };
            if (isPinnedVersion(version))
                parsed.version = version;
            return parsed;
        }
    }
    return { name: spec };
}
export function findPackageSpec(command, args) {
    const base = executableName(command);
    if (base === 'docker') {
        let sawRun = false;
        for (let index = 0; index < args.length; index += 1) {
            const arg = args[index] ?? '';
            if (!sawRun) {
                if (arg === 'run')
                    sawRun = true;
                continue;
            }
            if (isFlag(arg)) {
                if (arg === '-e' || arg === '--env' || arg === '-v' || arg === '--volume' || arg === '-p' || arg === '--publish' || arg === '--name') {
                    index += 1;
                }
                continue;
            }
            return parsePackageSpec(arg);
        }
        return null;
    }
    if (base === 'uvx') {
        const fromIndex = args.indexOf('--from');
        if (fromIndex !== -1) {
            const fromSpec = args[fromIndex + 1];
            if (fromSpec !== undefined)
                return parsePackageSpec(fromSpec);
        }
    }
    for (const arg of args) {
        if (isFlag(arg))
            continue;
        if (base === 'npm' && (arg === 'exec' || arg === 'x' || arg === 'install' || arg === 'i'))
            continue;
        if (base === 'pip' || base === 'pip3') {
            if (arg === 'install')
                continue;
        }
        return parsePackageSpec(arg);
    }
    return null;
}
export function redactArgs(args) {
    const out = [];
    let nextValueIsSecret = false;
    for (const arg of args) {
        if (isFlag(arg)) {
            const flagName = (arg.replace(/^-+/, '').split('=')[0] ?? '').toLowerCase();
            if (arg.includes('=')) {
                const separator = arg.indexOf('=');
                const name = arg.slice(0, separator);
                const value = arg.slice(separator + 1);
                out.push(isSecretKey(flagName) && value !== '' ? `${name}=***` : arg);
                nextValueIsSecret = false;
                continue;
            }
            nextValueIsSecret = isSecretKey(flagName);
            out.push(arg);
            continue;
        }
        if (nextValueIsSecret) {
            out.push('***');
            nextValueIsSecret = false;
            continue;
        }
        const separator = arg.indexOf('=');
        if (separator > 0) {
            const name = arg.slice(0, separator);
            if (isSecretKey(name)) {
                out.push(`${name}=***`);
                continue;
            }
        }
        out.push(redactText(arg));
    }
    return out;
}
function mappingNames(value) {
    const record = asJsonObject(value);
    if (record === null)
        return [];
    return Object.keys(record).sort();
}
function remainingConfig(config) {
    const rest = {};
    for (const [key, value] of Object.entries(config)) {
        if (HANDLED_KEYS.has(key))
            continue;
        if (isSecretKey(key))
            continue;
        if (!isJsonValue(value))
            continue;
        rest[key] = value;
    }
    const sanitized = asJsonObject(sanitizeJson(rest)) ?? {};
    return sanitized;
}
function buildServerRecord(entry) {
    const config = entry.config;
    const serverName = stringField(config, 'serverName') ?? entry.id;
    if (serverName === '')
        return null;
    const transport = readTransport(config);
    const installMethod = inferInstallMethod(transport, config);
    const command = stringField(config, 'command');
    const rawArgs = readStringArray(config['args']);
    const args = redactArgs(rawArgs);
    const headerNames = mappingNames(config['headers']);
    const envNames = mappingNames(config['env']);
    const record = {
        id: `mcp:${serverName}`,
        serverName,
        entryId: entry.id,
        transport,
        installMethod,
        args,
        headerNames,
        envNames,
        config: remainingConfig(config),
        enabled: entry.disabled !== true,
    };
    if (command !== undefined)
        record.command = command;
    const cwd = stringField(config, 'cwd');
    if (cwd !== undefined)
        record.cwd = cwd;
    const url = stringField(config, 'url');
    if (url !== undefined) {
        const sanitizedUrl = redactText(sanitizeUrl(url));
        if (sanitizedUrl !== '***' && !sanitizedUrl.includes('***'))
            record.url = sanitizedUrl;
    }
    if (command !== undefined && transport === 'stdio') {
        const spec = findPackageSpec(command, rawArgs);
        if (spec !== null) {
            record.packageName = spec.name;
            if (spec.version !== undefined)
                record.packageVersion = spec.version;
        }
    }
    return record;
}
export function collectMcpServers(entries, options = {}) {
    const warnings = options.warnings ?? [];
    const byId = new Map();
    for (const entry of entries) {
        if (!isMcpEntry(entry))
            continue;
        const record = buildServerRecord(entry);
        if (record === null) {
            warnings.push(`跳过一个无法命名的 MCP 条目 / skipped an MCP entry with no server name: ${entry.id}`);
            continue;
        }
        const existing = byId.get(record.id);
        if (existing !== undefined) {
            warnings.push(`MCP 服务 ${record.serverName} 被多次声明，采用最后一个 / MCP server ${record.serverName} is declared more than once; the last declaration wins`);
        }
        byId.set(record.id, record);
    }
    const servers = [...byId.values()].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    return { servers, warnings };
}
