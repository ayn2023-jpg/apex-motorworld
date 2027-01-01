const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
// Each hand follows the rim at 1:1 between regrips. Sample shaft position,
// not frame count, so reversing a turn retraces the same contact arc.
export function gripAt(out,angle,i,style,time,auto=false,yoke=false){
  const side=i?1:-1,seed=(style*137+53)%997;
  const span=1.91+(seed%23)*.014;
  const clock=time*(.31+.012*(seed%9))+seed;
  const calm=1-smooth((Math.abs(angle)-.025)/.55);
  const start=.173+(seed%16)*.006;
  const phase=angle/span+side*start;
  const u=phase-Math.floor(phase),t=smooth((u-.335)/.33);
  const lift=4*t*(1-t);
  const cruise=auto?smooth((Math.sin(clock*.59)-.89)/.11):0;
  const relax=(1-smooth(Math.abs(angle)/.17))*Math.max(cruise,.18*smooth((side*Math.sin(clock)-.72)/.28));
  const shift=.26*Math.sin(clock*.7+i*.45)+.22*Math.sin(clock*.33+i+seed);
  out.a=yoke?angle:span*(u-t)+side*(calm*shift-.13+(seed%17)*.009);
  out.lift=yoke?0:lift;
  out.rest=yoke?0:relax;
  out.curl=1-.78*Math.max(out.lift,out.rest);
  return out;
}
