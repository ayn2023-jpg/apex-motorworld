import * as THREE from './vendor/three.module.js';

export function addStreetSigns(scene,data,night){
  if(!data.streetSigns?.records.length)return ()=>{};
  const {names,records}=data.streetSigns,buckets=new Map();
  for(const r of records){
    const k=(Math.floor(r[0]/96)*65536)+Math.floor(r[1]/96);
    if(!buckets.has(k))buckets.set(k,[]);
    buckets.get(k).push(r);
  }
  const group=new THREE.Group();group.name='NYC street name signs';scene.add(group);
  const poleGeometry=new THREE.CylinderGeometry(.035,.054,3.06,8),bladeGeometry=new THREE.PlaneGeometry(1,.25);
  const metal=new THREE.MeshStandardMaterial({color:0x777e79,metalness:.35,roughness:.63});
  const slots=Array.from({length:64},()=>{
    const stand=new THREE.Group(),pole=new THREE.Mesh(poleGeometry,metal);
    pole.position.y=1.53;stand.visible=false;stand.add(pole);group.add(stand);
    const blades=Array.from({length:2},()=>{
      const blade=new THREE.Mesh(bladeGeometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide,color:night?0xbdd2bc:0xf6fff5}));
      // Each face uses its own orientation so approaching drivers see legible text.
      const other=new THREE.Mesh(bladeGeometry,blade.material);
      other.rotation.y=Math.PI;other.position.z=-.004;blade.add(other);
      blade.material.side=THREE.FrontSide;stand.add(blade);
      return blade;
    });
    return {stand,blades};
  });
  const maps=new Map();
  function texture(label){
    if(maps.has(label))return maps.get(label);
    const canvas=document.createElement('canvas');canvas.width=512;canvas.height=116;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#075643';ctx.fillRect(0,0,512,116);
    ctx.strokeStyle='#d8e6cd';ctx.lineWidth=4;ctx.strokeRect(5,5,502,106);
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#eef4e9';
    ctx.font='bold 65px Arial, sans-serif';ctx.fillText(label,256,59,480);
    const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=6;maps.set(label,tex);
    return tex;
  }
  function site(record){
    const [x,z,,direction]=record,yaw=direction*.01;
    for(const along of [4,8,0,12]){
      for(const side of [4.5,-4.5,6,-6,8.5,-8.5,11,-11,13,-13]){
        const fx=Math.sin(yaw),fz=Math.cos(yaw),tx=x+fx*along+fz*side,tz=z+fz*along-fx*side;
        if([1,3,4].includes(data.getCell(tx,tz))&&data.getCell(tx,tz,true)!==0)return [tx,tz];
      }
    }
    return null;
  }
  let cx=Infinity,cz=Infinity;
  return player=>{
    if(Math.hypot(player.x-cx,player.z-cz)<21)return;
    cx=player.x;cz=player.z;
    const x=Math.floor(cx/96),z=Math.floor(cz/96),eligible=[];
    for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++)for(const r of buckets.get((x+i)*65536+z+j)??[]){
      const d=Math.hypot(r[0]-cx,r[1]-cz);
      if(d<210)eligible.push({r,d});
    }
    const used=new Set();
    let count=0;
    for(const {r} of eligible.sort((a,b)=>a.d-b.d)){
      if(count===slots.length)break;
      const anchor=site(r);
      if(!anchor)continue;
      const {stand,blades}=slots[count++],y=data.getHeight(...anchor);
      stand.visible=Number.isFinite(y);stand.position.set(anchor[0],y,anchor[1]);
      for(const [j,blade] of blades.entries()){
        const i=2+j*2,label=names[r[i]];
        blade.visible=!!label;
        if(!label)continue;
        const map=texture(label);used.add(label);
        blade.material.map=map;blade.material.needsUpdate=true;
        blade.scale.x=Math.min(2.5,Math.max(1.14,label.length*.105));
        blade.rotation.y=r[i+1]*.01+Math.PI*.5;
        blade.position.set(0,3.10+j*.28,0);
      }
    }
    for(let i=count;i<slots.length;i++)slots[i].stand.visible=false;
    for(const [key,map] of maps){if(!used.has(key)){map.dispose();maps.delete(key);}}
  };
}
