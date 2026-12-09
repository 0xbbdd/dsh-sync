export declare function resolveDshHome(profileDir: string | undefined): string;
export declare function resolveProfileName(profileName: string | undefined, profileDir: string | undefined): string;
export declare function displayPath(path: string): string;
export declare function joinStorePath(base: string, relativePath: string): string;
export declare function normalizeStorePath(path: string): string;
export declare function isInside(parent: string, child: string): boolean;
export declare function safeFileToken(value: string, maxLength?: number): string;
