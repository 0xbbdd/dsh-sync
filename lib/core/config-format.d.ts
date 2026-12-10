import type { ConfigFileKind, ConfigFileRecord } from '../types.js';
export declare function formatConfigContent(kind: ConfigFileKind, content: string): Promise<string>;
export declare function formatConfigFileRecord(file: ConfigFileRecord): Promise<ConfigFileRecord>;
export declare function formatConfigFileRecords(files: readonly ConfigFileRecord[]): Promise<{
    files: ConfigFileRecord[];
    changed: boolean;
}>;
