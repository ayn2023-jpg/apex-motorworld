import * as T from './vendor/three.module.js';
import {model,placeModel} from './city-models.js';

// The surveyed facade and hit test use the same doorway-local coordinates.
export const frontage={value:new T.Vector4()},opening={value:new T.Vector4()},interiorBounds={value:new T.Vector4()};
export function expose(a,room,inside=false){
  const h=room?.step||0;
  interiorBounds.value.set(inside?room.half:0,room?.depth||0,room?.kind==='mall'?h*2:h,room?.kind==='mall'?h:.15);
  if(!a){opening.value.set(0,0,0,0);return;}
  frontage.value.set(a.x,a.z,a.nx,a.nz);
  opening.value.set(room.root.position.y,room.front,room.door,room.floor===1?1:0);
}
export function cutAt(p){
  const f=frontage.value,u=opening.value;
  const x=p.x-f.x,z=p.z-f.y,h=p.y-u.x;
  const w=Math.abs(x*f.w-z*f.z);
  const v=interiorBounds.value,d=-(x*f.z+z*f.w);
  if(w<v.x&&d>.04&&d<v.y&&h>-v.w&&h<v.z)return true;
  return u.y>0&&Math.abs(x*f.z+z*f.w)<.24&&h>-.08&&h<2.62&&
    ((u.w&&w<u.z)||(w>u.z&&w<u.y&&h>.36&&h<2.48));
}
export function frontWall(room,a,n,box,wall,glass,broken){
  const {root,half}=room;
  room.floor=n;
  room.front=Math.max(1,Math.min(half-.13,a.width*(.5-Math.abs(a.offset||0))-.09));
  room.door=n===1?(a.station?2.1:.94):0;
  const edge=Math.max(room.door,room.front);
  const top=room.large?room.step:2.89;
  function panel(x,y,w,h){
    if(w<=0||h<=0)return;
    const m=box(root,w,h,.075,x,y,-.055,wall);
    m.material=room.plaster;
  }
  panel(0,(top+2.62)/2,half*2,top-2.62);
  for(const side of [-1,1]){
    panel(side*(half+edge)/2,1.31,half-edge,2.62);
    const span=edge-room.door;
    const x=side*(edge+room.door)/2;
    panel(x,.18,span,.36);panel(x,2.55,span,.14);
    const count=Math.ceil(span/1.35);
    for(let i=0;i<count;i++){
      const width=span/count,mid=side*(room.door+(i+.5)*width);
      const pane=new T.Mesh(room.unit,glass);
      pane.position.set(mid,1.42,.012);pane.scale.set(width-.026,2.12,.024);
      pane.userData.glass=true;pane.userData.window=true;
      pane.userData.key=room.key+'/front/'+side+'/'+i;
      pane.visible=!broken.has(pane.userData.key);
      root.add(pane);room.panes.push(pane);
      box(root,.032,2.14,.074,side*(room.door+i*width),1.42,.015,'#31424B');
    }
  }
  if(n===1&&typeof document!=='undefined'){
    const canvas=document.createElement('canvas');canvas.width=240;canvas.height=80;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#126446';ctx.fillRect(0,0,240,80);
    ctx.fillStyle='white';ctx.font='bold 60px Arial';ctx.textAlign='center';ctx.fillText('EXIT',120,62);
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
    const sign=new T.Mesh(new T.PlaneGeometry(.63,.21),new T.MeshBasicMaterial({map}));
    sign.rotation.y=Math.PI;sign.position.set(0,2.75,-.12);root.add(sign);
    room.resources.push(sign.geometry,sign.material,map);
  }
}

export function mountDoors(root,restaurant,width,site,broken){
  const name=restaurant?'double-door':'sliding-door';
  const holder=placeModel(root,name,0,.04,width+.18,0,0,(group,size)=>{
    group.scale.y=2.61/size.y;
    if(!restaurant){
      // Use two mirrored sliding leaves for a clear opening centered on the portal.
      const slide=group.getObjectByName('sliding-door_slide');
      const twin=slide.clone(true);
      twin.name='slide_right';twin.scale.x=-1;twin.position.x=-slide.position.x;
      slide.parent.add(twin);
      group.getObjectByName('sliding-door_body').removeFromParent();
      group.getObjectByName('sliding-door_glass_fixed').removeFromParent();
      group.scale.x=width/.88;
    }
    if(site.levels>1&&site.width>7&&site.id%3!==0)placeModel(root,'wall-ac-unit',1.96,.23,.85,3.16);
    let index=0;
    group.updateMatrixWorld(true);
    group.traverse(node=>{
      if(/glass|pane/.test(node.name)&&node.material){
        node.material=node.material.clone();
        Object.assign(node.material,{transparent:true,opacity:.25,depthWrite:false});
        root.userData.local.push(node.material);
        node.userData.glass=true;
        node.userData.key=site.id+'/entry/'+index++;
        node.visible=!broken.has(node.userData.key);
      }
    });
    const parts=restaurant?['double-door_wing_left','double-door_wing_right']:['sliding-door_slide','slide_right'];
    root.userData.leaves=parts.map(k=>group.getObjectByName(k)).filter(Boolean).map(node=>({node,x:node.position.x}));
  });
  root.userData.local=[];
  root.userData.swing=restaurant;
  return holder;
}
export function animateDoors(g,open,dt){
  const u=g.userData;
  u.slide=T.MathUtils.damp(u.slide||0,open?1:0,9,dt);
  for(const {node,x} of u.leaves||[]){
    if(u.swing)node.rotation.y=-Math.sign(x)*u.slide*1.47;
    else node.position.x=x+Math.sign(x)*u.slide*.45;
  }
}
export function cabin(room,lift,box){
  const root=new T.Group();root.position.z=-room.depth-1.25;
  room.root.add(root);lift.cabin=root;
  if(typeof document==='undefined')return;
  model('elevator').then(source=>{
    if(!source||room.root.userData.retired)return;
    const cab=source.scene.clone(true);
    cab.scale.set(1.34,1.06,1.27);
    cab.position.set(0,-.14,-.03);
    cab.traverse(o=>o.layers.set(6));
    root.add(cab);
    lift.panels=['left','right'].map(k=>cab.getObjectByName('elevator_slide_'+k));
  });
  const face=new T.Group();face.rotation.y=Math.PI;
  face.position.set(-.71,1.54,.79);root.add(face);
  const canvas=document.createElement('canvas');canvas.width=420;canvas.height=670;
  const ctx=canvas.getContext('2d'),map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  const panel=new T.Mesh(new T.PlaneGeometry(.52,.83),new T.MeshBasicMaterial({map}));
  face.add(panel);room.resources.push(map,panel.geometry,panel.material);
  let page=Math.floor((room.floor-1)/12);
  const ray=new T.Raycaster();ray.layers.set(6);
  const keys=[];
  function redraw(){
    ctx.fillStyle='#18222c';ctx.fillRect(0,0,420,670);
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 38px Arial';
    for(let i=0;i<15;i++){
      const x=70+140*(i%3),y=67+134*Math.floor(i/3);
      const key=i<12?page*12+i+1:['‹','EXIT','›'][i-12];
      const valid=typeof key==='number'?key<=room.levels:key==='EXIT'||(key==='‹'?page>0:(page+1)*12<room.levels);
      keys[i]=valid?key:null;
      ctx.fillStyle=key===room.floor?'#81efd3':valid?'#475562':'#212d36';
      ctx.beginPath();ctx.arc(x,y,54,0,Math.PI*2);ctx.fill();
      ctx.fillStyle=key===room.floor?'#172433':'white';
      if(valid)ctx.fillText(key,x,y,92);
    }
    map.needsUpdate=true;
  }
  redraw();
  lift.pick=(camera,point)=>{
    camera.updateMatrixWorld();panel.updateWorldMatrix(true,false);
    ray.setFromCamera(point,camera);
    const hit=ray.intersectObject(panel,false)[0];
    if(!hit)return;
    const i=Math.min(4,Math.floor((1-hit.uv.y)*5))*3+Math.min(2,Math.floor(hit.uv.x*3));
    const key=keys[i];
    if(key==='‹'||key==='›'){page+=key==='‹'?-1:1;redraw();return;}
    return key;
  };
}
