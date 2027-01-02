float3 gatherBounce(float3 radiance,float weight,float3 n,float3 view,float3 direction,float3 base){
  float3 h=view+direction;
  h/=sqrt(.00001+dot(h,h));
  return weight*indirectBRDF(base,min(radiance,float3(2.,2.,2.)),clamp(dot(n,view),.01,1.),
    clamp(dot(n,direction),.01,1.),clamp(dot(n,h),0.,1.),clamp(dot(view,h),0.,1.),.63);
}
