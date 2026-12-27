import * as THREE from './vendor/three.module.js';

export const rangeGear=[
  {name:'Unarmed',zoom:61},
  {name:'Arc Compact',length:.25,radius:.027,zoom:47,color:0x6ee9da,pitch:490},
  {name:'Vector Pulse',length:.56,radius:.036,zoom:36,color:0xffb566,pitch:320},
  {name:'Spectra Scope',length:.78,radius:.042,zoom:23,color:0x94b9ff,pitch:220}
];

export function rangeShops(data){
  if(!data||data.tileSource)return [];
  const survey=data.live?data.survey:data;
  if(!survey)return [];
  const names=['Midtown','Financial District','SoHo & Village'];
  const spawns=survey.meta.spawns;
  const points=data.leftHandTraffic?spawns.slice(0,2):names.map(name=>spawns.find(p=>p.name===name)).filter(Boolean);
  return points.map(p=>({...p,id:'range-'+p.id,rangeShop:true,name:p.name+' · Range shop'}));
}

export function buildRangeModel(item){
  const group=new THREE.Group();
  const composite=new THREE.MeshStandardMaterial({color:0x232d39,roughness:.46,metalness:.32});
  const alloy=new THREE.MeshStandardMaterial({color:0x647185,roughness:.29,metalness:.67});
  const emitter=new THREE.MeshStandardMaterial({color:item.color,emissive:item.color,emissiveIntensity:.65,roughness:.24});
  const add=(geometry,material,x,y,z)=>{
    const mesh=new THREE.Mesh(geometry,material);
    mesh.position.set(x,y,z);
    group.add(mesh);
    return mesh;
  };
  const length=item.length,r=item.radius;
  add(new THREE.BoxGeometry(r*1.75,r*2.25,length*.63),composite,0,0,-length*.24);
  add(new THREE.BoxGeometry(r*1.6,r*.55,length*.82),alloy,0,r*1.11,-length*.28);
  add(new THREE.BoxGeometry(r*1.25,.095,r*1.55),composite,0,-r-.026,-length*.07).rotation.x=-.23;
  const shroud=add(new THREE.CylinderGeometry(r,r*.86,length*.29,20),alloy,0,.004,-length*.76);
  shroud.rotation.x=Math.PI/2;
  add(new THREE.TorusGeometry(r*.72,r*.13,10,24),emitter,0,.004,-length*.906);
  for(let side of [-1,1]){
    add(new THREE.BoxGeometry(.003,r*.23,length*.39),emitter,side*r*.886,r*.19,-length*.27);
  }
  if(length>.4){
    add(new THREE.BoxGeometry(r*1.55,r*1.29,length*.29),composite,0,-r*.41,length*.17);
    const optic=add(new THREE.CylinderGeometry(r*.67,r*.67,length*.21,20),composite,0,r*1.93,-length*.21);
    optic.rotation.x=Math.PI/2;
    add(new THREE.TorusGeometry(r*.51,r*.1,10,20),emitter,0,r*1.93,-length*.098);
  }
  return group;
}
