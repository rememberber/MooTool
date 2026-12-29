#!/usr/bin/env node
// Independent Native release signing. No networking, key generation, or publishing.
import {createHash, createPrivateKey, createPublicKey, sign, verify} from 'node:crypto';
import {readFileSync,writeFileSync,openSync,closeSync,fstatSync,constants,statSync,lstatSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';

const PRODUCT='next-macos-native', BUNDLE='com.rememberber.mootool.next.macos-native';
const ARCHES=['arm64','x86_64'], MAX=256*1024*1024;
const rootDir=fileURLToPath(new URL('../',import.meta.url));
const prefix=Buffer.from('302a300506032b6570032100','hex');
function requireCondition(ok,message){if(!ok)throw Error(message)}
function versionOK(v){return typeof v==='string'&&v.length<=32&&/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(v)&&v.split('.').every(p=>Number(p)<=4294967295)}
function readSmall(path,max=32768){const st=lstatSync(path);requireCondition(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<=max,'Unsafe small input');return readFileSync(path)}
function hashFile(path){const st=lstatSync(path);requireCondition(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<=MAX,'Unsafe candidate asset');const bytes=readFileSync(path);return{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),sha512:createHash('sha512').update(bytes).digest('hex')}}
export function rawPublicKey(key){const der=createPublicKey(key).export({type:'spki',format:'der'});requireCondition(der.length===prefix.length+32&&der.subarray(0,prefix.length).equals(prefix),'Not Ed25519');return der.subarray(prefix.length).toString('hex')}
function publicRoot(root){requireCondition(/^[0-9a-f]{64}$/.test(root)&&!/^0+$/.test(root),'Native release trust not configured');return createPublicKey({key:Buffer.concat([prefix,Buffer.from(root,'hex')]),type:'spki',format:'der'})}
export function envelope(payload,key,root){const bytes=Buffer.from(JSON.stringify(payload));requireCondition(bytes.length>0&&bytes.length<=32768,'Payload exceeds pinned verifier limit');requireCondition(rawPublicKey(key)===root,'Native key mismatch');const signature=sign(null,bytes,key);requireCondition(verify(null,bytes,publicRoot(root),signature),'Signature self-check failed');return{payload:bytes.toString('base64'),signature:signature.toString('hex')}}
export function openEnvelope(e,root){requireCondition(e&&Object.keys(e).sort().join(',')==='payload,signature'&&/^[0-9a-f]{128}$/.test(e.signature),'Invalid signed envelope');const bytes=Buffer.from(e.payload,'base64');requireCondition(bytes.length>0&&bytes.length<=32768&&bytes.toString('base64')===e.payload&&verify(null,bytes,publicRoot(root),Buffer.from(e.signature,'hex')),'Invalid Native signature');return JSON.parse(bytes.toString('utf8'))}
export function payloads(directory,version,commit,notes,issuedAt){
 requireCondition(versionOK(version)&&/^[0-9a-f]{40}$/.test(commit)&&typeof notes==='string'&&Buffer.byteLength(notes)<=8192&&Number.isSafeInteger(issuedAt)&&issuedAt>0,'Invalid Native release identity');
 const e=JSON.parse(readSmall(join(directory,'candidate-evidence.json'),65536));
 requireCondition(e.product===PRODUCT&&e.version===version&&e.commit===commit&&Number.isSafeInteger(e.runId)&&e.runId>0,'Wrong Native CI evidence');
 requireCondition(Object.keys(e.architectures||{}).sort().join(',')===ARCHES.join(',')&&e.assets?.length===4,'Incomplete two-architecture evidence');
 const distributionAssets=[], updaterAssets=[];
 for(const arch of ARCHES){
  const provenance=e.architectures[arch];
  requireCondition(Number.isSafeInteger(provenance.jobId)&&provenance.jobId>0&&Number.isSafeInteger(provenance.artifactId)&&provenance.artifactId>0&&/^sha256:[0-9a-f]{64}$/.test(provenance.artifactDigest),'Invalid hosted evidence');
  const info=JSON.parse(readSmall(join(directory,'build-info-'+arch+'.json'),1024*1024));
  requireCondition(info.product===PRODUCT&&info.bundleID===BUNDLE&&info.version===version&&info.sourceCommit===commit&&info.sourceClean===true&&info.configuration==='release'&&JSON.stringify(info.architectures)===JSON.stringify([arch]),'Wrong build provenance');
  const log=readSmall(join(directory,`verify-package-${version}-${arch}.log`),1024*1024).toString();
  for(const marker of ['Candidate app and helper architectures','exact packaged resource copies','native SM2 secure random and verified signature'])requireCondition(log.includes(marker),'Incomplete package verification');
  for(const ext of ['dmg','zip']){
   const name=`MooTool-Next-macOS-Native-${version}-mac-${arch}.${ext}`;
   const found=e.assets.filter(a=>a.name===name&&a.arch===arch);
   requireCondition(found.length===1,'Missing unique checked asset');
   const hash=hashFile(join(directory,name)), f=found[0], b=info.artifacts.filter(a=>a.path===name);
   requireCondition(b.length===1&&hash.bytes===f.bytes&&hash.sha256===f.sha256&&hash.sha512===f.sha512&&hash.bytes===b[0].bytes&&hash.sha256===b[0].sha256&&(ext!=='zip'||hash.sha512===b[0].sha512),'Exact candidate asset mismatch');
   const asset={platform:'macos',arch,kind:ext==='zip'?'app_zip':'dmg',name,size:hash.bytes,sha256:hash.sha256,sha512:hash.sha512};
   distributionAssets.push(asset);if(ext==='zip')updaterAssets.push(asset)
  }
 }
 const identity={schema:1,product:PRODUCT,bundle_id:BUNDLE,channel:'stable',version,issued_at:issuedAt,expires_at:issuedAt+365*86400,notes};
 return{updater:{...identity,assets:updaterAssets},distribution:{...identity,commit,run_id:e.runId,architectures:e.architectures,assets:distributionAssets}};
}
function pinnedRoot(){
 const source=readFileSync(join(rootDir,'Sources/MooToolNextCore/NativeSignedUpdate.swift'),'utf8');
 const root=source.match(/^\s*private static let rootHex="([0-9a-f]{64})"$/m)?.[1];publicRoot(root||'');return root;
}
function exactSource(commit,version){
 requireCondition(readFileSync(join(rootDir,'VERSION'),'utf8').trim()===version,'Source version mismatch');
 const repo=resolve(rootDir,'..');
 requireCondition(execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim()===commit&&!execFileSync('git',['status','--porcelain','--untracked-files=normal','--','next-macos-native','.github/workflows/next-macos-native-build.yml'],{cwd:repo,encoding:'utf8'}).trim(),'Signing requires exact clean Native source');
}
function readPrivateKey(path){
 requireCondition(typeof path==='string'&&path.startsWith('/'),'Explicit independent Native private key file required');
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const st=fstatSync(fd);requireCondition(st.isFile()&&st.uid===process.getuid()&&(st.mode&0o777)===0o600&&st.size>0&&st.size<=4096,'Private signing key file must be ordinary and mode 600');
  const bytes=readFileSync(fd);try{return createPrivateKey({key:bytes,type:'pkcs8',format:'der'})}finally{bytes.fill(0)}
 }finally{closeSync(fd)}
}
function main(){
 const [op,dir,version,commit,notesPath]=process.argv.slice(2);
 requireCondition(['--sign-release','--verify-distribution'].includes(op)&&dir&&version&&commit,'Explicit operation, directory, release version and exact commit required');
 const root=pinnedRoot();exactSource(commit,version);
 if(op==='--verify-distribution'){
  const u=openEnvelope(JSON.parse(readSmall(join(dir,'signed-release.json'),65536)),root);
  const d=openEnvelope(JSON.parse(readSmall(join(dir,'signed-distribution.json'),65536)),root);
  const now=Math.floor(Date.now()/1000);
  requireCondition(u.issued_at<=now+300&&u.expires_at>now,'Expired or future signature');
  const expected=payloads(dir,version,commit,u.notes,u.issued_at);
  requireCondition(JSON.stringify(u)===JSON.stringify(expected.updater)&&JSON.stringify(d)===JSON.stringify(expected.distribution),'Signed package metadata differs');
  console.log('Verified exact independent Native updater and distribution signatures.');return
 }
 requireCondition(notesPath&&Number(version.split('.')[0])>=1,'Only a formally authorized stable 1.0+ Native release may be signed');
 requireCondition(process.env.MOOTOOL_NATIVE_SIGNING_KEY_ID==='mootool-next-macos-native-ed25519-v1','Explicit independent Native key ID required');
 const {updater,distribution}=payloads(dir,version,commit,readSmall(resolve(notesPath),8192).toString('utf8'),Math.floor(Date.now()/1000));
 const key=readPrivateKey(process.env.MOOTOOL_NATIVE_SIGNING_KEY_FILE);
 const u=envelope(updater,key,root),d=envelope(distribution,key,root);
 writeFileSync(join(dir,'signed-release.json'),JSON.stringify(u)+'\n',{flag:'wx',mode:0o644});
 writeFileSync(join(dir,'signed-distribution.json'),JSON.stringify(d)+'\n',{flag:'wx',mode:0o644});
 console.log('Signed independent Native release metadata; no publication.')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)try{main()}catch(e){console.error(e.message);process.exitCode=1}
