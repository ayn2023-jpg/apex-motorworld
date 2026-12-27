// Preserve the original game URLs. Consolidate thousands of small compressed
// survey tiles without decompressing, transcoding or simplifying any geometry.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../dist/',import.meta.url));
const target=path.resolve(process.argv[2]||'.');
if(fs.existsSync(target)||target.startsWith(root))throw Error('Supply a new staging directory outside dist.');
fs.mkdirSync(target,{recursive:true});
const index=Object.create(null), digest=createHash('sha256');
let offset=0,loose=0;
const pack=path.join(target,'survey.pak'), fd=fs.openSync(pack,'wx');
function visit(rel){
  for(const entry of fs.readdirSync(path.join(root,rel),{withFileTypes:true})){
    const key=path.posix.join(rel,entry.name),src=path.join(root,key),dst=path.join(target,key);
    if(entry.isDirectory()){
      fs.mkdirSync(dst);
      visit(key);
    }else if(!entry.isFile())throw Error('Unexpected asset type '+key);
    else if(key.endsWith('.bin.gz')){
      const bytes=fs.readFileSync(src);
      if(bytes[0]!==31||bytes[1]!==139)throw Error('Invalid tile '+key);
      if(fs.writeSync(fd,bytes)!==bytes.length)throw Error('Short write '+key);
      index[key]=[offset,bytes.length];
      offset+=bytes.length;
      digest.update(bytes);
    }else if(!/\.(exe|sha256)$/i.test(key)){
      fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL);
      loose++;
    }
  }
}
try {visit('')} finally {fs.closeSync(fd)}
const check=createHash('sha256');
for await(const chunk of fs.createReadStream(pack))check.update(chunk);
if(Object.keys(index).length<12364||fs.statSync(pack).size!==offset||check.digest('hex')!==digest.digest('hex'))
  throw Error('Incomplete or corrupt survey pack');
fs.writeFileSync(path.join(target,'survey-index.json'),JSON.stringify(index),{flag:'wx'});
console.log('Verified',Object.keys(index).length,'tiles in',offset,'bytes and copied',loose,'game files.');
