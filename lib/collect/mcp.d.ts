import type { ConfigEntryRecord, JsonObject, McpInstallMethod, McpServerRecord } from '../types.js';
export declare const MCP_CLIENT_MODULE = "@deepseek-ai/dsh-mcp-client";
export interface McpCollectResult {
    servers: McpServerRecord[];
    warnings: string[];
}
export interface McpCollectOptions {
    warnings?: string[];
}
interface PackageSpec {
    name: string;
    version?: string;
}
export declare function inferInstallMethod(transport: McpServerRecord['transport'], config: JsonObject): McpInstallMethod;
export declare function parsePackageSpec(specInput: string): PackageSpec | null;
export declare function findPackageSpec(command: string, args: readonly string[]): PackageSpec | null;
export declare function redactArgs(args: readonly string[]): string[];
export declare function collectMcpServers(entries: readonly ConfigEntryRecord[], options?: McpCollectOptions): McpCollectResult;
export {};
