float horizonWeight(float3 normal,float3 offset){
  float r2=dot(offset,offset);
  return max(0.,dot(normal,offset)/sqrt(.00001+r2)-.075)*(1.-smoothstep(.04,2.25,r2));
}
float horizonVisibility(float horizon,float depth){
  return 1.-min(.34,horizon*.115)*(1.-smoothstep(45.,95.,depth));
}
