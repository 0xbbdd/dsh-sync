export class RawExpression {
    text;
    constructor(text) {
        this.text = text;
    }
}
const INDENT = '  ';
export function emitYaml(value, baseIndent = 0) {
    const lines = [];
    if (isPlainMap(value)) {
        emitMap(value, baseIndent, lines);
    }
    else if (Array.isArray(value)) {
        emitList(value, baseIndent, lines);
    }
    else {
        lines.push(`${pad(baseIndent)}${scalar(value)}`);
    }
    return lines.join('\n');
}
export function emitPatchEntry(entry) {
    const lines = [];
    emitList([entry], 0, lines);
    return lines.join('\n');
}
function emitMap(map, indent, lines) {
    const keys = Object.keys(map);
    if (keys.length === 0) {
        lines.push(`${pad(indent)}{}`);
        return;
    }
    for (const key of keys) {
        const value = map[key];
        const keyText = `${pad(indent)}${formatKey(key)}:`;
        if (isPlainMap(value) && Object.keys(value).length > 0) {
            lines.push(keyText);
            emitMap(value, indent + 1, lines);
        }
        else if (Array.isArray(value) && value.length > 0) {
            lines.push(keyText);
            emitList(value, indent + 1, lines);
        }
        else {
            lines.push(`${keyText} ${inline(value)}`);
        }
    }
}
function emitList(list, indent, lines) {
    if (list.length === 0) {
        lines.push(`${pad(indent)}[]`);
        return;
    }
    for (const item of list) {
        if (isPlainMap(item)) {
            const keys = Object.keys(item);
            if (keys.length === 0) {
                lines.push(`${pad(indent)}- {}`);
                continue;
            }
            keys.forEach((key, index) => {
                const value = item[key];
                const prefix = index === 0 ? `${pad(indent)}- ` : `${pad(indent + 1)}`;
                const keyText = `${prefix}${formatKey(key)}:`;
                if (isPlainMap(value) && Object.keys(value).length > 0) {
                    lines.push(keyText);
                    emitMap(value, indent + 2, lines);
                }
                else if (Array.isArray(value) && value.length > 0) {
                    lines.push(keyText);
                    emitList(value, indent + 2, lines);
                }
                else {
                    lines.push(`${keyText} ${inline(value)}`);
                }
            });
        }
        else if (Array.isArray(item)) {
            lines.push(`${pad(indent)}-`);
            emitList(item, indent + 1, lines);
        }
        else {
            lines.push(`${pad(indent)}- ${scalar(item)}`);
        }
    }
}
function inline(value) {
    if (Array.isArray(value))
        return '[]';
    if (isPlainMap(value))
        return '{}';
    return scalar(value);
}
function scalar(value) {
    if (value instanceof RawExpression)
        return value.text;
    if (value === null)
        return 'null';
    if (typeof value === 'boolean')
        return value ? 'true' : 'false';
    if (typeof value === 'number') {
        if (!Number.isFinite(value))
            throw new Error('cannot emit a non-finite number');
        return String(value);
    }
    if (typeof value !== 'string')
        throw new Error('cannot emit a collection as a scalar');
    return quote(value);
}
function quote(value) {
    if (value === '')
        return "''";
    const needsQuotes = /^[\s]|[\s]$/.test(value) ||
        /[:#\-?,[\]{}&*!|>'"%@`]/.test(value.slice(0, 1)) ||
        /[\n\r\t]/.test(value) ||
        /: | #/.test(value) ||
        /^(true|false|null|yes|no|on|off|~)$/i.test(value) ||
        /^[-+]?\d/.test(value) ||
        /^0[xob]/i.test(value);
    if (!needsQuotes)
        return value;
    return `'${value.replace(/'/g, "''")}'`;
}
function formatKey(key) {
    if (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key))
        return key;
    return quote(key);
}
function pad(depth) {
    return INDENT.repeat(depth);
}
function isPlainMap(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
    if (value instanceof RawExpression)
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
