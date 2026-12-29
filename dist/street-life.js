// Sample stable locations in world space, independently of camera angle and speed.
export function sidewalks(map,p,valid){
  const spots=[];
  const x0=Math.floor(p.x/8),z0=Math.floor(p.z/8);
  for(let i=-7;i<=7;i++)for(let j=-7;j<=7;j++){
    if(i*i+j*j>54)continue;
    const u=x0+i,v=z0+j;
    const seed=(Math.imul(u,73856093)^Math.imul(v,19349663))>>>0;
    for(let k=0;k<4;k++){
      const q=(seed+k)%4;
      const x=u*8+(q&1?6:2),z=v*8+(q&2?6:2);
      if(map.getCell(x,z)!==3)continue;
      const y=map.getHeight(x,z);
      if(!Number.isFinite(y)||!valid(x,z,y,null))continue;
      let yaw,score=0;
      for(let h=0;h<8;h++){
        const angle=((h+seed%8)%8)*Math.PI/4;
        let n=0;
        for(let d=1;d<=5;d+=2){
          if(map.getCell(x+d*Math.sin(angle),z+d*Math.cos(angle))!==3)break;
          n++;
        }
        if(n>score){score=n;yaw=angle;}
        if(n===3)break;
      }
      if(score>=2){spots.push({x,y,z,yaw});break;}
    }
  }
  return spots;
}

// Only cross a short continuous road when both curbs are connected and
// the swept approach of nearby vehicles stays clear for the crossing.
export function crossing(map,pos,yaw,vehicles,player,valid){
  const u=Math.sin(yaw),v=Math.cos(yaw);
  let start=0;
  for(let t=.5;t<15;t+=.5){
    const x=pos.x+u*t,z=pos.z+v*t,c=map.getCell(x,z);
    if(Math.abs(map.getHeight(x,z)-pos.y)>.85)return;
    if(c===2){
      if(!start)start=t;
      if(start>1.6)return;
      continue;
    }
    if(c!==3)return;
    if(!start)continue;
    if(t-start<3||!valid(x+.42*u,z+.42*v,pos.y,null))return;
    const risky=car=>{
      if(!car||Math.abs((car.road?.y??car.y)-pos.y)>2)return false;
      const dx=car.x-pos.x,dz=car.z-pos.z;
      const speed=car.speed??car.v??0;
      const vx=speed*Math.sin(car.yaw)-u*2.08,vz=speed*Math.cos(car.yaw)-v*2.08;
      const time=Math.max(0,Math.min(t/2.08+.7,-(dx*vx+dz*vz)/(vx*vx+vz*vz+.001)));
      return Math.hypot(dx+time*vx,dz+time*vz)<5.2;
    };
    if(risky(player)||vehicles.some(risky))return;
    return {x:x+.42*u,z:z+.42*v};
  }
}
export function clockOut(a){
  if(a.job){
    const j=a.job;
    if(j.origin)j.prop.node.position.copy(j.origin);
    j.occupied=false;a.job=null;
  }
}
export function work(a,dt,point){
  const job=a.job;
  a.shift+=dt;
  const cycle=a.shift%(5.4+a.index%5*.7);
  const lift=cycle<3?Math.sin(cycle*Math.PI/3)**2:0;
  if(job.role==='cleaner')a.root.rotation.y=a.floor.root.rotation.y+.56*Math.sin(a.shift*3.6);
  const reach=.45+.47*lift+.09*Math.sin(a.shift*4);
  a.animate(dt,0,false,{reach});a.elapsed=0;
  const prop=job.prop;
  if(!prop?.h)return;
  job.origin??=prop.node.position.clone();
  a.arms[0][2].getWorldPosition(point);
  prop.node.parent.worldToLocal(point);
  point.y-=prop.h*.26;
  prop.node.position.lerpVectors(job.origin,point,Math.min(1,lift*2));
}
