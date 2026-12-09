

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { JsonValue } from '../types.js'
import { stableStringify } from './json.js'


export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}


export function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}


export function sha256Json(value: JsonValue): string {
  return sha256Text(stableStringify(value))
}


export function randomToken(bytes = 8): string {
  return randomBytes(bytes).toString('hex')
}


export function randomId(): string {
  return randomUUID()
}
