import * as T from './vendor/three.module.js';

import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
// Length, grip coordinates in the side view, barrel height and supporting hand.
export const fittings=[null,['pistol_3',.203,.16,.70,.20,.02],['assault_rifle_2',.902,.294,.503,.25,.298],
  ['sniper',1.19,.338,.65,.39,.279],['assault_rifle2_1',.862,.295,.60,.24,.279],['',.88,0,0,0,.155]];
const files=new Map();
async function fitImport(group,index,finish){
  const [file,length,x,y]=fittings[index];
  if(!files.has(file))files.set(file,fetch(new URL('./assets/gear/'+file+'.glb',import.meta.url)).then(r=>{if(!r.ok)throw Error(file);return r.arrayBuffer();}));
  const {scene}=await new GLTFLoader().parseAsync(await files.get(file),'');
  if(group.userData.retired)return;
  const pivot=new T.Group();pivot.add(scene);scene.rotation.y=index===3?0:Math.PI/2;
  const bounds=new T.Box3().setFromObject(pivot),size=bounds.getSize(new T.Vector3());
  const scale=length/size.z;pivot.scale.setScalar(scale);
  pivot.position.set(-(bounds.max.x+bounds.min.x)*scale*.5,(y*size.y-bounds.max.y)*scale,(x*size.z-bounds.max.z)*scale);
  pivot.traverse(o=>{o.layers.enable(6);if(!o.isMesh)return;o.castShadow=true;
    const m=o.material,wood=/wood/i.test(m.name),dark=/black/i.test(m.name);
    if(wood){m.color.setRGB(1.76,1.06,.76);m.roughness=.46;m.metalness=.04;}
    else {m.metalness=dark?.23:.63;m.roughness=dark?.56:.35;m.color.lerp(new T.Color(0x778291),dark?.14:.35);}
    finish(m,wood);
  });
  group.clear();group.add(pivot);group.userData.imported=file;
}
export const rangeGear=[
  {name:'Unarmed',zoom:61,path:'M15 30l3-12 9-5 3 5 4-9 6 1 1 5 6-2 3 5 6 1 2 11-9 14H28Z'},
  {name:'Glock 17',zoom:44,gap:205,pitch:172,path:'M12 13h49v11H38l-4 7h-9l-4 12H9l6-19h-3Z'},
  {name:'AK-47',zoom:36,gap:107,pitch:118,auto:true,path:'M1 24l19-6h10v-3h13l7 4h13v-4h3v6h11v4H43q0 8 9 13l-7 4q-10-7-11-17h-4l-4 11h-6l2-11L3 34Z'},
  {name:'Sniper',zoom:14,gap:940,pitch:82,path:'M2 24l20-6h5v-4h-6V9h21v5h-7v4h16v2h27v3H40l-1 6H28l-2-5L2 34Z'},
  {name:'AR-17',zoom:39,gap:146,pitch:141,path:'M3 17h17l4-4h19v3h14v4h16v4H42l4 14h-8l-6-13h-4l-5 12h-6l2-12L3 33Z'},
  {name:'Minigun',zoom:47,gap:74,pitch:99,auto:true,path:'M4 13h12V8h16v6h8v3h30v-3h5v17h-5v-3H40v4h-9v7H15v-8H6Z'}
];
let enabled=true;
export function allowShops(value){
  if(value===enabled)return;
  enabled=value;
  globalThis.dispatchEvent?.(new Event('gt-shops'));
}
export function rangeShops(data){
  if(!enabled)return [];
  if(!data||data.tileSource)return [];
  const survey=data.live?data.survey:data;
  if(!survey)return [];
  const spawns=survey.meta.spawns;
  const ids=data.leftHandTraffic?[0,1]:[4,0,1,6,9,13,35,41,17,20,28,46,52,57,60];
  return ids.map(i=>spawns[i]).filter(Boolean).map(p=>({...p,id:'range-'+p.id,rangeShop:true,name:p.name+' · Range shop'}));
}

export function weaponDial(hud){
  const dial=document.createElement('div');dial.className='gt-dial';dial.hidden=true;
  dial.innerHTML=rangeGear.map((g,i)=>'<div class="gt-slot"><svg viewBox="0 0 80 50"><path d="'+g.path+'"/></svg><b>'+g.name+'</b></div>').join('')+'<div class="gt-choice"></div>';
  hud.append(dial);
  const center=dial.lastElementChild;
  let x=0,y=0,focus=0,available=5;
  const slots=Array.from(dial.querySelectorAll('.gt-slot'));
  slots.forEach((s,i)=>{
    const a=i*Math.PI*2/slots.length;
    s.style.left=(50+Math.sin(a)*36)+'%';s.style.top=(50-Math.cos(a)*36)+'%';
  });
  function mark(i){
    focus=i;
    slots.forEach((s,j)=>{s.classList.toggle('chosen',j===i);s.classList.toggle('locked',j>=available);});
    center.textContent=i>=available?'LOCKED · Visit a range shop':rangeGear[i].name;
  }
  return {
    get open(){return !dial.hidden;},
    show(i,limit){dial.hidden=false;available=limit;x=y=0;mark(i);},
    move(dx,dy){
      x+=dx;y+=dy;const r=Math.hypot(x,y);
      if(r<12)return;
      if(r>88){x*=88/r;y*=88/r;}
      mark((Math.round(Math.atan2(x,-y)*slots.length/(2*Math.PI))+slots.length)%slots.length);
    },
    scroll(d){mark((focus+d+slots.length)%slots.length);},
    close(){dial.hidden=true;return focus<available?focus:-1;},dispose(){dial.remove();}
  };
}

// Local muzzle axis is -Z, origin is the grip. All dimensions in metres.
export function buildRangeModel(item){
  const group=new T.Group(),index=rangeGear.indexOf(item);
  const mat=(color,metalness,roughness)=>new T.MeshStandardMaterial({color,metalness,roughness});
  const dark=mat(0x616677,.39,.77),metal=mat(0xb6c5d2,.57,.65),grip=mat(0x14191e,.08,.67),wood=mat(0xad542b,.08,.4);
  if(index===5&&typeof document!=='undefined'){
    const loader=new T.TextureLoader();
    const load=kind=>loader.loadAsync(new URL('./assets/gear/Metal010_1K-JPG_'+kind+'.jpg',import.meta.url).href);
    Promise.all(['Color','NormalGL','Roughness'].map(load)).then(([map,normalMap,roughnessMap])=>{
      map.colorSpace=T.SRGBColorSpace;
      for(const m of [dark,metal]){Object.assign(m,{map,normalMap,roughnessMap});m.normalScale.setScalar(.36);m.needsUpdate=true;}
    }).catch(()=>{});
    if(index===2)loader.load(new URL('./assets/gear/wood.jpg',import.meta.url).href,map=>{
      map.colorSpace=T.SRGBColorSpace;wood.map=map;wood.color.setRGB(1.62,1.23,.96);wood.needsUpdate=true;
    });
  }
  if(index<5&&typeof document!=='undefined'){
    const finishes=new Map();
    const finish=(m,wood)=>{
      const key=wood?'wood.jpg':'Metal010_1K-JPG_Color.jpg';
      if(!finishes.has(key))finishes.set(key,new T.TextureLoader().loadAsync(new URL('./assets/gear/'+key,import.meta.url).href));
      finishes.get(key).then(map=>{map.colorSpace=T.SRGBColorSpace;m.map=map;m.needsUpdate=true;}).catch(()=>{});
    };
    group.userData.loaded=fitImport(group,index,finish).catch(e=>console.warn('Using backup mesh',e));
    return group;
  }
  const add=(geometry,m,x,y,z,parent=group)=>{
    const mesh=new T.Mesh(geometry,m);mesh.position.set(x,y,z);parent.add(mesh);return mesh;
  };
  const box=(m,x,y,z,w,h,d)=>{
    if(Math.min(w,h,d)<.025)return add(new T.BoxGeometry(w,h,d),m,x,y,z);
    const shape=new T.Shape(),a=w*.5-.004,b=h*.5-.004,r=.004;
    shape.moveTo(-a+r,-b);shape.lineTo(a-r,-b);shape.quadraticCurveTo(a,-b,a,-b+r);
    shape.lineTo(a,b-r);shape.quadraticCurveTo(a,b,a-r,b);shape.lineTo(-a+r,b);
    shape.quadraticCurveTo(-a,b,-a,b-r);shape.lineTo(-a,-b+r);shape.quadraticCurveTo(-a,-b,-a+r,-b);
    const g=new T.ExtrudeGeometry(shape,{depth:d-.008,curveSegments:3,bevelSize:.004,bevelThickness:.004,bevelSegments:3});
    g.center();const {position:p,uv}=g.attributes;
    for(let i=0;i<p.count;i++)uv.setXY(i,.5+p.getZ(i)/d,.5+p.getY(i)/h*.85+p.getX(i)/w*.15);
    return add(g,m,x,y,z);
  };
  const tube=(m,x,y,z,r,len,parent)=>{const o=add(new T.CylinderGeometry(r,r,len,20),m,x,y,z,parent);o.rotation.x=Math.PI/2;return o;};
  const pistol=index===1,ak=index===2,rotary=index===5,carbine=index===4;
  box(grip,0,-.022,.009,.034,.111,.051).rotation.x=-.21;
  for(let k=0;k<7;k++)box(dark,0,-.069+.009*k,.017-.002*k,.036,.004,.05);
  box(dark,0,.049,-.054,.043,.053,pistol?.19:.276);
  box(metal,0,.072,-.051,.044,.009,pistol?.191:.278);
  box(grip,0,.025,-.05,.016,.009,.057);
  box(dark,0,.011,-.08,.013,.034,.009);
  box(dark,0,-.006,-.048,.015,.006,.072);
  for(let k=0;k<7;k++)box(grip,0,.052,.025-.005*k,.045,.032,.002);
  if(pistol){
    box(grip,0,.08,-.136,.006,.011,.009);
    for(const s of [-1,1])box(grip,s*.014,.08,.027,.007,.009,.01);
    tube(grip,0,.051,-.15,.011,.006);
  }else if(rotary){
    const rotor=new T.Group();group.add(rotor);rotor.position.y=.041;group.userData.rotor=rotor;
    tube(dark,0,.041,-.159,.108,.28);
    tube(metal,0,.041,-.266,.116,.041);
    for(let j=0;j<6;j++){
      const a=j*Math.PI/3,x=Math.cos(a)*.054,y=Math.sin(a)*.054;
      tube(metal,x,y,-.566,.017,.57,rotor);tube(grip,x,y,-.853,.013,.009,rotor);
    }
    for(const z of [-.34,-.64,-.81])tube(dark,0,0,z,.081,.033,rotor);
    box(grip,0,.17,-.082,.052,.04,.175);
    tube(dark,.099,-.044,-.077,.089,.187);
  }else{
    box(ak?wood:grip,0,.022,.193,.052,.092,.247).rotation.x=.105;
    box(grip,0,.009,.319,.054,.108,.019);
    box(ak?wood:dark,0,.04,-.292,.048,.067,.229);
    tube(metal,0,.047,ak||carbine?-.428:-.611,.014,ak||carbine?.433:.633);
    tube(dark,0,.047,ak||carbine?-.634:-.918,.022,.08);
    for(let j=0;j<8;j++)box(grip,0,.051,-.226-j*.018,.05,.026,.007);
    if(carbine){
      for(let j=0;j<15;j++)box(metal,0,.088,.022-j*.025,.041,.012,.012);
      for(const z of [-.04,-.36])box(grip,0,.099,z,.014,.04,.012);
      box(grip,0,-.036,-.12,.043,.12,.076).rotation.x=.13;
      tube(grip,0,.047,-.468,.024,.181);
    }else if(ak){
      tube(dark,0,.082,-.41,.012,.26);
      box(dark,0,.077,-.572,.017,.08,.015);
      for(let j=0;j<8;j++)box(dark,0,.016-.021*j,-.121-.0011*j*j,.042,.031,.075).rotation.x=.09*j;
    }else{
      box(dark,0,-.024,-.115,.048,.085,.076);
      for(const z of [-.025,-.161])box(metal,0,.089,z,.029,.032,.026);
      tube(grip,0,.122,-.09,.028,.31);
      for(const z of [-.247,.06])tube(dark,0,.122,z,.041,.086);
      tube(mat(0x2d8d98,.53,.08),0,.122,.104,.032,.004);
      box(metal,0,.164,-.097,.034,.036,.035);
    }
  }
  return group;
}
