

import { join } from 'node:path'
import { SECTION_IDS } from '../types.js'
import type {
  ActionOutcome,
  AnyRemoteSection,
  AutoSyncConfig,
  ConfigFileRecord,
  ConnectionTestResult,
  DeviceInfo,
  DeviceSnapshotDocument,
  HistoryEntry,
  JsonValue,
  LocalState,
  LogEntry,
  OperationResult,
  PlanAction,
  ProfileSnapshot,
  RemoteItem,
  SectionId,
  SectionStatus,
  SecretsEnvelope,
  SecretsPayload,
  StatusView,
  SyncBackend,
  SyncConfig,
  SyncConfigView,
  SyncLogger,
  SyncPlan,
  SyncBaseline,
  BaselineEntry,
} from '../types.js'
import { SCHEMA_VERSION } from '../types.js'
import { PACKAGE_NAME, TITLE_EN, TITLE_ZH } from '../constants.js'
import { SyncError, errorMessage } from '../core/errors.js'
import { sha256Json } from '../core/hash.js'
import { sanitizeJson } from '../core/json.js'
import { createMutex } from '../core/mutex.js'
import { formatConfigFileRecords } from '../core/config-format.js'
import { displayPath } from '../core/paths.js'
import { readTextFile, removeFile, writePrivateFile } from '../core/fs.js'
import { createApplier, type Applier } from './apply.js'
import { decryptSecrets, encryptSecrets } from './crypto.js'
import {
  buildPlan,
  comparisonValue,
  hashOf,
  localItemsFor,
  remoteItemsFor,
  asConfigFile,
  toJson,
  type SecretsSyncState,
} from './sections.js'
import {
  createRepository,
  parseContents,
  type Repository,
  type StoreChange,
  type StoreContents,
} from './repository.js'
import {
  createSnapshot,
  encodeSnapshot,
  parseSnapshot,
  pruneSnapshotPaths,
  snapshotPath,
  type SnapshotItem,
} from './snapshots.js'
import { readSecrets } from '../collect/secrets.js'
import { formatDshConfigFiles } from '../collect/dsh-config.js'
import type { CollectorServices, SnapshotCollector } from '../types.js'
import type { ConfigStore, StateStore, StorePaths } from '../state/store.js'


export interface SyncEngineDeps {
  logger: SyncLogger
  configStore: ConfigStore
  stateStore: StateStore
  paths: StorePaths
  dshHome: string
  profilesRoot: string
  activeProfile: string
  availableProfiles: readonly string[]
  pluginVersion: string
  dshVersion: string
  device: DeviceInfo
  env: NodeJS.ProcessEnv
  collector: SnapshotCollector
  services: CollectorServices
  
  createBackend: (config: SyncConfig) => SyncBackend
  
  onConfigChanged?: (config: SyncConfig) => void
  now?: () => Date
}


export interface PlanOptions {
  profile?: string | undefined
  refresh?: boolean | undefined
  signal?: AbortSignal | undefined
}


export interface MutateOptions extends PlanOptions {
  confirmDestructive?: boolean | undefined
  resolutions?: import('../types.js').ConflictResolution[] | undefined
  itemIds?: string[] | undefined
  message?: string | undefined
}


interface Prepared {
  config: SyncConfig
  state: LocalState
  repository: Repository
  contents: StoreContents
  profile: string
  remote: Map<SectionId, AnyRemoteSection>
  baseline: Record<string, Record<string, BaselineEntry>>
  snapshot: ProfileSnapshot
  secretsEnvelope: SecretsEnvelope | null
  secretsState: SecretsSyncState | null
  secretsWarning: string | null
}


export interface SyncEngine {
  status(options?: PlanOptions): Promise<StatusView>
  saveConfig(input: unknown): Promise<SyncConfigView>
  configView(): Promise<SyncConfigView>
  testConnection(options?: { config?: SyncConfig | undefined; signal?: AbortSignal | undefined }): Promise<ConnectionTestResult>
  inventory(profile?: string): Promise<InventoryView>
  diff(options: MutateOptions & { direction?: 'push' | 'pull' | 'two-way' }): Promise<{ plan: SyncPlan; revision: string | null }>
  backup(options: MutateOptions): Promise<OperationResult>
  previewRestore(options: PlanOptions): Promise<{ plan: SyncPlan; revision: string | null; source: 'head' | 'snapshot' }>
  restore(options: MutateOptions): Promise<OperationResult>
  previewSync(options?: PlanOptions): Promise<{ plan: SyncPlan; revision: string | null }>
  sync(options: MutateOptions): Promise<OperationResult>
  history(options?: { limit?: number | undefined; signal?: AbortSignal | undefined }): Promise<{ entries: HistoryEntry[] }>
  listSnapshots(options?: PlanOptions): Promise<SnapshotSummary[]>
  rollback(options: MutateOptions & { revision: string }): Promise<OperationResult>
  setAutoSync(patch: Partial<AutoSyncConfig>): Promise<SyncConfigView>
  logs(options?: { limit?: number | undefined }): Promise<{ entries: LogEntry[] }>
  secretsStatus(options?: PlanOptions): Promise<SecretsStatusView>
  unlockSecrets(options: { passphrase?: string | undefined; signal?: AbortSignal | undefined }): Promise<{ ok: boolean; refCount: number; createdAt: string }>
  
  setPassphrase(passphrase: string): Promise<{ stored: boolean; source: 'file' }>
  
  clearPassphrase(): Promise<{ stored: boolean }>
  inspectPlugin(spec: string): Promise<PluginInspectView>
  invalidate(): void
  
  busy(): boolean
  
  config(): Promise<SyncConfig>
}


export interface InventoryView {
  profile: string
  plugins: Array<{
    id: string
    name: string
    version: string | null
    origin: string
    enabled: boolean
    restorable: boolean
    installSpec: string | null
    builtIn: boolean
    syncable: boolean
  }>
  providers: Array<{ id: string; displayName?: string; api?: string; baseURL?: string; models: number }>
  mcp: Array<{
    id: string
    serverName: string
    transport: string
    installMethod: string
    packageName?: string
    packageVersion?: string
    command?: string
    url?: string
    headerNames: string[]
    envNames: string[]
    enabled: boolean
  }>
  secrets: { refs: number; records: number; encrypted: boolean }
  dsh: { files: number; entries: number; bundles: number }
  
  pluginConfigs: number
  
  hiddenOfficialPlugins: number
  
  defaultModel: { provider?: string; model?: string } | null
  
  warnings: string[]
}


export interface SnapshotSummary {
  path: string
  createdAt: string
  deviceName: string
  deviceId: string
  operation: string
  itemCount: number
}


export interface SecretsStatusView {
  stored: boolean
  createdAt?: string
  refCount?: number
  passphraseAvailable: boolean
  
  passphraseSource?: 'env' | 'file' | 'explicit' | null
  localRefs: string[]
  localRecords: string[]
}


export interface PluginInspectView {
  accepted: boolean
  kind?: string
  name?: string
  version?: string
  reason?: string
}


const CACHE_TTL_MS = 5_000


export function createEngine(deps: SyncEngineDeps): SyncEngine {
  const logger = deps.logger
  const now = deps.now ?? (() => new Date())
  const mutex = createMutex()

  let snapshotCache: { snapshot: ProfileSnapshot; at: number } | null = null
  let storeCache: { contents: StoreContents; at: number } | null = null
  let secretsCache: { key: string; digest: SecretsPayloadDigest } | null = null
  let runningOperation: string | null = null

  const collect = async (config: SyncConfig, force = false): Promise<ProfileSnapshot> => {
    if (!force && snapshotCache !== null && now().getTime() - snapshotCache.at < CACHE_TTL_MS) {
      return snapshotCache.snapshot
    }
    const snapshot = await deps.collector.collect(
      {
        dshHome: deps.dshHome,
        profilesRoot: deps.profilesRoot,
        profile: deps.activeProfile,
        services: deps.services,
        logger,
        pluginVersion: deps.pluginVersion,
        dshVersion: deps.dshVersion,
      },
      config.scopes,
    )
    snapshotCache = { snapshot, at: now().getTime() }
    return snapshot
  }

  const readStore = async (config: SyncConfig, force = false): Promise<{ contents: StoreContents; repository: Repository }> => {
    const repository = createRepository({
      backend: deps.createBackend(config),
      logger,
      generator: { name: PACKAGE_NAME, version: deps.pluginVersion },
      now,
    })
    if (!force && storeCache !== null && now().getTime() - storeCache.at < CACHE_TTL_MS) {
      return { contents: storeCache.contents, repository }
    }
    const contents = await repository.read()
    storeCache = { contents, at: now().getTime() }
    return { contents, repository }
  }

  const assertProfile = (requested: string | undefined): string => {
    const profile = (requested ?? deps.activeProfile).trim()
    if (profile === '') return deps.activeProfile
    if (profile !== deps.activeProfile) {
      throw new SyncError(
        'unsupported',
        `只能同步当前运行中的 profile（${deps.activeProfile}）/ only the active profile can be synchronized`,
      )
    }
    return profile
  }

  
  const passphraseFilePath = (): string => join(deps.paths.dataDir, 'passphrase')

  
  const resolvePassphrase = async (
    config: SyncConfig,
    explicit?: string,
  ): Promise<{ value: string; source: 'explicit' | 'env' | 'file' | null }> => {
    if (typeof explicit === 'string' && explicit !== '') return { value: explicit, source: 'explicit' }
    const name = config.passphraseEnvVar.trim()
    const fromEnv = name === '' ? '' : (deps.env[name] ?? '').trim()
    if (fromEnv !== '') return { value: fromEnv, source: 'env' }
    const fromFile = ((await readTextFile(passphraseFilePath())) ?? '').trim()
    if (fromFile !== '') return { value: fromFile, source: 'file' }
    return { value: '', source: null }
  }

  
  const readLocalSecrets = async (
    config: SyncConfig,
    candidateRefs: readonly string[] = [],
  ): Promise<SecretsPayload | null> => {
    try {
      const result = await readSecrets({
        dshHome: deps.dshHome,
        credentialsPath: join(deps.dshHome, '.credentials.yaml'),
        credentials: deps.services.credentials,
        candidateRefs,
        logger,
        env: deps.env,
      })
      for (const warning of result.warnings) logger.warn(`密钥读取提示 / secret read note: ${warning}`)
      return result.payload
    } catch (error) {
      logger.warn(`读取本地密钥失败 / cannot read local secrets: ${errorMessage(error)}`)
      return null
    }
  }

  
  const readRemoteSecretsDigest = async (
    envelope: SecretsEnvelope,
    passphrase: string,
  ): Promise<SecretsPayloadDigest> => {
    const envelopeHash = sha256Json(toJson(envelope))
    const cacheKey = `${envelopeHash}\u0000${passphrase}`
    if (secretsCache?.key === cacheKey) return secretsCache.digest
    const remotePayload = await decryptSecrets(envelope, { passphrase })
    const digest = digestSecretsPayload(remotePayload)
    secretsCache = { key: cacheKey, digest }
    return digest
  }


  const prepareSecrets = async (
    config: SyncConfig,
    remote: Map<SectionId, AnyRemoteSection>,
    baseline: Record<string, Record<string, BaselineEntry>>,
    snapshot: ProfileSnapshot,
    direction: 'push' | 'pull' | 'two-way',
  ): Promise<{ envelope: SecretsEnvelope | null; state: SecretsSyncState | null; warning: string | null }> => {
    if (!config.scopes.secrets) return { envelope: null, state: null, warning: null }
    const passphrase = (await resolvePassphrase(config)).value
    if (passphrase === '') {
      return {
        envelope: null,
        state: null,
        warning: `密钥同步已启用，但既没有环境变量 ${config.passphraseEnvVar || '(未设置)'}，也没有本机口令文件 / secrets sync is on but no passphrase is available from the environment variable or the local passphrase file`,
      }
    }
    const payload = await readLocalSecrets(
      config,
      snapshot.providers.map(provider => provider.apiKeyEnv ?? '').filter(name => name !== ''),
    )
    if (payload === null) {
      return { envelope: null, state: null, warning: '本机密钥无法读取 / local secrets are unreadable' }
    }
    const localDigest = digestSecretsPayload(payload)
    const hasLocal = localDigest.summary.refCount > 0 || localDigest.summary.recordCount > 0
    const remoteEntry = remote.get('secrets')?.items['secrets'] as unknown as
      | RemoteItem<SecretsEnvelope>
      | undefined
    const remotePresent = remoteEntry !== undefined && remoteEntry.deleted !== true
    const baseHash = baseline.secrets?.secrets?.hash

    let remoteDigest: SecretsPayloadDigest | null = null
    if (remotePresent) {
      try {
        remoteDigest = await readRemoteSecretsDigest(remoteEntry.value, passphrase)
      } catch (error) {
        return {
          envelope: null,
          state: {
            hasLocal,
            localHash: hasLocal ? localDigest.hash : null,
            localSummary: hasLocal ? localDigest.summary : null,
            remoteHash: null,
            remoteSummary: null,
            remoteDecryptFailed: true,
            localEnvelope: null,
          },
          warning: `无法用当前口令解开远程密钥包，本次不同步密钥 / cannot decrypt the remote secret envelope with this passphrase; secrets are skipped: ${errorMessage(error)}`,
        }
      }
    }

    const sameAsRemote = hasLocal && remoteDigest !== null && localDigest.hash === remoteDigest.hash
    const onlyRemoteChanged =
      baseHash !== undefined &&
      hasLocal &&
      remoteDigest !== null &&
      localDigest.hash === baseHash &&
      remoteDigest.hash !== baseHash

    let envelope: SecretsEnvelope | null = null
    if (sameAsRemote && remotePresent) {
      envelope = remoteEntry.value
    } else if (direction !== 'pull' && hasLocal && !onlyRemoteChanged) {
      envelope = await encryptSecrets(payload, { passphrase, deviceId: deps.device.id, now })
    }

    const changedKeys =
      hasLocal && remoteDigest !== null && !sameAsRemote
        ? diffSecretKeys(localDigest, remoteDigest)
        : []

    return {
      envelope,
      state: {
        hasLocal,
        localHash: hasLocal ? localDigest.hash : null,
        localSummary: hasLocal ? localDigest.summary : null,
        remoteHash: remoteDigest?.hash ?? null,
        remoteSummary: remoteDigest?.summary ?? null,
        changedKeys,
        localEnvelope: envelope,
      },
      warning: null,
    }
  }

  const formatLocalConfigFiles = async (config: SyncConfig, signal?: AbortSignal): Promise<void> => {
    if (!config.scopes.dshConfig) return
    const formatted = await formatDshConfigFiles({
      dshHome: deps.dshHome,
      profilesRoot: deps.profilesRoot,
      profile: deps.activeProfile,
      signal,
    })
    if (formatted.changed.length > 0) {
      logger.info('上传前已格式化 DSH 配置文件 / formatted DSH configuration files before upload', {
        files: formatted.changed,
      })
    }
  }


  const prepare = async (
    options: PlanOptions,
    direction: 'push' | 'pull' | 'two-way' = 'two-way',
    formatForUpload = false,
  ): Promise<Prepared> => {
    const config = await deps.configStore.read()
    const state = await deps.stateStore.read()
    const profile = assertProfile(options.profile)
    const { contents, repository } = await readStore(config, options.refresh === true)
    const remote = contents.profiles.get(profile) ?? new Map<SectionId, AnyRemoteSection>()
    const baseline = state.baselines[profile]?.sections ?? {}
    if (formatForUpload) await formatLocalConfigFiles(config, options.signal)
    const snapshot = await collect(config, options.refresh === true || formatForUpload)
    const secrets = await prepareSecrets(config, remote, baseline, snapshot, direction)
    return {
      config,
      state,
      repository,
      contents,
      profile,
      remote,
      baseline,
      snapshot,
      secretsEnvelope: secrets.envelope,
      secretsState: secrets.state,
      secretsWarning: secrets.warning,
    }
  }

  const formatPushActionForUpload = async (action: PlanAction): Promise<PlanAction> => {
    if (action.kind !== 'push-dsh-config' || action.value === null || typeof action.value !== 'object' || Array.isArray(action.value)) {
      return action
    }
    const value = action.value as { [key: string]: JsonValue }
    if (!Array.isArray(value['files'])) return action
    const files = value['files'] as unknown as ConfigFileRecord[]
    const formatted = await formatConfigFileRecords(files)
    if (!formatted.changed) return action
    return { ...action, value: { ...value, files: formatted.files as unknown as JsonValue } }
  }


  const planFor = async (
    prepared: Prepared,
    direction: 'push' | 'pull' | 'two-way',
    resolutions: MutateOptions['resolutions'],
    formatForUpload = false,
  ): Promise<SyncPlan> => {
    const plan = buildPlan({
      direction,
      profile: prepared.profile,
      snapshot: prepared.snapshot,
      remote: prepared.remote,
      baseline: prepared.baseline,
      enabled: {
        'dsh-config': prepared.config.scopes.dshConfig,
        providers: prepared.config.scopes.providers,
        plugins: prepared.config.scopes.plugins,
        'plugin-configs': prepared.config.scopes.pluginConfigs,
        secrets: prepared.config.scopes.secrets,
        mcp: prepared.config.scopes.mcp,
      },
      excluded: prepared.config.excluded,
      resolutions: resolutions ?? [],
      secretsEnvelope: prepared.secretsEnvelope,
      secretsState: prepared.secretsState,
      now,
    })
    if (prepared.secretsWarning !== null) plan.warnings.push(prepared.secretsWarning)
    
    
    
    for (const warning of prepared.snapshot.dsh.warnings) {
      if (!plan.warnings.includes(warning)) plan.warnings.push(warning)
    }
    if (formatForUpload && direction !== 'pull') {
      plan.actions = await Promise.all(plan.actions.map(formatPushActionForUpload))
    }
    return plan
  }

  const applierFor = (config: SyncConfig, passphrase: string): Applier =>
    createApplier({
      dshHome: deps.dshHome,
      profile: deps.activeProfile,
      profileDir: join(deps.dshHome, 'profiles', deps.activeProfile),
      logger,
      pluginManager: deps.services.pluginManager as never,
      configEditor: deps.services.configEditor as never,
      credentials: deps.services.credentials as never,
      passphrase,
      env: deps.env,
      setRestartRequired: reason => {
        restartReasons.add(reason)
      },
    })

  
  const restartReasons = new Set<string>()

  
  const execute = async (prepared: Prepared, plan: SyncPlan, options: MutateOptions): Promise<OperationResult> => {
    const startedAt = now().toISOString()
    restartReasons.clear()
    const destructive = plan.actions.filter(action => action.destructive)
    if (destructive.length > 0 && options.confirmDestructive !== true) {
      throw new SyncError(
        'confirmation-required',
        '计划包含删除操作，需要显式确认 / the plan contains destructive actions; confirm explicitly',
        { plan },
      )
    }
    if (plan.conflicts.length > 0) {
      throw new SyncError('conflict-present', '存在需要用户决定的冲突 / unresolved conflicts need a decision', { plan })
    }

    const passphrase = (await resolvePassphrase(prepared.config)).value
    const applier = applierFor(prepared.config, passphrase)
    const outcomes: ActionOutcome[] = []

    const selected = new Set(options.itemIds ?? [])
    const shouldRun = (action: PlanAction): boolean =>
      selected.size === 0 || selected.has(action.id) || selected.has(`${action.section}:${action.id}`)

    
    for (const action of plan.actions) {
      if (!isLocalAction(action.kind)) continue
      if (!shouldRun(action)) {
        outcomes.push({ action, ok: true, skipped: true, detail: '未选择 / not selected' })
        continue
      }
      const base = prepared.baseline[action.section]?.[action.id]?.value
      const applyOptions = {
        ...(base === undefined ? {} : { base }),
        ...(action.preferRemote === true ? { preferRemote: true } : {}),
      }
      const outcome = await applier.apply(action, applyOptions)
      outcomes.push(outcome)
    }

    const appliedNonDshLocal = outcomes.some(
      outcome => outcome.ok && outcome.skipped !== true && outcome.action.section !== 'dsh-config',
    )
    const rawPushActions = plan.actions.filter(action => isPushAction(action.kind) && shouldRun(action))
    let pushActions = rawPushActions
    let pushSnapshot = prepared.snapshot
    if (appliedNonDshLocal && rawPushActions.some(action => action.kind === 'push-dsh-config')) {
      await formatLocalConfigFiles(prepared.config, options.signal)
      const postLocalSnapshot = await collect(prepared.config, true)
      pushSnapshot = postLocalSnapshot
      const freshLocalDsh = localItemsFor(postLocalSnapshot, 'dsh-config')
      const beforeLocalDsh = localItemsFor(prepared.snapshot, 'dsh-config')
      pushActions = rawPushActions.map(action => {
        if (action.kind !== 'push-dsh-config') return action
        const afterItem = freshLocalDsh.get(action.id)
        const beforeItem = beforeLocalDsh.get(action.id)
        if (afterItem === undefined || beforeItem?.hash === afterItem.hash) return action
        return { ...action, value: afterItem.value }
      })
    }
    const removals = plan.actions.filter(action => action.kind === 'remove-remote-item' && shouldRun(action))
    let revision: string | null = prepared.contents.revision
    let pushed = false
    let writeResult: { changed: boolean; revision: string | null } = { changed: false, revision }

    if ((pushActions.length > 0 || removals.length > 0) && plan.direction !== 'pull') {
      const writeActions = [...pushActions, ...removals]
      const writeTimestamp = now().toISOString()
      const sections = buildPushSections({
        prepared,
        actions: writeActions,
        timestamp: writeTimestamp,
        device: deps.device,
      })
      const snapshotDocument = createSnapshot({
        profile: prepared.profile,
        deviceId: deps.device.id,
        deviceName: deps.device.name,
        operation: plan.direction === 'push' ? 'backup' : 'sync',
        sections: snapshotSections(sections),
        createdAt: writeTimestamp,
      })
      const snapshotRelative = snapshotPath(prepared.profile, deps.device.id, snapshotDocument.createdAt)
      const extraFiles = new Map<string, Uint8Array>([[snapshotRelative, encodeSnapshot(snapshotDocument)]])
      const extraDeletions = pruneSnapshotPaths(
        [...prepared.contents.files.keys(), snapshotRelative],
        prepared.profile,
        deps.device.id,
      )
      const deviceDocument = buildDeviceDocument(deps.device, pushSnapshot, prepared.profile, writeTimestamp)
      const change: StoreChange = {
        profile: prepared.profile,
        sections,
        device: deviceDocument,
        extraFiles,
        extraDeletions,
        message: options.message ?? defaultMessage(plan),
        trailers: {
          operation: plan.direction === 'push' ? 'backup' : 'sync',
          deviceId: deps.device.id,
          deviceName: deps.device.name,
          profile: prepared.profile,
          result: 'ok',
          itemCount: String(writeActions.length),
        },
        signal: options.signal,
        rebuild: async fresh => {
          const merged: Partial<Record<SectionId, AnyRemoteSection>> = {}
          for (const section of Object.keys(sections) as SectionId[]) {
            const sectionActions = writeActions.filter(action => action.section === section)
            const freshSection = fresh.profiles.get(prepared.profile)?.get(section)
            const next = rebuildSection({
              profile: prepared.profile,
              section,
              previous: prepared.remote.get(section),
              fresh: freshSection,
              actions: sectionActions,
              timestamp: writeTimestamp,
              device: deps.device,
            })
            if (next === null) return null
            merged[section] = next
          }
          const rebuiltSnapshot = createSnapshot({
            profile: prepared.profile,
            deviceId: deps.device.id,
            deviceName: deps.device.name,
            operation: plan.direction === 'push' ? 'backup' : 'sync',
            sections: snapshotSections(merged),
            createdAt: writeTimestamp,
          })
          const rebuiltExtraFiles = new Map<string, Uint8Array>([
            [snapshotRelative, encodeSnapshot(rebuiltSnapshot)],
          ])
          const rebuiltExtraDeletions = pruneSnapshotPaths(
            [...fresh.files.keys(), snapshotRelative],
            prepared.profile,
            deps.device.id,
          )
          return {
            ...change,
            sections: merged,
            extraFiles: rebuiltExtraFiles,
            extraDeletions: rebuiltExtraDeletions,
          }
        },
      }
      writeResult = await prepared.repository.write(change)
      revision = writeResult.revision
      pushed = writeResult.changed
      for (const action of writeActions) {
        outcomes.push({
          action,
          ok: true,
          detail: writeResult.changed ? '已写入存储 / written to the store' : '存储已是最新 / store already up to date',
        })
      }
      storeCache = null
    } else {
      for (const action of [...pushActions, ...removals]) {
        outcomes.push({ action, ok: true, skipped: true, detail: '无存储变更 / no store change' })
      }
    }

    
    const refreshedSnapshot = await collect(prepared.config, true)
    const freshRemote = pushed ? await readFreshSections(prepared, revision) : prepared.remote
    const skippedKeys = new Set<string>()
    for (const outcome of outcomes) {
      if (!outcome.ok || outcome.skipped === true) {
        skippedKeys.add(`${outcome.action.section}\u0000${outcome.action.id}`)
      }
    }
    let secretsBaselineHash: string | null | undefined = undefined
    if (prepared.config.scopes.secrets && passphrase !== '' && !skippedKeys.has('secrets\u0000secrets')) {
      const refreshedSecrets = await readLocalSecrets(
        prepared.config,
        refreshedSnapshot.providers.map(provider => provider.apiKeyEnv ?? '').filter(name => name !== ''),
      )
      const remoteSecretEntry = freshRemote.get('secrets')?.items['secrets'] as unknown as
        | RemoteItem<SecretsEnvelope>
        | undefined
      const remoteSecretPresent = remoteSecretEntry !== undefined && remoteSecretEntry.deleted !== true
      if (refreshedSecrets !== null) {
        const localDigest = digestSecretsPayload(refreshedSecrets)
        const hasLocal = localDigest.summary.refCount > 0 || localDigest.summary.recordCount > 0
        if (!hasLocal && !remoteSecretPresent) {
          secretsBaselineHash = null
        } else if (hasLocal && remoteSecretPresent) {
          try {
            const remoteDigest = await readRemoteSecretsDigest(remoteSecretEntry.value, passphrase)
            if (localDigest.hash === remoteDigest.hash) secretsBaselineHash = localDigest.hash
          } catch {
            // Keep existing secrets baseline if remote envelope cannot be decrypted.
          }
        }
      }
    }
    const nextBaseline = buildBaseline({
      profile: prepared.profile,
      config: prepared.config,
      previous: prepared.baseline,
      snapshot: refreshedSnapshot,
      remote: freshRemote,
      revision,
      updatedAt: now().toISOString(),
      skippedKeys,
      secretsBaselineHash,
    })
    const state = await deps.stateStore.read()
    state.baselines[prepared.profile] = nextBaseline
    const failed = outcomes.filter(outcome => !outcome.ok)
    state.lastSyncAt = now().toISOString()
    state.lastRevision = revision
    state.lastError = failed.length > 0 ? failed[0]?.error ?? 'unknown error' : null
    state.autoSyncFailures = failed.length > 0 ? state.autoSyncFailures + 1 : 0
    state.lastOperation = {
      operation: plan.direction === 'push' ? 'backup' : plan.direction === 'pull' ? 'restore' : 'sync',
      at: state.lastSyncAt,
      ok: failed.length === 0,
      ...(failed.length === 0 ? {} : { error: failed[0]?.error ?? 'unknown error' }),
      revision,
      changedItems: outcomes.filter(outcome => outcome.ok && outcome.skipped !== true).length,
    }
    await deps.stateStore.write(state)

    return {
      ok: failed.length === 0,
      operation: plan.direction === 'push' ? 'backup' : plan.direction === 'pull' ? 'restore' : 'sync',
      startedAt,
      finishedAt: now().toISOString(),
      revision,
      pushed,
      noChanges: outcomes.every(outcome => outcome.skipped === true) && !pushed,
      actionOutcomes: outcomes,
      warnings: [...plan.warnings, ...restartReasonsToWarnings()],
      ...(failed.length === 0 ? {} : { error: failed[0]?.error ?? 'unknown error' }),
      ...(restartReasons.size === 0 ? {} : { restartRequired: true }),
    }
  }

  const restartReasonsToWarnings = (): string[] =>
    [...restartReasons].map(reason => `需要重启 DSH 生效 / restart DSH to apply: ${reason}`)

  
  const readFreshSections = async (
    prepared: Prepared,
    revision: string | null,
  ): Promise<Map<SectionId, AnyRemoteSection>> => {
    try {
      const contents = await prepared.repository.read()
      storeCache = { contents, at: now().getTime() }
      return contents.profiles.get(prepared.profile) ?? new Map<SectionId, AnyRemoteSection>()
    } catch (error) {
      logger.warn(`写入后无法重新读取存储 / cannot re-read the store after writing: ${errorMessage(error)}`)
      void revision
      return prepared.remote
    }
  }

  const runOperation = async <T>(name: string, task: () => Promise<T>): Promise<T> => {
    const release = mutex.tryAcquire(name)
    if (release === null) {
      throw new SyncError('busy', `正在执行 ${mutex.holder() ?? '其他操作'} / another operation is running`)
    }
    runningOperation = name
    try {
      return await task()
    } finally {
      runningOperation = null
      release()
    }
  }

  const buildConfigView = async (config: SyncConfig, state: LocalState): Promise<SyncConfigView> => {
    const passphrase = await resolvePassphrase(config)
    const token = config.git.tokenEnvVar === '' ? '' : (deps.env[config.git.tokenEnvVar] ?? '')
    return {
      ...config,
      passphraseAvailable: passphrase.value !== '',
      passphraseSource: passphrase.source,
      tokenAvailable: token.trim() !== '',
      device: state.device,
      activeProfile: deps.activeProfile,
      availableProfiles: [...deps.availableProfiles],
      dataDir: displayPath(deps.paths.dataDir),
    }
  }

  const configured = (config: SyncConfig): { ok: boolean; reason: string } => {
    if (config.backendKind === 'git') {
      if (config.git.repoUrl.trim() === '') return { ok: false, reason: 'Git 仓库地址为空 / the git repository URL is empty' }
      return { ok: true, reason: '' }
    }
    if (config.backendKind === 'webdav') {
      if (config.webdav.url.trim() === '') return { ok: false, reason: 'WebDAV 地址为空 / the WebDAV URL is empty' }
      return { ok: true, reason: '' }
    }
    if (config.s3.bucket.trim() === '') return { ok: false, reason: 'S3 bucket 为空 / the S3 bucket is empty' }
    if (config.s3.endpoint.trim() === '') return { ok: false, reason: 'S3 端点为空 / the S3 endpoint is empty' }
    return { ok: true, reason: '' }
  }

  const status = async (options: PlanOptions = {}): Promise<StatusView> => {
    const config = await deps.configStore.read()
    const state = await deps.stateStore.read()
    const configView = await buildConfigView(config, state)
    const readiness = configured(config)
    const base: StatusView = {
      state: readiness.ok ? 'unknown' : 'not-configured',
      config: configView,
      branch: config.backendKind === 'git' ? config.git.branch : '',
      lastSyncAt: state.lastSyncAt,
      lastRevision: state.lastRevision,
      lastOperation: state.lastOperation,
      localItemCount: 0,
      remoteItemCount: null,
      pendingUploads: 0,
      pendingDownloads: 0,
      conflictCount: 0,
      lastError: readiness.ok ? state.lastError : readiness.reason,
      warnings: [],
      autoSyncFailures: state.autoSyncFailures,
      busy: runningOperation !== null,
      connection: state.connection,
      sections: [],
    }
    if (!readiness.ok) return base

    try {
      const prepared = await prepare({ ...options, refresh: options.refresh === true }, 'two-way')
      const plan = await planFor(prepared, 'two-way', [])
      const sections = SECTION_IDS.map(section =>
        buildSectionStatus(section, prepared, plan),
      )
      const pendingUploads = plan.actions.filter(action => isPushAction(action.kind)).length
      const pendingDownloads = plan.actions.filter(action => isLocalAction(action.kind)).length
      const syncState: StatusView['state'] =
        plan.conflicts.length > 0
          ? 'conflict'
          : pendingUploads > 0 && pendingDownloads > 0
            ? 'diverged'
            : pendingUploads > 0
              ? 'ahead'
              : pendingDownloads > 0
                ? 'behind'
                : 'synced'
      return {
        ...base,
        state: syncState,
        localItemCount: plan.localItemCount,
        remoteItemCount: plan.remoteItemCount,
        pendingUploads,
        pendingDownloads,
        conflictCount: plan.conflicts.length,
        
        
        
        lastError: state.lastError,
        warnings: [...plan.warnings],
        sections,
      }
    } catch (error) {
      const syncError = error instanceof SyncError ? error : new SyncError('internal', errorMessage(error))
      return {
        ...base,
        state: syncError.code === 'not-configured' ? 'not-configured' : 'error',
        lastError: syncError.message,
        warnings: [],
        sections: SECTION_IDS.map(section => ({
          section,
          enabled: sectionEnabled(config, section),
          localCount: 0,
          remoteCount: null,
          changedCount: 0,
          conflictCount: 0,
          lastUpdatedAt: null,
          ...(section === 'secrets' && config.scopes.secrets && !configView.passphraseAvailable
            ? { blocked: '需要口令 / passphrase required' }
            : {}),
        })),
      }
    }
  }

  const buildSectionStatus = (section: SectionId, prepared: Prepared, plan: SyncPlan): SectionStatus => {
    const enabled = sectionEnabled(prepared.config, section)
    const localCount =
      section === 'secrets'
        ? prepared.secretsState?.hasLocal === true
          ? 1
          : 0
        : localItemsFor(prepared.snapshot, section).size
    const remoteItems = remoteItemsFor(prepared.remote.get(section), section)
    const diffs = plan.diffs.filter(diff => diff.section === section)
    const conflicts = plan.conflicts.filter(conflict => conflict.section === section)
    const remoteDocument = prepared.remote.get(section)
    return {
      section,
      enabled,
      localCount,
      remoteCount: [...remoteItems.values()].filter(item => !item.deleted).length,
      changedCount: diffs.length,
      conflictCount: conflicts.length,
      lastUpdatedAt: remoteDocument?.updatedAt ?? null,
      ...(!enabled
        ? { blocked: '已在范围外关闭 / disabled by scope' }
        : section === 'secrets' && prepared.secretsWarning !== null
          ? { blocked: prepared.secretsWarning }
          : {}),
    }
  }

  const saveConfig = async (input: unknown): Promise<SyncConfigView> => {
    const current = await deps.configStore.read()
    const merged = mergeRawConfig(current, input)
    const next = await deps.configStore.write(merged)
    const config = next === undefined ? await deps.configStore.read() : next
    const state = await deps.stateStore.read()
    state.device = { ...state.device, name: config.deviceName }
    await deps.stateStore.write(state)
    storeCache = null
    deps.onConfigChanged?.(config)
    logger.info('同步配置已保存 / configuration saved', {
      backend: config.backendKind,
      scopes: sanitizeJson(config.scopes),
    })
    return buildConfigView(config, state)
  }

  const configView = async (): Promise<SyncConfigView> => {
    const config = await deps.configStore.read()
    const state = await deps.stateStore.read()
    return buildConfigView(config, state)
  }

  const testConnection = async (options: { config?: SyncConfig; signal?: AbortSignal } = {}): Promise<ConnectionTestResult> => {
    const config = options.config ?? (await deps.configStore.read())
    const readiness = configured(config)
    const at = now().toISOString()
    if (!readiness.ok) {
      const result: ConnectionTestResult = { ok: false, at, kind: config.backendKind, revision: null, message: readiness.reason }
      await recordConnection(result)
      return result
    }
    try {
      const backend = deps.createBackend(config)
      const result = await backend.testConnection(options.signal)
      await recordConnection(result)
      return result
    } catch (error) {
      const syncError = error instanceof SyncError ? error : new SyncError('internal', errorMessage(error))
      const result: ConnectionTestResult = {
        ok: false,
        at,
        kind: config.backendKind,
        revision: null,
        message: syncError.message,
      }
      await recordConnection(result)
      return result
    }
  }

  const recordConnection = async (result: ConnectionTestResult): Promise<void> => {
    const state = await deps.stateStore.read()
    state.connection = result
    await deps.stateStore.write(state)
  }

  const inventory = async (profile?: string): Promise<InventoryView> => {
    const config = await deps.configStore.read()
    const active = assertProfile(profile)
    const snapshot = await collect(config, true)
    const secrets = await readLocalSecrets(config, snapshot.providers.map(provider => provider.apiKeyEnv ?? '').filter(name => name !== ''))
    
    
    
    
    const listed = snapshot.plugins.filter(plugin => !isOfficialPlugin(plugin))
    const hiddenOfficial = snapshot.plugins.length - listed.length
    return {
      profile: active,
      plugins: listed.map(plugin => ({
        id: plugin.id,
        name: plugin.name,
        version: plugin.version,
        origin: plugin.origin,
        enabled: plugin.enabled,
        restorable: plugin.restorable,
        installSpec: plugin.installSpec,
        builtIn: plugin.builtIn,
        syncable: plugin.syncable,
      })),
      providers: snapshot.providers.map(provider => ({
        id: provider.id,
        displayName: provider.displayName,
        api: provider.api,
        baseURL: provider.baseURL,
        models: provider.models.length,
      })),
      mcp: snapshot.mcp.map(server => ({
        id: server.id,
        serverName: server.serverName,
        transport: server.transport,
        installMethod: server.installMethod,
        packageName: server.packageName,
        packageVersion: server.packageVersion,
        command: server.command,
        url: server.url,
        headerNames: [...server.headerNames],
        envNames: [...server.envNames],
        enabled: server.enabled,
      })),
      secrets: {
        refs: secrets?.refs.length ?? 0,
        records: secrets?.records.length ?? 0,
        encrypted: config.scopes.secrets,
      },
      dsh: {
        files: snapshot.dsh.files.length,
        entries: snapshot.dsh.entries.length,
        bundles: snapshot.dsh.bundles.length,
      },
      pluginConfigs: snapshot.pluginConfigs.length,
      hiddenOfficialPlugins: hiddenOfficial,
      defaultModel: snapshot.defaultModel === null
        ? null
        : {
            ...(snapshot.defaultModel.provider === undefined ? {} : { provider: snapshot.defaultModel.provider }),
            ...(snapshot.defaultModel.model === undefined ? {} : { model: snapshot.defaultModel.model }),
          },
      warnings: [...snapshot.dsh.warnings],
    }
  }

  const diff = async (options: MutateOptions & { direction?: 'push' | 'pull' | 'two-way' }): Promise<{ plan: SyncPlan; revision: string | null }> => {
    const direction = options.direction ?? 'two-way'
    const prepared = await prepare(options, direction, direction !== 'pull')
    const plan = await planFor(prepared, direction, options.resolutions, direction !== 'pull')
    return { plan, revision: prepared.contents.revision }
  }

  const previewSync = async (options: PlanOptions = {}): Promise<{ plan: SyncPlan; revision: string | null }> =>
    diff({ ...options, direction: 'two-way' })

  const backup = async (options: MutateOptions): Promise<OperationResult> =>
    runOperation('backup', async () => {
      const prepared = await prepare(options, 'push', true)
      const plan = await planFor(prepared, 'push', options.resolutions, true)
      return execute(prepared, plan, options)
    })

  const previewRestore = async (options: PlanOptions = {}): Promise<{ plan: SyncPlan; revision: string | null; source: 'head' | 'snapshot' }> => {
    const prepared = await prepare(options, 'pull')
    const plan = await planFor(prepared, 'pull', [])
    return { plan, revision: prepared.contents.revision, source: 'head' }
  }

  const restore = async (options: MutateOptions): Promise<OperationResult> =>
    runOperation('restore', async () => {
      const prepared = await prepare(options, 'pull')
      const plan = await planFor(prepared, 'pull', options.resolutions)
      return execute(prepared, plan, options)
    })

  const sync = async (options: MutateOptions): Promise<OperationResult> =>
    runOperation('sync', async () => {
      const prepared = await prepare(options, 'two-way', true)
      const plan = await planFor(prepared, 'two-way', options.resolutions, true)
      return execute(prepared, plan, options)
    })

  const history = async (options: { limit?: number; signal?: AbortSignal } = {}): Promise<{ entries: HistoryEntry[] }> => {
    const config = await deps.configStore.read()
    if (!configured(config).ok) return { entries: [] }
    try {
      const backend = deps.createBackend(config)
      const entries = await backend.history({ limit: options.limit ?? 20, signal: options.signal })
      return { entries }
    } catch (error) {
      logger.warn(`读取历史失败 / cannot read history: ${errorMessage(error)}`)
      return { entries: [] }
    }
  }

  const listSnapshots = async (options: PlanOptions = {}): Promise<SnapshotSummary[]> => {
    const prepared = await prepare(options, 'pull')
    const prefix = `snapshots/${prepared.profile}/`
    const out: SnapshotSummary[] = []
    for (const [path, bytes] of prepared.contents.files) {
      if (!path.startsWith(prefix) || !path.endsWith('.json')) continue
      const document = parseSnapshot(bytes)
      if (document === null) continue
      out.push({
        path,
        createdAt: document.createdAt,
        deviceName: document.deviceName,
        deviceId: document.deviceId,
        operation: document.operation,
        itemCount: countSnapshotItems(document),
      })
    }
    return out.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  const rollback = async (options: MutateOptions & { revision: string }): Promise<OperationResult> =>
    runOperation('rollback', async () => {
      const startedAt = now().toISOString()
      const config = await deps.configStore.read()
      const state = await deps.stateStore.read()
      const profile = assertProfile(options.profile)
      const { contents } = await readStore(config, true)
      const bytes = contents.files.get(options.revision)
      if (bytes === undefined) {
        throw new SyncError(
          'not-found',
          `未找到快照 ${options.revision} / no such snapshot; history rollback needs a snapshot path`,
        )
      }
      const document = parseSnapshot(bytes)
      if (document === null) throw new SyncError('invalid-config', '快照文件无法解析 / the snapshot cannot be parsed')
      if (document.profile !== profile) {
        throw new SyncError('invalid-config', `快照属于 profile ${document.profile} / the snapshot belongs to another profile`)
      }
      
      const remote = new Map<SectionId, AnyRemoteSection>()
      for (const [section, items] of Object.entries(document.sections) as Array<[SectionId, Record<string, SnapshotItem>]>) {
        if (items === undefined) continue
        remote.set(section, {
          schemaVersion: SCHEMA_VERSION,
          profile,
          section,
          revision: 0,
          updatedAt: document.createdAt,
          items: Object.fromEntries(
            Object.entries(items).map(([id, item]) => [
              id,
              {
                value: item.value,
                ...(item.deleted === true ? { deleted: true } : {}),
                updatedAt: item.updatedAt,
                updatedBy: item.updatedBy,
              },
            ]),
          ),
        } as unknown as AnyRemoteSection)
      }
      const snapshot = await collect(config, true)
      const plan = buildPlan({
        direction: 'pull',
        profile,
        snapshot,
        remote,
        baseline: state.baselines[profile]?.sections ?? {},
        enabled: {
          'dsh-config': config.scopes.dshConfig,
          providers: config.scopes.providers,
          plugins: config.scopes.plugins,
          'plugin-configs': config.scopes.pluginConfigs,
          secrets: config.scopes.secrets,
          mcp: config.scopes.mcp,
        },
        excluded: config.excluded,
        resolutions: options.resolutions ?? [],
        secretsEnvelope: null,
        now,
      })
      const prepared: Prepared = {
        config,
        state,
        repository: createRepository({
          backend: deps.createBackend(config),
          logger,
          generator: { name: PACKAGE_NAME, version: deps.pluginVersion },
          now,
        }),
        contents,
        profile,
        remote,
        baseline: state.baselines[profile]?.sections ?? {},
        snapshot,
        secretsEnvelope: null,
        secretsState: null,
        secretsWarning: null,
      }
      const result = await execute(prepared, plan, { ...options, confirmDestructive: options.confirmDestructive })
      return { ...result, operation: 'rollback', startedAt }
    })

  const setAutoSync = async (patch: Partial<AutoSyncConfig>): Promise<SyncConfigView> => {
    const config = await deps.configStore.read()
    const next: SyncConfig = { ...config, autoSync: { ...config.autoSync, ...patch } }
    const written = await deps.configStore.write(next)
    const saved = written === undefined ? await deps.configStore.read() : next
    deps.onConfigChanged?.(saved)
    const state = await deps.stateStore.read()
    return buildConfigView(saved, state)
  }

  const logs = async (options: { limit?: number } = {}): Promise<{ entries: LogEntry[] }> => ({
    entries: logger.recent(Math.min(500, Math.max(1, options.limit ?? 100))),
  })

  const secretsStatus = async (options: PlanOptions = {}): Promise<SecretsStatusView> => {
    const config = await deps.configStore.read()
    const payload = await readLocalSecrets(config)
    const passphrase = await resolvePassphrase(config)
    const view: SecretsStatusView = {
      stored: false,
      passphraseAvailable: passphrase.value !== '',
      passphraseSource: passphrase.source,
      localRefs: payload?.refs.map(ref => ref.ref).sort() ?? [],
      localRecords: payload?.records.map(record => record.key).sort() ?? [],
    }
    if (!configured(config).ok) return view
    try {
      const prepared = await prepare(options, 'two-way', false)
      const entry = prepared.remote.get('secrets')?.items['secrets'] as RemoteItem<SecretsEnvelope> | undefined
      if (entry !== undefined && entry.deleted !== true) {
        view.stored = true
        view.createdAt = entry.value.createdAt
        view.refCount = entry.value.refCount
      }
    } catch (error) {
      logger.warn(`读取远程密钥状态失败 / cannot read remote secret status: ${errorMessage(error)}`)
    }
    return view
  }

  const unlockSecrets = async (options: { passphrase?: string; signal?: AbortSignal }): Promise<{ ok: boolean; refCount: number; createdAt: string }> => {
    const config = await deps.configStore.read()
    const passphrase = (await resolvePassphrase(config, options.passphrase)).value
    if (passphrase === '') throw new SyncError('passphrase-required', '需要口令 / a passphrase is required')
    const prepared = await prepare({ signal: options.signal }, 'pull')
    const entry = prepared.remote.get('secrets')?.items['secrets'] as RemoteItem<SecretsEnvelope> | undefined
    if (entry === undefined || entry.deleted === true) {
      throw new SyncError('not-found', '存储中没有密钥包 / no secret envelope in the store')
    }
    const payload = await decryptSecrets(entry.value, { passphrase })
    return { ok: true, refCount: payload.refs.length, createdAt: entry.value.createdAt }
  }

  
  const setPassphrase = async (passphrase: string): Promise<{ stored: boolean; source: 'file' }> => {
    const value = passphrase.trim()
    if (value === '') throw new SyncError('passphrase-required', '口令不能为空 / the passphrase cannot be empty')
    await writePrivateFile(passphraseFilePath(), `${value}\n`)
    logger.info('本机口令文件已更新 / local passphrase file updated', { length: value.length })
    return { stored: true, source: 'file' }
  }

  const clearPassphrase = async (): Promise<{ stored: boolean }> => {
    await removeFile(passphraseFilePath())
    logger.info('本机口令文件已删除 / local passphrase file removed')
    return { stored: false }
  }

  const inspectPlugin = async (spec: string): Promise<PluginInspectView> => {
    const manager = deps.services.pluginManager as { inspect?: (value: string) => Promise<unknown> } | undefined
    if (manager === undefined || typeof manager.inspect !== 'function') {
      throw new SyncError('unsupported', '当前环境没有插件管理服务 / no plugin manager service')
    }
    const result = (await manager.inspect(spec)) as
      | { status: 'accepted'; kind?: string; name?: string; version?: string }
      | { status: 'refused'; reason?: string; problem?: string }
    if (result.status === 'accepted') {
      return { accepted: true, kind: result.kind, name: result.name, version: result.version }
    }
    return { accepted: false, reason: result.reason ?? result.problem ?? 'refused' }
  }

  const invalidate = (): void => {
    snapshotCache = null
    storeCache = null
    secretsCache = null
  }

  return {
    status,
    saveConfig,
    configView,
    testConnection,
    inventory,
    diff,
    backup,
    previewRestore,
    restore,
    previewSync,
    sync,
    history,
    listSnapshots,
    rollback,
    setAutoSync,
    logs,
    secretsStatus,
    unlockSecrets,
    setPassphrase,
    clearPassphrase,
    inspectPlugin,
    invalidate,
    busy: () => runningOperation !== null,
    config: () => deps.configStore.read(),
  }
}


export function isOfficialPlugin(plugin: { builtIn?: boolean; origin?: string }): boolean {
  return plugin.builtIn === true || plugin.origin === 'official'
}


export function sectionEnabled(config: SyncConfig, section: SectionId): boolean {
  switch (section) {
    case 'dsh-config':
      return config.scopes.dshConfig
    case 'providers':
      return config.scopes.providers
    case 'plugins':
      return config.scopes.plugins
    case 'plugin-configs':
      return config.scopes.pluginConfigs
    case 'secrets':
      return config.scopes.secrets
    case 'mcp':
      return config.scopes.mcp
    default:
      return false
  }
}


export function isLocalAction(kind: PlanAction['kind']): boolean {
  return (
    kind === 'install-plugin' ||
    kind === 'upgrade-plugin' ||
    kind === 'downgrade-plugin' ||
    kind === 'enable-plugin' ||
    kind === 'disable-plugin' ||
    kind === 'remove-plugin' ||
    kind === 'remove-local-item' ||
    kind === 'write-plugin-config' ||
    kind === 'write-provider' ||
    kind === 'write-mcp' ||
    kind === 'write-dsh-config' ||
    kind === 'write-secret'
  )
}


export function isPushAction(kind: PlanAction['kind']): boolean {
  return (
    kind === 'push-plugin' ||
    kind === 'push-plugin-config' ||
    kind === 'push-provider' ||
    kind === 'push-dsh-config' ||
    kind === 'push-mcp' ||
    kind === 'push-secret'
  )
}


function buildPushSections(input: {
  prepared: Prepared
  actions: PlanAction[]
  timestamp: string
  device: DeviceInfo
}): Partial<Record<SectionId, AnyRemoteSection>> {
  const sections: Partial<Record<SectionId, AnyRemoteSection>> = {}
  const bySection = new Map<SectionId, PlanAction[]>()
  for (const action of input.actions) {
    const list = bySection.get(action.section) ?? []
    list.push(action)
    bySection.set(action.section, list)
  }
  for (const [section, actions] of bySection) {
    const existing = input.prepared.remote.get(section)
    const items: Record<string, RemoteItem<JsonValue>> = {}
    if (existing !== undefined) {
      for (const [id, item] of Object.entries(existing.items)) {
        items[id] = item as unknown as RemoteItem<JsonValue>
      }
    }
    for (const action of actions) {
      const tombstone = action.kind === 'remove-remote-item'
      const value = tombstone ? (items[action.id]?.value ?? null) : (action.value ?? null)
      items[action.id] = {
        value: value as JsonValue,
        ...(tombstone ? { deleted: true } : {}),
        updatedAt: input.timestamp,
        updatedBy: input.device.name,
      }
    }
    sections[section] = {
      schemaVersion: SCHEMA_VERSION,
      profile: input.prepared.profile,
      section,
      revision: existing?.revision ?? 0,
      updatedAt: input.timestamp,
      items,
    } as unknown as AnyRemoteSection
  }
  return sections
}


function snapshotSections(
  sections: Partial<Record<SectionId, AnyRemoteSection>>,
): Partial<Record<SectionId, Record<string, SnapshotItem>>> {
  const out: Partial<Record<SectionId, Record<string, SnapshotItem>>> = {}
  for (const [section, document] of Object.entries(sections) as Array<[SectionId, AnyRemoteSection]>) {
    const items: Record<string, SnapshotItem> = {}
    for (const [id, item] of Object.entries(document.items)) {
      items[id] = {
        value: item.value,
        ...(item.deleted === true ? { deleted: true } : {}),
        updatedAt: item.updatedAt,
        updatedBy: item.updatedBy,
      }
    }
    out[section] = items
  }
  return out
}


function sameRemoteItem(
  section: SectionId,
  left: RemoteItem<JsonValue> | undefined,
  right: RemoteItem<JsonValue> | undefined,
): boolean {
  if (left === undefined && right === undefined) return true
  if (left === undefined || right === undefined) return false
  const leftDeleted = left.deleted === true
  const rightDeleted = right.deleted === true
  if (leftDeleted !== rightDeleted) return false
  if (leftDeleted) return true
  return sha256Json(comparisonValue(section, left.value)) === sha256Json(comparisonValue(section, right.value))
}


export function rebuildSection(input: {
  profile: string
  section: SectionId
  previous: AnyRemoteSection | undefined
  fresh: AnyRemoteSection | undefined
  actions: readonly PlanAction[]
  timestamp: string
  device: DeviceInfo
}): AnyRemoteSection | null {
  const previousItems = (input.previous?.items ?? {}) as unknown as Record<string, RemoteItem<JsonValue>>
  const freshItems = (input.fresh?.items ?? {}) as unknown as Record<string, RemoteItem<JsonValue>>
  const items: Record<string, RemoteItem<JsonValue>> = { ...freshItems }

  for (const action of input.actions) {
    if (!sameRemoteItem(input.section, previousItems[action.id], freshItems[action.id])) {
      return null
    }
    const tombstone = action.kind === 'remove-remote-item'
    const value = tombstone ? (items[action.id]?.value ?? null) : (action.value ?? null)
    items[action.id] = {
      value: value as JsonValue,
      ...(tombstone ? { deleted: true } : {}),
      updatedAt: input.timestamp,
      updatedBy: input.device.name,
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    profile: input.profile,
    section: input.section,
    revision: input.fresh?.revision ?? 0,
    updatedAt: input.timestamp,
    items,
  } as unknown as AnyRemoteSection
}


function buildDeviceDocument(
  device: DeviceInfo,
  snapshot: ProfileSnapshot,
  profile: string,
  updatedAt: string,
): DeviceSnapshotDocument {
  return {
    schemaVersion: SCHEMA_VERSION,
    device,
    profiles: { [profile]: snapshot },
    updatedAt,
  }
}


export function buildBaseline(input: {
  profile: string
  config: SyncConfig
  previous: Record<string, Record<string, BaselineEntry>>
  snapshot: ProfileSnapshot
  remote: Map<SectionId, AnyRemoteSection>
  revision: string | null
  updatedAt: string
  skippedKeys?: ReadonlySet<string>
  secretsBaselineHash?: string | null | undefined
}): SyncBaseline {
  const sections: SyncBaseline['sections'] = {}
  for (const section of SECTION_IDS) {
    const prevEntries = input.previous[section] ?? {}
    if (section === 'secrets') {
      if (input.secretsBaselineHash === null) {
        continue
      }
      if (typeof input.secretsBaselineHash === 'string' && input.secretsBaselineHash !== '') {
        sections[section] = { secrets: { hash: input.secretsBaselineHash, value: null } }
        continue
      }
      if (Object.keys(prevEntries).length > 0) sections[section] = { ...prevEntries }
      continue
    }
    if (!sectionEnabled(input.config, section)) {
      if (Object.keys(prevEntries).length > 0) sections[section] = { ...prevEntries }
      continue
    }
    const excluded = new Set(input.config.excluded[section] ?? [])
    const local = localItemsFor(input.snapshot, section)
    const remoteItems = remoteItemsFor(input.remote.get(section), section)
    const ids = new Set<string>([...local.keys(), ...remoteItems.keys(), ...Object.keys(prevEntries)])
    const entries: Record<string, BaselineEntry> = {}
    for (const id of ids) {
      const prev = prevEntries[id]
      if (excluded.has(id) || input.skippedKeys?.has(`${section}\u0000${id}`) === true) {
        if (prev !== undefined) entries[id] = prev
        continue
      }
      const localItem = local.get(id)
      const remoteItem = remoteItems.get(id)
      const remoteAlive = remoteItem !== undefined && !remoteItem.deleted
      if (localItem !== undefined && remoteAlive && localItem.hash === remoteItem.hash) {
        entries[id] = { hash: localItem.hash, value: localItem.value }
        continue
      }
      if (localItem === undefined && !remoteAlive) {
        continue
      }
      if (prev !== undefined) {
        entries[id] = prev
      }
    }
    sections[section] = entries
  }
  return { profile: input.profile, revision: input.revision, updatedAt: input.updatedAt, sections }
}


function countSnapshotItems(document: { sections: Partial<Record<SectionId, Record<string, SnapshotItem>>> }): number {
  let count = 0
  for (const items of Object.values(document.sections)) {
    count += Object.keys(items ?? {}).length
  }
  return count
}


function defaultMessage(plan: SyncPlan): string {
  const pushes = plan.actions.filter(action => isPushAction(action.kind)).length
  const removals = plan.actions.filter(action => action.kind === 'remove-remote-item').length
  const verb = plan.direction === 'push' ? 'backup' : 'sync'
  return `${TITLE_EN}: ${verb} ${pushes} item(s)${removals === 0 ? '' : `, ${removals} removal(s)`} from ${plan.profile}`
}


function mergeRawConfig(current: SyncConfig, input: unknown): SyncConfig {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return current
  const raw = input as Partial<SyncConfig>
  const merged: SyncConfig = {
    ...current,
    backendKind: raw.backendKind === 'git' || raw.backendKind === 'webdav' || raw.backendKind === 's3' ? raw.backendKind : current.backendKind,
    git: { ...current.git, ...(raw.git ?? {}) },
    webdav: { ...current.webdav, ...(raw.webdav ?? {}) },
    s3: { ...current.s3, ...(raw.s3 ?? {}) },
    scopes: { ...current.scopes, ...(raw.scopes ?? {}) },
    autoSync: { ...current.autoSync, ...(raw.autoSync ?? {}) },
    excluded: { ...current.excluded, ...(raw.excluded ?? {}) },
    profiles: Array.isArray(raw.profiles) ? raw.profiles : current.profiles,
    passphraseEnvVar: typeof raw.passphraseEnvVar === 'string' ? raw.passphraseEnvVar : current.passphraseEnvVar,
    deviceName: typeof raw.deviceName === 'string' ? raw.deviceName : current.deviceName,
  }
  return merged
}


interface SecretsPayloadDigest {
  hash: string
  summary: { refCount: number; recordCount: number }
  refHashes: Record<string, string>
  recordHashes: Record<string, string>
}


function digestSecretsPayload(payload: SecretsPayload): SecretsPayloadDigest {
  const storedValues: Record<string, string> = {}
  const refHashes: Record<string, string> = {}
  for (const [name, value] of Object.entries(payload.values ?? {})) {
    if (typeof value !== 'string' || value === '') continue
    storedValues[name] = value
    refHashes[name] = sha256Json(value)
  }
  const records = [...(payload.records ?? [])].sort((left, right) =>
    left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
  )
  const recordHashes: Record<string, string> = {}
  for (const record of records) {
    recordHashes[record.key] = sha256Json(toJson(record))
  }
  return {
    hash: sha256Json(toJson({ values: storedValues, records })),
    summary: {
      refCount: Object.keys(storedValues).length,
      recordCount: records.length,
    },
    refHashes,
    recordHashes,
  }
}


function diffSecretKeys(left: SecretsPayloadDigest, right: SecretsPayloadDigest): string[] {
  const out: string[] = []
  for (const name of new Set([...Object.keys(left.refHashes), ...Object.keys(right.refHashes)])) {
    if (left.refHashes[name] !== right.refHashes[name]) out.push(`refs.${name}`)
  }
  for (const key of new Set([...Object.keys(left.recordHashes), ...Object.keys(right.recordHashes)])) {
    if (left.recordHashes[key] !== right.recordHashes[key]) out.push(`records.${key}`)
  }
  return out.sort().slice(0, 20)
}


export const ENGINE_TITLES = { zh: TITLE_ZH, en: TITLE_EN } as const


export { parseContents, hashOf, asConfigFile }
