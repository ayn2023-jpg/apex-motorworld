float4 karisTap(float3 color){
  float w=1./(1.+dot(color,float3(.2126,.7152,.0722))*.28);
  return float4(color*w,w);
}
float3 bloomKnee(float3 color,float l){
  return color*(smoothstep(1.08,1.96,l)*max(l-1.22,0.)/max(l,.001));
}
