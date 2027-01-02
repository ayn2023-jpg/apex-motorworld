// Integrated front-to-back scattering for each slice of a view-aligned grid.
float4 fogSlice(float3 origin,float3 ray,float depth,float amount,float seconds,float3 haze){
  float optical=0.;
  float3 stepRay=ray*(depth/8.);
  for(int i=0;i<8;i++){
    float3 p=origin+(float(i)+.5)*stepRay;
    float bank=.72+.28*sin(.043*p.x+seconds*.16)*cos(.082*p.z+seconds*.078);
    optical+=bank*exp(-max(0.,p.y-2.)*.055);
  }
  float trans=exp(-optical*length(stepRay)*.00408*amount);
  return float4(haze*(1.-trans),trans);
}
