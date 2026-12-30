import {clamp,wrapAngle} from './data.js';

const mph=.44704;
const roadSurface=surface=>surface==='road'||surface==='concrete'||surface==='bridge';
const routeLimit=lane=>lane.limit??(lane.highway?65:lane.connector?35:25)*mph;

export function driverAssistance(settings,car={}){
  const enhanced=car.id==='tesla-model-x';
  let command=0;
  let cruiseSpeed=0,routeActive=false,laneSuspend=0,brakeHold=0,speedTrim=0,lastTime=0,lostLane=0;
  const status={enhanced,active:false,preview:[],reason:'',cruise:'Off',lane:'Off',aeb:'Ready',left:false,right:false,target:0,gap:null,route:false,event:''};
  function clear(){
    cruiseSpeed=0;routeActive=false;laneSuspend=brakeHold=speedTrim=lostLane=0;
    command=0;status.active=false;status.preview=[];status.reason='';status.target=0;status.gap=null;status.route=false;
  }
  function setCruise(state){
    if(cruiseSpeed||routeActive){clear();return 'Cruise canceled';}
    if(state.road?.waterDepth||state.parked||state.gear<1||state.v<5.5)return 'Drive above 20 km/h to set cruise';
    cruiseSpeed=clamp(Number(settings.cruiseMph)||65,20,120)*mph;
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
    if(!usable||brake>.12||hand||!onRoad&&(!lane||Math.abs(lane.offset)>2.3))cruiseSpeed=0;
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
      const ready=!!trip?.drivePath?.length&&!!lane&&(onRoad||Math.abs(lane.offset)<2.1);
      lostLane=ready||close?0:lostLane+dt;
      const headingError=ready?Math.abs(wrapAngle(lane.yaw-state.yaw)):0;
      const alignment=headingError>.23?clamp(10-headingError*6.6,4.1,8.6):Infinity;
      target=ready?Math.min(routeLimit(lane),alignment,state.passenger?clamp(Number(settings.cruiseMph)||45,20,120)*mph:Infinity):0;
      if(close&&speed<.65){
        clear();status.event='Arrived at '+trip.label;status.cruise='Arrived';
        return {...input,throttle:0,brake:1};
      }
      if(lostLane>2.1&&speed<1){
        clear();status.event='Route lost · set a new waypoint';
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
      const curve=(lane?.curveSpeed??Infinity)*Math.sqrt(winterGrip);
      const fallback=scan&&!lane&&!routeActive?Math.min(target,Math.max(0,speed-.8)):Infinity;
      const following=lead?Math.max(0,Math.min(lead.speed+Math.sqrt(Math.max(0,lead.gap-(lead.signal?1.6:3.8))*5.0*winterGrip),
        lead.speed+(lead.gap-(lead.signal?1.7:4.3)-speed*(lead.signal?.45:1.02)/winterGrip)*.63)):Infinity;
      const destination=routeActive&&trip?Math.sqrt(Math.max(0,trip.meters-3.2)*5.0*winterGrip):Infinity;
      const goal=Math.min(target,following,curve,destination,fallback);
      if(goal<target-.5)status.reason=goal===following?(lead?.signal?'Signal':'Traffic'):goal===curve?'Bend':goal===destination?'Arriving':'Lane lost';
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
      const distance=2.1+closing*.32+closing**2/(13*winterGrip);
      const risk=closing>1.2&&lead.gap<Math.max(3,closing*1.12,distance);
      const queued=!lead.signal&&lead.speed<.75&&lead.gap<4.2&&speed<3.5&&Math.abs(input.steer)<.22&&input.brake<.1;
      if(risk||queued)brakeHold=now+.31;
    }
    if(brakeHold>now&&settings.aeb!=='off'&&usable){
      status.aeb='Braking';speedTrim=0;throttle=0;brake=Math.max(brake,.92);
    }

    if(Math.abs(steer)>.12||state.signal||hand)laneSuspend=now+1.18;
    if((cruiseSpeed||routeActive||settings.laneAssist==='on')&&usable&&(onRoad||routeActive)&&lane&&
      now>=laneSuspend&&(status.active||speed>3.7)&&speed<66&&!state.signal&&state.slip<.30){
      const delta=wrapAngle((lane.aim??lane.yaw)-state.yaw);
      if(Math.abs(delta)<(routeActive?2.15:1.03)){
        const wheelbase=state.bodyWheelbase??2.75;
        const look=clamp(5+speed*.63,6.7,48);
        const lock=Math.min(.61,Math.atan(wheelbase*11.8/(speed*speed+9))+.006);
        const pursuit=Math.atan2(2*wheelbase*Math.sin(delta),look)/lock;
        const correction=lane.aim===undefined?lane.offset*.16:0;
        const slip=(state.lateral??0)/Math.max(10,speed);
        const desired=clamp(pursuit*1.19-correction-slip*.46-(state.rotation??0)*.14,-.98,.98);
        // Keep the current steering angle while queued instead of recentering each frame.
        if(speed>.32||Math.abs(command)<.015)command+=clamp((desired-command)*(1-Math.exp(-dt*10)),-dt*2.8,dt*2.8);
        steer=command;
        status.lane='Holding';
      }
    }
    if(status.lane!=='Holding')command=steer;
    return {steer,throttle,brake,hand,assistedBrake:brake>input.brake};
  }
  return {status,update,setCruise,setRoute,clear,get routing(){return routeActive;},
    setTarget(value){if(cruiseSpeed)cruiseSpeed=clamp(Number(value)||65,20,120)*mph;}};
}
