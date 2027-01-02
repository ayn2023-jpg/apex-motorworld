import {clamp,wrapAngle} from './data.js';

const mph=.44704;
const roadSurface=surface=>surface==='road'||surface==='concrete'||surface==='bridge';

export function driverAssistance(settings,car={}){
  const enhanced=car.id==='tesla-model-x';
  const tier=enhanced?1:clamp(((car.hp||220)-175)/550+(/mulliner|mercedes|limousine|executive|summit/.test(car.id)?.32:0),0,.95);
  const top=(car.top||220)/3.6;
  let percent=settings.cruisePercent;
  const requested=()=>percent==null?clamp(Number(settings.cruiseMph)||65,20,120)*mph:top*clamp(Number(percent)||0,0,100)/100;
  const caution=new Map();
  let command=0,slidingUntil=-1,lastBend=null;
  let cruiseSpeed=0,routeActive=false,laneSuspend=0,brakeHold=0,speedTrim=0,lastTime=0,lostLane=0;
  const status={enhanced,tier,active:false,preview:[],reason:'',cruise:'Off',lane:'Off',aeb:'Ready',left:false,right:false,target:0,gap:null,route:false,event:''};
  function clear(){
    cruiseSpeed=0;routeActive=false;laneSuspend=brakeHold=speedTrim=lostLane=0;
    command=0;status.recovering=false;status.active=false;status.preview=[];status.reason='';status.target=0;status.gap=null;status.route=false;
  }
  function setCruise(state){
    if(cruiseSpeed||routeActive){clear();return 'Cruise canceled';}
    if(state.road?.waterDepth||state.parked||state.gear<1||state.v<5.5)return 'Drive above 20 km/h to set cruise';
    cruiseSpeed=requested();
    if(!cruiseSpeed)return 'Cruise target is zero';
    return 'Lane cruise set · '+Math.round(cruiseSpeed/mph)+' mph';
  }
  function setRoute(state,trip){
    if(routeActive){clear();return 'Route autopilot canceled';}
    if(state.parked||state.gear<1||state.road?.waterDepth)return 'Release the parking brake and select drive';
    if(!roadSurface(state.surface))return 'Start route autopilot on a road';
    if(!trip?.drivePath?.length||trip.meters<=5)return 'Set a reachable road waypoint first';
    clear();routeActive=true;status.route=true;
    return 'Route autopilot · '+trip.label;
  }
  function update(input,state,scan,now,locked,trip=null){
    const dt=clamp(now-lastTime,0,.12);lastTime=now;
    const speed=Math.max(0,state.v),lane=scan?.lane;
    const onRoad=roadSurface(state.surface);
    const winterGrip=1-(state.snow??0)*(1-(state.snowGrip??.46));
    const usable=!locked&&!state.parked&&!state.road?.waterDepth&&state.gear>=1;
    let {steer,throttle,brake,hand}=input;
    status.event='';
    if(routeActive&&(!usable||brake>.11||hand||Math.abs(steer)>.16||throttle>.22)){
      clear();if(!locked)status.event='Route autopilot canceled';
    }
    if(!usable||brake>.12||hand)cruiseSpeed=0;
    const winter=state.ice||state.snow>.12;
    const sideways=Math.abs(state.lateral||0)/Math.max(speed,6);
    if(winter&&speed>3&&!hand&&(sideways>.105||state.slip>.15||Math.abs(state.rotation)>.58))slidingUntil=now+.84;
    const skid=now<slidingUntil;
    const errorYaw=lane?Math.abs(wrapAngle(lane.yaw-state.yaw)):0;
    const recovering=skid||status.recovering&&lane&&(errorYaw>.25||Math.abs(lane.offset+(lane.goal??0))>1.2)||!onRoad||lane&&(!lane.passing&&Math.abs(lane.offset)>4.35||errorYaw>1.14);
    status.seek=!!(skid||settings.laneAssist==='on'||routeActive||cruiseSpeed);
    const bend=lane?.bendId;
    if(!recovering&&bend!=null&&lane.turnDistance<Math.max(22,speed*2.2))lastBend={id:bend,at:now};
    if(recovering&&status.seek&&lastBend&&now-lastBend.at<3.5){
      caution.set(lastBend.id,Math.max(.56,(caution.get(lastBend.id)||1)*.82));
      if(caution.size>96)caution.delete(caution.keys().next().value);
      lastBend=null;
    }
    if(!usable)brakeHold=0;

    const lead=scan?.lead;
    status.left=!locked&&!!scan?.left&&settings.blindSpot!=='off';
    status.right=!locked&&!!scan?.right&&settings.blindSpot!=='off';
    status.gap=lead?lead.gap:null;
    status.aeb=settings.aeb==='off'?'Off':usable?'Ready':'Standby';
    status.lane=settings.laneAssist==='on'||routeActive?'Standby':'Off';
    status.cruise=cruiseSpeed?(throttle>.16?'Override':lead?'Following':'Set'):'Off';

    let target=cruiseSpeed;
    if(routeActive){
      const close=trip?.meters<=6.5;
      const ready=!!trip?.drivePath?.length&&!!lane;
      lostLane=ready||close?0:lostLane+dt;
      const headingError=ready?Math.abs(wrapAngle(lane.yaw-state.yaw)):0;
      const alignment=headingError>.23?clamp(10-headingError*6.6,4.1,8.6):Infinity;
      target=ready?Math.min(alignment,requested()):0;
      if(close&&speed<.65){
        clear();status.event='Arrived at '+trip.label;status.cruise='Arrived';
        return {...input,throttle:0,brake:1,assistedBrake:true};
      }
      if(lostLane>2.1&&speed<1){
        status.reason='Reacquiring lane';status.cruise='Waiting';status.target=0;
        return {...input,throttle:0,brake:.6,assistedBrake:true};
      }
      status.cruise=close?'Arriving':!ready?'Waiting for lane':lead?.signal?'Red light':lead?'Following':'Route';
    }
    status.route=routeActive;
    status.target=target;
    status.active=!!(cruiseSpeed||routeActive);
    status.preview=status.active?lane?.preview??[]:[];
    status.reason=lane?.passing?'Passing':'';
    status.limit=lane?.limit;
    if(!target&&!routeActive||throttle>.16)speedTrim=0;
    if((cruiseSpeed||routeActive)&&throttle<.16){
      const curve=(lane?.curveSpeed??Infinity)*Math.sqrt(winterGrip)*(caution.get(bend)||1);
      const safeRejoin=recovering?clamp(9-errorYaw*3-sideways*8,2.1,8):Infinity;
      const fallback=scan&&!lane&&!routeActive?Math.min(target,Math.max(0,speed-.8)):Infinity;
      const easingOut=lane?.passing&&lead?.passTarget&&lead.gap>1.65&&lead.speed<1&&speed<3.5;
      const following=easingOut?Math.min(2.5,(lead.gap-1)*1.1):lead?Math.max(0,Math.min(lead.speed+Math.sqrt(Math.max(0,lead.gap-(lead.signal?1.6:3.8))*5.0*winterGrip),
        lead.speed+(lead.gap-(lead.signal?1.7:4.3)-speed*(lead.signal?.45:1.02)/winterGrip)*.63)):Infinity;
      const destination=routeActive&&trip?Math.sqrt(Math.max(0,trip.meters-3.2)*5.0*winterGrip):Infinity;
      const goal=Math.min(target,following,curve,destination,fallback,safeRejoin);
      if(goal<target-.5)status.reason=goal===safeRejoin?'Rejoining':goal===following?(lead?.signal?'Signal':lead?.obstacle?'Obstacle':'Traffic'):goal===curve?'Bend':goal===destination?'Arriving':'Lane lost';
      const error=goal-speed;
      const demand=error*.20+.13+speedTrim;
      if((demand<.96||error<0)&&(demand>0||error>0))speedTrim=clamp(speedTrim+error*.087*dt,-.24,.70);
      const excess=clamp((speed-target-.10)*.24,0,.44);
      brake=Math.max(brake,clamp(-demand*.82,0,.74),excess);
      throttle=brake>.035?0:clamp(demand,0,.96);
      if(goal<.55){brake=Math.max(brake,.46);throttle=0;speedTrim=0;}
    }
    const closing=lead?speed-lead.speed:0;
    if(settings.aeb!=='off'&&usable&&lead&&!hand){
      // Include a scan interval and brake take-up. Hold a stopped queue until
      // the car ahead pulls away, even if the accelerator is still down.
      const distance=2.1+closing*(.32+.13*tier)+closing**2/(13*winterGrip);
      const risk=closing>1.2&&lead.gap<Math.max(3,closing*1.12,distance);
      const queued=!(lane?.passing&&lead.passTarget&&lead.gap>1.65&&speed<3.5)&&!lead.signal&&lead.speed<.75&&lead.gap<4.2&&speed<3.5&&Math.abs(input.steer)<.22&&input.brake<.1;
      if(risk||queued)brakeHold=now+.31;
    }
    if(brakeHold>now&&settings.aeb!=='off'&&usable){
      status.aeb='Braking';speedTrim=0;throttle=0;brake=Math.max(brake,.92);
    }

    if(Math.abs(steer)>.12||state.manualSignal||hand)laneSuspend=now+(skid?.09:.48);
    if(skid&&usable&&!lane&&now>=laneSuspend){
      steer=clamp((state.lateral||0)/Math.max(7,speed)-(state.rotation||0)*.52,-.64,.64);
      throttle=Math.min(throttle,.06);command=steer;status.lane='Stabilizing';
    }
    if(status.seek&&usable&&lane&&now>=laneSuspend&&(status.active||speed>2.4)&&!state.manualSignal){
      const delta=wrapAngle((lane.aim??lane.yaw)-state.yaw);
      if(Number.isFinite(delta)){
        const wheelbase=state.bodyWheelbase??2.75;
        const look=lane.passing&&speed<6?3.1+speed*.6:clamp(5.3+speed*.72,6.7,48);
        const lock=Math.min(.61,Math.atan(wheelbase*11.8/(speed*speed+9))+.006);
        const pursuit=Math.atan2(2*wheelbase*Math.sin(delta),look)/lock;
        const correction=lane.aim===undefined?lane.offset*.16:0;
        const slip=(state.lateral??0)/Math.max(10,speed);
        const desired=clamp(pursuit*1.19-correction+slip*(skid?1.28:-.46)-(state.rotation??0)*(skid?.61:.14),-.98,.98);
        if(recovering){
          throttle=Math.min(throttle,skid?.05:.27);
          if(speed>10&&!status.active)brake=Math.max(brake,skid?.08:.21);
        }
        // Keep the current steering angle while queued instead of recentering each frame.
        if(speed>.32||Math.abs(command)<.015||lane.passing||status.recovering)command+=clamp((desired-command)*(1-Math.exp(-dt*(10+tier*.35))),-dt*2.8,dt*2.8);
        steer=command;
        status.lane=skid?'Stabilizing':recovering?'Rejoining':'Holding';
      }
    }
    if(status.lane==='Off'||status.lane==='Standby')command=steer;
    return {steer,throttle,brake,hand,assistedBrake:!!input.assistedBrake||brake>input.brake};
  }
  return {status,update,setCruise,setRoute,clear,
    realign(){command=speedTrim=laneSuspend=brakeHold=0;status.recovering=true;},
    get routing(){return routeActive;},
    setTarget(value){percent=value;if(cruiseSpeed)cruiseSpeed=requested();}};
}
