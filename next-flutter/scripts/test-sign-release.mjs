import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile,symlink,unlink,chmod,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {expectedAssets,releasePayloads,envelope,rawPublicKey,verifySignedDistribution,readPrivateSigningKey} from './sign-release.mjs';
const version='0.6.0',commit='a'.repeat(40),now=1700000000;
test('synthetic exact Flutter assets, independent signatures and real verifier contract',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flutter-sign-fixture-'));
 try{const specs=expectedAssets(version),runners=['macos-15','macos-15-intel','windows-latest','ubuntu-latest'];const evidence={repository:'rememberber/MooTool',product:'next-flutter',version,commit,platforms:runners.map((runner,i)=>({runner,commit,conclusion:'success',run_id:1,job_id:i+1,artifact_id:i+10,artifact_digest:'sha256:'+String(i+1).repeat(64),assets:specs.filter(s=>s.runner===runner).map(s=>s.name)}))};
 await writeFile(join(root,'candidate-evidence.json'),JSON.stringify(evidence));
 for(const s of specs){const bytes=Buffer.from('synthetic only '+s.name);await writeFile(join(root,s.name),bytes);for(const a of ['sha256','sha512'])await writeFile(join(root,s.name+'.'+a),createHash(a).update(bytes).digest('hex')+'  '+s.name+'\n');}
 const p=await releasePayloads(root,version,commit,'synthetic',now);assert.equal(p.updater.assets.length,4);assert.equal(p.distribution.assets.length,7);assert.equal(p.updater.assets.find(a=>a.platform==='linux').kind,'deb');assert.equal(Buffer.from(p.updater.assets[0].sha512,'base64').length,64);
 const key=generateKeyPairSync('ed25519').privateKey,other=generateKeyPairSync('ed25519').privateKey,pk=rawPublicKey(key);
 assert.throws(()=>envelope(p.updater,other,pk));
 await writeFile(join(root,'signed-release.json'),JSON.stringify(envelope(p.updater,key,pk)));await writeFile(join(root,'signed-distribution.json'),JSON.stringify(envelope(p.distribution,key,pk)));await verifySignedDistribution(root,version,commit,pk,now+1);await assert.rejects(verifySignedDistribution(root,version,commit,rawPublicKey(other),now+1));
 if(process.env.MOOTOOL_FLUTTER_TEST_NODE_SIGNER==='1'){
   await writeFile(join(root,'fixture-marker'),'Flutter synthetic signer fixture');await writeFile(join(root,'public.hex'),pk);
   const child=spawnSync('cargo',['test','--manifest-path','native/pdf-helper/Cargo.toml','--release','--locked','update_manifest::tests::actual_flutter_node_signer_verifies_all_platforms','--','--ignored','--exact'],{stdio:'inherit',env:{...process.env,MOOTOOL_FLUTTER_SIGN_FIXTURE_DIR:root}});assert.equal(child.status,0,'Rust verifier matches Node-generated signed manifest');
 }
 const victim=specs[0].name;await writeFile(join(root,victim),'tampered');await assert.rejects(verifySignedDistribution(root,version,commit,pk,now+1),/sidecar mismatch/);
 if(process.platform!=='win32'){await unlink(join(root,victim));await symlink(join(root,'candidate-evidence.json'),join(root,victim));await assert.rejects(releasePayloads(root,version,commit,'synthetic',now));}
 evidence.platforms[0].conclusion='cancelled';await writeFile(join(root,'candidate-evidence.json'),JSON.stringify(evidence));await assert.rejects(releasePayloads(root,version,commit,'synthetic',now),/candidate/);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('local Flutter private key reader refuses permissive or linked fixture',{skip:process.platform==='win32'},async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'flutter-sign-key-fixture-')));try{await chmod(root,0o700);const file=join(root,'flutter-ed25519-v1.pkcs8'),k=generateKeyPairSync('ed25519').privateKey;await writeFile(file,k.export({format:'der',type:'pkcs8'}),{mode:0o600});assert.equal(rawPublicKey(await readPrivateSigningKey(file)),rawPublicKey(k));await chmod(file,0o644);await assert.rejects(readPrivateSigningKey(file));await unlink(file);await symlink(join(root,'other'),file);await assert.rejects(readPrivateSigningKey(file));}finally{await rm(root,{recursive:true,force:true});}
});
