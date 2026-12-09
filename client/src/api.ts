

import { API_PREFIX } from '../../src/http/api-types.js'
import type {
  ApiEnvelope,
  ApiRoute,
  AutoSyncRequest,
  AutoSyncResponse,
  BackupRequest,
  ConfigSaveRequest,
  ConfigSaveResponse,
  ConnectionTestRequest,
  ConnectionTestResponse,
  DiffRequest,
  DiffResponse,
  HistoryRequest,
  HistoryResponse,
  InventoryResponse,
  LogsRequest,
  LogsResponse,
  OperationResponse,
  PluginInspectRequest,
  PluginInspectResponse,
  RestorePreviewRequest,
  RestoreRequest,
  RollbackRequest,
  SecretsStatusResponse,
  SecretsUnlockRequest,
  PassphraseSaveRequest,
  PassphraseSaveResponse,
  SecretsUnlockResponse,
  SectionsListResponse,
  StatusRequest,
  SyncPreviewRequest,
  SyncRequest,
} from '../../src/http/api-types.js'
import type { StatusView, SyncPlan } from '../../src/types.js'


export class ApiRequestError extends Error {
  
  readonly code: string
  
  readonly details: unknown

  constructor(code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiRequestError'
    this.code = code
    this.details = details
  }
}


export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}


const DEFAULT_TIMEOUT_MS = 20_000


const MUTATION_TIMEOUT_MS = 120_000


export interface PostOptions {
  
  signal?: AbortSignal
  
  timeoutMs?: number
}


function abortError(signal: AbortSignal): ApiRequestError {
  const reason: unknown = signal.reason
  const message = reason instanceof Error && reason.message !== '' ? reason.message : '请求已取消 / request cancelled'
  return new ApiRequestError('aborted', message)
}


function isEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.ok === true) return 'value' in record
  if (record.ok === false) {
    const error = record.error
    return error !== null && typeof error === 'object' && !Array.isArray(error)
  }
  return false
}


async function unwrap<T>(response: Response): Promise<T> {
  let payload: unknown = null
  try {
    payload = (await response.json()) as unknown
  } catch {
    payload = null
  }

  if (isEnvelope(payload)) {
    if (payload.ok === true) return payload.value as T
    const failure = payload.error as { code?: unknown; message?: unknown; details?: unknown }
    const code = typeof failure.code === 'string' && failure.code !== '' ? failure.code : 'unknown'
    const message =
      typeof failure.message === 'string' && failure.message !== ''
        ? failure.message
        : `HTTP ${response.status} ${response.statusText}`.trim()
    throw new ApiRequestError(code, message, failure.details)
  }

  
  const label = `${response.status} ${response.statusText}`.trim()
  throw new ApiRequestError('bad-response', label === '' ? 'HTTP error' : `HTTP ${label}`)
}


export async function post<T>(route: ApiRoute, body: unknown = {}, options: PostOptions = {}): Promise<T> {
  const { signal } = options
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  if (signal !== undefined && signal.aborted) throw abortError(signal)

  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | null = null
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
  }
  const forwardAbort = (): void => controller.abort()
  signal?.addEventListener('abort', forwardAbort)

  try {
    let response: Response
    try {
      response = await fetch(`${API_PREFIX}/${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      })
    } catch (error) {
      if (timedOut) throw new ApiRequestError('timeout', '请求超时 / request timed out')
      if (signal !== undefined && signal.aborted) throw abortError(signal)
      if (controller.signal.aborted) {
        throw new ApiRequestError('aborted', '请求已取消 / request cancelled')
      }
      throw new ApiRequestError('network', errorText(error))
    }
    return await unwrap<T>(response)
  } finally {
    if (timer !== null) clearTimeout(timer)
    signal?.removeEventListener('abort', forwardAbort)
  }
}






export function getStatus(body: StatusRequest = {}, options: PostOptions = {}): Promise<StatusView> {
  return post<StatusView>('status', body, options)
}


export function saveConfig(body: ConfigSaveRequest, options: PostOptions = {}): Promise<ConfigSaveResponse> {
  return post<ConfigSaveResponse>('config/save', body, options)
}


export function testConnection(
  body: ConnectionTestRequest = {},
  options: PostOptions = {},
): Promise<ConnectionTestResponse> {
  return post<ConnectionTestResponse>('connection/test', body, options)
}


export function getSections(options: PostOptions = {}): Promise<SectionsListResponse> {
  return post<SectionsListResponse>('sections/list', {}, options)
}






export function getInventory(options: PostOptions = {}): Promise<InventoryResponse> {
  return post<InventoryResponse>('inventory', {}, options)
}






export function getDiff(body: DiffRequest = {}, options: PostOptions = {}): Promise<DiffResponse> {
  return post<DiffResponse>('diff', body, options)
}


export function backup(body: BackupRequest = {}, options: PostOptions = {}): Promise<OperationResponse> {
  return post<OperationResponse>('backup', body, { timeoutMs: MUTATION_TIMEOUT_MS, ...options })
}


export function previewRestore(
  body: RestorePreviewRequest = {},
  options: PostOptions = {},
): Promise<DiffResponse> {
  return post<DiffResponse>('restore/preview', body, { timeoutMs: MUTATION_TIMEOUT_MS, ...options })
}


export function restore(body: RestoreRequest = {}, options: PostOptions = {}): Promise<OperationResponse> {
  return post<OperationResponse>('restore', body, { timeoutMs: MUTATION_TIMEOUT_MS, ...options })
}


export function previewSync(body: SyncPreviewRequest = {}, options: PostOptions = {}): Promise<DiffResponse> {
  return post<DiffResponse>('sync/preview', body, { timeoutMs: MUTATION_TIMEOUT_MS, ...options })
}


export function sync(body: SyncRequest = {}, options: PostOptions = {}): Promise<OperationResponse> {
  return post<OperationResponse>('sync', body, { timeoutMs: MUTATION_TIMEOUT_MS, ...options })
}






export function getHistory(body: HistoryRequest = {}, options: PostOptions = {}): Promise<HistoryResponse> {
  return post<HistoryResponse>('history', body, options)
}


export function rollback(body: RollbackRequest, options: PostOptions = {}): Promise<OperationResponse> {
  return post<OperationResponse>('rollback', body, { timeoutMs: MUTATION_TIMEOUT_MS, ...options })
}


export function saveAutoSync(body: AutoSyncRequest, options: PostOptions = {}): Promise<AutoSyncResponse> {
  return post<AutoSyncResponse>('auto-sync', body, options)
}


export function getLogs(body: LogsRequest = {}, options: PostOptions = {}): Promise<LogsResponse> {
  return post<LogsResponse>('logs', body, options)
}


export function getSecretsStatus(options: PostOptions = {}): Promise<SecretsStatusResponse> {
  return post<SecretsStatusResponse>('secrets/status', {}, options)
}


export function unlockSecrets(
  body: SecretsUnlockRequest = {},
  options: PostOptions = {},
): Promise<SecretsUnlockResponse> {
  return post<SecretsUnlockResponse>('secrets/unlock', body, options)
}


export function savePassphrase(
  body: PassphraseSaveRequest,
  options: PostOptions = {},
): Promise<PassphraseSaveResponse> {
  return post<PassphraseSaveResponse>('secrets/passphrase', body, options)
}


export function clearPassphrase(options: PostOptions = {}): Promise<PassphraseSaveResponse> {
  return savePassphrase({ clear: true }, options)
}


export function inspectPlugin(
  body: PluginInspectRequest,
  options: PostOptions = {},
): Promise<PluginInspectResponse> {
  return post<PluginInspectResponse>('plugin/inspect', body, options)
}






const PLAN_ERROR_CODES = new Set(['confirmation-required', 'conflict-present'])


function isSyncPlan(value: unknown): value is SyncPlan {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const plan = value as Record<string, unknown>
  return (
    (plan.direction === 'push' || plan.direction === 'pull' || plan.direction === 'two-way') &&
    Array.isArray(plan.actions) &&
    Array.isArray(plan.conflicts) &&
    Array.isArray(plan.diffs) &&
    Array.isArray(plan.warnings)
  )
}


export function planFromError(error: unknown): SyncPlan | null {
  if (!(error instanceof ApiRequestError)) return null
  if (!PLAN_ERROR_CODES.has(error.code)) return null
  const details = error.details
  if (details === null || typeof details !== 'object' || Array.isArray(details)) return null
  const plan = (details as Record<string, unknown>).plan
  return isSyncPlan(plan) ? plan : null
}
