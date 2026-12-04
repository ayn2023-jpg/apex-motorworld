const limit=(v,min,max)=>Math.max(min,Math.min(max,v));

export function mouseFlightAxis(offset) {
  const input=limit(offset,-1,1),magnitude=Math.abs(input);
  return Math.sign(input)*Math.pow(Math.max(0,(magnitude-.10)/.90),1.2);
}

// Orbit an existing chase offset. The same controls work on every exterior view.
export function orbitCamera(eye,pivot,yaw,pitch) {
  const dx=eye.x-pivot.x,dz=eye.z-pivot.z;
  const distance=Math.hypot(dx,eye.y-pivot.y,dz);
  const bearing=Math.atan2(dx,dz)+yaw;
  const elevation=limit(Math.atan2(eye.y-pivot.y,Math.hypot(dx,dz))+pitch,-.37,1.35);
  const horizontal=distance*Math.cos(elevation);
  eye.set(pivot.x+Math.sin(bearing)*horizontal,pivot.y+Math.sin(elevation)*distance,pivot.z+Math.cos(bearing)*horizontal);
}

export function lookAround(eye,target,yaw,pitch) {
  const dx=target.x-eye.x,dz=target.z-eye.z,dy=target.y-eye.y;
  const bearing=Math.atan2(dx,dz)+yaw;
  const elevation=limit(Math.atan2(dy,Math.hypot(dx,dz))+pitch,-1.40,1.40);
  const distance=Math.hypot(dx,dy,dz),horizontal=distance*Math.cos(elevation);
  target.set(eye.x+Math.sin(bearing)*horizontal,eye.y+Math.sin(elevation)*distance,eye.z+Math.cos(bearing)*horizontal);
}

export function keepChaseClear(eye,anchor,height,solid,margin=.42,spacing=.32) {
  const dx=eye.x-anchor.x,dz=eye.z-anchor.z,length=Math.hypot(dx,dz);
  if(length<.0001){eye.y=Math.max(eye.y,height(eye.x,eye.z)+margin);return;}
  const steps=Math.ceil(length/spacing),nx=-dz/length*margin,nz=dx/length*margin;
  let end=1,lift=eye.y;
  for(let i=1;i<=steps;i++){
    const t=i/steps,x=anchor.x+dx*t,z=anchor.z+dz*t;
    const floor=Math.max(height(x,z),height(x+nx,z+nz),height(x-nx,z-nz))+margin;
    const y=anchor.y+(lift-anchor.y)*t;
    if(solid?.(x,z,y,margin)||solid?.(x+nx,z+nz,y,margin)||solid?.(x-nx,z-nz,y,margin)){
      end=Math.max(0,t-(margin+spacing)/length);break;
    }
    if(y<floor){
      const next=anchor.y+(floor-anchor.y)/t;
      // A modest lift follows the hill. A cliff or wall needs a shorter boom.
      if(next>eye.y+Math.max(2.7,length*.27)){
        end=Math.max(0,t-(margin+spacing)/length);break;
      }
      lift=next;
    }
  }
  const x=anchor.x+dx*end,z=anchor.z+dz*end;
  eye.set(x,Math.max(anchor.y+(lift-anchor.y)*end,height(x,z)+margin),z);
}
