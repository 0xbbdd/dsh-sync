

import type { InventoryMcpRow, InventoryPluginRow, InventoryResponse } from '../../src/http/api-types.js'


export function pluginRows(response: InventoryResponse | null): InventoryPluginRow[] {
  return response === null ? [] : response.plugins
}


export function mcpRows(response: InventoryResponse | null): InventoryMcpRow[] {
  return response === null ? [] : response.mcp
}


export function providerRows(response: InventoryResponse | null): InventoryResponse['providers'] {
  return response === null ? [] : response.providers
}


export function filterPlugins(
  rows: readonly InventoryPluginRow[],
  query: string,
): InventoryPluginRow[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return [...rows]
  return rows.filter(row => {
    const haystack = [row.name, row.id, row.version ?? '', row.origin, row.installSpec ?? '']
      .join('\n')
      .toLowerCase()
    return haystack.includes(needle)
  })
}


export function hiddenOfficialPlugins(response: InventoryResponse | null): number {
  if (response === null) return 0
  const count = response.hiddenOfficialPlugins
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : 0
}


export function countEnabledPlugins(rows: readonly InventoryPluginRow[]): number {
  return rows.filter(row => row.enabled).length
}


export function countRestorablePlugins(rows: readonly InventoryPluginRow[]): number {
  return rows.filter(row => row.restorable).length
}


export function mcpEndpoint(row: InventoryMcpRow): string {
  const url = (row.url ?? '').trim()
  if (url !== '') return url
  const command = (row.command ?? '').trim()
  return command
}


export function mcpPackageLabel(row: InventoryMcpRow): string {
  const name = (row.packageName ?? '').trim()
  const version = (row.packageVersion ?? '').trim()
  if (name === '') return ''
  return version === '' ? name : `${name}@${version}`
}


export function mcpHeaderNames(row: InventoryMcpRow): string[] {
  return [...row.headerNames].filter(name => name.trim() !== '')
}


export function mcpEnvNames(row: InventoryMcpRow): string[] {
  return [...row.envNames].filter(name => name.trim() !== '')
}
