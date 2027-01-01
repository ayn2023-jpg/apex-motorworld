import * as T from './vendor/three.module.js';
import {model,placeModel} from './city-models.js';
import {frontagePlan,assertNoShellInteriorOverlap,cutShell} from './frontage-plan.js';
import {slot} from './hudson-props.js';

export const frontage={value:new T.Vector4()},opening={value:new T.Vector4()},interiorBounds={value:new T.Vector4()},fenestration={value:new T.Vector4()};
export function expose(a,room,inside=false){
  if(!inside&&a?.geometry?.userData.shaderPortal)cutShell(null,null);
  else cutShell(a,room);
  if(!a){opening.value.set(0,0,0,0);interiorBounds.value.set(0,0,0,0);return;}
  const {step,deck,sill,head}=room.grid;
  // The visible lobby occupies the same space on either side of the door.
  interiorBounds.value.set(room.half+.065,room.depth+.065,step*deck+.05,room.kind==='mall'?step:.15);
  frontage.value.set(a.x,a.z,a.nx,a.nz);
  opening.value.set(room.root.position.y,room.front,room.door,room.floor===1?1:0);
  fenestration.value.set(step,deck,sill,head);
}
export function cutAt(p){
  const f=frontage.value,u=opening.value;
  const x=p.x-f.x,z=p.z-f.y,h=p.y-u.x;
  const w=Math.abs(x*f.w-z*f.z),v=interiorBounds.value,d=-(x*f.z+z*f.w);
  if(w<v.x&&d>-.009&&d<v.y&&h>-v.w&&h<v.z)return true;
  const g=fenestration.value,dy=h%g.x;
  return u.y>0&&Math.abs(d)<.18&&h>-.025&&h<g.x*g.y&&
    ((u.w&&w<u.z&&h<2.62)||((h>=g.x||w>=u.z)&&w<u.y&&dy>g.z&&dy<g.w));
}
export function frontWall(room,a,n,box,wall,glass,broken){
  const {root}=room,grid=room.grid=frontagePlan(a,room,n);
  room.front=grid.front;room.door=grid.door;
  const outer=new T.Group();root.add(outer);
  const metal=grid.curtain?'#2a3b43':'#564840';
  for(const {lo,hi,b,t} of grid.walls){
    const x=(lo+hi)/2,y=(b+t)/2;
    // Outside frame and inward-facing plaster share the very same holes.
    if(Math.abs(x)<grid.front){
      const frame=box(outer,hi-lo,t-b,.096,x,y,.048,metal);
      frame.castShadow=true;
    }
    const liner=box(root,hi-lo,t-b,.065,x,y,-.036,wall);
    liner.material=room.plaster;liner.receiveShadow=true;
  }
  for(const {x,y,h,w,floor} of grid.windows){
    const pane=new T.Mesh(room.unit,glass);
    pane.position.set(x,y,.046);pane.scale.set(w-.022,h,.022);
    pane.userData.glass=true;pane.userData.window=floor===n;
    pane.userData.key=a.id+'/'+floor+'/bay/'+x.toFixed(3);
    pane.visible=!broken.has(pane.userData.key);
    outer.add(pane);room.panes.push(pane);
    box(outer,.032,h,.082,x-w/2,y,.075,metal);
  }
  assertNoShellInteriorOverlap(outer.children,room.door);
  // A downward survey intersection, never an estimated floor count, anchors roof equipment.
  if(n===1&&a.geometry?.attributes.normal&&a.rise>6&&room.front>3){
    const mesh=new T.Mesh(a.geometry,room.plaster),ray=new T.Raycaster();
    const deck=(x,z)=>{
      ray.set(new T.Vector3(a.x+x*a.nz+z*a.nx,a.y+a.rise+4,a.z-x*a.nx+z*a.nz),new T.Vector3(0,-1,0));
      return ray.intersectObject(mesh,false).find(hit=>Math.abs(hit.face.normal.y)>.985)?.point.y;
    };
    const y=deck(0,-2.6);
    if(y>a.y+5&&[-1,1].every(s=>[-1,1].every(t=>Math.abs(deck(s,-2.6+t)-y)<.045)))
      slot(root,'roof',0,y-a.y,-2.6,1.85,2.3);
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
  const holder=placeModel(root,name,0,.14,width+.18,0,0,(group,size)=>{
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
    let index=0;
    group.updateMatrixWorld(true);
    group.traverse(node=>{
      if(node.isMesh&&node.material&&!/glass|pane/.test(node.name)){
        node.material=new T.MeshStandardMaterial({color:restaurant?0x77583d:0x374550,metalness:.6,roughness:.32});
        root.userData.local.push(node.material);
      }
      if(/glass|pane/.test(node.name)&&node.material){
        node.material=node.material.clone();
        Object.assign(node.material,{color:new T.Color(0x94c9d5),transparent:true,opacity:.19,depthWrite:false});
        root.userData.local.push(node.material);
        node.userData.glass=true;
        node.userData.key=site.id+'/entry/'+index++;
        node.visible=!broken.has(node.userData.key);
      }
    });
    const parts=restaurant?['double-door_wing_left','double-door_wing_right']:['sliding-door_slide','slide_right'];
    root.userData.leaves=parts.map(k=>group.getObjectByName(k)).filter(Boolean).map(node=>({node,x:node.position.x}));
    // An asset may arrive after the pedestrian has crossed the threshold.
    animateDoors(root,root.userData.slide>.5,0);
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
    else node.position.x=x+Math.sign(x)*u.slide*.53;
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
    const steel=new T.MeshStandardMaterial({color:0x87949c,roughness:.33,metalness:.58});
    room.resources.push(steel);
    cab.traverse(o=>{
      o.layers.set(6);
      if(o.isMesh&&o.name.includes('elevator_slide'))o.material=steel;
    });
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
