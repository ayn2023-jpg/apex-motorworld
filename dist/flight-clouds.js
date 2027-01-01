// Flight volume, in world metres. Render in linear light up to the scene depth.
// The lower deck and storm towers use the same periodic 3D noise as the sky.
export const flightClouds=`
uniform highp sampler3D volume;
uniform mat4 eyeToWorld;
uniform vec2 invFocal;
uniform vec3 airOrigin,airSun;
uniform vec4 airWeather;
float cloud(vec3 p){
  vec3 q=(p+vec3(9.,0.,3.)*airWeather.x)*vec3(.000094,.000128,.000094);
  float storm=airWeather.y;
  float h=p.y-(1800.-storm*310.);
  if(h< -220.||h>6270.)return 0.;
  vec2 shape=textureLod(volume,q,0.).rg;
  // Warp the billows at altitude so towers don't extrude as straight pillars.
  vec3 warp=vec3(shape.g-.5,shape.r-.5,shape.r-shape.g);
  float tower=smoothstep(.42,.66,textureLod(volume,vec3(q.x*.72,.33+.115*q.y,q.z*.72)+warp*.11,0.).r);
  h+=380.*(shape.g-.5);
  float thickness=1080.+tower*(3900.+storm*1200.);
  float slab=smoothstep(0.,145.,h)*(1.-smoothstep(.48,1.,h/thickness));
  float wisps=textureLod(volume,q*4.3+warp*.25+vec3(0.,airWeather.x*.00061,0.),0.).g;
  float billow=.62*shape.r+.22*shape.g+.16*wisps+.055*tower+.085*storm;
  return slab*smoothstep(.445,.60,billow);
}
void main(){
  vec3 ray=mat3(eyeToWorld)*vec3((st*2.-1.)*invFocal,-1.);
  float farD=min(25000.,linearZ(st)*length(ray));
  ray=normalize(ray);
  float dy=abs(ray.y)<.0001?.0001:ray.y;
  float a=(1580.-airWeather.y*310.-airOrigin.y)/dy,b=(8100.-airOrigin.y)/dy;
  float start=max(48.,min(a,b)),end=min(farD,max(a,b));

  float day=1.-airWeather.z;
  float mu=max(0.,dot(ray,airSun));
  float hg=.58/pow(max(.14,1.42-1.30*mu),1.5);
  float dusk=clamp(airWeather.w,0.,1.);
  vec3 warm=mix(vec3(1.04,.93,.78),vec3(1.68,.64,.16),dusk);
  // Aerial perspective over distant terrain, including gaps above the deck.
  float haze=smoothstep(5000.,24500.,farD)*(1.-smoothstep(.055,.49,abs(ray.y)));
  vec3 horizon=mix(vec3(.46,.62,.81),mix(vec3(.32,.19,.45),vec3(1.38,.59,.145),pow(mu,6.)),dusk);
  horizon=mix(horizon,vec3(.155,.14,.27),smoothstep(.0,.37,-ray.y)*.69);
  horizon+=vec3(1.,.69,.24)*(pow(mu,6600.)*4.+pow(mu,90.)*.27);
  vec4 veil=vec4(mix(vec3(.022,.027,.06),horizon,day),1.)*haze;
  if(end<=start){gl_FragColor=veil;return;}
  float steps=float(AIR_STEPS),range=end-start,trans=1.;
  float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
  vec3 light=vec3(0.);
  // Bias sampling towards the aircraft for a continuous entry through the base.
  float bias=.68*(1.-smoothstep(3800.,8400.,airOrigin.y));
  for(int i=0;i<AIR_STEPS;i++){
    float u=float(i)/steps,v=(float(i)+1.)/steps;
    float d0=start+range*u*(1.-bias+bias*u),d1=start+range*v*(1.-bias+bias*v);
    vec3 p=airOrigin+ray*mix(d0,d1,fract(jitter+float(i)*.618034));
    float rho=cloud(p);
    if(rho<.005&&mu<.72)continue;
    float shade=exp(-1.37*cloud(p+airSun*190.)-.84*cloud(p+airSun*510.)-.62*rho);
    float shaft=.000014*day*shade*smoothstep(.72,.995,mu)*(1.-smoothstep(3200.,6400.,p.y));
    float opacity=1.-exp(-(rho*.0049+shaft)*(d1-d0));
    vec3 ambient=mix(vec3(.037,.046,.073),mix(vec3(.29,.34,.52),vec3(.245,.143,.348),dusk),day);
    float rim=shade*(1.-rho)*(.12+.42*dusk);
    vec3 lit=ambient*(.70+.36*shade)+warm*day*(shade*(.54+.175*hg)+rim);
    lit=mix(lit,veil.rgb/max(veil.a,.001),.68*haze*smoothstep(9200.,24500.,d0));
    light+=trans*opacity*lit;
    trans*=1.-opacity;
    if(trans<.01)break;
  }
  gl_FragColor=vec4(light,1.-trans)+trans*veil;
}`;
