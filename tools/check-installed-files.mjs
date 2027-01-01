// Compare the packaged game tree with the installed copy in bounded memory.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const [source,installed]=process.argv.slice(2);
assert(source && installed && path.resolve(source)!==path.resolve(installed));
const left=Buffer.allocUnsafe(1024*1024),right=Buffer.allocUnsafe(left.length);
let files=0,total=0;
function compare(rel){
  const src=path.join(source,rel),dst=path.join(installed,rel);
  const size=fs.statSync(src).size;
  assert.equal(fs.statSync(dst).size,size,rel+' size mismatch');
  const a=fs.openSync(src,'r');
  try{
    const b=fs.openSync(dst,'r');
    try{
      for(let pos=0;pos<size;pos+=left.length){
        const n=Math.min(size-pos,left.length);
        assert.equal(fs.readSync(a,left,0,n,pos),n,rel);
        assert.equal(fs.readSync(b,right,0,n,pos),n,rel);
        assert(left.subarray(0,n).equals(right.subarray(0,n)),rel+' mismatch near '+pos);
      }
    }finally{fs.closeSync(b);}
  }finally{fs.closeSync(a);}
  files++;total+=size;
}
function visit(dir){
  for(const entry of fs.readdirSync(path.join(source,dir),{withFileTypes:true})){
    const rel=path.join(dir,entry.name);
    if(entry.isDirectory())visit(rel);
    else compare(rel);
  }
}
visit('');
for(const file of ['survey.pak','flight-clouds.js','assets/gt-materials/billows.bin','assets/gt-materials/flight-blue.bin'])
  assert(fs.statSync(path.join(source,file)).size>0,file);
console.log('Verified',files,'installed game files,',total,'bytes identical.');
