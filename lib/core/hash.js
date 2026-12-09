import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { stableStringify } from './json.js';
export function sha256Text(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
export function sha256Bytes(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}
export function sha256Json(value) {
    return sha256Text(stableStringify(value));
}
export function randomToken(bytes = 8) {
    return randomBytes(bytes).toString('hex');
}
export function randomId() {
    return randomUUID();
}
