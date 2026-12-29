import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {payloads,envelope,openEnvelope,rawPublicKey} from './sign-release.mjs';
const temp=mkdtempSync(join(tmpdir(),'native-synthetic-signing-'));
try{
 const commit='b'.repeat(40),version='1.0.0',assets=[],architectures={};
 for(const [i,arch] of ['arm64','x86_64'].entries()){
  architectures[arch]={jobId:i+1,artifactId:i+10,artifactDigest:'sha256:'+'f'.repeat(64)};
  const info={product:'next-macos-native',bundleID:'com.rememberber.mootool.next.macos-native',version,sourceCommit:commit,sourceClean:true,configuration:'release',architectures:[arch],artifacts:[]};
  for(const ext of ['dmg','zip']){
   const name=`MooTool-Next-macOS-Native-${version}-mac-${arch}.${ext}`,data=Buffer.from('synthetic '+name);
   writeFileSync(join(temp,name),data);
   const record={bytes:data.length,sha256:createHash('sha256').update(data).digest('hex'),sha512:createHash('sha512').update(data).digest('hex')};
   info.artifacts.push({path:name,...record});assets.push({arch,name,...record})
  }
  writeFileSync(join(temp,'build-info-'+arch+'.json'),JSON.stringify(info));
  writeFileSync(join(temp,`verify-package-${version}-${arch}.log`),'Candidate app and helper architectures\nexact packaged resource copies\nnative SM2 secure random and verified signature');
 }
 writeFileSync(join(temp,'candidate-evidence.json'),JSON.stringify({product:'next-macos-native',commit,version,architectures,assets,runId:123}));
 const p=payloads(temp,version,commit,'synthetic notes',1760000000);
 assert.equal(p.updater.assets.length,2);assert.equal(p.distribution.assets.length,4);
 assert.deepEqual(Object.keys(p.updater).sort(),['assets','bundle_id','channel','expires_at','issued_at','notes','product','schema','version']);
 const key=generateKeyPairSync('ed25519').privateKey,root=rawPublicKey(key);
 const u=envelope(p.updater,key,root),d=envelope(p.distribution,key,root);
 assert.deepEqual(openEnvelope(u,root),p.updater);
 assert.deepEqual(openEnvelope(d,root),p.distribution);
 assert.throws(()=>openEnvelope(u,'0'.repeat(64)));
 assert.throws(()=>envelope(p.updater,generateKeyPairSync('ed25519').privateKey,root));
 assert.throws(()=>openEnvelope({...u,payload:Buffer.from('tampered').toString('base64')},root));
 assert.throws(()=>payloads(temp,version,'c'.repeat(40),'synthetic notes',1760000000));
 const target=join(temp,assets[0].name),bytes=readFileSync(target);
 writeFileSync(target,Buffer.concat([bytes,Buffer.from('tampered')]));
 assert.throws(()=>payloads(temp,version,commit,'synthetic notes',1760000000));
 console.log('PASS: independent Native fixture signature, root mismatch, wrong CI commit, package tampering and exact stable updater schema.');
}finally{rmSync(temp,{recursive:true,force:true})}
