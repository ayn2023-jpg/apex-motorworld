const label=new TextDecoder('latin1'), text=new TextDecoder();

function imageBlob(payload){
  const mime=payload[0]===0x89&&payload[1]===0x50?'image/png':payload[0]===0xff&&payload[1]===0xd8?'image/jpeg':null;
  return mime?new Blob([payload],{type:mime}):undefined;
}

function oggPicture(encoded){
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const view=new DataView(bytes.buffer);
  if(bytes.length<32)return;
  const mimeEnd=8+view.getUint32(4);
  if(mimeEnd+4>bytes.length)return;
  const dimensions=mimeEnd+4+view.getUint32(mimeEnd);
  if(dimensions+20>bytes.length)return;
  const length=view.getUint32(dimensions+16),start=dimensions+20;
  if(start+length<=bytes.length)return imageBlob(bytes.subarray(start,start+length));
}

async function readOggTags(file){
  const bytes=new Uint8Array(await file.slice(0,4*1024*1024).arrayBuffer());
  let packet=[],offset=0;
  while(offset+27<=bytes.length&&label.decode(bytes.subarray(offset,offset+4))==='OggS'){
    const count=bytes[offset+26];
    let cursor=offset+27+count;
    if(cursor>bytes.length)break;
    for(let i=0;i<count;i++){
      const size=bytes[offset+27+i];
      if(cursor+size>bytes.length)return {};
      packet.push(bytes.subarray(cursor,cursor+size));cursor+=size;
      if(size===255)continue;
      if(label.decode(packet[0].subarray(0,8))==='OpusTags'){
        const comments=new Uint8Array(packet.reduce((total,chunk)=>total+chunk.length,0));
        let at=0;
        for(const chunk of packet){comments.set(chunk,at);at+=chunk.length;}
        return decodeComments(comments);
      }
      packet=[];
    }
    offset=cursor;
  }
  return {};
}

function decodeComments(bytes){
  const view=new DataView(bytes.buffer);
  if(bytes.length<16)return {};
  let at=12+view.getUint32(8,true);
  if(at+4>bytes.length)return {};
  const count=view.getUint32(at,true),tags={};at+=4;
  for(let i=0;i<count&&at+4<=bytes.length;i++){
    const size=view.getUint32(at,true);at+=4;
    if(at+size>bytes.length)break;
    const entry=text.decode(bytes.subarray(at,at+size)),split=entry.indexOf('=');
    at+=size;
    if(split<0)continue;
    const key=entry.slice(0,split).toUpperCase(),value=entry.slice(split+1);
    if(key==='TITLE')tags.title=value;
    if(key==='ARTIST')tags.artist=value;
    if(key==='ALBUM')tags.album=value;
    if(key==='METADATA_BLOCK_PICTURE'&&!tags.cover){
      try{tags.cover=oggPicture(value);}catch{ /* The text tags still work without art. */ }
    }
  }
  return tags;
}

function* atoms(bytes,start=0,end=bytes.length){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  while(start+8<=end){
    const type=label.decode(bytes.subarray(start+4,start+8));
    let size=view.getUint32(start),header=8;
    if(size===1&&start+16<=end){size=Number(view.getBigUint64(start+8));header=16;}
    if(size===0)size=end-start;
    if(size<header||start+size>end)return;
    yield {type,start:start+header,end:start+size};
    start+=size;
  }
}

export async function readMusicTags(file){
  if(/\.(?:opus|ogg)$/i.test(file.name))return readOggTags(file);
  if(!/\.m4a$/i.test(file.name))return {};
  let offset=0;
  while(offset+8<=file.size){
    const header=await file.slice(offset,offset+16).arrayBuffer();
    const view=new DataView(header),type=label.decode(new Uint8Array(header,4,4));
    let size=view.getUint32(0),skip=8;
    if(size===1&&header.byteLength===16){size=Number(view.getBigUint64(8));skip=16;}
    if(size===0)size=file.size-offset;
    if(size<skip||offset+size>file.size)return {};
    if(type==='moov'){
      if(size>8*1024*1024)return {};
      const bytes=new Uint8Array(await file.slice(offset+skip,offset+size).arrayBuffer());
      const children=(parent,type,skip=0)=>[...atoms(bytes,parent.start+skip,parent.end)].find(atom=>atom.type===type);
      const root={start:0,end:bytes.length};
      const user=children(root,'udta');
      const meta=children(user??root,'meta');
      const list=meta&&children(meta,'ilst',4);
      const tags={};
      if(!list)return tags;
      for(const item of atoms(bytes,list.start,list.end)){
        const data=children(item,'data');
        if(!data||data.start+8>data.end)continue;
        const payload=bytes.subarray(data.start+8,data.end);
        if(item.type==='©nam')tags.title=text.decode(payload).trim();
        if(item.type==='©ART')tags.artist=text.decode(payload).trim();
        if(item.type==='©alb')tags.album=text.decode(payload).trim();
        if(item.type==='covr')tags.cover=imageBlob(payload);
      }
      return tags;
    }
    offset+=size;
  }
  return {};
}
