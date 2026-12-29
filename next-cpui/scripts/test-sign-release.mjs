import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,verify} from 'node:crypto';
import {mkdtemp,rm,writeFile,symlink,unlink,chmod,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {expectedAssets,releasePayloads,envelope,rawPublicKey,verifySignedDistribution,readPrivateSigningKey} from './sign-release.mjs';
const version='1.0.0',commit='a'.repeat(40),now=1700000000;
test('exact six synthetic assets and four platform signed metadata; tamper and mismatched key rejected',async()=>{
  const root=await mkdtemp(join(tmpdir(),'cpui-sign-fixture-'));
  try{
    const evidence={repository:'rememberber/MooTool',product:'next-cpui',version,commit,platforms:['macos-15','macos-15-intel','windows-latest','ubuntu-latest'].map((runner,i)=>({runner,commit,conclusion:'success',run_id:1,artifact_id:i+1,artifact_digest:'sha256:'+String(i+1).repeat(64)}))};
    await writeFile(join(root,'candidate-evidence.json'),JSON.stringify(evidence));
    for(const spec of expectedAssets(version)){
      const data=Buffer.from('synthetic only '+spec.name);
      await writeFile(join(root,spec.name),data);
      for(const a of ['sha256','sha512'])await writeFile(join(root,spec.name+'.'+a),createHash(a).update(data).digest('hex')+'  '+spec.name+'\n');
    }
    const p=await releasePayloads(root,version,commit,'fixture',now);
    assert.equal(p.updater.assets.length,4);assert.equal(p.distribution.assets.length,6);assert.equal(p.updater.assets.find(x=>x.platform==='linux').kind,'deb');
    const keys=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519');
    const signed=envelope(p.updater,keys.privateKey,rawPublicKey(keys.privateKey));
    assert.ok(verify(null,Buffer.from(signed.payload,'base64'),keys.publicKey,Buffer.from(signed.signature,'hex')));
    assert.throws(()=>envelope(p.updater,other.privateKey,rawPublicKey(keys.privateKey)));
    await writeFile(join(root,'signed-release.json'),JSON.stringify(signed));
    await writeFile(join(root,'signed-distribution.json'),JSON.stringify(envelope(p.distribution,keys.privateKey,rawPublicKey(keys.privateKey))));
    await verifySignedDistribution(root,version,commit,rawPublicKey(keys.privateKey),now+1);
    await assert.rejects(verifySignedDistribution(root,version,commit,rawPublicKey(other.privateKey),now+1),/signature/);

    if(process.env.MOOTOOL_CPUI_TEST_RUST_SIGNER==='1'){
      await writeFile(join(root,'fixture-marker'),'CPUI synthetic signer fixture');
      await writeFile(join(root,'public.hex'),rawPublicKey(keys.privateKey));
      await writeFile(join(root,'signed-release.json'),JSON.stringify(signed));
      const child=spawnSync('cargo',['test','--release','--locked','services::update::tests::actual_node_signer_manifest_verifies_all_platforms','--','--ignored','--exact'],{stdio:'inherit',env:{...process.env,MOOTOOL_CPUI_SIGN_FIXTURE_DIR:root}});
      assert.equal(child.status,0,'Rust verifier must accept Node signature and exact asset names/digests');
    }

    const victim=expectedAssets(version)[0].name;
    await writeFile(join(root,victim),'tampered file');
    await assert.rejects(releasePayloads(root,version,commit,'fixture',now),/sidecar mismatch/);
    await assert.rejects(verifySignedDistribution(root,version,commit,rawPublicKey(keys.privateKey),now+1),/sidecar mismatch/);
    await unlink(join(root,victim));await symlink(join(root,'candidate-evidence.json'),join(root,victim));
    await assert.rejects(releasePayloads(root,version,commit,'fixture',now));
    evidence.platforms[0].conclusion='cancelled';
    await writeFile(join(root,'candidate-evidence.json'),JSON.stringify(evidence));
    await assert.rejects(releasePayloads(root,version,commit,'fixture',now),/candidate/);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('local independent signing file refuses permissive or linked key files',{skip:process.platform==='win32'},async()=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'cpui-private-fixture-')));
  try {
    const file=join(root,'cpui-ed25519-v1.pkcs8'),fixture=generateKeyPairSync('ed25519');
    await chmod(root,0o700);
    await writeFile(file,fixture.privateKey.export({format:'der',type:'pkcs8'}),{mode:0o600});
    assert.equal(rawPublicKey(await readPrivateSigningKey(file)),rawPublicKey(fixture.privateKey));
    await chmod(file,0o644);
    await assert.rejects(readPrivateSigningKey(file),/key file/);
    await chmod(file,0o600);
    await unlink(file);await symlink(join(root,'other'),file);
    await assert.rejects(readPrivateSigningKey(file));
  }finally{await rm(root,{recursive:true,force:true});}
});
