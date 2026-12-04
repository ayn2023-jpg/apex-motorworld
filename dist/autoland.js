import {clamp,wrapAngle} from './data.js';

// Capture the runway from outside the approach, then fly a three-degree glideslope.
const heading=(x,z)=>Math.atan2(x,z);
const radians=Math.PI/180;
const gravity=9.81;

export function createAutoland(data,airport,plane,state) {
  const approaches=airport.runways.flatMap(runway=>[false,true].map(reversed=>{
    const a=reversed?runway.b:runway.a,b=reversed?runway.a:runway.b;
    const length=Math.hypot(b[0]-a[0],b[1]-a[1]);
    const fx=(b[0]-a[0])/length,fz=(b[1]-a[1])/length;
    const name=runway.name.split('/')[reversed?1:0]??runway.name;
    return {a,b,length,fx,fz,yaw:heading(fx,fz),name};
  })).filter(runway=>runway.length>1950);
  function coordinates(runway) {
    const x=state.x-runway.a[0],z=state.z-runway.a[1];
    return {along:x*runway.fx+z*runway.fz,across:x*runway.fz-z*runway.fx};
  }
  function score(runway) {
    const {along,across}=coordinates(runway);
    const angle=Math.abs(wrapAngle(runway.yaw-state.yaw));
    if(along<-550&&Math.abs(across)<Math.max(180,-along*.26)&&angle<.46)return -18000+Math.abs(across)+angle*1200;
    const entry=Math.hypot(along+10500,across);
    const approachHeight=data.getHeight(runway.a[0]-runway.fx*1600,runway.a[1]-runway.fz*1600);
    return entry+angle*1300+Math.max(0,approachHeight-18)*75-(runway.length>2600?1200:0);
  }
  const runway=approaches.sort((a,b)=>score(a)-score(b))[0];
  if(!runway)return null;
  const initial=coordinates(runway);
  const elevation=data.getHeight(...runway.a)+.17;
  const nominalSpeed=Math.max(plane.rotate*.97,Math.sqrt(2*gravity*plane.mass/(1.225*plane.wing*1.16)));
  const corridor=Math.abs(initial.across)<Math.max(160,-initial.along*.20)&&initial.along<-850&&Math.abs(wrapAngle(runway.yaw-state.yaw))<.63;
  const side=Math.sign(initial.across)||Math.sign(wrapAngle(runway.yaw-state.yaw))||1;
  let phase=corridor?'Approach':'Vectoring',touched=false;
  const at=(along,across)=>[
    runway.a[0]+runway.fx*along+runway.fz*across,runway.a[1]+runway.fz*along-runway.fx*across
  ];
  function steerTo(along,across){
    const [x,z]=at(along,across);
    return heading(x-state.x,z-state.z);
  }
  function update(){
    if(state.crashed){phase='Interrupted';return null;}
    const {along,across}=coordinates(runway);
    const agl=state.y-elevation,headingError=wrapAngle(runway.yaw-state.yaw);
    if(state.grounded){
      touched=true;
      phase=state.v<.6?'Landed':'Rollout';
      return {speed:0,heading:runway.yaw-clamp(across*.025,-.28,.28),path:0,brake:1,flaps:state.flapNotch,gear:true};
    }
    const finalCapture=along<-900&&along>-14500&&Math.abs(across)<Math.max(160,-along*.22)&&Math.abs(headingError)<.65;
    if(finalCapture||phase==='Approach'||phase==='Flare'){
      phase=agl<16&&along>-230?'Flare':'Approach';
      if((along>1500&&agl>7)||(agl<35&&Math.abs(across)>48)){
        phase='Go-around';
      }else{
        const distance=Math.max(0,330-along);
        const glide=Math.tan(3*radians);
        const reference=distance*glide+1.4;
        const targetSpeed=nominalSpeed+(distance>5500?25:distance>3000?12:distance>1300?5:0);
        const rate=phase==='Flare'?-clamp(agl*.14+.60,.64,2.35):
          clamp(-state.v*glide+(reference-agl)*.115,-10,6);
        const aim=runway.yaw-Math.atan2(across,clamp(state.v*6,300,800));
        return {speed:targetSpeed,heading:aim,path:Math.asin(clamp(rate/Math.max(32,state.v),-.22,.17)),
          brake:state.v>targetSpeed+12?.7:0,flaps:distance<3800?3:distance<8200?2:1,gear:distance<6600};
      }
    }
    if(phase==='Go-around'&&agl>410)phase='Vectoring';
    if(phase==='Go-around')return {speed:Math.max(110,nominalSpeed+25),heading:runway.yaw+side*.45,path:.16,brake:0,flaps:1,gear:false};
    const slow=nominalSpeed+48;
    const targetAltitude=elevation+Math.max(720,Math.min(1500,Math.max(-along-7500,0)*.052+720));
    const targetRate=clamp((targetAltitude-state.y)*.065,-13,11);
    let target;
    if(along>-9300&&Math.abs(across)<4200)target=steerTo(-10400,side*5100);
    else if(along>-11300)target=steerTo(-13000,side*3400);
    else target=steerTo(-8500,0);
    return {speed:slow,heading:target,path:Math.asin(clamp(targetRate/Math.max(50,state.v),-.23,.18)),
      brake:state.v>slow+12?1:0,flaps:state.indicated<118?1:0,gear:false};
  }
  return {update,runway,airport,get phase(){return phase;},get touched(){return touched;}};
}
