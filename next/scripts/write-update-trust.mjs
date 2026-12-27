import { createPublicKey } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const raw = process.env.MOOTOOL_ELECTRON_OTA_PUBLIC_KEY?.trim()
let publicKey = null
if (raw) {
  const key = createPublicKey(raw.replace(/\\n/g, '\n'))
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Electron OTA requires an Ed25519 public key')
  publicKey = key.export({ type: 'spki', format: 'pem' }).toString()
} else if (process.argv.includes('--require-key')) {
  throw new Error('Configure the independent MOOTOOL_ELECTRON_OTA_PUBLIC_KEY repository variable before publishing')
}
const output = resolve('out')
await mkdir(output, { recursive: true })
await writeFile(resolve(output, 'ota-trust.json'), JSON.stringify({ schemaVersion: 1, productId: 'next-electron', publicKey }) + '\n')
console.log(publicKey ? 'Electron OTA public trust anchor configured' : 'Electron OTA key not configured; automatic updates disabled')
