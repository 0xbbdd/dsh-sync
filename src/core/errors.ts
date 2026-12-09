


export type SyncErrorCode =
  | 'not-configured'
  | 'invalid-config'
  | 'unsupported-backend'
  | 'auth-required'
  | 'auth-failed'
  | 'network'
  | 'not-found'
  | 'conflict'
  | 'conflict-present'
  | 'confirmation-required'
  | 'passphrase-required'
  | 'passphrase-invalid'
  | 'read-only'
  | 'busy'
  | 'cancelled'
  | 'unsupported'
  | 'internal'


export class SyncError extends Error {
  readonly code: SyncErrorCode
  readonly details?: unknown

  constructor(code: SyncErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'SyncError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}


export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}


export function toSyncError(error: unknown): SyncError {
  if (error instanceof SyncError) return error
  const message = errorMessage(error)
  const coded = error as { code?: unknown; name?: unknown } | null
  const code = coded?.code
  if (typeof code === 'string' && isSyncErrorCode(code)) {
    return new SyncError(code, message)
  }
  
  if (coded?.name === 'AbortError') return new SyncError('cancelled', '操作已取消 / operation cancelled')
  return new SyncError('internal', message)
}


export function isSyncErrorCode(value: string): value is SyncErrorCode {
  return (
    value === 'not-configured' ||
    value === 'invalid-config' ||
    value === 'unsupported-backend' ||
    value === 'auth-required' ||
    value === 'auth-failed' ||
    value === 'network' ||
    value === 'not-found' ||
    value === 'conflict' ||
    value === 'conflict-present' ||
    value === 'confirmation-required' ||
    value === 'passphrase-required' ||
    value === 'passphrase-invalid' ||
    value === 'read-only' ||
    value === 'busy' ||
    value === 'cancelled' ||
    value === 'unsupported' ||
    value === 'internal'
  )
}
