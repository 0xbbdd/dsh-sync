

import { format as prettierFormat } from 'prettier'
import { SyncError, errorMessage } from './errors.js'
import { sha256Text } from './hash.js'
import { redactText } from './redact.js'
import type { ConfigFileKind, ConfigFileRecord } from '../types.js'


function parserFor(kind: ConfigFileKind): 'json-stringify' | 'yaml' {
  return kind === 'profile-package' ? 'json-stringify' : 'yaml'
}


export async function formatConfigContent(kind: ConfigFileKind, content: string): Promise<string> {
  try {
    const formatted = await prettierFormat(content, {
      parser: parserFor(kind),
      endOfLine: 'lf',
    })
    return formatted.endsWith('\n') ? formatted : `${formatted}\n`
  } catch (error) {
    const cause = redactText(errorMessage(error))
    throw new SyncError(
      'invalid-config',
      `配置文件格式化失败，已阻止上传 / configuration formatting failed; upload blocked: ${cause}`,
      { kind, cause },
    )
  }
}


export async function formatConfigFileRecord(file: ConfigFileRecord): Promise<ConfigFileRecord> {
  const content = await formatConfigContent(file.kind, file.content)
  if (content === file.content) return file
  return {
    ...file,
    content,
    size: Buffer.byteLength(content, 'utf8'),
    sha256: sha256Text(content),
  }
}


export async function formatConfigFileRecords(
  files: readonly ConfigFileRecord[],
): Promise<{ files: ConfigFileRecord[]; changed: boolean }> {
  const formatted = await Promise.all(files.map(file => formatConfigFileRecord(file)))
  return {
    files: formatted,
    changed: formatted.some((file, index) => file.content !== files[index]?.content),
  }
}
