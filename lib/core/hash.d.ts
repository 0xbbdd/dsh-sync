import type { JsonValue } from '../types.js';
export declare function sha256Text(text: string): string;
export declare function sha256Bytes(bytes: Uint8Array): string;
export declare function sha256Json(value: JsonValue): string;
export declare function randomToken(bytes?: number): string;
export declare function randomId(): string;
