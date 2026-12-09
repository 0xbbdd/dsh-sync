export declare function readTextFile(path: string): Promise<string | null>;
export declare function pathExists(path: string): Promise<boolean>;
export declare function ensurePrivateDir(path: string): Promise<void>;
export declare function writePrivateFile(path: string, content: string): Promise<void>;
export declare function writeFileIfChanged(path: string, content: string): Promise<boolean>;
export declare function removeFile(path: string): Promise<void>;
export declare function listDirectory(path: string): Promise<string[]>;
export declare function writeBytes(path: string, data: Uint8Array): Promise<void>;
