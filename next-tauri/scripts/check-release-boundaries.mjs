import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const packageJson = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
const tauriConfig = JSON.parse(await readFile(new URL('src-tauri/tauri.conf.json', root), 'utf8'))
const macConfig = JSON.parse(await readFile(new URL('src-tauri/tauri.macos.conf.json', root), 'utf8'))
const windowsConfig = JSON.parse(await readFile(new URL('src-tauri/tauri.windows.conf.json', root), 'utf8'))
const cargoToml = await readFile(new URL('src-tauri/Cargo.toml', root), 'utf8')
const cargoLock = normalizeNewlines(await readFile(new URL('src-tauri/Cargo.lock', root), 'utf8'))
const workflow = normalizeNewlines(await readFile(new URL('../.github/workflows/next-tauri-release.yml', root), 'utf8'))
const candidatePolicy = normalizeNewlines(await readFile(new URL('scripts/release-candidate.py', root), 'utf8'))
const ciWorkflow = normalizeNewlines(await readFile(new URL('../.github/workflows/next-tauri-ci.yml', root), 'utf8'))
const promotionWorkflow = normalizeNewlines(await readFile(new URL('../.github/workflows/next-tauri-promote-update.yml', root), 'utf8'))
const productManifest = JSON.parse(await readFile(new URL('../update-manifest.json', root), 'utf8'))
const violations = []
const updaterManifestUrl = 'https://github.com/rememberber/MooTool/releases/download/next-tauri-updater/latest.json'

if (packageJson.version !== tauriConfig.version) violations.push('package.json and tauri.conf.json versions differ')
if (!new RegExp(`^version = "${escapeRegExp(packageJson.version)}"$`, 'm').test(cargoToml)) {
  violations.push('Cargo.toml package version differs from package.json')
}
const packages = cargoLock.split('[[package]]')
const cargoPackage = packages.find(entry => /^name = "mootool-next-tauri"$/m.test(entry))
if (cargoPackage?.match(/^version = "([^"]+)"/m)?.[1] !== packageJson.version) {
  violations.push('Cargo.lock package version differs from package.json')
}
// Check the lockfile so a macOS quick check also sees Windows-only dependencies.
if (packages.some(entry => /^name = "tauri-plugin-updater"$/m.test(entry) && /^\s*"zip(?: [^"]+)?",/m.test(entry))) {
  violations.push('The updater must accept direct Windows installers without the optional ZIP extractor')
}
if (tauriConfig.identifier !== 'com.rememberber.mootool.next.tauri') violations.push('independent Tauri bundle identifier changed')
if (tauriConfig.productName !== 'MooTool Next Tauri') violations.push('independent Tauri product name changed')
if (tauriConfig.bundle?.active !== true) violations.push('Tauri release bundling must stay enabled')
if (tauriConfig.bundle?.targets !== 'all') violations.push('Tauri release targets must remain platform-complete')
if (tauriConfig.bundle?.createUpdaterArtifacts !== true) violations.push('Tauri v2 updater artifacts must stay enabled')
if (!Array.isArray(tauriConfig.plugins?.updater?.endpoints) || tauriConfig.plugins.updater.endpoints.length !== 0) {
  violations.push('static updater endpoints must be resolved only through products.next-tauri')
}
const updaterPublicKey = tauriConfig.plugins?.updater?.pubkey
if (typeof updaterPublicKey !== 'string' || !Buffer.from(updaterPublicKey, 'base64').toString('utf8').includes('minisign public key')) {
  violations.push('Tauri updater public key is missing or invalid')
}
if (tauriConfig.plugins?.updater?.windows?.installMode !== 'passive') violations.push('Windows updater install mode must remain passive')
if (!workflow.includes('next-tauri-v*')) violations.push('release workflow must use the independent next-tauri-v* tag namespace')
if (!workflow.includes('--latest=false')) violations.push('release workflow must not claim the repository-wide Latest release')
if (!workflow.includes('TAURI_SIGNING_PRIVATE_KEY')) violations.push('release workflow must inject the updater signing key')
if (!workflow.includes('git show -s --format=%cI "${tag}^{commit}"')) {
  violations.push('release workflow must resolve annotated tags to a single commit date')
}
if (macConfig.bundle?.macOS?.signingIdentity !== '-' ||
    !workflow.includes('node scripts/verify-macos-dmg.mjs --app=') ||
    /secrets\.(?:APPLE_|WINDOWS_CERTIFICATE|WINDOWS_TIMESTAMP_URL)|Import-PfxCertificate|--no-sign/i.test(workflow)) {
  violations.push('release installers must use macOS ad-hoc signing without external certificate secrets and keep updater signing enabled')
}
for (const config of [tauriConfig, windowsConfig]) {
  if (config.bundle?.windows?.certificateThumbprint || config.bundle?.windows?.signCommand) {
    violations.push('Windows installers must not require Authenticode')
  }
}
if (!workflow.includes("macOS) bundles='app,dmg'") ||
    !workflow.includes("Windows) bundles='nsis'") ||
    !workflow.includes("Linux) bundles='appimage,deb'")) {
  violations.push('release workflow must build the supported platform-specific bundle set')
}
if (!candidatePolicy.includes('.app.tar.gz.sig') || !candidatePolicy.includes('.AppImage.sig') || !candidatePolicy.includes('.exe.sig') || !workflow.includes('stage-bundle') || !workflow.includes('verify-bundles')) {
  violations.push('release workflow must retain every primary updater signature')
}
if (!workflow.includes('Verify macOS updater, DMG, and first launch') ||
    !workflow.includes('Verify Windows updater, install, first launch, and uninstall') ||
    !workflow.includes('Verify Linux updater, AppImage, deb install, first launch, and uninstall')) {
  violations.push('release workflow must retain platform installer and first-launch smoke checks')
}
if (!workflow.includes('sudo apt-get install -y "$(realpath "${deb}")"') ||
    !workflow.includes("test \"${package_status}\" != 'install ok installed'")) {
  violations.push('release workflow must install, launch, and uninstall the Linux deb package')
}
if (!workflow.includes('node scripts/native-ocr-acceptance.mjs "--executable=$($executable.FullName)"') ||
    !workflow.includes('xvfb-run -a node scripts/native-ocr-acceptance.mjs --executable="${installed_executable}"')) {
  violations.push('release workflow must run native OCR against the installed NSIS and Debian executables')
}
if ((workflow.match(/scripts\/native-acceptance\.mjs --skip-build/g) ?? []).length !== 3 ||
    !workflow.includes('Upload native product verification report\n        if: failure()') ||
    !workflow.includes('Record successful native product verification')) {
  violations.push('release candidate must pass native product acceptance on all three desktop OS families')
}
if (/electron/i.test(workflow)) violations.push('Tauri release workflow must not invoke Electron build or release steps')
if (!promotionWorkflow.includes("types:\n      - published")) violations.push('updater promotion must wait for a published release')
if (!promotionWorkflow.includes('next-tauri-updater') || !promotionWorkflow.includes('update-registry')) {
  violations.push('promotion workflow must publish the isolated channel and root registry node')
}
if (!workflow.includes('--draft=false') || !workflow.includes('uses: ./.github/workflows/next-tauri-promote-update.yml')
    || !promotionWorkflow.includes('workflow_call:') || !promotionWorkflow.includes('workflow_dispatch:')) {
  violations.push('tag releases must publish automatically and support retrying promotion')
}
if (!candidatePolicy.includes('.deb.sig') || !workflow.includes('minisign -Vm') ||
    !promotionWorkflow.includes('--current current.json --assets promotion') ||
    promotionWorkflow.indexOf('update-registry') > promotionWorkflow.indexOf('gh release upload')) {
  violations.push('validate signed packages and prevent downgrade before publishing the channel')
}
if (!workflow.includes('latest.json.sig') || !workflow.includes('tauri signer sign ../release-assets/latest.json')
    || !promotionWorkflow.includes('minisign -Vm') || !promotionWorkflow.includes('cmp current.json verified-current/latest.json')
    || !promotionWorkflow.includes('tag-prepare-release-assets.mjs')) {
  violations.push('Tauri OTA must sign and verify per-tag update metadata and authenticated promotion')
}
if (!workflow.includes('Release candidate ready') || !workflow.includes('CANDIDATE_PLAN')
    || !workflow.includes("needs.prepare.outputs.candidate == 'false'")
    || !workflow.includes('Download exact candidate archives and verify GitHub digests')
    || !candidatePolicy.includes('Artifact archive size or SHA-256')
    || !candidatePolicy.includes('head_sha') || !candidatePolicy.includes('full_job_success')) {
  violations.push('promotable release candidates must be exact-commit, verified and independent from publication')
}
if (!workflow.includes('variant: macos') || !workflow.includes('variant: desktop')
    || !workflow.includes('Restore and verify prebuilt frontend') || !workflow.includes('beforeBuildCommand":null')
    || !candidatePolicy.includes('verify_frontend_variant')) {
  violations.push('shared frontend builds must preserve distinct platform OCR variants and verify the selected artifact')
}
if (!/promote:\s*\n\s*needs: \[prepare, publish\][\s\S]*?if: \$\{\{ always\(\) && !cancelled\(\) && needs\.prepare\.result == 'success' && needs\.publish\.result == 'success' && needs\.prepare\.outputs\.candidate == 'false' \}\}/.test(workflow)) {
  violations.push('successful publication must explicitly promote despite intentionally skipped ancestor jobs, never promote a candidate')
}
if (!workflow.includes('Intel Mac strict checks') || !workflow.includes("needs.intel-check.result == 'success'")
    || !workflow.includes("needs.intel-check.result == 'skipped'") || !candidatePolicy.includes('"Intel Mac strict checks"')) {
  violations.push('parallel Intel native tests must be required by both fresh publication and exact candidate policy')
}
if (!ciWorkflow.includes('Early Rust release lint') || !ciWorkflow.includes('--locked --all-targets -- -D warnings')
    || !workflow.includes("save-if: ${{ needs.prepare.outputs.candidate == 'true' }}")) {
  violations.push('strict Rust lint must run before tags and cache saving must stay off the fallback release critical path')
}
if (promotionWorkflow.includes('gh release create') || promotionWorkflow.includes('gh release edit')) {
  violations.push('promotion must only upload metadata to the existing channel')
}
const tauriProduct = productManifest.products?.['next-tauri']
if (tauriProduct?.displayName !== 'MooTool Next Tauri') violations.push('root manifest next-tauri product identity is invalid')
if (tauriProduct?.updaterManifestUrl !== updaterManifestUrl) violations.push('root manifest next-tauri updater channel is invalid')

try {
  const notes = await readFile(new URL(`release-notes/${packageJson.version}.md`, root), 'utf8')
  if (notes.split(/\r?\n/)[0] !== `# MooTool Next Tauri ${packageJson.version}`) violations.push('release notes heading does not match version')
  for (const language of ['中文', 'English', '日本語']) {
    if (!normalizeNewlines(notes).split('\n').includes('## ' + language)) {
      violations.push('missing release notes for ' + language)
    }
  }
  const lock = JSON.parse(await readFile(new URL('package-lock.json', root), 'utf8'))
  if (lock.version !== packageJson.version || lock.packages[''].version !== packageJson.version) violations.push('package-lock.json version mismatch')
} catch {
  violations.push(`release-notes/${packageJson.version}.md is missing`)
}

if (violations.length) {
  console.error(`Tauri release boundary check failed:\n${violations.map((item) => `- ${item}`).join('\n')}`)
  process.exitCode = 1
} else {
  console.log(`Tauri release boundary check passed for ${packageJson.version}.`)
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeNewlines(value) {
  return value.replaceAll('\r\n', '\n')
}
