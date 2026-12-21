// Offsets are positive towards the driver's right in the +Z forward frame.
export function crossSection(width,twoWay,highway,lanes,leftHand=false){
  const directions=twoWay?2:1,side=leftHand?-1:1;
  const inferred=Math.floor((width+.12)/(highway?3.35:3.1)/directions);
  const count=Math.max(1,Math.min(5,Math.floor((lanes||inferred*directions)/directions),Math.floor(width/2.7/directions)));
  const pitch=Math.min(highway?3.62:3.45,(width-.36)/(directions*count));
  // A one-way road with three or more lanes can yield to the outside.
  const home=count>=3?count-2:count-1;
  const offset=(twoWay?width*.25:0)+(home-(count-1)*.5)*pitch;
  return {count,pitch,home,offset:offset*side,side,pass:home>0?-pitch*side:0,yieldTo:home<count-1?pitch*side:0};
}

export function speedLimit(tags,priority,{lat,lon}={}){
  const raw=String(tags.maxspeed??tags.speed_limit??'').trim().toLowerCase();
  const number=/^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh|kph)?$/.exec(raw);
  const posted=number&&Number(number[1])*(number[2]==='mph'?.44704:1/3.6);
  if(posted>=1.3&&posted<72)return posted;
  // Approximate local defaults only when the source omitted a posted limit.
  const near=(a,b,d)=>Math.abs(lat-a)<d&&Math.abs(lon-b)<d;
  const fallback=near(44.97,-93.27,.095)?[35,20,25,25,55]:
    near(40.73,-73.96,.20)?[30,25,25,25,50]:
    near(25.77,-80.2,.22)?[35,30,30,35,60]:[35,25,30,35,65];
  return (tags.class==='service'?12:fallback[priority])*.44704;
}

// Check the destination lane over the whole merge, including fast vehicles approaching from behind.
export function gapAvailable(route,progress,shift,speed,body,others){
  for(const car of others){
    const dx=car.x-route.x,dz=car.z-route.z;
    const across=dz*route.fx-dx*route.fz-shift;
    const vx=car.vx??0,vz=car.vz??0;
    const lateral=vz*route.fx-vx*route.fz;
    const width=((body.bodyWidth??1.9)+(car.bodyWidth??1.9))*.5+.36;
    if(Math.abs(across)>width&&Math.abs(across+lateral*1.6)>width&&across*(across+lateral*1.6)>0)continue;
    const along=dx*route.fx+dz*route.fz-progress;
    const velocity=vx*route.fx+vz*route.fz;
    const future=along+(velocity-speed)*2.3;
    const room=((body.bodyLength??4.7)+(car.bodyLength??4.7))*.5+2;
    if(Math.min(along,future)<room+speed*.54&&Math.max(along,future)>-room-Math.max(0,velocity)*.54)return false;
  }
  return true;
}
