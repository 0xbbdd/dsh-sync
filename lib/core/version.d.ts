interface ParsedVersion {
    parts: string[];
    prerelease: string[];
}
export declare function parseVersion(value: string | null | undefined): ParsedVersion | null;
export declare function compareVersions(left: string | null | undefined, right: string | null | undefined): number;
export declare function sameVersion(left: string | null | undefined, right: string | null | undefined): boolean;
export {};
