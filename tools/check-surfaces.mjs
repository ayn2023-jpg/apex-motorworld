import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {catalog} from '../dist/surface-catalog.js';
import {rough} from '../dist/surface-roughness.js';
const ids=Object.values(catalog).flat(),seen=new Set();
const read=id=>readFileSync(new URL('../dist/assets/surfaces/'+id+'.webp',import.meta.url));
function check(id){
  const file=read(id);
  assert.match(file.toString('ascii',8,16),/^WEBPVP8[ X]$/,id);
  assert.equal(file.readUInt32LE(4)+8,file.length,id);
  if(file[15]===88){for(const i of [24,27])assert.equal(file.readUIntLE(i,3)+1,1024,id);}
  else for(const i of [26,28])assert.equal(file.readUInt16LE(i)&16383,1024,id);
  return createHash('sha256').update(file).digest('hex');
}
for(const id of ids)seen.add(check(id));
assert.equal(seen.size,ids.length);
assert.ok(ids.length>=800&&rough.size===799);
for(const id of ids)check('normal/'+id);
for(const id of rough){assert.ok(ids.includes(id));check('rough/'+id);}
assert.equal(read('facades').toString('ascii',8,12),'WEBP');
console.log('Unique 1K colors',seen.size,'roughness maps and 800 normals, roughness count',rough.size);
