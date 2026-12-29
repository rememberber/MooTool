import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,copyFileSync,readdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const resource=resolve(root,'../../Sources/MooToolNextCore/Resources');
const result=await build({absWorkingDir:root,stdin:{contents:"import {XMLBuilder,XMLParser,XMLValidator} from 'fast-xml-parser'; globalThis.fxp={XMLBuilder,XMLParser,XMLValidator};",resolveDir:root,sourcefile:'native-xml-entry.js'},bundle:true,platform:'browser',target:'es2020',format:'iife',minify:true,legalComments:'none',write:false,metafile:true});
const bundle=result.outputFiles[0].contents;
const lock=JSON.parse(readFileSync(resolve(root,'package-lock.json'),'utf8'));
const names=['fast-xml-parser','fast-xml-builder','@nodable/entities','is-unsafe','path-expression-matcher','strnum','xml-naming','anynum'];
for(const source of Object.keys(result.metafile.inputs)){
  if(source.startsWith('node_modules/')&&!names.some(n=>source.startsWith('node_modules/'+n+'/')))throw Error('Unreviewed XML dependency: '+source);
}
const existing=JSON.parse(readFileSync(resolve(resource,'parser-versions.json'),'utf8'));
const packages=existing.filter(p=>!names.includes(p.name));
for(const name of names){
  const path=resolve(root,'node_modules',name);
  const pkg=JSON.parse(readFileSync(resolve(path,'package.json'),'utf8'));
  const locked=lock.packages['node_modules/'+name];
  const metadata={name,version:pkg.version,license:pkg.license,repository:pkg.repository,integrity:locked.integrity};
  if(name==='@nodable/entities'){
    // This package omits its license from npm. The exact published gitHead
    // ac48e7ea591da372be023a481875c747535812b3 supplies this reviewed copy.
    const license=resolve(root,'nodable-entities-LICENSE.txt');
    if(pkg.version!=='3.1.0'||createHash('sha256').update(readFileSync(license)).digest('hex')!=='750cb3fb6362804957ef52caaf9b5c824015be44d494637330d7cd8834d31d40')throw Error('Review upstream license');
    copyFileSync(license,resolve(resource,'nodable-entities-LICENSE.txt'));
    metadata.licenseSource='https://github.com/nodable/val-parsers/blob/ac48e7ea591da372be023a481875c747535812b3/LICENSE';
  }else{
    const files=readdirSync(path).filter(n=>/^licen[cs]e(?:\.[a-z]+)?$/i.test(n));
    if(files.length!==1)throw Error('Expected unique license for '+name);
    copyFileSync(resolve(path,files[0]),resolve(resource,name+'-LICENSE.txt'));
  }
  if(name==='fast-xml-parser'){
    metadata.bundleSHA256=createHash('sha256').update(bundle).digest('hex');
    metadata.sourceInputs=Object.keys(result.metafile.inputs);
  }
  packages.push(metadata);
}
writeFileSync(resolve(resource,'fast-xml-parser.js'),bundle);
writeFileSync(resolve(resource,'parser-versions.json'),JSON.stringify(packages,null,2)+'\n');
console.log(packages.map(p=>[p.name,p.version,p.bundleSHA256||null]));
