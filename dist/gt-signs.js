import * as T from './vendor/three.module.js';

export function gtSigns(scene){
  const root=new T.Group(),steel=new T.MeshStandardMaterial({color:0x7f898d,roughness:.57,metalness:.38});
  const box=new T.BoxGeometry(),active=new Map();
  scene.add(root);
  let previousX=Infinity,previousZ=Infinity,revision=-1;
  function fixture(key,sign){
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=86;
    const ctx=canvas.getContext('2d'),gantry=sign.kind==='gantry',store=sign.kind==='store';
    ctx.fillStyle=gantry?'#135b40':store?'#22314e':'#173d52';ctx.fillRect(0,0,320,86);
    ctx.lineWidth=4;ctx.strokeStyle='#e7efe5';ctx.strokeRect(5,5,310,76);
    ctx.fillStyle='#fff';ctx.font='700 39px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(sign.text,160,45,288);
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
    const face=new T.MeshStandardMaterial({map,emissiveMap:store?map:null,emissive:store?0x567198:0,roughness:.6});
    const object=new T.Group();
    const plate=new T.Mesh(box,[steel,steel,steel,steel,face,face]);
    const width=gantry?4.5:store?2.75:1.75,height=gantry?1.21:store?.62:.44;
    const y=gantry?6.45:store?2.85:2.85;
    plate.position.set(gantry?3.45:0,y,0);plate.scale.set(width,height,.078);object.add(plate);
    if(!store){
      const pole=new T.Mesh(box,steel);pole.position.y=y*.5;pole.scale.set(gantry?.20:.08,y,.13);object.add(pole);
    }
    if(gantry){
      const arm=new T.Mesh(box,steel);arm.position.set(3.1,y+.74,0);arm.scale.set(6.4,.14,.14);object.add(arm);
    }
    object.rotation.y=sign.yaw;root.add(object);
    active.set(key,{object,face,map});
    return object;
  }
  function release(key,item){root.remove(item.object);item.face.dispose();item.map.dispose();active.delete(key);}
  return {update(pos,tiles,version){
    if(version===revision&&Math.hypot(pos.x-previousX,pos.z-previousZ)<18)return;
    previousX=pos.x;previousZ=pos.z;revision=version;root.position.set(pos.x,0,pos.z);
    const nearby=[];
    for(const tile of tiles){
      if(pos.x<tile.ox-220||pos.x>tile.ox+tile.size+220||pos.z<tile.oz-220||pos.z>tile.oz+tile.size+220)continue;
      for(const [i,sign] of (tile.features?.signs??[]).entries()){
        const x=tile.ox+sign.x-pos.x,z=tile.oz+sign.z-pos.z,d=Math.hypot(x,z);
        if(d<210)nearby.push({key:tile.x+'/'+tile.y+'/'+i,sign,x,z,d});
      }
    }
    nearby.sort((a,b)=>a.d-b.d);
    const keep=new Set();
    for(const {key,sign,x,z} of nearby.slice(0,23)){
      keep.add(key);
      const object=active.get(key)?.object??fixture(key,sign);
      object.position.set(x,sign.y,z);
    }
    for(const [key,item] of active)if(!keep.has(key))release(key,item);
  },dispose(){
    for(const [key,item] of active)release(key,item);
    root.removeFromParent();box.dispose();steel.dispose();
  }};
}
