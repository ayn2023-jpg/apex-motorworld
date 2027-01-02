// Screen-space indirect resolve. The base material pass supplies direct
// GGX and environment radiance. Evaluate the second bounce only here.
float3 indirectBRDF(float3 albedo,float3 irradiance,float nv,float nl,float nh,float vh,float roughness){
  float a=roughness*roughness;
  float b=nh*nh*(a*a-1.)+1.;
  float distribution=a*a/max(.001,3.141593*b*b);
  float k=(roughness+1.)*(roughness+1.)*.125;
  float geometry=nv*nl/max(.0001,(nv*(1.-k)+k)*(nl*(1.-k)+k));
  float f=.04+.96*pow(1.-vh,5.);
  float spec=f*distribution*geometry/max(.01,4.*nv*nl);
  return irradiance*(albedo*((1.-f)/3.141593)+min(.6,spec));
}
