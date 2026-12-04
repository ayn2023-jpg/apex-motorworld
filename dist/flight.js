import { clamp, mix, wrapAngle } from './data.js';
import { fleet, flapAngles, flapLimits } from './fleet.js';
import {createAutoland} from './autoland.js?v=29';

const gravity=9.81;
const approach=(x,y,speed,dt)=>mix(x,y,1-Math.exp(-speed*dt));

export function createPlaneFlight(data,airport,plane=fleet[0],flyover=false) {
  const state={};
  let automatic=null;
  const {minX,minZ,width,depth}=data.meta;
  const centerX=minX+width*.5,centerZ=minZ+depth*.5;
  const designated=flyover?{name:'Scenic flight',a:[centerX,centerZ+depth*.40],b:[centerX,centerZ]}:
    airport.runways.find(item=>item.name.startsWith(airport.code==='KJFK'?'13R':'04'))??
    airport.runways.find(item=>item.name!==airport.active)??airport.runways[0];
  const city=data.meta?.spawns?.find(point=>point.name==='Midtown');
  const {a,b}=designated;
  const cityAhead=!city||(city.x-(a[0]+b[0])*.5)*(b[0]-a[0])+(city.z-(a[1]+b[1])*.5)*(b[1]-a[1])>=0;
  const runway=cityAhead?designated:{...designated,a:b,b:a,name:designated.name.split('/').reverse().join('/')};
  const length=Math.hypot(runway.b[0]-runway.a[0],runway.b[1]-runway.a[1]);
  const ux=(runway.b[0]-runway.a[0])/length,uz=(runway.b[1]-runway.a[1])/length;
  const isWater=(x,z,surface)=>surface===10||surface===0&&!(data.isCoastalLand?.(x,z)??false);
  const currentGround=(x,z,surface=data.getCell(x,z))=>isWater(x,z,surface)?data.getWaterLevel?.(x,z)??.42:Math.max(.44,data.getHeight(x,z)+.17);
  function reset() {
    automatic=null;state.autoland=null;
    const x=runway.a[0]+ux*67,z=runway.a[1]+uz*67;
    Object.assign(state,{aircraft:true,x,y:currentGround(x,z),z,yaw:Math.atan2(ux,uz),v:0,pitch:0,bank:0,path:0,
      throttle:0,brake:0,grounded:true,stall:false,flare:0,damage:0,crashed:false,vertical:0,ground:currentGround(x,z),
      indicated:0,flapNotch:1,flaps:flapAngles[1],gearDown:true,gearExtension:1,rollRate:0,yawRate:0,crashAge:0,fall:0,strike:'',impact:null});
    if(flyover)Object.assign(state,{y:state.ground+Math.min(1600,depth*.25),v:118,pitch:.065,path:0,throttle:.53,
      grounded:false,indicated:111,flapNotch:0,flaps:0,gearDown:false,gearExtension:0});
  }
  function cancelAutoland(){
    automatic=null;state.autoland=null;
  }
  function toggleAutoland(code){
    if(automatic){cancelAutoland();return 'Autoland canceled';}
    if(state.grounded||state.crashed)return 'Take off before engaging autoland';
    const destination=data.meta.airports?.find(field=>field.code===code);
    if(!destination)return 'Choose JFK or LaGuardia';
    automatic=createAutoland(data,destination,plane,state);
    if(!automatic)return 'No runway available for autoland';
    state.autoland={airport:code,runway:automatic.runway.name,phase:automatic.phase,strip:automatic.runway};
    return 'Autoland armed · '+code+' runway '+automatic.runway.name;
  }
  function changeFlaps(delta){
    cancelAutoland();
    if(state.crashed)return '';
    const notch=clamp(state.flapNotch+delta,0,flapAngles.length-1);
    if(notch>state.flapNotch&&state.indicated>flapLimits[notch])return 'Too fast for that flap setting';
    state.flapNotch=notch;
    return 'Flaps '+flapAngles[notch]+'°';
  }
  function toggleGear(){
    cancelAutoland();
    if(state.crashed)return '';
    if(state.gearDown&&state.grounded)return 'Gear stays down on the runway';
    if(!state.gearDown&&state.indicated>132)return 'Slow below 257 kt to extend gear';
    state.gearDown=!state.gearDown;
    return state.gearDown?'Gear extending':'Gear retracting';
  }
  let impacts=0;
  function wreck(atHeight,force,reason,speedFraction){
    state.crashed=true;state.grounded=true;
    state.throttle=0;state.path=state.vertical=0;state.strike=reason;
    state.y=atHeight;
    state.fall=reason==='Building impact'?Math.max(0,atHeight-currentGround(state.x,state.z)):0;
    state.v*=speedFraction;
    state.gearDown=false;
    state.damage=clamp(state.damage+.43+force*.010,.55,1);
    state.impact={id:++impacts,magnitude:state.damage,speed:force,kind:'aircraft',x:state.x,z:state.z,
      nx:-Math.sin(state.yaw),nz:-Math.cos(state.yaw)};
  }
  function update(dt,input) {
    const s=state;
    if(automatic&&(Math.abs(input.pitch)>.19||Math.abs(input.roll)>.19||Math.abs(input.rudder)>.19||Math.abs(input.throttle)>.40||input.brake>.62)){
      cancelAutoland();
    }
    const guidance=automatic?.update()??null;
    if(automatic&&s.autoland.phase!==automatic.phase)s.autoland.phase=automatic.phase;
    if(guidance){
      if(guidance.flaps<s.flapNotch)s.flapNotch=guidance.flaps;
      else if(guidance.flaps>s.flapNotch&&s.indicated<flapLimits[s.flapNotch+1]-1)s.flapNotch++;
      if(guidance.gear&&s.indicated<129)s.gearDown=true;
      else if(!guidance.gear&&!s.grounded)s.gearDown=false;
    }
    if(s.crashed){
      const drag=s.strike==='Water impact'?13:7.8;
      s.v=Math.max(0,s.v-(drag+s.v*.16)*dt);
      s.crashAge+=dt;
      s.yaw=wrapAngle(s.yaw+s.yawRate*dt);
      s.yawRate=approach(s.yawRate,0,2.3,dt);
      s.bank=approach(s.bank,clamp(s.bank,-.13,.13),2.1,dt);
      s.pitch=approach(s.pitch,-.045,2.2,dt);
      s.gearExtension=approach(s.gearExtension,0,2.8,dt);
      if(s.fall>.1&&s.y>currentGround(s.x,s.z)-.48){
        s.y=Math.max(currentGround(s.x,s.z)-.48,s.y-gravity*s.crashAge*dt);
        return;
      }
      const x=s.x+Math.sin(s.yaw)*s.v*dt,z=s.z+Math.cos(s.yaw)*s.v*dt;
      if(data.getCell(x,z)===5)s.v=0;
      else Object.assign(s,{x,z,y:currentGround(x,z)-(s.strike==='Water impact'?Math.min(1.2,.07+s.crashAge*.23):.48)});
      return;
    }
    if(!guidance)s.throttle=clamp(s.throttle+input.throttle*dt*(input.throttle>0?.65:.86),0,1);
    s.brake=approach(s.brake,guidance?.brake??input.brake,12,dt);
    s.flaps=approach(s.flaps,flapAngles[s.flapNotch],1.3,dt);
    s.gearExtension=approach(s.gearExtension,s.gearDown?1:0,1.45,dt);
    const air=1.225*Math.exp(-Math.max(0,s.y)/10500);
    s.indicated=s.v*Math.sqrt(air/1.225);
    const aerodynamicSpeed=plane.experimental?Math.min(s.v,235):s.v;
    const dynamic=.5*air*aerodynamicSpeed*aerodynamicSpeed*plane.wing/plane.mass;
    const flap=s.flaps/35;
    const rotateSpeed=plane.rotate*(1.055-flap*.19);
    const attack=s.pitch-s.path;
    const stall=clamp((attack-(.218+flap*.034))/.18,0,.84);
    const liftBias=.36+flap*.48;
    const lift=dynamic*clamp(liftBias+5.7*attack,-.68,1.57+flap*.39)*(1-stall);
    const boost=!guidance&&plane.experimental&&!s.grounded&&s.y-s.ground>1200&&s.gearExtension<.12&&s.flaps<1&&s.throttle>.86;
    s.boost=boost;
    const availableThrust=(plane.thrust-aerodynamicSpeed*.0065)*(1-s.damage*.58);
    const gearLoading=clamp(1-lift/gravity,.16,1);
    const drag=dynamic*(.039+.058*clamp(.3+attack*6,0,1.9)**2+flap*.077+(s.grounded?0:s.gearExtension*.037))+s.brake*(s.grounded?7.8*gearLoading:.34);
    if(guidance){
      const correction=(guidance.speed-s.v)*.17;
      const command=s.grounded?0:clamp((drag+gravity*Math.sin(s.path)+correction)/Math.max(.7,availableThrust),0,.97);
      s.throttle=approach(s.throttle,command,2.1,dt);
    }
    const thrust=s.throttle*availableThrust;
    if(s.grounded){
      const rotate=clamp((s.v-(rotateSpeed-24))/21,0,1);
      s.pitch=approach(s.pitch,Math.max(0,guidance?0:input.pitch)*rotate*.195,2.7,dt);
      s.bank=approach(s.bank,0,7.5,dt);
      const steering=guidance?-wrapAngle(guidance.heading-s.yaw)*7:input.rudder+input.roll*.60;
      const turn=clamp(steering,-1,1)*clamp(s.v/7,0,1)*mix(.26,.037,rotate);
      s.yawRate=approach(s.yawRate,-turn,2.4,dt);
      s.yaw=wrapAngle(s.yaw+s.yawRate*dt);
      s.v=clamp(s.v+(thrust-drag-(s.v>.05?.22:0))*dt,0,99);
      if(s.v>rotateSpeed&&s.pitch>.088&&lift>gravity*.90){
        s.grounded=false;s.path=.034;s.vertical=s.v*Math.sin(s.path);
      }
    } else {
      const control=clamp(s.v/67,.34,1.2);
      const angleLimit=.193+clamp((s.v-87)*.001,.0,.039);
      const levelAttack=clamp((gravity/(Math.max(dynamic,3)*Math.cos(s.bank))-liftBias)/5.7,-.045,.17);
      const desiredPath=guidance?.path??input.pitch*.28-Math.max(0,rotateSpeed+4-s.v)*.006;
      const trimmed=s.path+levelAttack+(desiredPath-s.path)*(guidance?1.36:.64);
      const pitchTarget=clamp(trimmed,Math.max(-.33,s.path-.21),Math.min(.39,s.path+angleLimit));
      const loading=clamp(1.20-Math.sqrt(plane.mass/67500)*.22,.63,1.05);
      const bankLimit=Math.min(.60,plane.roll*.83)*mix(.64,1,clamp((s.indicated-49)/64,0,1));
      s.pitch+=clamp((pitchTarget-s.pitch)*1.18*control,-.145,.125)*loading*dt;
      const bankDemand=guidance?clamp(-wrapAngle(guidance.heading-s.yaw)*1.50+s.yawRate*.85,-bankLimit,bankLimit):input.roll*bankLimit;
      const rollTarget=clamp((bankDemand-s.bank)*(guidance?1.7:1.22),-.30,.30)*loading;
      s.rollRate=approach(s.rollRate,rollTarget,2.05*control,dt);
      s.bank=clamp(s.bank+s.rollRate*dt,-bankLimit-.025,bankLimit+.025);
      const verticalRate=plane.unlimitedAltitude?(desiredPath-s.path)*.65:(lift*Math.cos(s.bank)-gravity*Math.cos(s.path))/Math.max(s.v,35);
      s.path=clamp(s.path+verticalRate*dt,-.75,.62);
      const turn=-(lift*Math.sin(s.bank)/Math.max(s.v,34)+(guidance?0:input.rudder)*.024*control);
      s.yawRate=approach(s.yawRate,turn,1.55,dt);
      s.yaw=wrapAngle(s.yaw+s.yawRate*dt);
      const boostForce=boost?Math.max(0,1-s.v/plane.max)*(plane.unlimitedAltitude?450:60)+(plane.unlimitedAltitude?30:8):0;
      const speedBrake=plane.experimental&&!boost?Math.max(0,s.v-235)*(.018+s.brake*.12+(guidance?.12:0)):0;
      s.v=clamp(s.v+(thrust+boostForce-drag-speedBrake-gravity*Math.sin(s.path))*dt,28,plane.max);
      s.vertical=s.v*Math.sin(s.path);
      s.stall=!plane.unlimitedAltitude&&((s.indicated<rotateSpeed*.88&&s.path<-.06)||stall>.31);
    }
    const horizontal=s.v*Math.cos(s.path);
    const dx=Math.sin(s.yaw)*horizontal*dt,dz=Math.cos(s.yaw)*horizontal*dt;
    const checks=Math.max(1,Math.ceil(Math.hypot(dx,dz)/1.5));
    const startX=s.x,startZ=s.z,startY=s.y;
    for(let i=1;i<=checks;i++){
      const f=i/checks,x=startX+dx*f,z=startZ+dz*f,surface=data.getCell(x,z);
      const sea=isWater(x,z,surface),ground=currentGround(x,z,surface);
      const height=s.grounded?ground:startY+s.vertical*dt*f;
      if(surface===5&&height<ground+(data.obstacleHeight?.(x,z)??14)){
        wreck(Math.max(height,ground),s.v,'Building impact',0);return;
      }
      if(sea&&height<=ground+.16){
        Object.assign(s,{x,z,ground});wreck(ground-.10,s.v*.48+Math.abs(s.vertical)*2,'Water impact',.31);return;
      }
      if(!s.grounded&&height<=ground){
        const sink=Math.max(0,-s.vertical),bank=Math.abs(s.bank),gearUp=s.gearExtension<.85;
        const uneven=surface===4||surface===6;
        if(gearUp||sink>(uneven?5.8:7.6)||bank>.34||s.pitch<-.12){
          Object.assign(s,{x,z,ground});
          wreck(ground-.36,sink*6+s.v*(gearUp?.22:.14)+bank*25,gearUp?'Gear-up landing':'Runway impact',gearUp?.69:.43);return;
        }
        s.grounded=true;
        s.damage=clamp(s.damage+Math.max(0,sink-2.6)*.046,0,1);
        s.v*=1-clamp(sink*.013,0,.13);
        s.vertical=0;s.path=0;s.stall=false;s.flare=sink>.85?1.2:.48;
      }
      Object.assign(s,{x,z,ground,y:s.grounded?ground:height});
    }
    s.flare=Math.max(0,s.flare-dt);
  }
  reset();
  return {state,airport,runway,plane,flyover,reset,update,changeFlaps,toggleGear,toggleAutoland};
}

