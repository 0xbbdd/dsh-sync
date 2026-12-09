export const SCHEMA_VERSION = 1;
export const SECTION_IDS = [
    'dsh-config',
    'providers',
    'plugins',
    'plugin-configs',
    'secrets',
    'mcp',
];
export const SECTION_LABELS = {
    'dsh-config': 'DSH configuration',
    providers: 'Model providers',
    plugins: 'Plugin inventory',
    'plugin-configs': 'Plugin configuration',
    secrets: 'Secrets and keys',
    mcp: 'MCP servers',
};
export function defaultScopes() {
    return {
        dshConfig: true,
        providers: true,
        plugins: true,
        pluginConfigs: true,
        secrets: false,
        mcp: true,
    };
}
