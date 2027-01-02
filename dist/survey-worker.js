import {roadGridDivisions as divisions,triangulatedSurface} from './nyc-road-surface.js?v=29';
import * as THREE from './vendor/three.module.js';
export function decodeSurveyTile(buffer,tile,data) {
  const {tileSize,quantization,heightOffset}=data.meta,view=new DataView(buffer);
  const x=tile.x*tileSize,z=tile.z*tileSize;
  if(data.meta.meshFormat!==2){
    if(buffer.byteLength!==tile.faces*18)throw new Error('Building geometry is truncated');
    const source=new Int16Array(buffer);
    const points=new Float32Array(source.length);
    for(let i=0;i<points.length;i+=3){
      points[i]=x+source[i]/quantization;
      points[i+1]=heightOffset+source[i+1]/quantization;
      points[i+2]=z+source[i+2]/quantization;
    }
    return points;
  }
  const meshBytes=view.getUint32(0,true),outlines=view.getUint32(4,true);
  const positions=new Float32Array(tile.faces*9);
  let used=0;
  if(meshBytes){
    const count=view.getUint32(8,true),indices=view.getUint32(12,true),wide=view.getUint8(16);
    const step=wide?4:2;
    if(indices%3||indices*3>positions.length||meshBytes!==9+count*6+indices*step)throw new Error('Invalid indexed survey mesh');
    const verts=new Float32Array(count*3),origin=[x,heightOffset,z];
    for(let axis=0;axis<3;axis++){
      let coord=0;
      for(let i=0;i<count;i++){
        coord+=view.getInt16(17+(axis*count+i)*2,true);
        verts[i*3+axis]=origin[axis]+coord/quantization;
      }
    }
    const start=17+count*6,faces=indices/3;
    const readIndex=(column,row)=>{
      const offset=start+(column*faces+row)*step;
      return wide?view.getInt32(offset,true):view.getInt16(offset,true);
    };
    for(let i=0;i<faces;i++){
      const a=readIndex(0,i),b=a+readIndex(1,i),c=b+readIndex(2,i);
      for(const index of [a,b,c]){
        if(index<0||index>=count)throw new Error('Survey vertex index outside mesh');
        positions[used++]=verts[index*3];
        positions[used++]=verts[index*3+1];
        positions[used++]=verts[index*3+2];
      }
    }
  }
  let offset=8+meshBytes;
  const emit=(a,y,b,v,c,w)=>{
    positions[used++]=a.x;positions[used++]=y;positions[used++]=a.y;
    positions[used++]=b.x;positions[used++]=v;positions[used++]=b.y;
    positions[used++]=c.x;positions[used++]=w;positions[used++]=c.y;
  };
  for(let b=0;b<outlines;b++){
    const count=view.getUint8(offset),height=view.getUint16(offset+1,true)/20;
    offset+=3;
    const outline=[];
    for(let j=0;j<count;j++,offset+=4){
      outline.push(new THREE.Vector2(x+view.getInt16(offset,true)/8,z+view.getInt16(offset+2,true)/8));
    }
    if(outline[0]?.equals(outline.at(-1)))outline.pop();
    if(outline.length<3)continue;
    if(!THREE.ShapeUtils.isClockWise(outline))outline.reverse();
    const grade=outline.map(p=>data.getHeight(p.x,p.y));
    const top=Math.max(grade.reduce((sum,y)=>sum+y,0)/outline.length+height,Math.max(...grade)+1.6);
    for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(outline,[]))emit(outline[c],top,outline[b],top,outline[a],top);
    for(let j=0;j<outline.length;j++){
      const k=(j+1)%outline.length,a=outline[j],b=outline[k];
      emit(a,grade[j]-.22,b,grade[k]-.22,b,top);
      emit(a,grade[j]-.22,b,top,a,top);
    }
  }
  if(offset!==view.byteLength||used>positions.length)throw new Error('Survey outline data is truncated');
  return positions.subarray(0,used);
}


// One queue for the survey grid. Copy only the triangle heights around each
// cell, never the whole city. Oversized outlines take the exact local path.
let worker,id=0,disabled=false;
const jobs=new Map();
export async function streamSurvey(buffer,tile,data,signal,yieldFrame){
  const {tileSize,quantization,heightOffset,meshFormat}=data.meta;
  if(disabled||typeof Worker==='undefined')return decodeSurveyTile(buffer,tile,data);
  const step=tileSize/divisions,halo=8,side=divisions+halo*2+1;
  const grades=new Float64Array(meshFormat===2&&new DataView(buffer).getUint32(4,true)?side*side:0);
  for(let j=0;j<side&&grades.length;j++){
    if(yieldFrame&&!(j%8)){await yieldFrame();signal.throwIfAborted();}
    for(let i=0;i<side;i++)grades[j*side+i]=data.getHeight((tile.x*divisions+i-halo)*step,(tile.z*divisions+j-halo)*step);
  }
  try{
    if(!worker){
      worker=new Worker(new URL('./survey-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data:{key,points}})=>jobs.get(key)?.(points);
      worker.onerror=()=>{
        disabled=true;worker.terminate();worker=null;
        for(const finish of jobs.values())finish(null);
      };
    }
    signal.throwIfAborted();
    const key=++id;
    const points=await new Promise((resolve,reject)=>{
      const stop=()=>{jobs.delete(key);reject(signal.reason);};
      jobs.set(key,value=>{jobs.delete(key);signal.removeEventListener('abort',stop);resolve(value);});
      signal.addEventListener('abort',stop,{once:true});
      try{
        worker.postMessage({key,buffer,tile:{x:tile.x,z:tile.z,faces:tile.faces},grades,side,halo,meta:{tileSize,quantization,heightOffset,meshFormat}},[grades.buffer]);
      }catch{jobs.get(key)(null);}
    });
    if(points)return points;
  }catch(err){if(signal.aborted)throw err;disabled=true;}
  return decodeSurveyTile(buffer,tile,data);
}
if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=({data:{key,buffer,tile,grades,side,halo,meta}})=>{
    const step=meta.tileSize/divisions;
    const getHeight=triangulatedSurface((x,z)=>{
      const i=Math.round(x/step)-tile.x*divisions+halo,j=Math.round(z/step)-tile.z*divisions+halo;
      if(i<0||j<0||i>=side||j>=side)throw Error('Outside halo');
      return grades[j*side+i];
    },step);
    try{
      const points=decodeSurveyTile(buffer,tile,{meta,getHeight});
      self.postMessage({key,points},[points.buffer]);
    }catch{self.postMessage({key,points:null});}
  };
}
