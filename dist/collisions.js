import { clamp, mix, wrapAngle } from './data.js';

export function velocityOf(state) {
  const fx=Math.sin(state.yaw),fz=Math.cos(state.yaw);
  return {x:fx*state.v+fz*state.lateral,z:fz*state.v-fx*state.lateral};
}

export function vehicleOverlap(a,b){
  const aF=[Math.sin(a.yaw),Math.cos(a.yaw)],aR=[aF[1],-aF[0]];
  const bF=[Math.sin(b.yaw),Math.cos(b.yaw)],bR=[bF[1],-bF[0]];
  const al=(a.collisionLength??a.bodyLength??4.6)/2,aw=(a.collisionWidth??a.bodyWidth??1.9)/2;
  const bl=(b.collisionLength??b.bodyLength??4.6)/2,bw=(b.collisionWidth??b.bodyWidth??1.9)/2;
  const dx=a.x-b.x,dz=a.z-b.z,limit=Math.hypot(al+bl,aw+bw)+Math.min(al,bl);
  if(Math.abs(dx)>limit||Math.abs(dz)>limit)return null;
  const dot=(p,q)=>p[0]*q[0]+p[1]*q[1];
  let nx=0,nz=0,depth=Infinity;
  for(const axis of [aF,aR,bF,bR]){
    const offset=dx*axis[0]+dz*axis[1];
    const overlap=al*Math.abs(dot(aF,axis))+aw*Math.abs(dot(aR,axis))+bl*Math.abs(dot(bF,axis))+bw*Math.abs(dot(bR,axis))-Math.abs(offset);
    if(overlap<=.001)return null;
    if(overlap<depth){depth=overlap;nx=axis[0]*(offset>=0?1:-1);nz=axis[1]*(offset>=0?1:-1);}
  }
  const end=clamp(-dx*aF[0]-dz*aF[1],-al,al),side=clamp(-dx*aR[0]-dz*aR[1],-aw,aw);
  return {nx,nz,depth,x:a.x+end*aF[0]+side*aR[0],z:a.z+end*aF[1]+side*aR[1]};
}

export function resolveImpact(state,car,hit) {
  const {nx,nz,x,z,other,breakable}=hit;
  const rx=x-state.x,rz=z-state.z;
  const v=velocityOf(state);
  const cvx=v.x+rz*state.rotation-(other?.vx??0);
  const cvz=v.z-rx*state.rotation-(other?.vz??0);
  const approach=-(cvx*nx+cvz*nz);
  if(approach<=.02) return 0;
  const arm=rz*nx-rx*nz;
  const inverse=1/car.mass;
  const broken=!!breakable&&approach>=breakable.threshold;
  const propInverse=broken?1/breakable.mass:0;
  const inertia=car.mass*(car.wheelbase*car.wheelbase*.17+.66);
  const otherInverse=other?1/other.mass:propInverse;
  const bounce=broken?.09:other?.085:mix(.045,.125,clamp(approach/24,0,1));
  const impulse=(1+bounce)*approach/(inverse+arm*arm/inertia+otherInverse);
  const tx=-nz,tz=nx;
  const shearArm=rz*tx-rx*tz;
  const frictionLimit=impulse*(other||breakable ? .34 : .17);
  const friction=clamp(-(cvx*tx+cvz*tz)/(inverse+shearArm*shearArm/inertia+otherInverse),-frictionLimit,frictionLimit);
  const jx=nx*impulse+tx*friction,jz=nz*impulse+tz*friction;
  const vx=v.x+jx*inverse,vz=v.z+jz*inverse;
  const fx=Math.sin(state.yaw),fz=Math.cos(state.yaw);
  state.v=vx*fx+vz*fz;
  state.lateral=vx*fz-vz*fx;
  state.rotation=clamp(state.rotation+(rz*jx-rx*jz)/inertia,-2.5,2.5);
  other?.applyImpulse?.(-jx,-jz,{x,z,speed:approach});
  if(broken)breakable.release({jx:-jx,jz:-jz,speed:approach});
  const previous=state.impact;
  const contactId=other?.id??breakable??null;
  const repeated=previous?.age<.16&&contactId===previous.contactId&&
    previous.nx*nx+previous.nz*nz>.86&&Math.hypot(previous.x-x,previous.z-z)<2.1&&approach<previous.speed*1.35;
  if(approach>1.65&&!repeated) {
    const magnitude=clamp(approach/24,0,1)*(broken?(breakable.mass>150?.63:.25):1);
    const length=rx*fx+rz*fz,side=rx*fz-rz*fx;
    const forwardForce=Math.abs(nx*fx+nz*fz),sideForce=Math.abs(nx*fz-nz*fx);
    const index=forwardForce>=sideForce*.95?(length>=0?0:1):(side>=0?2:3);
    if(state.damageEnabled!==false){
      state.damage=clamp(state.damage+magnitude*.26,0,1);
      const weight=magnitude*.65;
      const points=state.damagePoints??=new Float32Array([0,1,0,-1,1,0,-1,0]);
      const influence=weight/(weight+state.panels[index]*.72);
      points[index*2]=mix(points[index*2],clamp(side/((car.collisionWidth??1.9)*.5),-1,1),influence);
      points[index*2+1]=mix(points[index*2+1],clamp(length/((car.collisionLength??car.wheelbase*1.65)*.5),-1,1),influence);
      state.panels[index]=clamp(state.panels[index]+weight,0,1);
      const systems=state.systems??={powertrain:0,frontLeft:0,frontRight:0,rearLeft:0,rearRight:0};
      const wheelDistance=Math.min(Math.abs(length-car.wheelbase*.5),Math.abs(length+car.wheelbase*.5));
      const nearWheel=wheelDistance<.87&&Math.abs(side)>(car.collisionWidth??1.9)*.28;
      if(!broken&&approach>6.6&&nearWheel){
        const axle=length>-car.wheelbase*.06?'front':'rear';
        const key=axle+(side>=0?'Left':'Right');
        systems[key]=clamp(systems[key]+(approach-6.1)*.029,0,1);
      }
      if(!broken&&index===0&&approach>17&&Math.abs(side)<(car.collisionWidth??1.9)*.38){
        systems.powertrain=clamp(systems.powertrain+(approach-15)*.045,0,1);
      }
    }
    state.hit=Math.max(state.hit,.20+magnitude*.48);
    state.pitch=clamp(state.pitch+length*.016*magnitude,-.085,.085);
    state.roll=clamp(state.roll+side*.032*magnitude,-.095,.095);
    if(!state.impact||state.impact.age>.085||magnitude>state.impact.magnitude) {
      state.impact={id:state.impactSequence++,contactId,x,z,nx,nz,age:0,magnitude,speed:approach,panel:index,kind:broken?breakable.kind:other?.police?'police':other?'car':'solid'};
    }
  }
  return approach;
}

export function sweepPose(state,from,contact) {
  const end={x:state.x,z:state.z,yaw:state.yaw};
  const turn=wrapAngle(end.yaw-from.yaw);
  const cornerRadius=Math.hypot(state.bodyLength??4.2,state.bodyWidth??1.8)*.5;
  const distance=Math.hypot(end.x-from.x,end.z-from.z)+Math.abs(turn)*cornerRadius;
  const steps=Math.min(24,Math.max(1,Math.ceil(distance/.43)));
  let safe=0,blocked=1,hit=null;
  for(let i=1;i<=steps;i++){
    const t=i/steps;
    hit=contact(mix(from.x,end.x,t),mix(from.z,end.z,t),from.yaw+turn*t);
    if(hit){blocked=t;break;}
    safe=t;
  }
  if(!hit)return null;
  for(let k=0;k<6;k++) {
    const t=(safe+blocked)*.5;
    const touching=contact(mix(from.x,end.x,t),mix(from.z,end.z,t),from.yaw+turn*t);
    if(touching){blocked=t;hit=touching;}
    else safe=t;
  }
  state.x=mix(from.x,end.x,safe)+hit.nx*.018;
  state.z=mix(from.z,end.z,safe)+hit.nz*.018;
  state.yaw=wrapAngle(from.yaw+turn*safe);
  if(!hit.other&&!hit.breakable){
    const dx=end.x-state.x,dz=end.z-state.z;
    const inward=Math.min(0,dx*hit.nx+dz*hit.nz);
    const x=state.x+dx-inward*hit.nx,z=state.z+dz-inward*hit.nz;
    if(!contact(x,z,state.yaw)){state.x=x;state.z=z;}
  }
  if(hit.other&&safe===0&&hit.depth>.025){
    const separation=Math.min(.38,hit.depth+.018);
    const x=state.x+hit.nx*separation,z=state.z+hit.nz*separation;
    const overlap=contact(x,z,state.yaw);
    if(!overlap||overlap.other?.id===hit.other.id&&overlap.depth<hit.depth){
      state.x=x;state.z=z;
    }
  }
  return hit;
}
