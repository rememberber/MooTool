import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const resource=resolve(root,process.env.SM2_OUTPUT||'../../Sources/MooToolNextCore/Resources');
mkdirSync(resource,{recursive:true});
const plugin={name:'native-only-random',setup(b){
  b.onResolve({filter:/^(node:)?crypto$/},args=>({path:'no-node-crypto',namespace:'native-crypto'}));
  b.onLoad({filter:/.*/,namespace:'native-crypto'},()=>({contents:"throw new Error('Native-only cryptography: no Node runtime'); export const webcrypto=undefined;",loader:'js'}));
}};
const result=await build({absWorkingDir:root,stdin:{contents:"import {sm2} from 'sm-crypto-v2'; globalThis.sm2=sm2;",resolveDir:root,sourcefile:'native-sm2-entry.js'},bundle:true,platform:'browser',target:'es2020',format:'iife',minify:true,legalComments:'none',write:false,metafile:true,plugins:[plugin]});
const bundle=result.outputFiles[0].contents;
writeFileSync(resolve(resource,'sm2.js'),bundle);
const lock=JSON.parse(readFileSync(resolve(root,'package-lock.json'),'utf8'));
const packages=['sm-crypto-v2','@noble/curves','@noble/hashes','@noble/ciphers'].map(name=>{
  const data=lock.packages['node_modules/'+name], folder=resolve(root,'node_modules',name);
  const license=name==='sm-crypto-v2'?'LICENCE_MIT':'LICENSE';
  copyFileSync(resolve(folder,license),resolve(resource,name.replace('/','-')+'-LICENSE.txt'));
  return {name,version:data.version,integrity:data.integrity,license:JSON.parse(readFileSync(resolve(folder,'package.json'),'utf8')).license};
});
const meta={bundleSHA256:createHash('sha256').update(bundle).digest('hex'),packages,sourceInputs:Object.keys(result.metafile.inputs),adaptations:['Use pinned sm-crypto-v2 SM2 APIs only; native Security.framework CSPRNG exposed via globalThis.crypto; Node fallback disabled']};
writeFileSync(resolve(resource,'sm2-versions.json'),JSON.stringify(meta,null,2)+'\n');
console.log({bundleSHA256:meta.bundleSHA256,bytes:bundle.length,packages});
