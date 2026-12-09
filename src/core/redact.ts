


const SECRET_KEY_PATTERNS: readonly RegExp[] = [
  /(^|[-_.])(api[-_]?key|apikey)($|[-_.])/i,
  /(^|[-_.])(secret|secret[-_]?key)($|[-_.])/i,
  /(^|[-_.])(token|access[-_]?token|refresh[-_]?token|bearer)($|[-_.])/i,
  /(^|[-_.])(password|passwd|pwd)($|[-_.])/i,
  /(^|[-_.])(private[-_]?key|signing[-_]?key|encryption[-_]?key)($|[-_.])/i,
  /(^|[-_.])(authorization|auth[-_]?header|credentials?)($|[-_.])/i,
  /(^|[-_.])(client[-_]?secret|session[-_]?secret|cookie)($|[-_.])/i,
  /^sk-[A-Za-z0-9]/, // a value that is literally a provider key
]


const SAFE_KEY_PATTERNS: readonly RegExp[] = [
  /(^|[-_.])(apiKeyEnv|tokenEnvVar|keyEnv|envVar|headerNames?|envNames?|ref|keyRef|secretRef)($|[-_.])/i,
  /(^|[-_.])(maxTokens|tokens|tokenLimit|contextTokens|tokenizer)($|[-_.])/i,
  /(^|[-_.])(tokenCount|usage)($|[-_.])/i,
]


export function isSecretKey(key: string): boolean {
  if (SAFE_KEY_PATTERNS.some(pattern => pattern.test(key))) return false
  return SECRET_KEY_PATTERNS.some(pattern => pattern.test(key))
}


export function splitSecrets(
  value: unknown,
  prefix = '',
  redacted: string[] = [],
): { clean: unknown; redacted: string[] } {
  if (Array.isArray(value)) {
    const clean = value.map((item, index) => splitSecrets(item, `${prefix}[${index}]`, redacted).clean)
    return { clean, redacted }
  }
  if (value === null || typeof value !== 'object') return { clean: value, redacted }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return { clean: null, redacted }
  const clean: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (isSecretKey(key) && isNonEmptyScalar(item)) {
      redacted.push(path)
      continue
    }
    const child = splitSecrets(item, path, redacted)
    clean[key] = child.clean
  }
  return { clean, redacted }
}


function isNonEmptyScalar(value: unknown): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (typeof value === 'number' || typeof value === 'boolean') return true
  
  return true
}


export function redactText(text: string): string {
  let out = text
  
  out = out.replace(/\b(sk|rk|pk)-[A-Za-z0-9_\-]{8,}/g, '$1-***')
  out = out.replace(/\bgh[pousr]_[A-Za-z0-9]{16,}/g, 'gh*_***')
  out = out.replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, 'xox*-***')
  out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^@/\s]+)@/gi, '$1$2:***@')
  out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^/\s@]*)@/gi, (match, prefix: string, userinfo: string) => {
    return /^(?:https?|git\+https?)/i.test(prefix) && !userinfo.includes(':') ? `${prefix}***@` : match
  })
  
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi, '$1***')
  
  out = out.replace(
    /\b(password|passwd|pwd|token|secret|api[_-]?key|access[_-]?key|secret[_-]?access[_-]?key)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;)]+)/gi,
    (_match, key: string, separator: string, value: string) => {
      if (value.startsWith('"') || value.startsWith("'")) return `${key}${separator}"***"`
      if (value === '***' || value.includes('***')) return `${key}${separator}${value}`
      return `${key}${separator}***`
    },
  )
  return out
}


export function redactDetails(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value)
  if (Array.isArray(value)) return value.map(item => redactDetails(item))
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSecretKey(key) ? '***' : redactDetails(item)
    }
    return out
  }
  return value
}


export function sanitizeUrl(value: string): string {
  const trimmed = value.trim()
  if (trimmed === '') return ''
  try {
    const url = new URL(trimmed)
    const http = /^(?:https?|git\+https?):$/.test(url.protocol)
    if (url.password !== '') url.password = '***'
    if (http && url.username !== '') url.username = '***'
    return url.toString()
  } catch {
    return redactText(trimmed)
  }
}


export function hashRefs(refs: readonly { ref: string; source: string }[]): string {
  return refs
    .map(item => `${item.ref}:${item.source}`)
    .sort()
    .join('\u0000')
}






export interface MaskedSecret {
  key: string
  line: number
}


export interface MaskResult {
  text: string
  masked: MaskedSecret[]
}


export const MASK_PLACEHOLDER = '***'


const YAML_SECRET_LINE = /^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*:\s*)(.+)$/


export function maskYamlSecrets(text: string): MaskResult {
  const masked: MaskedSecret[] = []
  const lines = text.split('\n')
  const out = lines.map((line, index) => {
    const match = YAML_SECRET_LINE.exec(line)
    if (match === null) return line
    const indent = match[1] ?? ''
    const key = match[2] ?? ''
    const separator = match[3] ?? ': '
    const rawValue = (match[4] ?? '').trim()
    if (rawValue === '' || rawValue === MASK_PLACEHOLDER) return line
    if (rawValue === '|' || rawValue === '>' || rawValue.startsWith('|') || rawValue.startsWith('>')) return line
    if (rawValue.startsWith('!!js ')) return line
    
    if (/^\$\{?[A-Z_][A-Z0-9_]*\}?$/.test(rawValue)) return line
    if (!isSecretKey(key)) return line
    masked.push({ key, line: index + 1 })
    return `${indent}${key}${separator}"${MASK_PLACEHOLDER}"`
  })
  return { text: out.join('\n'), masked }
}


export function isMaskedValue(value: string): boolean {
  const trimmed = value.trim()
  return trimmed === MASK_PLACEHOLDER || trimmed === `"${MASK_PLACEHOLDER}"` || trimmed === `'${MASK_PLACEHOLDER}'`
}
