

import { DEFAULT_BRANCH, DEFAULT_STORE_PATH } from '../constants.js'
import { SyncError } from '../core/errors.js'
import { redactText } from '../core/redact.js'
import type { BackendConfig, BackendKind, GitBackendConfig, SyncBackend, SyncLogger } from '../types.js'
import { createGitBackend, describeGitDestination, normalizeBranchName, normalizeRepoUrlInput } from './git.js'
import { createS3Backend, describeS3Destination, normalizeS3Config } from './s3.js'
import { createWebdavBackend, describeWebdavDestination, normalizeWebdavUrl } from './webdav.js'


export interface GitTokenCredentials {
  username: string
  token: string
}


export interface BackendOptions {
  
  workDir: string
  
  storePath: string
  
  logger: SyncLogger
  
  tokenProvider?: () => Promise<GitTokenCredentials | null>
  
  backupDir?: string
}


export interface BackendDescription {
  kind: BackendKind
  
  destination: string
  
  supportsHistory: boolean
}


function resolveStorePath(storePath: string | undefined): string {
  if (storePath === undefined) return DEFAULT_STORE_PATH
  const trimmed = storePath.trim()
  if (trimmed === '' || trimmed === '.') return ''
  return trimmed
}


function assertWorkDir(workDir: string | undefined): void {
  if (typeof workDir !== 'string' || workDir.trim() === '') {
    throw new SyncError('invalid-config', '缺少本地工作目录 / the local work directory is not configured')
  }
}


export function describeGitConfiguration(
  config: GitBackendConfig,
  storePath: string,
): BackendDescription {
  
  normalizeRepoUrlInput(config.repoUrl)
  if ((config.branch ?? '').trim() === '') {
    
    
    normalizeBranchName(DEFAULT_BRANCH)
  } else {
    normalizeBranchName(config.branch)
  }
  return {
    kind: 'git',
    destination: describeGitDestination(config, storePath),
    supportsHistory: true,
  }
}


export function describeBackend(config: BackendConfig, storePath?: string): BackendDescription {
  const resolvedStorePath = resolveStorePath(storePath)
  if (config === null || typeof config !== 'object') {
    throw new SyncError('not-configured', '尚未选择存储后端 / no storage backend is configured')
  }
  switch (config.kind) {
    case 'git':
      return describeGitConfiguration(config, resolvedStorePath)
    case 'webdav': {
      normalizeWebdavUrl(config.url)
      return {
        kind: 'webdav',
        destination: describeWebdavDestination(config, resolvedStorePath),
        supportsHistory: false,
      }
    }
    case 's3': {
      normalizeS3Config(config)
      return {
        kind: 's3',
        destination: describeS3Destination(config, resolvedStorePath),
        supportsHistory: false,
      }
    }
    default: {
      const unknown = (config as { kind?: unknown }).kind
      throw new SyncError(
        'unsupported-backend',
        `不支持的存储后端 / unsupported storage backend: ${redactText(String(unknown))}`,
      )
    }
  }
}


export function createBackend(config: BackendConfig, options: BackendOptions): SyncBackend {
  const logger = options.logger
  const storePath = resolveStorePath(options.storePath)
  if (logger === undefined || logger === null) {
    throw new SyncError('invalid-config', '缺少日志记录器 / the logger is not configured')
  }
  if (config === null || typeof config !== 'object') {
    throw new SyncError('not-configured', '尚未选择存储后端 / no storage backend is configured')
  }
  switch (config.kind) {
    case 'git': {
      assertWorkDir(options.workDir)
      describeGitConfiguration(config, storePath)
      return createGitBackend(config, { ...options, storePath })
    }
    case 'webdav': {
      describeBackend(config, storePath)
      return createWebdavBackend(config, { ...options, storePath })
    }
    case 's3': {
      describeBackend(config, storePath)
      return createS3Backend(config, { ...options, storePath })
    }
    default: {
      const unknown = (config as { kind?: unknown }).kind
      throw new SyncError(
        'unsupported-backend',
        `不支持的存储后端 / unsupported storage backend: ${redactText(String(unknown))}`,
      )
    }
  }
}

export { createGitBackend, createS3Backend, createWebdavBackend }
export { describeGitDestination, describeS3Destination, describeWebdavDestination }
export { formatCommitTrailers, parseCommitTrailers, parseHistoryLog } from './git.js'
export { computeWebdavRevision, parseMultistatus } from './webdav.js'
export { AWS_SIGNATURE_ALGORITHM, amzDateString, canonicalQueryString, canonicalUri, sha256Hex, signAwsV4, uriEncode } from './sigv4.js'
