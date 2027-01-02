float3 filmicACES(float3 c){
  float3 v=float3(dot(c,float3(.59719,.35458,.04823)),dot(c,float3(.076,.90834,.01566)),dot(c,float3(.0284,.13383,.83777)));
  v=(v*(v+.0245786)-.000090537)/(v*(.983729*v+.432951)+.238081);
  return float3(dot(v,float3(1.60475,-.53108,-.07367)),dot(v,float3(-.10208,1.10813,-.00605)),dot(v,float3(-.00327,-.07276,1.07603)));
}
float3 displaySRGB(float3 color){
  float3 c=clamp(color,0.,1.);
  float3 hi=1.055*pow(c,float3(.41666667,.41666667,.41666667))-.055;
  return lerp(12.92*c,hi,step(float3(.0031308,.0031308,.0031308),c));
}
