
import { build } from 'esbuild'
import ts from 'typescript'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'


const EXTERNALS = ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client']

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const outfile = join(root, 'lib', 'client.js')

const result = await build({
  entryPoints: [join(root, 'client/src/index.tsx')],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  
  
  charset: 'utf8',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
  logLevel: 'warning',
})

const bundled = stripComments(result.outputFiles[0]?.text)
if (bundled === undefined) throw new Error('client bundle produced no output')


const required = new Set()
for (const match of bundled.matchAll(/require\("([^"]+)"\)/g)) {
  if (match[1] !== undefined) required.add(match[1])
}
const unexpected = [...required].filter(target => !EXTERNALS.includes(target))
if (unexpected.length > 0) {
  throw new Error(`client bundle requires non-external modules: ${unexpected.join(', ')}`)
}

const wrapped = `window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
${indent(bundled, 4)}
    var value = module.exports && module.exports.default !== undefined ? module.exports.default : module.exports;
    return value;
  },
});
`

await mkdir(dirname(outfile), { recursive: true })
await writeFile(outfile, wrapped, 'utf8')
console.log(
  `[build-client] wrote ${outfile} (${wrapped.length} bytes; externals: ${[...required].sort().join(', ') || 'none'})`,
)


function indent(text, n) {
  const pad = ' '.repeat(n)
  return text
    .split('\n')
    .map(line => (line.length === 0 ? line : pad + line))
    .join('\n')
}


function stripComments(source) {
  if (source === undefined) return source
  const file = ts.createSourceFile('client.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const ranges = new Map()
  const add = list => { if (list) for (const range of list) ranges.set(`${range.pos}:${range.end}`, range) }
  add(ts.getLeadingCommentRanges(source, 0))
  const visit = node => {
    add(ts.getLeadingCommentRanges(source, node.pos))
    add(ts.getTrailingCommentRanges(source, node.end))
    ts.forEachChild(node, visit)
  }
  visit(file)
  add(ts.getTrailingCommentRanges(source, source.length))
  let next = source
  for (const range of [...ranges.values()].sort((a, b) => b.pos - a.pos)) next = next.slice(0, range.pos) + next.slice(range.end)
  return next
}
