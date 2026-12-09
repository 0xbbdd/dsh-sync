

import { createHash, createHmac } from 'node:crypto'


export const AWS_SIGNATURE_ALGORITHM = 'AWS4-HMAC-SHA256'


export const AWS_UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD'


export interface AwsCredentials {
  accessKeyId: string
  secretAccessKey: string
  
  sessionToken?: string
}


export interface AwsSignInput {
  
  method: string
  
  url: string
  
  headers?: Record<string, string>
  
  body?: string | Uint8Array | null
  
  region: string
  
  service: string
  credentials: AwsCredentials
  
  date?: Date
  
  includePayloadHashHeader?: boolean
  
  payloadHash?: string
}


export interface AwsSignedRequest {
  
  headers: Record<string, string>
  authorization: string
  
  amzDate: string
  payloadHash: string
  signedHeaders: string
  canonicalRequest: string
  stringToSign: string
  signature: string
}


export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}


export function hmacSha256(key: string | Uint8Array, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest()
}


export function uriEncode(value: string, encodeSlash = true): string {
  const bytes = Buffer.from(value, 'utf8')
  let out = ''
  for (const byte of bytes) {
    const char = String.fromCharCode(byte)
    const unreserved =
      (byte >= 0x30 && byte <= 0x39) || 
      (byte >= 0x41 && byte <= 0x5a) || 
      (byte >= 0x61 && byte <= 0x7a) || 
      char === '-' ||
      char === '.' ||
      char === '_' ||
      char === '~' ||
      (char === '/' && !encodeSlash)
    out += unreserved ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return out
}


export function amzDateString(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}


export function amzScopeDate(date: Date): string {
  return date.toISOString().slice(0, 10).replace(/-/g, '')
}


export function canonicalUri(pathname: string): string {
  const raw = pathname === '' ? '/' : pathname
  const encoded = raw
    .split('/')
    .map(segment => {
      let decoded = segment
      try {
        decoded = decodeURIComponent(segment)
      } catch {
        // A malformed escape stays literal; encoding it is the safe behaviour.
      }
      return uriEncode(decoded, true)
    })
    .join('/')
  return encoded.startsWith('/') ? encoded : `/${encoded}`
}


export function canonicalQueryString(search: string): string {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const pairs: Array<[string, string]> = []
  for (const [name, value] of params) pairs.push([uriEncode(name), uriEncode(value)])
  pairs.sort((left, right) => {
    if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1
    if (left[1] === right[1]) return 0
    return left[1] < right[1] ? -1 : 1
  })
  return pairs.map(([name, value]) => `${name}=${value}`).join('&')
}


function canonicalHeaderValue(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}


export function signAwsV4(input: AwsSignInput): AwsSignedRequest {
  const method = input.method.toUpperCase()
  const url = new URL(input.url)
  const date = input.date ?? new Date()
  const amzDate = amzDateString(date)
  const scopeDate = amzScopeDate(date)
  const payloadHash =
    input.payloadHash ??
    (input.body === undefined || input.body === null
      ? sha256Hex('')
      : sha256Hex(typeof input.body === 'string' ? input.body : input.body))

  
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(input.headers ?? {})) {
    const key = name.toLowerCase()
    if (key === 'authorization' || key === 'host' || key === 'x-amz-date') continue
    if (value === '') continue
    headers[key] = value
  }
  headers.host = url.host
  headers['x-amz-date'] = amzDate
  if (input.includePayloadHashHeader !== false) headers['x-amz-content-sha256'] = payloadHash
  const sessionToken = input.credentials.sessionToken
  if (sessionToken !== undefined && sessionToken !== '') headers['x-amz-security-token'] = sessionToken

  const sortedNames = Object.keys(headers).sort()
  const canonicalHeaders = sortedNames.map(name => `${name}:${canonicalHeaderValue(headers[name] ?? '')}\n`).join('')
  const signedHeaders = sortedNames.join(';')

  const canonicalRequest = [
    method,
    canonicalUri(url.pathname),
    canonicalQueryString(url.search),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')

  const credentialScope = `${scopeDate}/${input.region}/${input.service}/aws4_request`
  const stringToSign = [
    AWS_SIGNATURE_ALGORITHM,
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n')

  const dateKey = hmacSha256(`AWS4${input.credentials.secretAccessKey}`, scopeDate)
  const regionKey = hmacSha256(dateKey, input.region)
  const serviceKey = hmacSha256(regionKey, input.service)
  const signingKey = hmacSha256(serviceKey, 'aws4_request')
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex')

  const authorization =
    `${AWS_SIGNATURE_ALGORITHM} Credential=${input.credentials.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`

  return {
    headers: { ...headers, authorization },
    authorization,
    amzDate,
    payloadHash,
    signedHeaders,
    canonicalRequest,
    stringToSign,
    signature,
  }
}
