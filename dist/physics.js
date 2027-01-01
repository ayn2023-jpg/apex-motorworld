import {rackFor,steerRack} from './steering.js';
import {contactPatches,axles} from './tyre-forces.js';
import { clamp, mix, wrapAngle } from './data.js';
import { resolveImpact, sweepPose } from './collisions.js?v=38';
import {vehicleEconomy,useEnergy} from './economy.js';

const gravity=9.81;
const approach=(old,target,rate,dt)=>mix(old,target,1-Math.exp(-rate*dt));

export function createVehicle(car,course,traffic=null) {
  const rack=rackFor(car);
  const open=course.openWorld===true;
  const economy=vehicleEconomy(car);
  let safePose=null, dryTime=0;
  const state={x:0,z:0,yaw:0,v:0,lateral:0,rotation:0,steer:0,gear:1,rpm:car.idle,shift:0,load:0,slip:0,roll:0,pitch:0,throttle:0,brake:0,hit:0,surface:'road',road:null,reverseHold:0};
  function reset(s=25) {
    const p=open?(s?.recover?safePose:course.spawn(s))||course.spawn():course.sample(s);
    if(!s?.recover) {safePose={...p};dryTime=0;}
    Object.assign(state,{x:p.x,z:p.z,yaw:p.heading,v:0,lateral:0,rotation:0,steer:0,gear:1,rpm:car.idle,shift:0,load:0,slip:0,roll:0,pitch:0,throttle:0,brake:0,hit:0,reverseHold:0,reverseReady:false,brakeDown:false,parked:false,surface:'road',
      patches:contactPatches(),sideG:0,absCycle:0,wheelSpin:0,ice:false,fuel:s?.recover?state.fuel:1,damage:s?.recover?Math.min(.32,state.damage):0,waterDepth:0,flood:0,submergedFor:0,stall:0,repairing:false,panels:[0,0,0,0],damagePoints:new Float32Array([0,1,0,-1,1,0,-1,0]),impact:null,impactSequence:state.impactSequence??0,burnout:0,road:course.locate(p.x,p.z),
      fuelAmount:s?.recover?state.fuelAmount:economy.capacity,fuelUnit:economy.unit,rateUnit:economy.rateUnit,
      systems:{powertrain:0,frontLeft:0,frontRight:0,rearLeft:0,rearRight:0},
      tripEnergy:s?.recover?state.tripEnergy:0,tripMeters:s?.recover?state.tripMeters:0,efficiency:s?.recover?state.efficiency:null});
  }
  function togglePark(){
    if(state.parked){state.parked=false;state.reverseHold=0;state.throttle=0;state.brake=0;return true;}
    if(Math.hypot(state.v,state.lateral)>.85||!state.ice&&state.road.waterDepth>0)return false;
    Object.assign(state,{parked:true,v:0,lateral:0,rotation:0,reverseHold:0});
    return true;
  }
  function changeGear(delta) {
    if (state.parked||state.gear<1||state.shift>0) return;
    const next=clamp(state.gear+delta,1,car.gears.length);
    if (next!==state.gear) { state.gear=next; state.shift=.18; }
  }
  function update(dt,input,wet,manual,assist,autoRepair=true,absEnabled=true,snow=0,frozen=snow>.5) {
    const s=state,p=s.road;
    s.absActive=false;
    const speed=Math.abs(s.v);
    s.wetness=wet;s.snow=snow;
    s.ice=frozen&&p.waterDepth>0&&!(p.level>0);
    const wetDepth=frozen||p.level>0?null:course.data?.waterDepth;
    const center=frozen?0:(p.waterDepth??0);
    const axle=car.wheelbase*.47,ax=Math.sin(s.yaw)*axle,az=Math.cos(s.yaw)*axle;
    const frontDepth=wetDepth?wetDepth(s.x+ax,s.z+az):center;
    const rearDepth=wetDepth?wetDepth(s.x-ax,s.z-az):center;
    const sampledDepth=approach(s.waterDepth,center*.38+(frontDepth+rearDepth)*.31,9,dt);
    const depth=s.waterDepth=frozen||sampledDepth<.015?0:sampledDepth;
    s.stall=Math.max(0,s.stall-dt);
    const intake=Math.max(.49,.61+(car.rideHeight??0)*.7);
    const bowRise=Math.min(.23,speed*speed*.0014)*Math.min(1,frontDepth/.25);
    const intakeDepth=center*.26+frontDepth*.74+bowRise;
    s.flood=clamp(s.flood+dt*(intakeDepth>intake?Math.min(.76,(intakeDepth-intake)*.48):-Math.min(.43,(intake-intakeDepth)*.87)),0,1);
    s.submergedFor=s.flood>.97&&depth>.61?s.submergedFor+dt:0;
    const damaged=s.systems;
    s.repairing=autoRepair&&s.damageEnabled!==false&&s.impact?.age>7&&speed<8&&depth<.1&&
      (s.panels.some(value=>value>0)||Object.values(damaged).some(value=>value>0));
    if(s.repairing){
      s.damage=Math.max(0,s.damage-dt*.019);
      for(let i=0;i<s.panels.length;i++)s.panels[i]=Math.max(0,s.panels[i]-dt*.046);
      for(const key of Object.keys(damaged))damaged[key]=Math.max(0,damaged[key]-dt*.035);
    }
    const engine=(1-.40*damaged.powertrain**1.3)*(1-s.flood)**1.7*(s.stall>0?.085:1)*Number(s.fuel>0);
    if(open){
      dryTime=depth===0&&s.hit<=0&&p.surface!=='water'?dryTime+dt:0;
      if(dryTime>.72&&speed<29){safePose={x:s.x,z:s.z,heading:s.yaw};dryTime=0;}
    }
    const offroad=open?['park','sand','gravel'].includes(p.surface):Math.abs(p.offset)>course.spec.width;
    s.surface=s.ice?'ice':open?p.surface:offroad?'gravel':'road';
    s.hit=Math.max(0,s.hit-dt);
    if(s.impact)s.impact.age+=dt;
    s.shift=Math.max(0,s.shift-dt);
    s.throttle=approach(s.throttle,input.throttle,10,dt);
    s.brake=approach(s.brake,input.brake,15,dt);

    const slope=open?(p.slopeX*Math.sin(s.yaw)+p.slopeZ*Math.cos(s.yaw)):p.slope*Math.cos(wrapAngle(s.yaw-p.heading));
    if(s.parked){
      s.v=s.lateral=s.rotation=s.burnout=0;
      const hit=traffic?.contact(s.x,s.z,s.yaw,car);
      if(hit?.other&&hit.other.vx*hit.nx+hit.other.vz*hit.nz>7){
        resolveImpact(s,car,hit);
        s.parked=false;
        return;
      }
      s.steer=steerRack(rack,s.steer,input.steer,rack.lock,0,dt,1,0,input.feel);
      s.sideG=s.wheelSpin=s.slip=0;
      for(const w of s.patches){w.heat*=Math.exp(-.043*dt);w.spin=w.lock=w.slip=0;w.abs=false;}
      s.rpm=approach(s.rpm,s.fuel>0?car.idle+s.throttle*car.redline*.54:0,8,dt);
      useEnergy(economy,car,s,dt,0,s.throttle,s.brake,true);
      s.load=approach(s.load,0,8,dt);
      s.pitch=approach(s.pitch,0,8,dt);s.roll=approach(s.roll,0,8,dt);
      return;
    }
    // System braking must never supply reverse torque, including passenger holds.
    if(input.assistedBrake&&!input.escapeReverse&&s.gear<0){s.gear=1;s.reverseHold=0;}
    const brakePressed=!s.passenger&&!input.assistedBrake&&input.brake>.24;
    if(brakePressed&&!s.brakeDown)s.reverseReady=Math.abs(s.v)<.33;
    s.brakeDown=brakePressed;
    const canReverse=s.reverseReady;
    if(canReverse&&brakePressed&&Math.abs(s.v)<.25&&s.brake>.25&&s.throttle<.1&&!input.hand) s.reverseHold+=dt;
    else s.reverseHold=0;
    if(s.reverseHold>(Math.abs(slope)>.045?.77:.29)&&s.gear>0) s.gear=-1;
    if (s.v>-.55&&s.throttle>.1&&s.gear<1) s.gear=1;
    const reversing=s.gear<0;
    const burnout=!reversing&&s.throttle>.62&&speed<8&&(input.hand||s.brake>.57);
    s.burnout=approach(s.burnout,burnout?clamp((8-speed)/3,0,1):0,8,dt);
    const ratio=(reversing?3.18:car.gears[s.gear-1])*car.final;
    const coupled=(speed+s.wheelSpin*.62)*ratio/car.radius*60/(2*Math.PI);
    const freeRev=car.idle+(economy.electric?0:(reversing?s.brake:s.throttle)*1160*(1-clamp(speed/12,0,1)))+s.burnout*car.redline*.76;
    const revTarget=clamp(Math.max(coupled,freeRev),car.idle,car.redline*1.045);
    s.rpm=approach(s.rpm,revTarget*Math.min(1,(1-s.flood)*1.31)*(s.stall>0?.35:1)*Number(s.fuel>0),s.shift>0?22:8,dt);
    if (!manual&&!reversing) {
      if (coupled>car.redline*.93&&s.gear<car.gears.length) changeGear(1);
      if (s.gear>1&&(coupled<car.redline*.34||s.throttle>.8&&coupled<car.redline*.46)) changeGear(-1);
    }

    const loose=(car.gripLoose??.79)*(p.surface==='sand'?.86:1);
    const rainTyres=car.tune?.tyres==='wet';
    const aquaplaning=Math.max(0,speed-16)*wet**2*(rainTyres?.0013:.0041);
    const surfaceGrip=offroad?(open?loose:.66):p.surface==='sidewalk'?.84:p.surface==='cobbles'?mix(.91,.75,wet):1;
    const mu=s.ice?(car.tune?.tyres==='winter' ? .27 : .139):car.grip*surfaceGrip*mix(1,car.gripSnow??.46,snow)*(1-wet*(car.gripWet??.19))*clamp(1-aquaplaning,.64,1)*mix(1,.26,clamp(depth*.62,0,1));
    const downforce=speed*speed*(car.profile==='super'?.83:car.profile==='touring'?.5:.36);
    const weight=car.mass*gravity+downforce;
    const transfer=car.mass*s.load*(car.commercial?.81:car.profile==="super"?.36:.51)/car.wheelbase;
    const frontLoad=clamp(weight*car.front-transfer,weight*.22,weight*.77);
    const rearLoad=weight-frontLoad;
    const frontDamage=Math.max(damaged.frontLeft,damaged.frontRight);
    const rearDamage=Math.max(damaged.rearLeft,damaged.rearRight);
    const pull=(damaged.frontRight-damaged.frontLeft)*.013+(damaged.rearRight-damaged.rearLeft)*.005;
    const response=(car.steerResponse??1)*(1-frontDamage*.18);
    const catchSlide=Math.abs(s.lateral-rearLoad/weight*car.wheelbase*s.rotation)/Math.max(speed,5);
    const steerLimit=Math.min(rack.lock,Math.atan(car.wheelbase*Math.max(.68,mu)*gravity*(assist?1.04:1.22)/(speed*speed+9))+.006+Math.min(.34,catchSlide*.87));
    s.steer=steerRack(rack,s.steer,input.steer,steerLimit,speed,dt,
      car.commercial?response/.62:response,pull*clamp(speed/13,0,1),input.feel);
    const frontAxle=car.wheelbase*(1-car.front);
    const rearAxle=car.wheelbase*car.front;
    const normRPM=s.rpm/car.redline;
    const torqueFactor=clamp(.72+.28*Math.sin(normRPM*Math.PI*.86)-Math.max(0,normRPM-.83)*1.05,.45,1);
    s.reverseDrive=reversing?approach(s.reverseDrive||0,s.brake,6.8,dt):0;
    const drivePedal=reversing?Math.min(s.brake,s.reverseDrive):s.throttle;
    const brakingPedal=reversing?s.throttle:s.brake;
    const limiter=clamp((car.top/3.6+1.5-speed)/2.5,0,1)*clamp((1.035-normRPM)*24,0,1);
    const drive=drivePedal*car.torque*torqueFactor*ratio*.89/car.radius*limiter*(s.shift>0?.13:1)*(reversing?-.54:1)*engine*(1-.91*s.burnout);
    const incline=-gravity*Math.sin(Math.atan(slope))*(depth>0?0:1);
    const direction=Math.abs(s.v)>.045?Math.sign(s.v):Math.sign(incline);
    const brake=-direction*brakingPedal*car.mass*12;
    const frontDrive=car.type?.endsWith('AWD') ? .48 : car.type?.endsWith('FWD') ? 1 : 0;
    const rearSlip=Math.atan2(s.lateral-rearAxle*s.rotation,Math.max(speed,3.4));
    const intervention=clamp(Math.abs(input.steer)*.39+Math.abs(rearSlip)*4.1,0,1);
    const bias=car.brakeBias??.65;
    const absEligible=absEnabled&&speed>2.6&&brakingPedal>(s.ice?.085:wet>.26||snow>.16?.34:.78)&&!input.hand&&depth<.3;
    s.absCycle=(s.absCycle+dt*13)%1;
    for(const w of s.patches)w.limit=w.front?(assist?mix(.94,.68,intervention):.97):(assist?mix(.92,.51,intervention):.975);
    const forces=axles(s,car,dt,course,mu,weight,frontLoad,drive,brake,frontDrive,bias,input.hand,absEligible,frozen);
    const frontLong=forces.front,rearLong=forces.rear;
    const immersion=clamp(depth/1.15,0,1);
    const drag=-s.v*speed*(.61*car.cdA+car.mass*.255*immersion)-s.v*car.mass*.74*immersion;
    const rolling=-Math.tanh(s.v*2)*car.mass*(offroad?.64:.14);
    let longAccel=(frontLong+rearLong+drag+rolling)/car.mass+incline;
    if(speed<.14&&drivePedal<.045&&(brakingPedal>.12||input.hand)&&Math.abs(incline)<mu*gravity*.66)longAccel=-s.v/dt;

    if (s.v>(snow>.15||s.ice?2.1:3.9)) {
      const blend=clamp((speed-(snow>.15||s.ice?2.1:3.9))/3.75,0,1);
      const slipF=Math.atan2(s.lateral+frontAxle*s.rotation,speed)-s.steer;
      const slipR=rearSlip;
      const fCap=forces.fCap*(1-frontDamage*.24);
      const slide=clamp((Math.abs(slipR)-.074)/.29,0,1);
      const rCap=forces.rCap*(1-rearDamage*.26)*(1-slide*slide*(3-2*slide)*(s.ice?.42:assist?.105:.26));
      const lateralFront=-fCap*Math.tanh(slipF*(car.profile==='touring'?7.7:8.7));
      const lateralRear=-rCap*Math.tanh(slipR*(assist?11.6:9.3));
      s.sideG=approach(s.sideG,(lateralFront+lateralRear)/(car.mass*gravity),9,dt);
      const moment=(forces.moment+lateralFront*frontAxle-lateralRear*rearAxle)/(car.mass*1.48);
      s.rotation=clamp(s.rotation+moment*blend*dt,-3.7,3.7);
      s.rotation=approach(s.rotation,s.v*Math.tan(s.steer)/car.wheelbase,12*(1-blend),dt);
      const stabilize=assist&&!input.hand?(s.ice?3.7:12+wet*4.1)*Math.max(0,Math.abs(slipR)-.025):0;
      s.rotation*=Math.exp(-((input.hand?.21:.5)+stabilize)*dt);
      // Rotate both velocity components into the turning car's frame.
      longAccel+=s.lateral*s.rotation*blend;
      s.lateral+=((lateralFront+lateralRear)/car.mass-s.v*s.rotation)*blend*dt;
      s.lateral*=Math.exp(-7.2*(1-blend)*dt);
      if(assist&&!input.hand) {
        const limit=mu*gravity/Math.max(s.v,5)*1.02;
        s.rotation=approach(s.rotation,clamp(s.rotation,-limit,limit),19,dt);
        s.lateral*=Math.exp(-(.42+stabilize*1.24)*dt);
      }
      s.slip=approach(s.slip,Math.max(Math.abs(slipF),Math.abs(slipR),input.hand?.28:0),12,dt);
      s.roll=approach(s.roll,clamp((lateralFront+lateralRear)/car.mass*.006,-.075,.075)*(car.bodyRoll??1),8*(car.suspensionResponse??1),dt);
    } else {
      s.sideG=approach(s.sideG,0,9,dt);
      s.rotation=approach(s.rotation,s.v*Math.tan(s.steer)/car.wheelbase,15,dt);
      s.lateral=approach(s.lateral,0,12,dt);
      s.slip=approach(s.slip,0,8,dt);
      s.roll=approach(s.roll,0,8,dt);
    }
    if(brakingPedal>.05&&drivePedal<.05&&s.v*(s.v+longAccel*dt)<0&&Math.abs(incline)<mu*gravity*.8)longAccel=-s.v/dt;
    s.v=clamp(s.v+longAccel*dt,-11,car.top/3.6+2);
    if(depth>0){s.lateral*=Math.exp(-depth*2.9*dt);s.rotation*=Math.exp(-depth*.95*dt);}
    if (speed<.18&&drivePedal<.08&&(Math.abs(incline)<.14||brakingPedal>.12||input.hand)) s.v=0;
    s.load=approach(s.load,(frontLong+rearLong)/car.mass,8*(car.suspensionResponse??1),dt);
    s.pitch=approach(s.pitch,-clamp(s.load*.005,-.055,.055),11*(car.suspensionResponse??1),dt);
    const oldX=s.x,oldZ=s.z,oldYaw=s.yaw,from={x:oldX,z:oldZ,yaw:oldYaw,y:p.y};
    s.yaw=wrapAngle(s.yaw+s.rotation*dt);
    const fx=Math.sin(s.yaw),fz=Math.cos(s.yaw);
    s.x+=(fx*s.v+fz*s.lateral)*dt;
    s.z+=(fz*s.v-fx*s.lateral)*dt;
    s.road=course.locate(s.x,s.z,from.y,s.yaw);

    if(open) {
      const collide=(x,z,yaw)=>course.contact(x,z,yaw,car,from)||traffic?.contact(x,z,yaw,car,from);
      const hit=sweepPose(s,from,collide);
      if(hit) {
        resolveImpact(s,car,hit);
        s.road=course.locate(s.x,s.z,from.y,s.yaw);
      }
      useEnergy(economy,car,s,dt,Math.hypot(s.x-oldX,s.z-oldZ),drivePedal,brakingPedal,false);
      return;
    }
    const q=s.road;
    const limit=course.spec.width+3.8;
    if (Math.abs(q.offset)>limit) {
      const direction=Math.sign(q.offset);
      const over=q.offset-limit*direction;
      s.x-=over*q.rx; s.z-=over*q.rz;
      const outward=(fx*s.v+fz*s.lateral)*q.rx+(fz*s.v-fx*s.lateral)*q.rz;
      if (outward*direction>.6) {
        resolveImpact(s,car,{nx:-q.rx*direction,nz:-q.rz*direction,x:s.x+q.rx*direction,z:s.z+q.rz*direction});
        const away=wrapAngle(s.yaw-q.heading)*direction;
        if (away>0&&away<1.47) s.yaw=wrapAngle(s.yaw-direction*Math.min(.27,away*.28));
      }
      s.road=course.locate(s.x,s.z);
    }
    useEnergy(economy,car,s,dt,Math.hypot(s.x-oldX,s.z-oldZ),drivePedal,brakingPedal,false);
  }
  reset();
  return {state,update,reset,recover(){reset({recover:true});},togglePark,changeGear,refuel(){state.fuel=1;state.fuelAmount=economy.capacity;}};
}
