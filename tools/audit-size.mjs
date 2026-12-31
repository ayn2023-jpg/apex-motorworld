import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const groups={},files=execFileSync('git',['ls-files','-z','dist','desktop'],{maxBuffer:1e7}).toString().split('\0').filter(Boolean);
let bytes=0;
for(const path of files){
 const size=fs.statSync(path).size;
 const key=path.startsWith('dist/assets/')?path.split('/')[2]:'runtime';
 const group=groups[key]??={files:0,bytes:0};group.files++;group.bytes+=size;bytes+=size;
}
const id=process.argv[2];
const report={id,base:'Hudson 1.10.16',scope:'Tracked dist and desktop payload, excluding installer runtime',files:files.length,bytes,groups};
if(id&&/^v0\.[1-4]\.0-\w+$/.test(id)){
 fs.mkdirSync('build-manifests',{recursive:true});
 fs.writeFileSync('build-manifests/'+id+'.json',JSON.stringify(report,null,2)+'\n');
}
console.log(id,files.length,bytes);if(bytes>=4e9)throw Error('Payload exceeds install budget');
