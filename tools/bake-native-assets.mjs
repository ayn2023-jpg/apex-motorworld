import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {gunzipSync, gzipSync} from 'node:zlib';
import {commercialTraffic} from '../dist/commercial-traffic.js';
import {MeshoptDecoder} from '../dist/vendor/meshopt_decoder.module.js';

const out=new URL('../vehicles/baked/',import.meta.url);
await mkdir(out,{recursive:true});
await MeshoptDecoder.ready;
for(const name of ['daf-xf','zedone']){
  const source=gunzipSync(await readFile(new URL('../dist/assets/imported/'+name+'.glb.gz',import.meta.url)));
  const jsonLength=source.readUInt32LE(12);
  const doc=JSON.parse(source.toString('utf8',20,20+jsonLength));
  const payload=source.subarray(28+jsonLength);
  const pieces=[];
  let position=0;
  for(const view of doc.bufferViews){
    const coding=view.extensions?.EXT_meshopt_compression;
    const data=coding?Buffer.alloc(coding.count*coding.byteStride):
      payload.subarray(view.byteOffset??0,(view.byteOffset??0)+view.byteLength);
    if(coding){
      const input=payload.subarray(coding.byteOffset??0,(coding.byteOffset??0)+coding.byteLength);
      MeshoptDecoder.decodeGltfBuffer(data,coding.count,coding.byteStride,input,coding.mode,coding.filter);
      delete view.extensions.EXT_meshopt_compression;
      if(!Object.keys(view.extensions).length)delete view.extensions;
    }
    view.buffer=0;view.byteOffset=position;view.byteLength=data.length;
    const padding=Buffer.alloc((4-data.length%4)%4);
    pieces.push(data,padding);position+=data.length+padding.length;
  }
  doc.buffers=[{byteLength:position}];
  for(const key of ['extensionsRequired','extensionsUsed']){
    doc[key]=doc[key]?.filter(entry=>entry!=='EXT_meshopt_compression');
  }
  let metadata=Buffer.from(JSON.stringify(doc));
  metadata=Buffer.concat([metadata,Buffer.alloc((4-metadata.length%4)%4,32)]);
  const header=Buffer.alloc(20),binHeader=Buffer.alloc(8);
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+metadata.length+position,8);
  header.writeUInt32LE(metadata.length,12);header.write('JSON',16);
  binHeader.writeUInt32LE(position);binHeader.writeUInt32LE(0x004e4942,4);
  const archive=Buffer.concat([header,metadata,binHeader,...pieces]);
  await writeFile(new URL(name+'.glb.gz',out),gzipSync(archive,{level:6}));
}

const truck=commercialTraffic().find(model=>model.kind==='truck');
if(!truck)throw new Error('Missing original delivery truck');
const fields=[truck.position,truck.normal,truck.color,truck.index];
const head=Buffer.alloc(8);
head.writeUInt32LE(truck.position.length/3);
head.writeUInt32LE(truck.index.length,4);
await writeFile(new URL('delivery-truck.bin.gz',out),gzipSync(Buffer.concat([
  head,...fields.map(view=>Buffer.from(view.buffer,view.byteOffset,view.byteLength)),
])));
