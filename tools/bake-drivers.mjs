// Bake seated, texture-coloured traffic LODs from the playable rigs.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
const {chromium}=await import(process.env.GT_PLAYWRIGHT||'playwright');
const server=spawn(process.execPath,['tools/serve.mjs'],{env:{...process.env,APEX_HOST:'127.0.0.1',PORT:'4196'},windowsHide:true});
let browser;
try{
  await new Promise((r,j)=>{server.stdout.once('data',r);server.once('exit',j)});
  browser=await chromium.launch({executablePath:process.env.GT_CHROME,headless:true});
  for(const which of [2,3,4,5,6,7]){
    const p=await browser.newPage();
    await p.goto('http://127.0.0.1:4196/on-foot.js');
    const data=await p.evaluate(async i=>{
      const T=await import('/vendor/three.module.js'),{prepareDriver,drivers}=await import('/on-foot.js');
      const {GLTFLoader}=await import('/vendor/loaders/GLTFLoader.js'),{drivePose}=await import('/aim-rig.js');
      const gltf=await new GLTFLoader().loadAsync('./assets/people/'+drivers[i].file+'.glb');
      const actor=prepareDriver(i,gltf);
      const cabin={body:new T.Object3D(),driver:new T.Vector3(),wheelCenter:new T.Vector3(0,-.34,.58),steeringAxis:new T.Vector3(0,-.3,.954)};
      drivePose(actor,cabin,.1,0,i);actor.root.updateMatrixWorld(true);
      const v=new T.Vector3(),points=[],colors=[],tris=[],cells=new Map(),seen=new Set();
      actor.root.traverseVisible(skin=>{
        if(!skin.isSkinnedMesh)return;
        const {position,uv}=skin.geometry.attributes,idx=skin.geometry.index?.array;
        const tex=skin.material.map,canvas=document.createElement('canvas');
        let pixels;
        if(tex){
          canvas.width=Math.min(1024,tex.image.width);canvas.height=Math.min(1024,tex.image.height);
          const ctx=canvas.getContext('2d');ctx.drawImage(tex.image,0,0,canvas.width,canvas.height);
          pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        }
        const ids=new Int32Array(position.count).fill(-1);
        const c=new T.Color();
        for(let j=0;j<ids.length;j++){
          skin.getVertexPosition(j,v).applyMatrix4(skin.matrixWorld);if(v.y<-.56)continue;
          const scale=v.y>-.135?45:28;
          const key=Math.round(v.x*scale)*65536+Math.round(v.y*scale)*256+Math.round(v.z*scale);
          c.copy(skin.material.color);
          if(pixels&&uv){
            const u=uv.getX(j),w=uv.getY(j);
            const off=4*(Math.floor((u-Math.floor(u))*canvas.width)+Math.floor((w-Math.floor(w))*canvas.height)*canvas.width);
            if(pixels[off+3]<100)continue;
            c.setRGB(pixels[off]/255,pixels[off+1]/255,pixels[off+2]/255,T.SRGBColorSpace).multiply(skin.material.color);
          }
          if(!cells.has(key)){cells.set(key,points.length);points.push([0,0,0,0]);colors.push([0,0,0]);}
          const n=ids[j]=cells.get(key),a=points[n],b=colors[n];
          a[0]+=v.x;a[1]+=v.y;a[2]+=v.z;a[3]++;b[0]+=c.r;b[1]+=c.g;b[2]+=c.b;
        }
        for(let k=0;k<(idx?.length??ids.length);k+=3){
          const a=ids[idx?.[k]??k],b=ids[idx?.[k+1]??k+1],c=ids[idx?.[k+2]??k+2];
          if(a<0||b<0||c<0||a===b||a===c||b===c)continue;
          const key=[a,b,c].sort((a,b)=>a-b).join(',');
          if(seen.has(key))continue;
          seen.add(key);tris.push(a,b,c);
        }
      });
      const quant=(v,n)=>v.flatMap((a,i)=>a.slice(0,3).map(x=>Math.round(n*x/points[i][3])));
      return {p:quant(points,1000),c:quant(colors,255),tris};
    },which);
    console.log(which,data.p.length/3,data.tris.length/3);
    if(data.tris.length<100||data.p.length>196605)throw Error('Invalid driver');
    const block=[new Uint32Array([data.p.length/3,data.tris.length]),new Int16Array(data.p),new Uint16Array(data.tris),new Uint8Array(data.c)];
    fs.writeFileSync('dist/assets/people/seat-'+which+'.bin',Buffer.concat(block.map(a=>Buffer.from(a.buffer))));
    await p.close();
  }
}finally{await browser?.close();server.kill()}
