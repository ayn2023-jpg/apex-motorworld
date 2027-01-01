// Gameplay calibration, not manufacturer specifications.
// Maximum road-wheel angle (degrees), rack turns lock-to-lock, turn-in rate, return rate.
const racks={
  vesper:[33,2.30,13.4,14.2],kestrel:[36,2.84,11.7,13.2],solstice:[34,2.68,12.2,13.6],
  apex:[34,2.26,13.6,14.6],'flat-six':[34,2.42,13.1,14.3],muscle:[33,2.65,11.8,13.4],
  hatch:[37,2.74,12.7,13.8],executive:[36,2.98,11.3,13],range:[35,3.16,10.9,12.8],
  summit:[36,3.24,10.6,12.6],limousine:[38,3.42,10.1,12.1],electric:[35,2.38,12.5,13.9],
  retro:[33,3.36,11.2,12.5],c44:[24,.79,16,16.8],'lotus-77':[26,1.05,15,16],
  'delivery-truck':[39,3.64,9.7,11.6],'city-bus':[43,4.55,8.6,11],semi:[40,4.9,8.2,10.5],
  'apex-van':[38,3.4,10.7,12.2],'bentley-mulliner':[36,2.83,11.1,13.2],
  'mercedes-eqs':[37,2.69,11.8,13.5],'mercedes-amg-gt':[33,2.35,13.2,14.2],
  mustang:[34,2.58,12.1,13.6],'nissan-titan':[36,3.56,10.4,12.2],
  'tesla-model-x':[36,2.46,12.4,13.7],'toyota-supra':[34,2.25,13.3,14.1]
};
export function rackFor(car){
  const [degrees,turns,attack,center]=racks[car.id]??[35,2.8,12,13];
  const lock=degrees*Math.PI/180;
  return {lock,ratio:Math.PI*turns/lock,attack,center};
}
export function columnAngle(rack,steer){
  return -Math.max(-rack.lock,Math.min(rack.lock,steer||0))*rack.ratio;
}
export function steerRack(rack,current,axis,limit,speed,dt,response,pull,feel){
  const fast=Math.min(speed/37,1),strength=feel==='direct'?1.17:feel==='smooth'?.89:1;
  const target=axis*Math.min(limit,rack.lock)+pull;
  const unwind=current*target<0||Math.abs(target)<Math.abs(current);
  const rate=unwind?rack.center*(1+.47*fast)*Math.max(.9,Math.sqrt(response)):
    rack.attack*(1-.36*fast)*response*strength;
  // Limit hand-over-hand speed near parking lock. Preserve quick small
  // corrections and the faster unwinding response at road speed.
  const shaftRate=unwind?11+fast*16:(8+fast*11)*strength;
  const fine=Math.max(0,Math.min(1,(.19-limit)/.08));
  const travel=dt*Math.max(shaftRate/rack.ratio,Math.min(.094,Math.abs(target-current))*rate*fine);
  const next=current+Math.max(-travel,Math.min(travel,(target-current)*-Math.expm1(-dt*rate)));
  return Math.abs(target-next)<.00015?target:next;
}
