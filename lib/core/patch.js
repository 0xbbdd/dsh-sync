import { emitPatchEntry } from './yaml.js';
import { isMaskedValue } from './redact.js';
const ITEM_START = /^-(?:\s|$)/;
const ENTRY_ID = /^-\s+id:\s*(.+?)\s*$/;
const ENTRY_NAME = /^\s{0,4}name:\s*(.+?)\s*$/;
const ENTRY_DISABLED = /^\s{0,4}disabled:\s*(true|false)\s*$/;
const INSERT_ROW_ID = /^\s{2,8}-\s+id:\s*(.+?)\s*$/;
export function splitPatch(text) {
    const lines = text.split('\n');
    const blocks = [];
    let preamble = [];
    let current = null;
    const flush = () => {
        if (current === null)
            return;
        const blockText = current.lines.join('\n').replace(/\s+$/, '');
        if (blockText.trim() !== '')
            blocks.push(describeBlock(blockText));
        current = null;
    };
    for (const line of lines) {
        if (ITEM_START.test(line)) {
            if (current === null) {
                flush();
                current = { start: 0, lines: [line] };
                continue;
            }
            const carried = takeTrailingCommentGroup(current.lines);
            flush();
            current = { start: 0, lines: [...carried, line] };
            continue;
        }
        if (current === null) {
            preamble.push(line);
            continue;
        }
        current.lines.push(line);
    }
    flush();
    return { preamble: trimTrailingBlank(preamble).join('\n'), blocks };
}
function takeTrailingCommentGroup(lines) {
    let start = lines.length;
    while (start > 0) {
        const line = lines[start - 1] ?? '';
        if (line.trim() === '' || line.startsWith('#'))
            start -= 1;
        else
            break;
    }
    if (start === lines.length)
        return [];
    const group = lines.slice(start);
    const hasComment = group.some(line => line.startsWith('#'));
    const startsWithBlank = (group[0] ?? '').trim() === '';
    if (!hasComment || !startsWithBlank)
        return [];
    lines.splice(start);
    return group;
}
function describeBlock(text) {
    const lines = text.split('\n');
    const itemIndex = lines.findIndex(line => ITEM_START.test(line));
    const first = itemIndex === -1 ? (lines[0] ?? '') : (lines[itemIndex] ?? '');
    const kind = /^-\s+insert:/.test(first)
        ? 'insert'
        : ENTRY_ID.test(first)
            ? 'override'
            : 'unknown';
    const idMatch = ENTRY_ID.exec(first);
    const id = idMatch === null ? null : unquote(idMatch[1] ?? '');
    const insertIds = [];
    if (kind === 'insert') {
        for (const line of lines) {
            if (ENTRY_ID.test(line))
                continue;
            const match = INSERT_ROW_ID.exec(line);
            if (match !== null) {
                const value = unquote(match[1] ?? '');
                if (value !== '')
                    insertIds.push(value);
            }
        }
    }
    let name = null;
    let disabled = null;
    for (const line of lines.slice(Math.max(0, itemIndex) + 1)) {
        if (name === null) {
            const match = ENTRY_NAME.exec(line);
            if (match !== null)
                name = unquote(match[1] ?? '');
        }
        if (disabled === null) {
            const match = ENTRY_DISABLED.exec(line);
            if (match !== null)
                disabled = match[1] === 'true';
        }
    }
    return { kind, id, insertIds, name, disabled, text };
}
function unquote(value) {
    const trimmed = value.trim();
    if (trimmed.length >= 2) {
        const first = trimmed[0];
        const last = trimmed[trimmed.length - 1];
        if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
            const inner = trimmed.slice(1, -1);
            return first === "'" ? inner.replace(/''/g, "'") : inner.replace(/\\"/g, '"');
        }
    }
    return trimmed;
}
function trimTrailingBlank(lines) {
    const out = [...lines];
    while (out.length > 0 && (out[out.length - 1] ?? '').trim() === '')
        out.pop();
    return out;
}
export function patchEntryIds(split) {
    const ids = new Set();
    for (const block of split.blocks) {
        if (block.id !== null)
            ids.add(block.id);
        for (const id of block.insertIds)
            ids.add(id);
    }
    return ids;
}
export function findBlockForId(split, id) {
    for (const block of split.blocks) {
        if (block.id === id)
            return block;
        if (block.insertIds.includes(id))
            return block;
    }
    return null;
}
function splitInsertRows(text) {
    const lines = text.split('\n');
    const starts = [];
    let sawInsert = false;
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? '';
        if (!sawInsert) {
            if (/^-\s+insert:\s*(?:#.*)?$/.test(line))
                sawInsert = true;
            continue;
        }
        if (INSERT_ROW_ID.test(line))
            starts.push(index);
    }
    if (!sawInsert)
        return null;
    if (starts.length === 0)
        return { header: text, rows: [] };
    const header = lines.slice(0, starts[0]).join('\n');
    const rows = [];
    for (let index = 0; index < starts.length; index += 1) {
        const start = starts[index];
        const end = index + 1 < starts.length ? starts[index + 1] : lines.length;
        const match = INSERT_ROW_ID.exec(lines[start] ?? '');
        rows.push({ id: unquote(match?.[1] ?? ''), text: lines.slice(start, end).join('\n') });
    }
    return { header, rows };
}
function mergeInsertRows(localText, incomingRows, takeIds, dropIds) {
    const parsed = splitInsertRows(localText);
    if (parsed === null)
        return localText;
    const localIds = new Set(parsed.rows.map(row => row.id));
    const rows = [];
    for (const row of parsed.rows) {
        if (dropIds.has(row.id))
            continue;
        const replacement = takeIds.has(row.id) ? incomingRows.get(row.id) : undefined;
        rows.push({ id: row.id, text: replacement ?? row.text });
    }
    for (const id of takeIds) {
        if (localIds.has(id) || dropIds.has(id))
            continue;
        const incoming = incomingRows.get(id);
        if (incoming !== undefined)
            rows.push({ id, text: incoming });
    }
    if (rows.length === 0)
        return null;
    return [parsed.header, ...rows.map(row => row.text)].join('\n');
}
export function patchEntryTexts(text) {
    const map = new Map();
    for (const block of splitPatch(text).blocks) {
        if (block.kind === 'insert') {
            const parsed = splitInsertRows(block.text);
            if (parsed !== null && parsed.rows.length > 0) {
                for (const row of parsed.rows)
                    map.set(row.id, row.text);
                continue;
            }
            for (const id of block.insertIds)
                map.set(id, block.text);
            continue;
        }
        if (block.id !== null)
            map.set(block.id, block.text);
    }
    return map;
}
function replaceOrInsertRow(block, id, serialized) {
    if (block.kind !== 'insert' || !block.insertIds.includes(id))
        return serialized;
    const parsed = splitInsertRows(block.text);
    if (parsed === null)
        return serialized;
    const indented = serialized
        .split('\n')
        .map(line => (line === '' ? '' : `  ${line}`))
        .join('\n');
    return [
        parsed.header,
        ...parsed.rows.map(row => (row.id === id ? indented : row.text)),
    ].join('\n');
}
export function mergePatch(localText, incomingText, plan) {
    const local = splitPatch(localText);
    const incoming = splitPatch(incomingText);
    const take = new Set(plan.takeIds);
    const drop = new Set(plan.dropIds ?? []);
    const changedIds = [];
    const addedIds = [];
    const removedIds = [];
    const blocks = [];
    const covered = new Set();
    const incomingInsertRows = new Map();
    for (const block of incoming.blocks) {
        if (block.kind !== 'insert')
            continue;
        const parsed = splitInsertRows(block.text);
        for (const row of parsed?.rows ?? [])
            incomingInsertRows.set(row.id, row.text);
    }
    const missingInsertRows = new Set();
    for (const id of take) {
        if (drop.has(id) || findBlockForId(local, id) !== null)
            continue;
        if (incomingInsertRows.has(id))
            missingInsertRows.add(id);
    }
    let insertAbsorberSeen = false;
    for (const block of local.blocks) {
        if (block.kind === 'insert') {
            const nestedTake = block.insertIds.filter(id => take.has(id));
            const nestedDrop = block.insertIds.filter(id => drop.has(id));
            const absorb = insertAbsorberSeen ? [] : [...missingInsertRows];
            insertAbsorberSeen = true;
            if (nestedTake.length > 0 || nestedDrop.length > 0 || absorb.length > 0) {
                const requested = new Set([...nestedTake, ...absorb]);
                const merged = mergeInsertRows(block.text, incomingInsertRows, requested, new Set(nestedDrop));
                for (const id of nestedTake) {
                    covered.add(id);
                    changedIds.push(id);
                }
                for (const id of absorb) {
                    covered.add(id);
                    addedIds.push(id);
                }
                for (const id of nestedDrop)
                    removedIds.push(id);
                if (merged !== null)
                    blocks.push(merged);
                continue;
            }
            blocks.push(block.text);
            continue;
        }
        const ids = [block.id, ...block.insertIds].filter((id) => id !== null && id !== '');
        if (ids.some(id => drop.has(id))) {
            for (const id of ids) {
                if (drop.has(id))
                    removedIds.push(id);
            }
            continue;
        }
        if (!ids.some(id => take.has(id))) {
            blocks.push(block.text);
            continue;
        }
        const replacement = ids
            .map(id => findBlockForId(incoming, id))
            .find((candidate) => candidate !== null && candidate.id === block.id);
        if (replacement === undefined) {
            blocks.push(block.text);
            continue;
        }
        blocks.push(replacement.text);
        for (const id of ids) {
            if (take.has(id)) {
                covered.add(id);
                changedIds.push(id);
            }
        }
    }
    for (const addition of plan.additions ?? []) {
        if (covered.has(addition.id))
            continue;
        const existing = findBlockForId(local, addition.id);
        if (existing !== null)
            continue;
        blocks.push(emitPatchEntry(addition.entry).trim());
        addedIds.push(addition.id);
        covered.add(addition.id);
    }
    const appended = new Set();
    for (const id of take) {
        if (covered.has(id) || drop.has(id))
            continue;
        if (findBlockForId(local, id) !== null)
            continue;
        if (incomingInsertRows.has(id))
            continue;
        const block = findBlockForId(incoming, id);
        if (block === null || appended.has(block.text))
            continue;
        appended.add(block.text);
        blocks.push(block.text);
        addedIds.push(id);
        covered.add(id);
    }
    if (!insertAbsorberSeen) {
        const pending = new Set([...take].filter(id => !covered.has(id) && !drop.has(id) && incomingInsertRows.has(id)));
        if (pending.size > 0) {
            for (const block of incoming.blocks) {
                if (block.kind !== 'insert')
                    continue;
                const parsed = splitInsertRows(block.text);
                if (parsed === null)
                    continue;
                const rows = parsed.rows.filter(row => pending.has(row.id));
                if (rows.length === 0)
                    continue;
                blocks.push([parsed.header, ...rows.map(row => row.text)].join('\n'));
                for (const row of rows) {
                    addedIds.push(row.id);
                    covered.add(row.id);
                    pending.delete(row.id);
                }
            }
        }
    }
    const parts = [];
    const preamble = local.preamble.trim();
    if (preamble !== '')
        parts.push(preamble);
    if (blocks.length === 0) {
        parts.push('[]');
    }
    else {
        parts.push(blocks.join('\n\n'));
    }
    const text = `${parts.join('\n\n')}\n`;
    return { text, changedIds, addedIds, removedIds };
}
export function upsertBlock(text, id, entry) {
    const split = splitPatch(text);
    const existing = findBlockForId(split, id);
    const serialized = emitPatchEntry(entry).trim();
    if (existing === null) {
        const parts = [];
        const preamble = split.preamble.trim();
        if (preamble !== '')
            parts.push(preamble);
        const blocks = split.blocks.map(block => block.text);
        blocks.push(serialized);
        parts.push(blocks.join('\n\n'));
        return `${parts.join('\n\n')}\n`;
    }
    const blocks = split.blocks.map(block => block === existing ? replaceOrInsertRow(block, id, serialized) : block.text);
    const parts = [];
    const preamble = split.preamble.trim();
    if (preamble !== '')
        parts.push(preamble);
    parts.push(blocks.join('\n\n'));
    return `${parts.join('\n\n')}\n`;
}
export function removeBlock(text, id) {
    return mergePatch(text, '', { takeIds: [], dropIds: [id] }).text;
}
const KEY_VALUE_LINE = /^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/;
export function preserveMaskedValues(localText, mergedText) {
    const localValues = new Map();
    for (const line of localText.split('\n')) {
        const match = KEY_VALUE_LINE.exec(line);
        if (match === null)
            continue;
        const indent = match[1] ?? '';
        const key = match[2] ?? '';
        const value = (match[4] ?? '').trim();
        if (value === '' || isMaskedValue(value))
            continue;
        const id = `${indent}\u0000${key}`;
        const bucket = localValues.get(id) ?? [];
        bucket.push(value);
        localValues.set(id, bucket);
    }
    const restored = [];
    const unresolved = [];
    const next = mergedText.split('\n').map(line => {
        const match = KEY_VALUE_LINE.exec(line);
        if (match === null)
            return line;
        const value = (match[4] ?? '').trim();
        if (!isMaskedValue(value))
            return line;
        const indent = match[1] ?? '';
        const key = match[2] ?? '';
        const separator = match[3] ?? ': ';
        const candidates = localValues.get(`${indent}\u0000${key}`) ?? [];
        const unique = new Set(candidates);
        if (unique.size === 1 && candidates[0] !== undefined) {
            if (!restored.includes(key))
                restored.push(key);
            return `${indent}${key}${separator}${candidates[0]}`;
        }
        if (!unresolved.includes(key))
            unresolved.push(key);
        return line;
    });
    return { text: next.join('\n'), restored, unresolved };
}
