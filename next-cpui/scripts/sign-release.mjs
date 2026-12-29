// Independent CPUI signing tool, never included in an application package.
// A production invocation requires an independently provisioned pinned root,
// trusted exact-commit CI artifacts and explicit offline key authorization.
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,readFile,realpath,writeFile} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const PRODUCT='next-cpui',REPO='rememberber/MooTool',MAX=256*1024*1024;
const VERSION=/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const SPKI_PREFIX='302a300506032b6570032100';
const filename=(version,suffix)=>`mootool-next-cpui-${version}-${suffix}`;
export function expectedAssets(version){
  if(!VERSION.test(version)||version.length>32||version.split('.').some(x=>BigInt(x)>4294967295n))throw Error('Invalid canonical version');
  return [
    {platform:'macos',arch:'arm64',kind:'app_zip',name:filename(version,'macos-arm64.zip'),update:true},
    {platform:'macos',arch:'x64',kind:'app_zip',name:filename(version,'macos-x64.zip'),update:true},
    {platform:'windows',arch:'x64',kind:'portable_zip',name:filename(version,'windows-x64-portable.zip'),update:true},
    {platform:'linux',arch:'x64',kind:'deb',name:filename(version,'linux-x64.deb'),update:true},
    {platform:'macos',arch:'arm64',kind:'dmg',name:filename(version,'macos-arm64.dmg'),update:false},
    {platform:'macos',arch:'x64',kind:'dmg',name:filename(version,'macos-x64.dmg'),update:false}
  ];
}
function same(a,b){return ['dev','ino','size','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);}
async function hashFile(path,maximum=MAX){
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const before=await handle.stat({bigint:true});
    if(!before.isFile()||before.size<1n||before.size>BigInt(maximum))throw Error('Invalid or oversized file');
    const h256=createHash('sha256'),h512=createHash('sha512');let total=0;
    for await(const chunk of handle.createReadStream({autoClose:false})){
      total+=chunk.length;if(total>maximum||BigInt(total)>before.size)throw Error('File grew during read');
      h256.update(chunk);h512.update(chunk);
    }
    const after=await handle.stat({bigint:true});
    if(!same(before,after)||BigInt(total)!==before.size)throw Error('Release asset changed during hashing');
    return {size:total,sha256:h256.digest('hex'),sha512:h512.digest('hex')};
  } finally { await handle.close(); }
}
async function readSmall(path,max){
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const before=await handle.stat({bigint:true});
    if(!before.isFile()||before.size<1n||before.size>BigInt(max))throw Error('Invalid evidence/sidecar size');
    const bytes=Buffer.alloc(Number(before.size)+1);
    let offset=0;
    while(offset<bytes.length){const value=await handle.read(bytes,offset,bytes.length-offset,offset);if(!value.bytesRead)break;offset+=value.bytesRead;}
    if(offset!==Number(before.size)||!same(before,await handle.stat({bigint:true})))throw Error('Evidence changed during read');
    return bytes.subarray(0,offset).toString('utf8');
  } finally {await handle.close();}
}
export function validateEvidence(evidence,commit,version){
  if(!evidence||evidence.product!==PRODUCT||evidence.commit!==commit||evidence.version!==version||evidence.repository!==REPO||
      !Array.isArray(evidence.platforms)||evidence.platforms.length!==4)throw Error('Exact candidate evidence identity mismatch');
  const expected=new Set(['macos-15','macos-15-intel','windows-latest','ubuntu-latest']);
  for(const platform of evidence.platforms){
    if(!expected.delete(platform.runner)||platform.conclusion!=='success'||platform.commit!==commit||
       !Number.isSafeInteger(platform.run_id)||platform.run_id<1||!Number.isSafeInteger(platform.artifact_id)||platform.artifact_id<1||!/^sha256:[0-9a-f]{64}$/.test(platform.artifact_digest))
      throw Error('Missing or invalid exact platform candidate');
  }
  if(new Set(evidence.platforms.map(x=>x.artifact_id)).size!==4||new Set(evidence.platforms.map(x=>x.run_id)).size!==1)throw Error('Duplicate CI artifacts');
}
export async function releasePayloads(directory,version,commit,notes,now){
  if(!/^[0-9a-f]{40}$/.test(commit)||!Number.isSafeInteger(now)||now<=0||Buffer.byteLength(notes)>8192)throw Error('Invalid release identity');
  const root=await realpath(directory);
  const evidence=JSON.parse(await readSmall(join(root,'candidate-evidence.json'),65536));
  validateEvidence(evidence,commit,version);
  const assets=[];
  for(const spec of expectedAssets(version)){
    const item=await hashFile(join(root,spec.name));
    for(const algorithm of ['sha256','sha512']){
      const sidecar=(await readSmall(join(root,`${spec.name}.${algorithm}`),1024)).trim();
      if(sidecar!==`${item[algorithm]}  ${spec.name}`)throw Error('CI hash sidecar mismatch: '+spec.name);
    }
    assets.push({...spec,...item});
  }
  const identity={schema:1,product:PRODUCT,channel:'stable',version,issued_at:now,expires_at:now+180*86400};
  const updater={...identity,assets:assets.filter(a=>a.update).map(({platform,arch,kind,name,size,sha256})=>({platform,arch,kind,name,size,sha256})),notes};
  const distribution={...identity,repository:REPO,commit,platforms:evidence.platforms,assets:assets.map(({update,...rest})=>rest)};
  return {updater,distribution};
}
// Local signing file only: never pass private bytes in process arguments,
// environment variables, stdout, or repository files. No-follow/permission
// checks are repeated after a bounded descriptor read.
export async function readPrivateSigningKey(path) {
  if(process.platform==='win32'||!process.getuid||typeof path!=='string'||!isAbsolute(path)||basename(path)!=='cpui-ed25519-v1.pkcs8')throw Error('Explicit local CPUI key file required');
  const parent=dirname(path),uid=BigInt(process.getuid()),p=await lstat(parent,{bigint:true});
  if(!p.isDirectory()||p.isSymbolicLink()||p.uid!==uid||(p.mode&0o777n)!==0o700n||await realpath(parent)!==resolve(parent))throw Error('Unsafe CPUI key directory');
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let bytes;
  try {
    const first=await handle.stat({bigint:true}),named=await lstat(path,{bigint:true});
    if(!first.isFile()||first.uid!==uid||first.nlink!==1n||(first.mode&0o777n)!==0o600n||first.size<32n||first.size>4096n||!same(first,named))throw Error('Unsafe CPUI key file');
    bytes=Buffer.alloc(Number(first.size)+1);let offset=0;
    while(offset<bytes.length){const r=await handle.read(bytes,offset,bytes.length-offset,offset);if(!r.bytesRead)break;offset+=r.bytesRead;}
    const after=await handle.stat({bigint:true}),parentAfter=await lstat(parent,{bigint:true});
    if(offset!==Number(first.size)||!same(first,after)||!same(first,await lstat(path,{bigint:true}))||p.dev!==parentAfter.dev||p.ino!==parentAfter.ino)throw Error('CPUI signing file changed');
    const key=createPrivateKey({key:bytes.subarray(0,offset),format:'der',type:'pkcs8'});
    if(key.asymmetricKeyType!=='ed25519')throw Error('CPUI signing key type rejected');
    return key;
  } finally {if(bytes)bytes.fill(0);await handle.close();}
}
export function rawPublicKey(privateKey){
  if(privateKey.asymmetricKeyType!=='ed25519')throw Error('CPUI requires Ed25519');
  const der=createPublicKey(privateKey).export({format:'der',type:'spki'}).toString('hex');
  if(!der.startsWith(SPKI_PREFIX)||der.length!==SPKI_PREFIX.length+64)throw Error('Invalid Ed25519 public key');
  return der.slice(SPKI_PREFIX.length);
}
export function envelope(payload,privateKey,expectedRoot){
  if(!/^[0-9a-f]{64}$/.test(expectedRoot)||/^0+$/.test(expectedRoot)||rawPublicKey(privateKey)!==expectedRoot)
    throw Error('Independent CPUI key does not match pinned root');
  const bytes=Buffer.from(JSON.stringify(payload),'utf8');
  if(bytes.length>32768)throw Error('Signed payload exceeds bounds');
  const sig=sign(null,bytes,privateKey);
  if(sig.length!==64||!verify(null,bytes,createPublicKey(privateKey),sig))throw Error('Signature self-check failed');
  return {payload:bytes.toString('base64'),signature:sig.toString('hex')};
}
export function verifyEnvelope(raw,publicHex){
  if(!/^[0-9a-f]{64}$/.test(publicHex)||/^0+$/.test(publicHex))throw Error('Invalid CPUI trust root');
  const env=JSON.parse(raw);
  if(Object.keys(env).sort().join(',')!=='payload,signature'||!/^([0-9a-f]{128})$/.test(env.signature)||typeof env.payload!=='string')throw Error('Invalid envelope');
  const bytes=Buffer.from(env.payload,'base64');
  if(bytes.length===0||bytes.length>32768||bytes.toString('base64')!==env.payload)throw Error('Invalid signed payload');
  const key=createPublicKey({key:Buffer.from(SPKI_PREFIX+publicHex,'hex'),format:'der',type:'spki'});
  if(!verify(null,bytes,key,Buffer.from(env.signature,'hex')))throw Error('Invalid CPUI signature');
  return JSON.parse(bytes.toString('utf8'));
}
export async function verifySignedDistribution(directory,version,commit,publicHex,now){
  const root=await realpath(directory);
  const updater=verifyEnvelope(await readSmall(join(root,'signed-release.json'),65536),publicHex);
  const distribution=verifyEnvelope(await readSmall(join(root,'signed-distribution.json'),65536),publicHex);
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(updater.issued_at)||updater.issued_at<=0||updater.issued_at>now+300||
    !Number.isSafeInteger(updater.expires_at)||updater.expires_at<=now||updater.expires_at<=updater.issued_at||updater.expires_at-updater.issued_at>366*86400)
    throw Error('Invalid release lifetime');
  const expected=await releasePayloads(root,version,commit,updater.notes,updater.issued_at);
  // All signed values, including exact hashes, filenames, platform provenance
  // and immutable source commit, must match freshly hashed staged bytes.
  if(JSON.stringify(updater)!==JSON.stringify(expected.updater)||JSON.stringify(distribution)!==JSON.stringify(expected.distribution))
    throw Error('Signed distribution and candidate bytes/evidence differ');
  return {updater,distribution};
}
async function main(){
  const [operation,directory,version,commit,notesPath]=process.argv.slice(2);
  if(!['--sign-release','--verify-distribution'].includes(operation)||!directory||!version||!commit||(operation==='--sign-release'&&!notesPath))throw Error('Explicit --sign-release <directory> <version> <commit> <notes-file> or --verify-distribution <directory> <version> <commit> required');
  const code=await readFile(new URL('../src/services/update.rs',import.meta.url),'utf8');
  const root=code.match(/^const ROOT_HEX: &str = "([0-9a-f]*)";$/m)?.[1]??'';
  if(!/^[0-9a-f]{64}$/.test(root)||/^0+$/.test(root))throw Error('Independent CPUI production root is not configured');
  const sourceVersion=(await readFile(new URL('../Cargo.toml',import.meta.url),'utf8')).match(/^version = "([^"]+)"$/m)?.[1];
  if(sourceVersion!==version)throw Error('Version is not the checked-out CPUI source version');
  if(operation==='--verify-distribution'){
    await verifySignedDistribution(directory,version,commit,root,Math.floor(Date.now()/1000));
    console.log('Verified both CPUI signatures and exact six distribution assets against CI evidence.');
    return;
  }

  const repo=fileURLToPath(new URL('../../',import.meta.url));
  if(execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim()!==commit||
     execFileSync('git',['status','--porcelain','--untracked-files=normal','--','next-cpui','.github/workflows/next-cpui-ci.yml'],{cwd:repo,encoding:'utf8'}).trim())
    throw Error('Signing requires the exact clean CPUI source commit, including the pinned public root');

  if(process.env.MOOTOOL_CPUI_SIGNING_KEY_ID!=='mootool-next-cpui-ed25519-v1')throw Error('Wrong independent CPUI key ID');
  if(process.env.MOOTOOL_CPUI_SIGNING_KEY_PKCS8_BASE64)throw Error('Private key material must not be passed in the environment');
  const key=await readPrivateSigningKey(process.env.MOOTOOL_CPUI_SIGNING_KEY_FILE);
  if(rawPublicKey(key)!==root)throw Error('Independent CPUI pinned key mismatch');
  const notes=await readSmall(resolve(notesPath),8192);
  const {updater,distribution}=await releasePayloads(directory,version,commit,notes,Math.floor(Date.now()/1000));
  const signedUpdate=envelope(updater,key,root),signedAssets=envelope(distribution,key,root);
  // Publish neither here; write the updater envelope last so a partially
  // prepared staging directory never appears ready for registry replacement.
  await writeFile(join(directory,'signed-distribution.json'),JSON.stringify(signedAssets)+'\n',{flag:'wx',mode:0o644});
  await writeFile(join(directory,'signed-release.json'),JSON.stringify(signedUpdate)+'\n',{flag:'wx',mode:0o644});
  console.log('Signed exact CPUI release metadata and all six distribution asset digests (not published).');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  main().catch(e=>{console.error(e.message);process.exitCode=1;});
}
