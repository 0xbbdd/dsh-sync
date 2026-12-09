export function isJsonValue(value, depth = 0) {
    if (depth > 64)
        return false;
    if (value === null)
        return true;
    const type = typeof value;
    if (type === 'string' || type === 'boolean')
        return true;
    if (type === 'number')
        return Number.isFinite(value);
    if (type !== 'object')
        return false;
    if (Array.isArray(value))
        return value.every(item => isJsonValue(item, depth + 1));
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
        return false;
    for (const item of Object.values(value)) {
        if (!isJsonValue(item, depth + 1))
            return false;
    }
    return true;
}
export function cloneJson(value) {
    return JSON.parse(JSON.stringify(value));
}
export function sanitizeJson(value) {
    if (value === null)
        return null;
    const type = typeof value;
    if (type === 'string' || type === 'boolean')
        return value;
    if (type === 'number')
        return Number.isFinite(value) ? value : null;
    if (Array.isArray(value))
        return value.map(item => sanitizeJson(item));
    if (type !== 'object')
        return null;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
        return null;
    const out = {};
    for (const [key, item] of Object.entries(value)) {
        if (item === undefined)
            continue;
        out[key] = sanitizeJson(item);
    }
    return out;
}
export function stableJson(value) {
    if (Array.isArray(value))
        return value.map(item => stableJson(item));
    if (value === null || typeof value !== 'object')
        return value;
    const out = {};
    for (const key of Object.keys(value).sort()) {
        out[key] = stableJson(value[key]);
    }
    return out;
}
export function stableStringify(value) {
    return JSON.stringify(stableJson(value));
}
export function jsonEqual(left, right) {
    return stableStringify(sanitizeJson(left)) === stableStringify(sanitizeJson(right));
}
export function parseJson(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        return null;
    }
}
export function asJsonObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return null;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
        return null;
    return sanitizeJson(value);
}
export function stringField(value, key) {
    if (value === null || typeof value !== 'object')
        return undefined;
    const raw = value[key];
    return typeof raw === 'string' ? raw : undefined;
}
export function booleanField(value, key) {
    if (value === null || typeof value !== 'object')
        return undefined;
    const raw = value[key];
    return typeof raw === 'boolean' ? raw : undefined;
}
