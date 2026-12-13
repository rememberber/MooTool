import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const { outputFiles, metafile } = await build({
  absWorkingDir: root,
  entryPoints: { 'mootool-mcp': 'ai/mcp/index.ts', 'mootool-installer': 'ai/installer.ts' },
  outdir: 'src-tauri/native',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  alias: { 'jsonc-parser': 'jsonc-parser/lib/esm/main.js' },
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  banner: { js: "if (Number(process.versions.node.split('.')[0]) < 20) { process.stderr.write('AI_NODE_UNAVAILABLE'); process.exit(1) }" },
  loader: { '.md': 'text' },
  minify: true,
  write: false,
  metafile: true
})
for (const file of outputFiles) {
  const previous = await readFile(file.path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!previous?.equals(file.contents)) await writeFile(file.path, file.contents)
}
for (const input of Object.keys(metafile.inputs)) {
  if (!input.startsWith('node_modules/')) console.log('cargo:rerun-if-changed=../' + input.split('?')[0])
}
