// Independent Flutter offline signer: only approved local key use. CI tests
// use random synthetic keys; no secret or publication is needed in CI.
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,readFile,realpath,writeFile} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const PRODUCT='next-flutter',REPO='rememberber/MooTool',MAX=256*1024*1024;
const SPKI_PREFIX='302a300506032b6570032100',VERSION=/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const runners=['macos-15','macos-15-intel','windows-latest','ubuntu-latest'];
function asset(version,runner,platform,arch,kind,suffix,update){return {runner,platform,arch,kind,name:`MooTool-Next-Flutter-${version}-${suffix}`,update};}
export function expectedAssets(version,appimage=false){
 if(!VERSION.test(version)||version.length>32||version.split('.').some(x=>BigInt(x)>4294967295n))throw Error('Invalid canonical version');
 return [asset(version,'macos-15','darwin','arm64','app_zip','mac-arm64.zip',true),asset(version,'macos-15-intel','darwin','x64','app_zip','mac-x64.zip',true),asset(version,'windows-latest','win32','x64','portable','win-x64-portable.zip',true),asset(version,'ubuntu-latest','linux','x64','deb','linux-x64.deb',true),asset(version,'macos-15','darwin','arm64','dmg','mac-arm64.dmg',false),asset(version,'macos-15-intel','darwin','x64','dmg','mac-x64.dmg',false),asset(version,'windows-latest','win32','x64','inno_setup','win-x64-setup.exe',false),...(appimage?[asset(version,'ubuntu-latest','linux','x64','appimage','linux-x64.AppImage',false)]:[])];
}
function same(a,b){return ['dev','ino','size','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);}
async function hashFile(path,maximum=MAX){
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const first=await fd.stat({bigint:true});if(!first.isFile()||first.nlink!==1n||first.size<1n||first.size>BigInt(maximum))throw Error('Invalid or oversized asset');
  const h256=createHash('sha256'),h512=createHash('sha512');let total=0;
  for await(const chunk of fd.createReadStream({autoClose:false})){total+=chunk.length;if(total>maximum||BigInt(total)>first.size)throw Error('Asset grew');h256.update(chunk);h512.update(chunk);}
  if(!same(first,await fd.stat({bigint:true}))||!same(first,await lstat(path,{bigint:true}))||BigInt(total)!==first.size)throw Error('Asset identity changed');
  return {size:total,sha256:h256.digest('hex'),sha512:h512.digest('hex')};
 }finally{await fd.close();}
}
async function readSmall(path,max){
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const first=await fd.stat({bigint:true});if(!first.isFile()||first.nlink!==1n||first.size<1n||first.size>BigInt(max))throw Error('Invalid evidence or sidecar');const buf=Buffer.alloc(Number(first.size)+1);let offset=0;
  while(offset<buf.length){const r=await fd.read(buf,offset,buf.length-offset,offset);if(!r.bytesRead)break;offset+=r.bytesRead;}
  if(offset!==Number(first.size)||!same(first,await fd.stat({bigint:true}))||!same(first,await lstat(path,{bigint:true})))throw Error('Evidence identity changed');return buf.subarray(0,offset).toString('utf8');
 }finally{await fd.close();}
}
export function validateEvidence(e,commit,version){
 if(!e||e.repository!==REPO||e.product!==PRODUCT||e.commit!==commit||e.version!==version||!Array.isArray(e.platforms)||e.platforms.length!==4)throw Error('Exact Flutter candidate identity mismatch');
 const expected=new Set(runners),artifacts=new Set(),jobs=new Set(),runs=new Set(),all=new Set();
 for(const p of e.platforms){if(!expected.delete(p.runner)||p.commit!==commit||p.conclusion!=='success'||!Number.isSafeInteger(p.run_id)||p.run_id<1||!Number.isSafeInteger(p.job_id)||p.job_id<1||!Number.isSafeInteger(p.artifact_id)||p.artifact_id<1||!/^sha256:[0-9a-f]{64}$/.test(p.artifact_digest)||!Array.isArray(p.assets))throw Error('Missing or invalid exact hosted Flutter candidate');
  runs.add(p.run_id);jobs.add(p.job_id);artifacts.add(p.artifact_id);for(const a of p.assets){if(all.has(a))throw Error('Duplicate candidate asset');all.add(a);}
 }
 if(runs.size!==1||jobs.size!==4||artifacts.size!==4)throw Error('Duplicate CI evidence');
 const optional=`MooTool-Next-Flutter-${version}-linux-x64.AppImage`,appimage=all.has(optional),specs=expectedAssets(version,appimage);
 if(all.size!==specs.length)throw Error('Unexpected Flutter candidate asset count');
 for(const p of e.platforms){const names=specs.filter(a=>a.runner===p.runner).map(a=>a.name).sort();if(JSON.stringify([...p.assets].sort())!==JSON.stringify(names))throw Error('Flutter asset is absent or assigned to wrong runner');}
 return specs;
}
export async function releasePayloads(directory,version,commit,notes,now){
 if(!/^[0-9a-f]{40}$/.test(commit)||!Number.isSafeInteger(now)||now<=0||Buffer.byteLength(notes)>8192)throw Error('Invalid release identity');
 const root=await realpath(directory);const evidence=JSON.parse(await readSmall(join(root,'candidate-evidence.json'),65536));const specs=validateEvidence(evidence,commit,version),assets=[];
 for(const spec of specs){const h=await hashFile(join(root,spec.name));for(const a of ['sha256','sha512'])if((await readSmall(join(root,`${spec.name}.${a}`),1024)).trim()!==`${h[a]}  ${spec.name}`)throw Error('CI hash sidecar mismatch: '+spec.name);assets.push({...spec,...h});}
 const identity={schema:1,product:PRODUCT,channel:'stable',version,issued_at:now,expires_at:now+180*86400};
 const updater={...identity,assets:assets.filter(a=>a.update).map(({platform,arch,kind,name,size,sha512})=>({platform,arch,kind,name,size,sha512:Buffer.from(sha512,'hex').toString('base64')})),notes};
 const distribution={...identity,repository:REPO,commit,platforms:evidence.platforms,assets:assets.map(({update,runner,...a})=>a)};
 return {updater,distribution};
}
export async function readPrivateSigningKey(path){
 if(process.platform==='win32'||!process.getuid||typeof path!=='string'||!isAbsolute(path)||basename(path)!=='flutter-ed25519-v1.pkcs8')throw Error('Explicit local Flutter signing file required');
 const parent=dirname(path),uid=BigInt(process.getuid()),p=await lstat(parent,{bigint:true});if(!p.isDirectory()||p.isSymbolicLink()||p.uid!==uid||(p.mode&0o777n)!==0o700n||await realpath(parent)!==resolve(parent))throw Error('Unsafe Flutter key directory');
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);let bytes;
 try{const a=await fd.stat({bigint:true}),n=await lstat(path,{bigint:true});if(!a.isFile()||a.uid!==uid||a.nlink!==1n||(a.mode&0o777n)!==0o600n||a.size<32n||a.size>4096n||!same(a,n))throw Error('Unsafe Flutter signing key file');bytes=Buffer.alloc(Number(a.size)+1);let off=0;
  while(off<bytes.length){const r=await fd.read(bytes,off,bytes.length-off,off);if(!r.bytesRead)break;off+=r.bytesRead;}const pa=await lstat(parent,{bigint:true});if(off!==Number(a.size)||!same(a,await fd.stat({bigint:true}))||!same(a,await lstat(path,{bigint:true}))||p.dev!==pa.dev||p.ino!==pa.ino)throw Error('Flutter key identity changed');const key=createPrivateKey({key:bytes.subarray(0,off),format:'der',type:'pkcs8'});if(key.asymmetricKeyType!=='ed25519')throw Error('Wrong Flutter signing key type');return key;
 }finally{if(bytes)bytes.fill(0);await fd.close();}
}
export function rawPublicKey(key){if(key.asymmetricKeyType!=='ed25519')throw Error('Flutter requires Ed25519');const der=createPublicKey(key).export({format:'der',type:'spki'}).toString('hex');if(!der.startsWith(SPKI_PREFIX)||der.length!==SPKI_PREFIX.length+64)throw Error('Invalid Ed25519 public key');return der.slice(SPKI_PREFIX.length);}
export function envelope(payload,key,root){if(!/^[0-9a-f]{64}$/.test(root)||/^0+$/.test(root)||rawPublicKey(key)!==root)throw Error('Independent Flutter pinned root mismatch');const raw=Buffer.from(JSON.stringify(payload),'utf8');if(raw.length>32768)throw Error('Signed payload too large');const signature=sign(null,raw,key);if(signature.length!==64||!verify(null,raw,createPublicKey(key),signature))throw Error('Signature self-check failed');return {payload:raw.toString('base64'),signature:signature.toString('hex')};}
export function verifyEnvelope(raw,root){if(!/^[0-9a-f]{64}$/.test(root)||/^0+$/.test(root))throw Error('Invalid Flutter root');const e=JSON.parse(raw);if(Object.keys(e).sort().join(',')!=='payload,signature'||!/^[0-9a-f]{128}$/.test(e.signature)||typeof e.payload!=='string')throw Error('Invalid signed envelope');const bytes=Buffer.from(e.payload,'base64');if(!bytes.length||bytes.length>32768||bytes.toString('base64')!==e.payload)throw Error('Invalid signed bytes');const key=createPublicKey({key:Buffer.from(SPKI_PREFIX+root,'hex'),format:'der',type:'spki'});if(!verify(null,bytes,key,Buffer.from(e.signature,'hex')))throw Error('Invalid Flutter signature');return JSON.parse(bytes.toString('utf8'));}
export async function verifySignedDistribution(directory,version,commit,root,now){const dir=await realpath(directory),updater=verifyEnvelope(await readSmall(join(dir,'signed-release.json'),65536),root),distribution=verifyEnvelope(await readSmall(join(dir,'signed-distribution.json'),65536),root);if(!Number.isSafeInteger(now)||!Number.isSafeInteger(updater.issued_at)||updater.issued_at<=0||updater.issued_at>now+300||!Number.isSafeInteger(updater.expires_at)||updater.expires_at<=now||updater.expires_at<=updater.issued_at||updater.expires_at-updater.issued_at>366*86400)throw Error('Invalid release lifetime');const expected=await releasePayloads(dir,version,commit,updater.notes,updater.issued_at);if(JSON.stringify(updater)!==JSON.stringify(expected.updater)||JSON.stringify(distribution)!==JSON.stringify(expected.distribution))throw Error('Signed distribution differs from checked candidate');return {updater,distribution};}
async function main(){const [op,directory,version,commit,notesPath]=process.argv.slice(2);if(!['--sign-release','--verify-distribution'].includes(op)||!directory||!version||!commit||(op==='--sign-release'&&!notesPath))throw Error('Explicit operation, candidate directory, version, commit and signing notes required');const s=await readFile(new URL('../lib/core/update/signed_update_service.dart',import.meta.url),'utf8'),r=await readFile(new URL('../native/pdf-helper/src/update_manifest.rs',import.meta.url),'utf8');const root=s.match(/^const flutterUpdateRootHex\s*=\s*'([0-9a-f]{64})';$/m)?.[1];if(!root||/^0+$/.test(root)||r.match(/^const ROOT_HEX: &str = "([0-9a-f]{64})";$/m)?.[1]!==root)throw Error('Independent Flutter root mismatch or unconfigured');const v=(await readFile(new URL('../pubspec.yaml',import.meta.url),'utf8')).match(/^version:\s*([0-9]+\.[0-9]+\.[0-9]+)/m)?.[1];if(v!==version)throw Error('Source product version mismatch');
 if(op==='--verify-distribution'){await verifySignedDistribution(directory,version,commit,root,Math.floor(Date.now()/1000));console.log('Verified both Flutter signatures against exact CI evidence and all package hashes.');return;}
 const repo=fileURLToPath(new URL('../../',import.meta.url));if(execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim()!==commit||execFileSync('git',['status','--porcelain','--untracked-files=normal','--','next-flutter','.github/workflows/next-flutter-build.yml'],{cwd:repo,encoding:'utf8'}).trim())throw Error('Signing requires exact clean Flutter source');if(process.env.MOOTOOL_FLUTTER_SIGNING_KEY_ID!=='mootool-next-flutter-ed25519-v1'||process.env.MOOTOOL_FLUTTER_SIGNING_KEY_PKCS8_BASE64)throw Error('Explicit independent Flutter key file only');const {updater,distribution}=await releasePayloads(directory,version,commit,await readSmall(resolve(notesPath),8192),Math.floor(Date.now()/1000));const key=await readPrivateSigningKey(process.env.MOOTOOL_FLUTTER_SIGNING_KEY_FILE);if(rawPublicKey(key)!==root)throw Error('Pinned Flutter root differs');const ds=envelope(distribution,key,root),us=envelope(updater,key,root);await writeFile(join(directory,'signed-distribution.json'),JSON.stringify(ds)+'\n',{flag:'wx',mode:0o644});await writeFile(join(directory,'signed-release.json'),JSON.stringify(us)+'\n',{flag:'wx',mode:0o644});console.log('Signed independent Flutter release metadata and verified package digests (not published).');}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
