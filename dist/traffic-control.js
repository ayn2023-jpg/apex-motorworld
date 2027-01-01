export const RED=0,YELLOW=1,GREEN=2;

export function signalColor(route,time){
  // All approaches share one clock. Vary the split each cycle with a
  // reproducible hash, keeping yellow and all-red clearance on both sides.
  const seed=Math.round(route.signalOffset*100),cycle=34+seed%14;
  const t=time+route.signalOffset,round=Math.floor(t/cycle),phase=t-round*cycle;
  let hash=Math.imul(seed+round,0x45d9f3b);
  hash=Math.imul(hash^(hash>>>16),0x45d9f3b);
  const split=cycle*(.4+.2*((hash>>>0)/4294967296));
  const local=route.signalSide?phase-split:phase,end=route.signalSide?cycle-split:split;
  return local<0||local>=end-1.4?RED:local<end-4.2?GREEN:YELLOW;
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
