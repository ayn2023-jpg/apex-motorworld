import {clamp} from './data.js';

export function contactPatches(){
  return ['frontLeft','frontRight','rearLeft','rearRight'].map((key,i)=>({
    key,front:i<2,side:i%2?-1:1,load:0,grip:1,slip:0,spin:0,lock:0,heat:0,limit:0,abs:false
  }));
}

// Resolve drive and brake torque at four contact patches. The remaining
// friction circle at each patch supplies the cornering force.
export function axles(s,car,dt,course,mu,weight,frontLoad,drive,brake,frontDrive,bias,hand,abs,ice){
  let front=0,rear=0,fCap=0,rCap=0,moment=0;
  const track=clamp((s.bodyWidth||car.collisionWidth||1.86)*.84,1.14,2.3);
  const high=car.commercial||car.profile==='utility';
  const shift=clamp(s.sideG*(high?.42:.28),-.34,.34);
  const sin=Math.sin(s.yaw),cos=Math.cos(s.yaw),speed=Math.abs(s.v);
  const cold=s.snow>.1, wet=s.wetness>.24;
  const frontPower=drive*frontDrive*.5,rearPower=drive*(1-frontDrive)*.5;
  s.absActive=false;s.wheelSpin=0;
  for(let i=0;i<4;i++){
    const w=s.patches[i],f=w.front;
    const side=w.side*track*.5,z=car.wheelbase*((f?1:0)-car.front);
    const x=s.x+cos*side+sin*z,y=s.z-sin*side+cos*z;
    const onIce=ice&&(s.road.level??0)<=0&&(course.data?.waterDepth?course.data.waterDepth(x,y)>.02:s.ice);
    // A continuous, world-anchored traction field avoids random impulses.
    const surface=onIce?(car.tune?.tyres==='winter'?.27:.139)*(.96+.15*Math.sin(x*1.7+y*.7)):
      (s.ice?.42:mu)*(cold||wet?1+(.045+(cold?.09:0))*Math.sin(x*.87-y*.52)*Math.cos(y*1.26+x*.42):1);
    w.load=(f?frontLoad:weight-frontLoad)*(.5-w.side*shift);
    w.grip=surface;
    const cap=Math.max(1,w.load*surface), sign=Math.sign(s.v);
    const torque=f?frontPower:rearPower;
    const demand=brake*(f?bias:1-bias)*.5;
    const cut=abs&&Math.abs(demand)>cap*(.985-Math.min(.21,Math.abs(w.slip)*.9));
    const pulse=.91+.055*Math.cos(2*Math.PI*(s.absCycle+i*.21));
    w.abs=cut;
    if(cut)s.absActive=true;
    const hard=hand&&!f;
    const pressure=cut?Math.sign(demand)*cap*pulse:demand;
    const lock=hard?1:!cut&&speed>1?clamp((Math.abs(demand)/cap-1)*3,0,1):0;
    w.lock+=(lock-w.lock)*-Math.expm1(-dt*24);
    const excess=clamp((Math.abs(torque)/cap-.98)*.68,0,1);
    const powered=(f?frontDrive:1-frontDrive)>0;
    const spin=powered?Math.max(s.burnout,excess)*(1-w.lock*(1-s.burnout)):0;
    w.spin+=(spin*Math.sign(torque||drive)*Math.min(26,8+11*s.throttle+6*s.burnout)-w.spin)*-Math.expm1(-dt*12);
    s.wheelSpin=Math.max(s.wheelSpin,Math.abs(w.spin));
    const force=clamp(torque,-cap*w.limit,cap*w.limit)+pressure-(hard?sign*cap*.87:0);
    const fx=clamp(force,-cap,cap)*(1-w.lock*.17);
    const fy=Math.sqrt(Math.max(0,cap*cap-fx*fx))*(1-w.lock*.72)*(1-spin*.29);
    if(f){front+=fx;fCap+=fy;}else{rear+=fx;rCap+=fy;}
    moment-=side*fx;
    const power=Math.min(Math.abs(pressure),cap)*speed*(1-w.lock);
    w.heat=clamp(w.heat+dt*(power/(car.mass*119)-w.heat*(.043+.0014*speed)),0,1);
    w.slip=Math.atan2(s.lateral+z*s.rotation,Math.max(2.8,speed-side*s.rotation))-(f?s.steer:0);
  }
  return {front,rear,fCap,rCap,moment};
}
