import {closeSync,openSync,readSync} from 'node:fs';

function dimensions(path){
  const buffer=Buffer.allocUnsafe(65536),fd=openSync(path,'r');
  let length;
  try{length=readSync(fd,buffer,0,buffer.length,0);}finally{closeSync(fd);}
  if(length>24&&buffer.readUInt32BE(0)===0x89504e47)return [buffer.readUInt32BE(16),buffer.readUInt32BE(20)];
  if(length<4||buffer.readUInt16BE(0)!==0xffd8)return [256,256];
  let pos=2;
  while(pos+8<length&&buffer[pos]===255){
    const marker=buffer[pos+1];
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){
      return [buffer.readUInt16BE(pos+7),buffer.readUInt16BE(pos+5)];
    }
    const size=buffer.readUInt16BE(pos+2);
    if(size<2)break;
    pos+=2+size;
  }
  return [256,256];
}

const border=4,limit=2048;
const pow2=value=>2**Math.ceil(Math.log2(Math.max(32,value)));
export function photoAtlases(paths,key){
  const queue=paths.map(path=>{
    const [width,height]=dimensions(path);
    const scale=Math.min(1,768/Math.max(width,height,1));
    return {path,w:Math.max(8,Math.round(width*scale)),h:Math.max(8,Math.round(height*scale))};
  }).sort((a,b)=>b.h-a.h||b.w-a.w);
  const sheets=[];
  for(const image of queue){
    const w=image.w+border*2,h=image.h+border*2;
    let sheet,row;
    for(const candidate of sheets){
      const fit=candidate.rows.find(r=>r.height>=h&&r.x+w<=limit);
      if(fit){sheet=candidate;row=fit;break;}
      if(candidate.height+h<=limit){sheet=candidate;break;}
    }
    if(!sheet){
      sheet={name:`t${key}_${sheets.length}.jpg`,width:0,height:0,images:[],rows:[]};
      sheets.push(sheet);
    }
    if(!row){
      row={x:0,y:sheet.height,height:h};
      sheet.rows.push(row);sheet.height+=h;
    }
    sheet.images.push({...image,x:row.x+border,y:row.y+border});
    row.x+=w;sheet.width=Math.max(sheet.width,row.x);
  }
  return sheets.map(({rows,...sheet})=>({...sheet,width:pow2(sheet.width),height:pow2(sheet.height),border}));
}
