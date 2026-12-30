import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm, unlink } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('Electron compact evidence preserves independent signature verification without installer files', async () => {
  const root = await mkdtemp(join(tmpdir(),'electron-ci-evidence-test-'))
  try {
    const pair = generateKeyPairSync('ed25519')
    const env = { ...process.env, MOOTOOL_ELECTRON_OTA_PRIVATE_KEY: pair.privateKey.export({type:'pkcs8',format:'pem'}), MOOTOOL_ELECTRON_OTA_PUBLIC_KEY: pair.publicKey.export({type:'spki',format:'pem'}), MOOTOOL_ELECTRON_OTA_KEY_PASSWORD:'' }
    const version='1.2.3', tag='next-electron-v'+version
    const names=['mac-arm64.dmg','mac-arm64.zip','mac-x64.dmg','mac-x64.zip','win-x64-setup.exe','win-x64-portable.exe','linux-x64.AppImage','linux-x64.deb'].map(n=>'MooTool-Next-Electron-'+version+'-'+n)
    for (const n of names) await writeFile(join(root,n),Buffer.from(n))
    const run=(...args)=>spawnSync(process.execPath,[resolve('next/scripts/sign-electron-release.mjs'),root,version,tag,...args],{env,encoding:'utf8'})
    assert.equal(run().status,0)
    assert.equal(run('--verify').status,0)
    const rows=[]
    for (const name of [...names,'next-electron-update.json','next-electron-update.sig']) {
      const bytes=await readFile(join(root,name))
      rows.push({name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),sha512:createHash('sha512').update(bytes).digest('hex')})
    }
    const evidence={repository:'rememberber/MooTool',product:'electron',version,tag,assets:rows}
    const evidencePath=join(root,'evidence.json')
    await writeFile(evidencePath,JSON.stringify(evidence))
    for (const n of names) await unlink(join(root,n))
    assert.equal(run('--verify','--verified-evidence',evidencePath).status,0)
    evidence.assets[0].sha512='0'.repeat(128)
    await writeFile(evidencePath,JSON.stringify(evidence))
    assert.notEqual(run('--verify','--verified-evidence',evidencePath).status,0)
    evidence.assets[0]=rows[0]
    evidence.version='2.0.0'
    await writeFile(evidencePath,JSON.stringify(evidence))
    assert.notEqual(run('--verify','--verified-evidence',evidencePath).status,0)
  } finally { await rm(root,{recursive:true,force:true}) }
})
