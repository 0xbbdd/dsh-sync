import type { ConfigEntryRecord, PluginConfigRecord, PluginRecord } from '../types.js';
export interface PluginConfigsCollectOptions {
    warnings?: string[];
}
export declare function collectPluginConfigs(plugins: readonly PluginRecord[], entries: readonly ConfigEntryRecord[], options?: PluginConfigsCollectOptions): PluginConfigRecord[];
