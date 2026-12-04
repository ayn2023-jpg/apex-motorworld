import * as THREE from './vendor/three.module.js';

const railMaterial=(color,roughness=.75,metalness=.23)=>new THREE.MeshStandardMaterial({color,roughness,metalness});
const mix=(a,b,t)=>a+(b-a)*t;
function schedule(distance,time){
  const stops=[0,.229,.424,.594,.756,1].map(u=>u*distance);
  const pairs=[];
  let total=0;
  for(let i=1;i<stops.length;i++){
    const a=stops[i-1],b=stops[i],run=(b-a)/18+8;
    pairs.push({a,b,run,start:total});total+=run+15;
  }
  const clock=((time%total)+total)%total;
  const leg=pairs.findLast(p=>p.start<=clock);
  const t=Math.min(1,(clock-leg.start)/leg.run),e=.136;
  const progress=t<e?t*t/(2*e):t>1-e?1-e-(1-t)**2/(2*e):t-e/2;
  return mix(leg.a,leg.b,progress/(1-e));
}

export function addElevatedRail(scene,course,coordinates,night){
  if(!coordinates?.length)return {update(){}};
  const {data}=course,group=new THREE.Group();group.name='Queens elevated railway';scene.add(group);
  const marks=coordinates.filter(([x,z],i)=>!i||Math.hypot(x-coordinates[i-1][0],z-coordinates[i-1][1])>.8);
  const points=marks.map(([x,z],i)=>{
    const nearby=marks.slice(Math.max(0,i-2),i+3),y=nearby.reduce((h,[px,pz])=>h+data.getHeight(px,pz),0)/nearby.length;
    return new THREE.Vector3(x,y+8.5,z);
  });
  const path=new THREE.CatmullRomCurve3(points);path.arcLengthDivisions=2400;
  const length=path.getLength(),steel=railMaterial(0x394d43,.63,.51),beam=railMaterial(0x49534d),stone=railMaterial(0x777974),
    shiny=railMaterial(0x8c9298,.31,.82),ties=railMaterial(0x4c4135,.9),stainless=railMaterial(0x9da5a9,.34,.77),rubber=railMaterial(0x1f2529),
    window=new THREE.MeshStandardMaterial({color:0x29434d,emissive:0xd6c59a,emissiveIntensity:night?.36:.06,roughness:.37,metalness:.41}),
    light=new THREE.MeshStandardMaterial({color:0xfff4d9,emissive:0xffdeb2,emissiveIntensity:2}),magenta=new THREE.MeshBasicMaterial({color:0xbb438e});
  const matrix=new THREE.Object3D(),sample=new THREE.Vector3(),forward=new THREE.Vector3(),buckets=new Map(),geometry=new THREE.BoxGeometry(1,1,1);
  function sampleAt(meters,target,tangent){
    const u=Math.max(0,Math.min(1,meters/length));path.getPointAt(u,target);path.getTangentAt(u,tangent);return u;
  }
  function block(x,y,z,w,h,d,yaw,pitch,mat){
    const id=`${Math.floor(x/430)},${Math.floor(z/430)}`;
    if(!buckets.has(id))buckets.set(id,new Map());
    const bucket=buckets.get(id);if(!bucket.has(mat))bucket.set(mat,[]);
    matrix.position.set(x,y,z);matrix.rotation.set(pitch,yaw,0,'YXZ');matrix.scale.set(w,h,d);matrix.updateMatrix();
    bucket.get(mat).push(matrix.matrix.clone());
  }
  for(let s=4;s<length;s+=8){
    sampleAt(s,sample,forward);
    const {x,y,z}=sample,dx=forward.x,dz=forward.z,yaw=Math.atan2(dx,dz),pitch=-Math.atan2(forward.y,Math.hypot(dx,dz));
    block(x,y-.43,z,8.05,.38,8.04,yaw,pitch,beam);
    for(const side of [-1,1]){
      for(const rail of [-.75,.75]){
        const o=side*1.99+rail;
        block(x+dz*o,y+.08,z-dx*o,.095,.112,8.05,yaw,pitch,shiny);
      }
      block(x+dz*side*3.84,y-.06,z-dx*side*3.84,.17,.74,8.05,yaw,pitch,steel);
      for(const spacing of [-2.66,0,2.66])block(x+dz*side*1.99+dx*spacing,y-.12,z-dx*side*1.99+dz*spacing,2.35,.14,.32,yaw,pitch,ties);
    }
    if(Math.floor(s/8)%3===1){
      block(x,y-.82,z,8.40,.48,.35,yaw,0,steel);
      for(const side of [-1,1]){
        const px=x+dz*side*3.14,pz=z-dx*side*3.14,grade=data.getHeight(px,pz),height=Math.max(.65,y-grade-.9);
        block(px,grade+height*.5,pz,.39,height,.43,yaw,0,steel);
        block(px,grade+.17,pz,.74,.36,.79,yaw,0,stone);
        if([1,3,4].includes(data.getCell(px,pz)))course.addSolid({x:px,z:pz,width:.43,depth:.46,yaw});
      }
    }
  }
  for(const u of [.229,.424,.594,.756]){
    for(let d=-58;d<=58;d+=8){
      sampleAt(u*length+d,sample,forward);
      const {x,y,z}=sample,dx=forward.x,dz=forward.z,yaw=Math.atan2(dx,dz);
      for(const side of [-1,1]){
        const px=x+dz*side*4.78,pz=z-dx*side*4.78;
        block(px,y+.67,pz,2.54,.28,8.08,yaw,0,stone);
        block(px-dz*side*1.12,y+.82,pz-dx*side*1.12,.24,.055,8.04,yaw,0,magenta);
        if(Math.abs(d)<27)block(px,y+3.45,pz,2.9,.22,8.05,yaw,0,steel);
        if(d%16===6)block(px+dz*side*.86,y+2.07,pz-dx*side*.86,.16,2.67,.18,yaw,0,steel);
      }
    }
  }
  for(const bucket of buckets.values())for(const [material,instances] of bucket){
    const mesh=new THREE.InstancedMesh(geometry,material,instances.length);mesh.receiveShadow=true;
    instances.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.computeBoundingSphere();group.add(mesh);
  }
  const cars=[];
  function makeCar(powered){
    const root=new THREE.Group();group.add(root);
    function details(w,h,d,x,y,z,mat){
      const m=new THREE.Mesh(geometry,mat);m.scale.set(w,h,d);m.position.set(x,y,z);root.add(m);
    }
    details(2.77,2.72,14.9,0,1.88,0,stainless);details(2.54,.25,14.42,0,3.35,0,stainless);
    details(2.44,.43,13.64,0,.46,0,rubber);details(2.78,.10,14.92,0,1.14,0,magenta);
    for(const side of [-1,1])for(const bay of [-5.48,-3.35,-1.1,1.1,3.35,5.48]){
      details(.032,.70,1.6,side*1.40,2.29,bay,window);
      if(Math.abs(bay)<5){details(.041,1.92,.046,side*1.41,1.72,bay+.91,rubber);}
    }
    for(const z of [-4.65,4.65])details(2.63,.45,1.45,0,.36,z,rubber);
    if(powered){
      details(2.15,.75,.04,0,2.48,7.47,window);details(.48,.21,.04,0,3.05,7.48,magenta);
      for(const side of [-1,1])details(.31,.17,.048,side*.97,1.04,7.49,light);
    }
    return root;
  }
  for(let i=0;i<2;i++)cars.push(Array.from({length:6},(_,j)=>makeCar(!j)));
  return {update(position,clock){
    for(const [i,train] of cars.entries()){
      const direction=i===0?1:-1,s=schedule(length-196,clock+i*74)+98;
      const lead=direction>0?s:length-s;
      for(const [j,car] of train.entries()){
        sampleAt(lead-j*15.62*direction,sample,forward);
        car.position.copy(sample).add(new THREE.Vector3(forward.z*direction*1.99,.10,-forward.x*direction*1.99));
        car.rotation.set(-Math.atan2(forward.y*direction,Math.hypot(forward.x,forward.z)),Math.atan2(forward.x*direction,forward.z*direction),0,'YXZ');
        car.visible=car.position.distanceToSquared(position)<3600**2;
      }
    }
  }};
}
