export declare function isSecretKey(key: string): boolean;
export declare function splitSecrets(value: unknown, prefix?: string, redacted?: string[]): {
    clean: unknown;
    redacted: string[];
};
export declare function redactText(text: string): string;
export declare function redactDetails(value: unknown): unknown;
export declare function sanitizeUrl(value: string): string;
export declare function hashRefs(refs: readonly {
    ref: string;
    source: string;
}[]): string;
export interface MaskedSecret {
    key: string;
    line: number;
}
export interface MaskResult {
    text: string;
    masked: MaskedSecret[];
}
export declare const MASK_PLACEHOLDER = "***";
export declare function maskYamlSecrets(text: string): MaskResult;
export declare function isMaskedValue(value: string): boolean;
