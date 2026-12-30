// Bake compact traffic meshes from the same garage assets with the game loader.
// Run from the repository root with GT_CHROME and GT_PLAYWRIGHT set as for check-world.
import {spawn} from 'node:child_process';
import {gzipSync} from 'node:zlib';
import fs from 'node:fs';
import {cars} from '../dist/data.js';
const {chromium}=await import(process.env.GT_PLAYWRIGHT||'playwright');
const server=spawn(process.execPath,['tools/serve.mjs'],{env:{...process.env,APEX_HOST:'127.0.0.1',PORT:'4196'},windowsHide:true});
let browser;
try{
 await new Promise((r,j)=>{server.stdout.once('data',r);server.once('exit',j)});
 browser=await chromium.launch({executablePath:process.env.GT_CHROME,headless:true});
 for(const car of cars){
   if(car.commercial||['vesper','lotus-77','c44'].includes(car.id)||process.argv.length>2&&!process.argv.includes(car.id))continue;
   const p=await browser.newPage();
   try{
    await p.goto('http://127.0.0.1:4196/on-foot.js');
    const {data,info}=await p.evaluate(async car=>{
      const T=await import('/vendor/three.module.js'),{loadVehicleVisual}=await import('/cars.js');
      const v=await loadVehicleVisual(car),hubs=[],groups=[],wheel=v.root.getObjectByName('Running gear');
      v.root.updateMatrixWorld(true);
      for(const pivot of wheel.children){
        const c=pivot.position;
        const r=new T.Box3().setFromObject(pivot,true).getSize(new T.Vector3()).y*.5;
        hubs.push([c.x,c.y,c.z,(c.z>0?1:-1)/r]);
      }
      v.root.traverseVisible(m=>{
        if(!m.isMesh||m.name==='Thermal rotor')return;
        let ancestor=m;while(ancestor&&ancestor.parent!==wheel)ancestor=ancestor.parent;
        const hub=wheel.children.indexOf(ancestor)+1;
        const mat=[].concat(m.material)[0];
        if(!mat.color||mat.visible===false||mat.opacity<.02)return;
        const glass=!hub&&mat.transparent&&mat.opacity<.95;
        const painted=!hub&&!glass&&/paint|^body$|carbody|bodywork/i.test(mat.name);
        const c=glass?[.07,.13,.16]:painted?[.77,.79,.83]:mat.color.toArray().map(x=>Math.min(.62,x*(mat.map?.36:1)));
        if(!m.geometry.attributes.normal)m.geometry.computeVertexNormals();
        groups.push({m,c,code:hub+(glass?16:painted?32:0)});
      });
      const xyz=new T.Vector3(),n=new T.Vector3(),normalMatrix=new T.Matrix3();
      function bake(cell){
        const positions=[],normals=[],colors=[],labels=[],tri=[],grid=new Map();
        for(const {m,c,code} of groups){
          const g=m.geometry,attr=g.attributes.position,remap=new Int32Array(attr.count);
          const index=g.index?.array;
          normalMatrix.getNormalMatrix(m.matrixWorld);
          for(let i=0;i<attr.count;i++){
            xyz.fromBufferAttribute(attr,i).applyMatrix4(m.matrixWorld);
            const k=Math.round(xyz.x/cell)+512*Math.round(xyz.y/cell)+262144*(Math.round(xyz.z/cell)+512*code);
            let j=grid.get(k);
            if(j===undefined){
              j=positions.length/3;grid.set(k,j);
              positions.push(xyz.x,xyz.y,xyz.z);normals.push(0,0,0);colors.push(...c);labels.push(code);
            }
            remap[i]=j;
            n.fromBufferAttribute(g.attributes.normal,i).applyMatrix3(normalMatrix);
            normals[j*3]+=n.x;normals[j*3+1]+=n.y;normals[j*3+2]+=n.z;
          }
          for(let i=0;i<(index?.length??attr.count);i+=3){
            const a=remap[index?index[i]:i],b=remap[index?index[i+1]:i+1],c=remap[index?index[i+2]:i+2];
            if(a!==b&&a!==c&&b!==c)tri.push(a,b,c);
          }
        }
        return {positions,normals,colors,labels,tri};
      }
      let cell=car.importedLength?.052:.034,mesh=bake(cell);
      while(mesh.tri.length>96000||mesh.labels.length>39000){cell*=1.25;mesh=bake(cell);}
      const {positions,normals,colors,labels,tri}=mesh;
      for(let i=0;i<normals.length;i+=3)n.fromArray(normals,i).normalize().multiplyScalar(127).toArray(normals,i);
      const arrays=[new Uint32Array([labels.length,tri.length]),new Float32Array([v.size.width,v.size.height,v.size.length]),
        new Float32Array(positions),new Int8Array(normals),new Uint8Array(colors.map(x=>Math.round(x*255))),new Uint16Array(tri),
        new Uint8Array(labels),new Float32Array(hubs.flat())];
      let str='';
      for(const a of arrays){const u=new Uint8Array(a.buffer);for(let i=0;i<u.length;i+=8192)str+=String.fromCharCode(...u.subarray(i,i+8192));}
      return {data:btoa(str),info:[labels.length,tri.length/3,hubs.length,labels.filter(x=>x===32).length,labels.filter(x=>x===16).length]};
    },car);
    console.log(car.id,...info);
    if(info[2]!==4||info[0]<500)throw Error('Invalid geometry');
    fs.writeFileSync('dist/assets/cars/traffic-'+car.model+'.bin.gz',gzipSync(Buffer.from(data,'base64')));
   }catch(e){console.error(car.id,e.message);process.exitCode=1;}finally{await p.close();}
 }
}finally{await browser?.close();server.kill()}
