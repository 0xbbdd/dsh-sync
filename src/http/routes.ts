

import { SyncError, errorMessage, toSyncError } from '../core/errors.js'
import { API_PREFIX, LEGACY_API_PREFIX } from './api-types.js'
import type {
  ApiError,
  AutoSyncRequest,
  BackupRequest,
  ConfigSaveRequest,
  ConnectionTestRequest,
  DiffRequest,
  PluginInspectRequest,
  RestorePreviewRequest,
  RestoreRequest,
  RollbackRequest,
  PassphraseSaveRequest,
  StatusRequest,
  SyncRequest,
} from './api-types.js'
import type { DshConnection, DshContext, DshDisposer } from '../dsh.js'
import type { SyncEngine } from '../engine/index.js'
import type { ConnectionTestResult, SyncConfig, SyncConfigView, SyncLogger } from '../types.js'


const MAX_BODY_BYTES = 1024 * 1024


type Handler = (body: Record<string, unknown>) => Promise<unknown>


const SECRET_FIELDS: ReadonlyArray<readonly [path: string, key: string]> = [
  ['webdav', 'password'],
  ['webdav', 'token'],
  ['s3', 'secretAccessKey'],
  ['s3', 'sessionToken'],
]


function isSyncError(error: unknown): error is SyncError {
  return error instanceof SyncError
}


function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
    },
  })
}


function failure(error: SyncError): Response {
  const apiError: ApiError = { code: error.code, message: error.message }
  if (error.details !== undefined) apiError.details = error.details
  return json({ ok: false, error: apiError })
}


async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) {
    throw new SyncError('invalid-config', '请求内容过大 / request body too large')
  }
  if (text.trim() === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new SyncError('invalid-config', '请求内容不是合法 JSON / request body is not JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SyncError('invalid-config', '请求内容必须是 JSON 对象 / request body must be a JSON object')
  }
  return parsed as Record<string, unknown>
}


export function blankSecrets(view: SyncConfigView): SyncConfigView {
  const next: SyncConfigView = {
    ...view,
    webdav: { ...view.webdav, password: '', token: '' },
    s3: { ...view.s3, secretAccessKey: '', sessionToken: '' },
  }
  return next
}


export function restoreBlankedSecrets(input: unknown, stored: SyncConfig): unknown {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return input
  const record = { ...(input as Record<string, unknown>) }
  for (const [path, key] of SECRET_FIELDS) {
    const block = record[path]
    if (block === null || typeof block !== 'object' || Array.isArray(block)) continue
    const field = { ...(block as Record<string, unknown>) }
    if (field[key] === '') {
      field[key] = (stored[path as 'webdav' | 's3'] as unknown as Record<string, unknown>)[key]
      record[path] = field
    }
  }
  return record
}


export function registerHttpRoutes(options: { ctx: DshContext; engine: SyncEngine; logger: SyncLogger }): DshDisposer {
  const disposers: DshDisposer[] = []
  const routeDisposer = options.ctx.inject(['connection'], scoped => {
    const connection = scoped.get('connection') as DshConnection | undefined
    const fetchRegistry = connection?.fetch
    if (fetchRegistry === undefined || typeof fetchRegistry.register !== 'function') {
      options.logger.warn('Web 设置页不可用：缺少 connection 服务 / settings page unavailable: no connection service')
      return
    }

    const handlers: Record<string, Handler> = {
      status: async body => {
        const view = await options.engine.status({ refresh: ((body as unknown) as StatusRequest).refresh === true })
        return { ...view, config: blankSecrets(view.config) }
      },

      'config/save': async body => {
        const stored = await options.engine.config()
        const submitted = ((body as unknown) as ConfigSaveRequest).config
        const view = await options.engine.saveConfig(restoreBlankedSecrets(submitted, stored))
        return { config: blankSecrets(view) }
      },

      'connection/test': async body => {
        const request = body as unknown as ConnectionTestRequest
        if (request.config !== undefined) {
          const stored = await options.engine.config()
          const config = restoreBlankedSecrets(request.config, stored) as SyncConfig
          return options.engine.testConnection({ config })
        }
        return options.engine.testConnection()
      },

      'sections/list': async () => {
        const view = await options.engine.status({})
        return { sections: view.sections }
      },

      inventory: async body => options.engine.inventory(typeof body.profile === 'string' ? body.profile : undefined),

      diff: async body => {
        const request = body as unknown as DiffRequest
        const result = await options.engine.diff({
          direction:
            request.direction === 'push' || request.direction === 'pull' || request.direction === 'two-way'
              ? request.direction
              : 'two-way',
          profile: request.profile,
        })
        return result
      },

      backup: async body => {
        const request = body as unknown as BackupRequest
        return {
          result: await options.engine.backup({
            message: typeof request.message === 'string' ? request.message : undefined,
            confirmDestructive: request.confirmDestructive === true,
            profile: request.profile,
          }),
        }
      },

      'restore/preview': async body => {
        const request = body as unknown as RestorePreviewRequest
        return options.engine.previewRestore({ profile: request.profile, refresh: request.refresh === true })
      },

      restore: async body => {
        const request = body as unknown as RestoreRequest
        return {
          result: await options.engine.restore({
            resolutions: asResolutions(request.resolutions),
            confirmDestructive: request.confirmDestructive === true,
            profile: request.profile,
            itemIds: asStringArray(request.itemIds),
          }),
        }
      },

      'sync/preview': async body => {
        const request = body as unknown as RestorePreviewRequest
        return options.engine.previewSync({ profile: request.profile, refresh: request.refresh === true })
      },

      sync: async body => {
        const request = body as unknown as SyncRequest
        return {
          result: await options.engine.sync({
            resolutions: asResolutions(request.resolutions),
            confirmDestructive: request.confirmDestructive === true,
            profile: request.profile,
          }),
        }
      },

      history: async body => options.engine.history({ limit: typeof body.limit === 'number' ? body.limit : undefined }),

      rollback: async body => {
        const request = body as unknown as RollbackRequest
        if (typeof request.revision !== 'string' || request.revision.trim() === '') {
          throw new SyncError('invalid-config', '缺少快照标识 / a snapshot path is required')
        }
        return {
          result: await options.engine.rollback({
            revision: request.revision,
            resolutions: asResolutions(request.resolutions),
            confirmDestructive: request.confirmDestructive === true,
          }),
        }
      },

      'auto-sync': async body => {
        const request = body as unknown as AutoSyncRequest
        const view = await options.engine.setAutoSync({
          ...(typeof request.enabled === 'boolean' ? { enabled: request.enabled } : {}),
          ...(request.mode === 'two-way' || request.mode === 'backup' || request.mode === 'restore'
            ? { mode: request.mode }
            : {}),
          ...(typeof request.intervalMinutes === 'number' ? { intervalMinutes: request.intervalMinutes } : {}),
          ...(typeof request.startupDelayMs === 'number' ? { startupDelayMs: request.startupDelayMs } : {}),
          ...(typeof request.onStartup === 'boolean' ? { onStartup: request.onStartup } : {}),
          ...(typeof request.onPluginChange === 'boolean' ? { onPluginChange: request.onPluginChange } : {}),
          ...(typeof request.debounceMs === 'number' ? { debounceMs: request.debounceMs } : {}),
        })
        return { config: blankSecrets(view) }
      },

      logs: async body => options.engine.logs({ limit: typeof body.limit === 'number' ? body.limit : undefined }),

      'secrets/status': async () => options.engine.secretsStatus({}),

      'secrets/unlock': async body =>
        options.engine.unlockSecrets({ passphrase: typeof body.passphrase === 'string' ? body.passphrase : undefined }),

      'secrets/passphrase': async body => {
        const request = body as unknown as PassphraseSaveRequest
        if (request.clear === true) return options.engine.clearPassphrase()
        if (typeof request.passphrase !== 'string' || request.passphrase.trim() === '') {
          throw new SyncError('passphrase-required', '口令不能为空 / the passphrase cannot be empty')
        }
        return options.engine.setPassphrase(request.passphrase)
      },

      'plugin/inspect': async body => {
        const request = body as unknown as PluginInspectRequest
        if (typeof request.spec !== 'string' || request.spec.trim() === '') {
          throw new SyncError('invalid-config', '缺少安装规格 / an install spec is required')
        }
        return options.engine.inspectPlugin(request.spec.trim())
      },

      snapshots: async body => ({ entries: await options.engine.listSnapshots({ profile: typeof body.profile === 'string' ? body.profile : undefined }) }),
    }

    for (const prefix of [API_PREFIX, LEGACY_API_PREFIX]) {
      for (const [name, handler] of Object.entries(handlers)) {
        const path = `${prefix}/${name}`
        disposers.push(
          fetchRegistry.register({
            path,
            methods: ['POST'],
            requestBody: 'buffered',
            fetch: async (request: Request): Promise<Response> => {
              try {
                const body = await readBody(request)
                if (request.signal.aborted) {
                  return failure(new SyncError('cancelled', '请求已取消 / request cancelled'))
                }
                const value = await handler(body)
                return json({ ok: true, value })
              } catch (error) {
                const syncError = isSyncError(error) ? error : toSyncError(error)
                if (syncError.code === 'internal') {
                  options.logger.error(`API 失败 / API failure: ${name}: ${syncError.message}`)
                } else {
                  options.logger.debug(`API 拒绝 / API refusal: ${name}: ${syncError.code}`)
                }
                return failure(syncError)
              }
            },
          }),
        )
      }
    }
    options.logger.info(
      `已注册 ${Object.keys(handlers).length * 2} 个设置页接口（含旧路由兼容）/ registered settings-page routes including the legacy prefix`,
    )
  })

  return () => {
    void routeDisposer()
    for (const disposer of disposers.splice(0)) {
      try {
        void disposer()
      } catch {
        // Disposal is best-effort; the owning fiber already tears down.
      }
    }
  }
}


function asResolutions(value: unknown): import('../types.js').ConflictResolution[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: import('../types.js').ConflictResolution[] = []
  for (const item of value) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const raw = item as Record<string, unknown>
    if (typeof raw.id !== 'string' || raw.id === '') continue
    if (raw.choice !== 'local' && raw.choice !== 'remote' && raw.choice !== 'skip') continue
    if (
      raw.section !== 'dsh-config' &&
      raw.section !== 'providers' &&
      raw.section !== 'plugins' &&
      raw.section !== 'plugin-configs' &&
      raw.section !== 'secrets' &&
      raw.section !== 'mcp'
    ) {
      continue
    }
    out.push({ section: raw.section, id: raw.id, choice: raw.choice })
  }
  return out.length === 0 ? undefined : out
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
  return out.length === 0 ? undefined : out
}


export function toErrorEnvelope(error: unknown): { ok: false; error: ApiError } {
  if (error instanceof SyncError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    }
  }
  return { ok: false, error: { code: 'internal', message: errorMessage(error) } }
}


export function connectionFailure(kind: ConnectionTestResult['kind'], error: unknown): ConnectionTestResult {
  return {
    ok: false,
    at: new Date().toISOString(),
    kind,
    revision: null,
    message: errorMessage(error),
  }
}
