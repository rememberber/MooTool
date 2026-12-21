import { readFile, readdir } from 'node:fs/promises'
import { productToolCatalog, toolCatalog } from '../src/app/toolCatalog.ts'

const root = new URL('../', import.meta.url)
const violations = []

async function mustExist(relativePath, label) {
  try {
    await readFile(new URL(relativePath, root))
  } catch {
    violations.push(`missing ${label}: ${relativePath}`)
  }
}

await mustExist('doc/electron-parity.md', 'parity catalog')
const baseline = await readFile(new URL('doc/feature-baseline.md', root), 'utf8')
await mustExist('doc/adr/012-ai-integration-scope.md', 'AI scope ADR')

const tsSettings = await readFile(new URL('src/platform/contracts/settings.ts', root), 'utf8')
const rsSettings = await readFile(new URL('src-tauri/src/contracts/settings.rs', root), 'utf8')
const tsSchema = tsSettings.match(/SETTINGS_SCHEMA_VERSION = (\d+)/)?.[1]
const rsSchema = rsSettings.match(/SETTINGS_SCHEMA_VERSION: u32 = (\d+)/)?.[1]
if (!tsSchema || !rsSchema || tsSchema !== rsSchema) {
  violations.push(`settings schema mismatch: TS=${tsSchema ?? '?'} Rust=${rsSchema ?? '?'}`)
}

if (!tsSettings.includes('favoriteToolIds')) violations.push('TS layout.favoriteToolIds missing')
if (!rsSettings.includes('favorite_tool_ids')) violations.push('Rust layout.favorite_tool_ids missing')
if (!tsSettings.includes('navigationStyle')) violations.push('TS layout.navigationStyle missing')
if (!rsSettings.includes('navigation_style')) violations.push('Rust layout.navigation_style missing')
if (!rsSettings.includes('compact_navigation')) violations.push('Rust layout.compact_navigation missing')
if (!rsSettings.includes('show_separators')) violations.push('Rust layout.show_separators missing')

const expected = Array.from(baseline.matchAll(/^\| \d+ \| [^|]+ \| `([a-z-]+)` \|/gm), match => match[1])
const ids = productToolCatalog.map(tool => tool.id)
if (new Set(ids).size !== 27 || ids.length !== 27 || expected.sort().join() !== ids.sort().join()) {
  violations.push('feature-baseline.md must list each of the 27 product tools exactly once')
}
const screenshots = new Set(await readdir(new URL('tests/e2e/__screenshots__/', root)))
for (const tool of productToolCatalog) {
  if (!tool.ready) violations.push('tool not ready for release: ' + tool.id)
  for (const variant of ['zh-light-wide', 'en-dark-compact', 'ja-light-compact']) {
    const name = [tool.id, variant].join('-') + '.png'
    if (!screenshots.has(name)) violations.push('missing visual baseline: ' + name)
  }
}
const labs = toolCatalog.filter(tool => tool.engineeringOnly).map(tool => tool.id).sort()
if (labs.join() !== 'editor-lab,webview-lab') violations.push('unexpected engineering lab catalog')

const parityDoc = await readFile(new URL('doc/electron-parity.md', root), 'utf8')
if (!parityDoc.includes('ADR-012')) violations.push('electron-parity.md must reference ADR-012 for AI boundary')

if (violations.length > 0) {
  console.error(`Electron parity gate failed:\n${violations.map((item) => `- ${item}`).join('\n')}`)
  process.exitCode = 1
} else {
  console.log('Electron parity gate passed: 27 ready tools, 81 visual baselines, schema v%s, layout fields, engineering labs.', tsSchema)
}
