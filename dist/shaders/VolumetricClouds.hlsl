// Unit-average dual-lobe scattering, with energy split across the lobes.
float hgLobe(float g,float cosine){
  float d=max(.025,1.+g*g-2.*g*cosine);
  return (1.-g*g)/(d*sqrt(d));
}
float phaseHG(float cosine){
  return .78*hgLobe(.64,cosine)+.22*hgLobe(-.31,cosine);
}
float cloudAlpha(float density,float shaft,float metres){
  return 1.-exp(-max(0.,density*.0049+shaft)*metres);
}
float cloudHistory(float4 prev,float4 current){
  float l=abs(dot(prev.rgb-current.rgb,float3(.2126,.7152,.0722)));
  return (1.-smoothstep(.16,.59,abs(prev.a-current.a)))*(1.-smoothstep(.24,.88,l));
}
float cloudBilateral(float4 center,float4 neighbor,float z,float centerZ){
  float a=abs(center.a-neighbor.a);
  float dz=abs(z-centerZ)/max(1.,min(z,centerZ));
  return 1./(1.+7.*a*a+48.*dz);
}
