

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_DIR_NAME, DEFAULT_STORE_PATH, PACKAGE_NAME, TITLE_EN, TITLE_ZH } from './constants.js'
import { errorMessage } from './core/errors.js'
import { createLogger, type FileSyncLogger } from './core/logger.js'
import { displayPath, resolveDshHome, resolveProfileName } from './core/paths.js'
import { createSnapshotCollector } from './collect/index.js'
import { createBackend } from './backends/index.js'
import { createEngine, type SyncEngine } from './engine/index.js'
import { registerHttpRoutes } from './http/routes.js'
import { createScheduler, type AutoSyncScheduler } from './scheduler.js'
import { registerTools } from './tools/tools.js'
import {
  ConfigStore,
  StateStore,
  createDeviceInfo,
  defaultConfig,
  defaultDeviceName,
  defaultState,
  ensureStoreDirs,
  migrateLegacyStoreDirectory,
  normalizeConfig,
  resolveStorePaths,
  type StorePaths,
} from './state/store.js'
import type {
  DshConfigEditor,
  DshContext,
  DshCredentials,
  DshDisposer,
  DshPluginManager,
  DshProfileContext,
  DshSettingsService,
  DshToolRegistry,
} from './dsh.js'
import type { BackendConfig, CollectorServices, SyncConfig } from './types.js'


export const name = PACKAGE_NAME


export const inject: string[] = []


async function readPluginVersion(): Promise<string> {
  try {
    const manifestUrl = new URL('../package.json', import.meta.url)
    const text = await readFile(fileURLToPath(manifestUrl), 'utf8')
    const parsed = JSON.parse(text) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}


async function readDshVersion(dshHome: string, profile: string): Promise<string> {
  const electron = process as NodeJS.Process & { resourcesPath?: string }
  const resources = typeof electron.resourcesPath === 'string' ? electron.resourcesPath : ''
  const asarIndex = process.argv.find(arg => arg.includes('app.asar'))
  const asarRoot =
    asarIndex === undefined ? '' : join(asarIndex.slice(0, asarIndex.indexOf('app.asar')), 'app.asar')
  const candidates: Array<{ path: string; anyPackage: boolean }> = [
    ...(resources === '' ? [] : [{ path: join(resources, 'app.asar', 'package.json'), anyPackage: true }]),
    ...(asarRoot === '' ? [] : [{ path: join(asarRoot, 'package.json'), anyPackage: true }]),
    { path: join(dshHome, 'profiles', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), anyPackage: false },
    { path: join(dshHome, 'profiles', profile, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), anyPackage: false },
    { path: join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'package.json'), anyPackage: false },
  ]
  for (const candidate of candidates) {
    try {
      const text = await readFile(candidate.path, 'utf8')
      const parsed = JSON.parse(text) as { name?: unknown; version?: unknown }
      if (typeof parsed.version !== 'string') continue
      if (candidate.anyPackage || parsed.name === '@deepseek-ai/dsh') return parsed.version
    } catch {
      continue
    }
  }
  return 'unknown'
}


interface RunningPlugin {
  scheduler: AutoSyncScheduler
  engine: SyncEngine
  logger: FileSyncLogger
}


export function apply(ctx: DshContext): void {
  let running: RunningPlugin | null = null
  let disposed = false
  const disposers: DshDisposer[] = []

  const start = async (): Promise<void> => {
    const profileContext = ctx.get('profileContext') as DshProfileContext | undefined
    const dshHome = resolveDshHome(profileContext?.dir)
    const activeProfile = resolveProfileName(profileContext?.name, profileContext?.dir)
    const profilesRoot = join(dshHome, 'profiles')
    const paths: StorePaths = resolveStorePaths(dshHome)
    const pluginVersion = await readPluginVersion()
    const dshVersion = await readDshVersion(dshHome, activeProfile)
    const storeMigration = await migrateLegacyStoreDirectory(paths, dshHome)
    await ensureStoreDirs(paths)
    const logger = createLogger({ filePath: paths.logPath, host: ctx.logger, ringSize: 500 })
    if (storeMigration !== null) {
      logger.info('旧数据目录已迁移 / legacy data directory migrated', {
        from: displayPath(storeMigration.from),
        to: displayPath(storeMigration.to),
      })
    }

    const services: CollectorServices = {
      pluginManager: ctx.get('pluginManager') as DshPluginManager | undefined,
      configEditor: ctx.get('configEditor') as DshConfigEditor | undefined,
      settings: ctx.get('settings') as DshSettingsService | undefined,
      credentials: ctx.get('credentials') as DshCredentials | undefined,
      profileContext,
    }

    const availableProfiles = await listProfiles(profilesRoot, activeProfile)
    const configStore = new ConfigStore(paths.configPath, input =>
      normalizeConfig(input, activeProfile, availableProfiles),
    )
    const stateStore = new StateStore(paths.statePath, () => defaultState(deviceHolder.value))
    const initialConfig = await configStore.read()
    const initialState = await stateStore.read()
    const device = createDeviceInfo({
      existing: initialState.device,
      name: initialConfig.deviceName,
      dshVersion,
      pluginVersion,
    })
    deviceHolder.value = device
    if (device.id !== initialState.device.id || device.name !== initialState.device.name) {
      initialState.device = device
      await stateStore.write(initialState)
    }

    const collector = createSnapshotCollector({ device, services, logger })

    const engine = createEngine({
      logger,
      configStore,
      stateStore,
      paths,
      dshHome,
      profilesRoot,
      activeProfile,
      availableProfiles,
      pluginVersion,
      dshVersion,
      device,
      env: process.env,
      collector,
      services,
      createBackend: config => {
        const selected = selectBackendConfig(config)
        return createBackend(selected, {
          
          
          
          workDir: join(paths.workDir, cacheKeyFor(config, activeProfile)),
          storePath: DEFAULT_STORE_PATH,
          logger,
          backupDir: join(paths.tempDir, 'backup'),
          tokenProvider: async () => {
            const name = config.git.tokenEnvVar.trim()
            if (name === '') return null
            const token = (process.env[name] ?? '').trim()
            if (token === '') return null
            const username = config.git.username.trim() !== '' ? config.git.username : defaultGitUsername(config.git.repoUrl)
            return { username, token }
          },
        })
      },
      onConfigChanged: next => {
        running?.scheduler.applyConfig(next)
      },
    })

    const scheduler = createScheduler({
      engine,
      logger,
      onFailure: message => logger.warn(`自动同步失败 / automatic sync failed: ${message}`),
      onSuccess: () => logger.debug('自动同步成功 / automatic sync succeeded'),
    })
    scheduler.applyConfig(initialConfig)
    running = { scheduler, engine, logger }

    disposers.push(
      ctx.inject(['tools'], scoped => registerTools({ ctx: scoped, engine, logger })),
    )
    disposers.push(registerHttpRoutes({ ctx, engine, logger }))
    disposers.push(
      ctx.on(
        'plugin-manager/changed' as never,
        (() => {
          
          
          try {
            engine.invalidate()
            scheduler.notifyPluginChange()
          } catch (error) {
            logger.debug(`插件变更通知处理失败 / plugin-change notification failed: ${errorMessage(error)}`)
          }
        }) as never,
      ),
    )

    
    const tools = ctx.get('tools') as DshToolRegistry | undefined
    logger.info(`${TITLE_ZH} / ${TITLE_EN} 已加载`, {
      version: pluginVersion,
      dshVersion,
      profile: activeProfile,
      dataDir: displayPath(paths.dataDir),
      profiles: availableProfiles,
      pluginManager: services.pluginManager !== undefined,
      configEditor: services.configEditor !== undefined,
      toolService: tools !== undefined,
    })
    if (disposed) stop()
  }

  const stop = (): void => {
    running?.scheduler.dispose()
    running = null
    for (const disposer of disposers.splice(0)) {
      try {
        void disposer()
      } catch {
        // The owning fiber tears down anyway.
      }
    }
  }

  ctx.effect(() => {
    void start().catch(error => {
      try {
        ctx.logger.error(`[${PACKAGE_NAME}] 加载失败 / failed to load: ${errorMessage(error)}`)
      } catch {
        // Nothing left to report to.
      }
    })
    return () => {
      disposed = true
      stop()
    }
  }, `${PACKAGE_NAME}: lifecycle`)
}


function selectBackendConfig(config: SyncConfig): BackendConfig {
  if (config.backendKind === 'git') return config.git
  if (config.backendKind === 'webdav') return config.webdav
  return config.s3
}


function cacheKeyFor(config: SyncConfig, profile: string): string {
  const identity =
    config.backendKind === 'git'
      ? `git\n${config.git.repoUrl}\n${config.git.branch}`
      : config.backendKind === 'webdav'
        ? `webdav\n${config.webdav.url}`
        : `s3\n${config.s3.endpoint}\n${config.s3.bucket}\n${config.s3.prefix}`
  return createHash('sha256').update(`${identity}\n${profile}`).digest('hex').slice(0, 16)
}


function defaultGitUsername(repoUrl: string): string {
  const lower = repoUrl.toLowerCase()
  if (lower.includes('github.com')) return 'x-access-token'
  if (lower.includes('gitlab')) return 'oauth2'
  if (lower.includes('gitea')) return 'git'
  return 'git'
}


const deviceHolder: { value: ReturnType<typeof createDeviceInfo> } = {
  value: { id: '', name: '', platform: process.platform, arch: process.arch, dshVersion: '', pluginVersion: '' },
}


async function listProfiles(profilesRoot: string, activeProfile: string): Promise<string[]> {
  const names = new Set<string>([activeProfile])
  try {
    const { readdir, stat } = await import('node:fs/promises')
    const entries = await readdir(profilesRoot, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      try {
        const info = await stat(join(profilesRoot, entry.name))
        if (!info.isDirectory()) continue
      } catch {
        continue
      }
      names.add(entry.name)
    }
  } catch {
    // A home without a profiles directory is legal: only the active profile exists.
  }
  return [...names].sort()
}


export { apply as start, name as pluginName, createEngine, APP_DIR_NAME }
