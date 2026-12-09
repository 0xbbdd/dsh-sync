

import type {
  AutoSyncConfig,
  BackendKind,
  GitAuthMode,
  SectionId,
  SectionScopes,
  SyncConfig,
  SyncConfigView,
} from '../../src/types.js'


export interface GitFormFields {
  repoUrl: string
  branch: string
  authMode: GitAuthMode
  tokenEnvVar: string
  username: string
}


export interface WebdavFormFields {
  url: string
  username: string
  
  password: string
  
  token: string
}


export interface S3FormFields {
  endpoint: string
  region: string
  bucket: string
  prefix: string
  accessKeyId: string
  
  secretAccessKey: string
  
  sessionToken: string
  forcePathStyle: boolean
}


export interface ConfigForm {
  backendKind: BackendKind
  git: GitFormFields
  webdav: WebdavFormFields
  s3: S3FormFields
  profiles: string[]
  scopes: SectionScopes
  passphraseEnvVar: string
  deviceName: string
  autoSync: AutoSyncConfig
  
  excluded: Record<SectionId, string[]>
}


const SECRET_DEFAULTS = {
  password: '',
  token: '',
  secretAccessKey: '',
  sessionToken: '',
} as const


export const MAX_INTERVAL_MINUTES = 10_080


export const MAX_DELAY_MS = 600_000


export function createConfigForm(view: SyncConfigView): ConfigForm {
  return {
    backendKind: view.backendKind,
    git: {
      repoUrl: view.git.repoUrl,
      branch: view.git.branch,
      authMode: view.git.authMode,
      tokenEnvVar: view.git.tokenEnvVar,
      username: view.git.username,
    },
    webdav: {
      url: view.webdav.url,
      username: view.webdav.username,
      ...SECRET_DEFAULTS,
    },
    s3: {
      endpoint: view.s3.endpoint,
      region: view.s3.region,
      bucket: view.s3.bucket,
      prefix: view.s3.prefix,
      accessKeyId: view.s3.accessKeyId,
      ...SECRET_DEFAULTS,
      forcePathStyle: view.s3.forcePathStyle,
    },
    
    
    profiles: [view.activeProfile],
    scopes: { ...view.scopes },
    passphraseEnvVar: view.passphraseEnvVar,
    deviceName: view.deviceName,
    autoSync: { ...view.autoSync },
    excluded: cloneExcluded(view.excluded),
  }
}


function cloneExcluded(excluded: Record<SectionId, string[]>): Record<SectionId, string[]> {
  const copy = {} as Record<SectionId, string[]>
  for (const key of Object.keys(excluded) as SectionId[]) copy[key] = [...(excluded[key] ?? [])]
  return copy
}


export function setBackendKind(form: ConfigForm, kind: BackendKind): ConfigForm {
  return { ...form, backendKind: kind }
}


export function patchGit(form: ConfigForm, patch: Partial<GitFormFields>): ConfigForm {
  return { ...form, git: { ...form.git, ...patch } }
}


export function patchWebdav(form: ConfigForm, patch: Partial<WebdavFormFields>): ConfigForm {
  return { ...form, webdav: { ...form.webdav, ...patch } }
}


export function patchS3(form: ConfigForm, patch: Partial<S3FormFields>): ConfigForm {
  return { ...form, s3: { ...form.s3, ...patch } }
}


export function patchAutoSync(form: ConfigForm, patch: Partial<AutoSyncConfig>): ConfigForm {
  return { ...form, autoSync: { ...form.autoSync, ...patch } }
}


export function setScope(form: ConfigForm, key: keyof SectionScopes, value: boolean): ConfigForm {
  return { ...form, scopes: { ...form.scopes, [key]: value } }
}


export function setDeviceName(form: ConfigForm, deviceName: string): ConfigForm {
  return { ...form, deviceName }
}


export function setPassphraseEnvVar(form: ConfigForm, passphraseEnvVar: string): ConfigForm {
  return { ...form, passphraseEnvVar }
}



export function passphraseEnvVarIssue(value: string): 'empty' | 'invalid' | null {
  const trimmed = value.trim()
  if (trimmed === '') return 'empty'
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed) ? null : 'invalid'
}

export function hasTypedSecret(form: ConfigForm): boolean {
  return (
    form.webdav.password !== '' ||
    form.webdav.token !== '' ||
    form.s3.secretAccessKey !== '' ||
    form.s3.sessionToken !== ''
  )
}


function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}


export function sanitizeAutoSync(autoSync: AutoSyncConfig): AutoSyncConfig {
  return {
    enabled: autoSync.enabled,
    mode: autoSync.mode,
    intervalMinutes: clampInteger(autoSync.intervalMinutes, 0, MAX_INTERVAL_MINUTES),
    startupDelayMs: clampInteger(autoSync.startupDelayMs, 0, MAX_DELAY_MS),
    onStartup: autoSync.onStartup,
    onPluginChange: autoSync.onPluginChange,
    debounceMs: clampInteger(autoSync.debounceMs, 0, MAX_DELAY_MS),
  }
}


export function msToSeconds(ms: number): number {
  if (!Number.isFinite(ms)) return 0
  return Math.max(0, Math.round(ms / 1000))
}


export function secondsToMs(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0
  return Math.max(0, Math.round(seconds * 1000))
}


export function buildSyncConfig(form: ConfigForm, base: SyncConfig): SyncConfig {
  const branch = form.git.branch.trim()
  const deviceName = form.deviceName.trim()
  return {
    backendKind: form.backendKind,
    git: {
      kind: 'git',
      repoUrl: form.git.repoUrl.trim(),
      branch: branch === '' ? base.git.branch : branch,
      authMode: form.git.authMode,
      tokenEnvVar: form.git.tokenEnvVar.trim(),
      username: form.git.username.trim(),
    },
    webdav: {
      kind: 'webdav',
      url: form.webdav.url.trim(),
      username: form.webdav.username.trim(),
      
      password: form.webdav.password,
      token: form.webdav.token,
    },
    s3: {
      kind: 's3',
      endpoint: form.s3.endpoint.trim(),
      region: form.s3.region.trim(),
      bucket: form.s3.bucket.trim(),
      prefix: form.s3.prefix.trim(),
      accessKeyId: form.s3.accessKeyId.trim(),
      secretAccessKey: form.s3.secretAccessKey,
      sessionToken: form.s3.sessionToken,
      forcePathStyle: form.s3.forcePathStyle,
    },
    profiles: [...new Set(form.profiles)],
    scopes: { ...form.scopes },
    passphraseEnvVar: form.passphraseEnvVar.trim(),
    excluded: cloneExcluded(form.excluded),
    autoSync: sanitizeAutoSync(form.autoSync),
    deviceName: deviceName === '' ? base.deviceName : deviceName,
  }
}
