export const RED=0,YELLOW=1,GREEN=2;

export function signalColor(route,time){
  const phase=(time+route.signalOffset+route.signalSide*16)%32;
  // Both conflicting approaches stay red briefly before the next green.
  return phase<12.5?GREEN:phase<14.6?YELLOW:RED;
}

export function commitOnYellow(gap,speed,wet,heavy){
  const comfortableBrake=(heavy?3.3:4.6)*(1-wet*.25);
  return speed>1.2&&gap<speed*.62+speed*speed/(2*comfortableBrake);
}

export function followingSpeed(speed,lead,clearance,headway,brake){
  const leadSpeed=Math.max(0,lead);
  const room=Math.max(0,clearance);
  const safe=Math.sqrt(leadSpeed*leadSpeed+2*brake*room);
  return Math.max(0,Math.min(safe,leadSpeed+(clearance-speed*headway)*.48));
}
