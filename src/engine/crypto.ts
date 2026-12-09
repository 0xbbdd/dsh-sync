

import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCallback } from 'node:crypto'
import { promisify } from 'node:util'
import {
  DERIVED_KEY_BYTES,
  GCM_IV_BYTES,
  SCRYPT_PARAMS,
  SECRETS_ENVELOPE_VERSION,
} from '../constants.js'
import { SyncError } from '../core/errors.js'
import type { SecretsEnvelope, SecretsPayload } from '../types.js'

const scrypt = promisify(scryptCallback) as (
  password: string | Buffer,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>


async function deriveKey(
  passphrase: string,
  salt: Buffer,
  params: { N: number; r: number; p: number } = SCRYPT_PARAMS,
): Promise<Buffer> {
  const key = await scrypt(passphrase, salt, DERIVED_KEY_BYTES, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 128 * params.N * params.r * 2,
  })
  return Buffer.from(key)
}


export async function encryptSecrets(
  payload: SecretsPayload,
  options: { passphrase: string; deviceId: string; now?: () => Date },
): Promise<SecretsEnvelope> {
  const passphrase = options.passphrase
  if (passphrase.trim() === '') {
    throw new SyncError('passphrase-required', '同步密钥需要设置口令 / a passphrase is required to sync secrets')
  }
  const salt = randomBytes(16)
  const iv = randomBytes(GCM_IV_BYTES)
  const key = await deriveKey(passphrase, salt)
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8')
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  
  key.fill(0)
  return {
    v: SECRETS_ENVELOPE_VERSION,
    kdf: {
      name: 'scrypt',
      N: SCRYPT_PARAMS.N,
      r: SCRYPT_PARAMS.r,
      p: SCRYPT_PARAMS.p,
      salt: salt.toString('base64'),
    },
    cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: tag.toString('base64') },
    data: ciphertext.toString('base64'),
    createdAt: (options.now?.() ?? new Date()).toISOString(),
    deviceId: options.deviceId,
    refCount: payload.refs.length,
  }
}


export async function decryptSecrets(
  envelope: SecretsEnvelope,
  options: { passphrase: string },
): Promise<SecretsPayload> {
  if (options.passphrase.trim() === '') {
    throw new SyncError('passphrase-required', '读取密钥需要口令 / a passphrase is required to read secrets')
  }
  validateEnvelope(envelope)
  const salt = Buffer.from(envelope.kdf.salt, 'base64')
  const iv = Buffer.from(envelope.cipher.iv, 'base64')
  const tag = Buffer.from(envelope.cipher.tag, 'base64')
  const data = Buffer.from(envelope.data, 'base64')
  const key = await deriveKey(options.passphrase, salt, envelope.kdf)
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const plaintext = Buffer.concat([decipher.update(data), decipher.final()])
    const parsed = JSON.parse(plaintext.toString('utf8')) as unknown
    return normalizePayload(parsed)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('unable to authenticate') || message.includes('Unsupported state')) {
      throw new SyncError('passphrase-invalid', '口令不正确或密钥文件已损坏 / wrong passphrase or corrupted secret document')
    }
    throw new SyncError('passphrase-invalid', `无法解密密钥文件 / cannot decrypt the secret document: ${message}`)
  } finally {
    key.fill(0)
  }
}


function validateEnvelope(envelope: SecretsEnvelope): void {
  if (envelope === null || typeof envelope !== 'object') {
    throw new SyncError('invalid-config', '密钥文件格式无效 / invalid secret document')
  }
  if (envelope.v !== SECRETS_ENVELOPE_VERSION) {
    throw new SyncError('unsupported', `不支持的密钥文件版本 / unsupported secret document version: ${String(envelope.v)}`)
  }
  if (
    envelope.kdf?.name !== 'scrypt' ||
    typeof envelope.kdf.salt !== 'string' ||
    envelope.cipher?.name !== 'aes-256-gcm' ||
    typeof envelope.cipher.iv !== 'string' ||
    typeof envelope.cipher.tag !== 'string' ||
    typeof envelope.data !== 'string'
  ) {
    throw new SyncError('invalid-config', '密钥文件缺少必要字段 / secret document is missing required fields')
  }
  const { N, r, p } = envelope.kdf
  const bounded = (value: unknown, max: number): boolean =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
  if (!bounded(N, 2 ** 20) || N < 2 ** 12 || (N & (N - 1)) !== 0 || !bounded(r, 32) || !bounded(p, 16)) {
    throw new SyncError('invalid-config', '密钥文件的 KDF 参数超出范围 / secret document has out-of-range KDF parameters')
  }
  const salt = Buffer.from(envelope.kdf.salt, 'base64')
  const iv = Buffer.from(envelope.cipher.iv, 'base64')
  const tag = Buffer.from(envelope.cipher.tag, 'base64')
  if (salt.byteLength < 8 || iv.byteLength !== GCM_IV_BYTES || tag.byteLength !== 16) {
    throw new SyncError('invalid-config', '密钥文件的加密参数长度无效 / secret document has invalid cipher parameter lengths')
  }
}


function normalizePayload(value: unknown): SecretsPayload {
  const record = (value ?? {}) as Partial<SecretsPayload>
  const refs = Array.isArray(record.refs)
    ? record.refs.filter(
        (item): item is SecretsPayload['refs'][number] =>
          item !== null && typeof item === 'object' && typeof (item as { ref?: unknown }).ref === 'string',
      )
    : []
  const values: Record<string, string> = {}
  if (record.values !== null && typeof record.values === 'object') {
    for (const [key, item] of Object.entries(record.values as Record<string, unknown>)) {
      if (typeof item === 'string') values[key] = item
    }
  }
  const records = Array.isArray(record.records)
    ? record.records.filter(
        (item): item is SecretsPayload['records'][number] =>
          item !== null &&
          typeof item === 'object' &&
          typeof (item as { key?: unknown }).key === 'string' &&
          ((item as { kind?: unknown }).kind === 'api-key' || (item as { kind?: unknown }).kind === 'grant'),
      )
    : []
  return { refs, values, records }
}


export function describeEnvelope(envelope: SecretsEnvelope | null): {
  stored: boolean
  createdAt?: string
  refCount?: number
  deviceId?: string
} {
  if (envelope === null) return { stored: false }
  return {
    stored: true,
    createdAt: envelope.createdAt,
    refCount: envelope.refCount,
    deviceId: envelope.deviceId,
  }
}
