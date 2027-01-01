// Flight volume, in world metres. Render in linear light up to the scene depth.
// The lower deck and storm towers use the same periodic 3D noise as the sky.
export const flightClouds=`
uniform highp sampler3D volume;
uniform mat4 eyeToWorld;
uniform vec2 invFocal;
uniform vec3 airOrigin,airSun;
uniform vec4 airWeather;
uniform highp sampler3D billows;
uniform sampler2D ranks;
uniform bool groundClouds;
uniform sampler2D lastCloudMap;
uniform mat4 lastView;
uniform float historyWeight,phaseOffset;
float cloud(vec3 p,float dist,bool shadow){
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
  if(slab<.001)return 0.;
  vec3 cells=q*1.94+warp*.19;
  vec2 mass=textureLod(billows,cells,0.).rg;
  float cover=.62*shape.r+.22*shape.g+.16*mass.r+.055*tower+.052*storm;
  float field=cover+.23*(mass.g-.49)-.135*(1.-slab);
  if(!shadow&&field>.35&&field<.71){
    float detail=1.-smoothstep(5500.,21000.,dist);
    vec2 edge=textureLod(billows,cells.yzx*3.08+warp*.38,0.).rg;
    field+=detail*(.12*(edge.g-.48)+.068*(edge.r-.5));
    if(dist<3500.)field+=.046*(textureLod(billows,cells*19.2+warp,0.).g-.5)*(1.-smoothstep(850.,3500.,dist));
    if(dist<9000.)field+=.055*(textureLod(billows,cells.zxy*8.2,0.).g-.5)*(1.-smoothstep(2600.,9000.,dist));
  }
  return slab*smoothstep(.426,.568,field);
}
void main(){
  vec3 ray=mat3(eyeToWorld)*vec3((st*2.-1.)*invFocal,-1.);
  // Ground cameras clip well before the cloud base. Extend only clear sky
  // pixels, then mask the reconstruction again at full resolution.
  if(groundClouds&&texture2D(depthMap,st).r<.999999){gl_FragColor=vec4(0.);return;}
  float farD=groundClouds?36000.:min(25000.,linearZ(st)*length(ray));
  ray=normalize(ray);
  float dy=abs(ray.y)<.0001?.0001:ray.y;
  float a=(1580.-airWeather.y*310.-airOrigin.y)/dy,b=(7000.+900.*airWeather.y-airOrigin.y)/dy;
  float start=max(48.,min(a,b)),end=min(farD,max(a,b));

  float day=1.-airWeather.z;
  float mu=max(0.,dot(ray,airSun));
  float hg=.58/pow(max(.14,1.42-1.30*mu),1.5);
  float dusk=clamp(airWeather.w,0.,1.);
  vec3 warm=mix(vec3(1.08,1.04,.98),vec3(1.55,.87,.36),dusk*(.24+.76*pow(mu,5.)));
  // Aerial perspective over distant terrain, including gaps above the deck.
  float haze=smoothstep(5000.,24500.,farD)*(1.-smoothstep(.055,.49,abs(ray.y)));
  vec3 horizon=mix(vec3(.46,.62,.81),mix(vec3(.27,.405,.61),vec3(1.15,.68,.29),pow(mu,12.)),dusk);
  horizon=mix(horizon,vec3(.13,.22,.37),smoothstep(.0,.37,-ray.y)*.69);
  horizon+=vec3(1.,.69,.24)*(pow(mu,6600.)*4.+pow(mu,90.)*.27);
  vec4 veil=vec4(mix(vec3(.022,.027,.06),horizon,day),1.)*haze;
  // Thin ice streaks stay above the storm layer. Composite them behind
  // the cumulus deck from below and in front when descending from above.
  float ice=(10600.-airOrigin.y)/dy;
  vec4 cirrus=vec4(0.);
  if(ice>48.&&ice<farD){
    vec2 xz=airOrigin.xz+ray.xz*ice+airWeather.x*vec2(19.,-6.);
    vec3 uv=vec3(dot(xz,vec2(.9,.44))*.000032,dot(xz,vec2(-.44,.9))*.00024,.63);
    float curl=textureLod(billows,vec3(xz*.000032,.17),0.).r;
    uv.y+=curl*1.1+textureLod(billows,vec3(xz*.000121,.72),0.).r*.58;
    uv.x+=curl*.42;
    uv.y*=.55;
    float silk=textureLod(billows,uv,0.).r*.73+textureLod(billows,uv*2.86,0.).g*.27;
    float alpha=.24*smoothstep(.45,.77,silk)*smoothstep(.24,.66,curl)*(1.-smoothstep(16000.,25000.,ice));
    cirrus=vec4(mix(vec3(.052,.073,.11),warm,day),1.)*alpha;
    if(airOrigin.y<10600.)veil=cirrus+veil*(1.-alpha);
  }
  if(groundClouds)veil*=1.-smoothstep(.025,.16,ray.y)*.8;
  if(end<=start){gl_FragColor=airOrigin.y<10600.?veil:cirrus+veil*(1.-cirrus.a);return;}
  float steps=groundClouds?min(22.,float(AIR_STEPS)):float(AIR_STEPS),range=end-start,trans=1.;
  float jitter=textureSize(ranks,0).x>1?texelFetch(ranks,ivec2(gl_FragCoord.xy)&ivec2(63),0).r:fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
  vec3 light=vec3(0.);
  float moment=0.;
  // Bias sampling towards the aircraft for a continuous entry through the base.
  float bias=.83*(1.-smoothstep(3800.,8400.,airOrigin.y));
  for(int i=0;i<AIR_STEPS;i++){
    if(float(i)>=steps)break;
    float u=float(i)/steps,v=(float(i)+1.)/steps;
    float d0=start+range*u*(1.-bias+bias*u),d1=start+range*v*(1.-bias+bias*v);
    vec3 p=airOrigin+ray*mix(d0,d1,.5+(groundClouds?.98:mix(.58,.99,smoothstep(2200.,3800.,airOrigin.y)))*(fract(jitter+phaseOffset+float(i)*.618034)-.5));
    float rho=cloud(p,d0,false);
    if(rho<.005&&mu<.72)continue;
    float tau=.34*rho+.88*cloud(p+airSun*115.,d0,true)+1.46*cloud(p+airSun*390.,d0,true);
    if(rho>.02&&d0<12500.)tau+=1.32*cloud(p+airSun*940.,d0,true);
    float shade=exp(-tau);
    float shaft=.000014*day*shade*smoothstep(.72,.995,mu)*(1.-smoothstep(3200.,6400.,p.y));
    float opacity=1.-exp(-(rho*.0049+shaft)*(d1-d0));
    float powder=1.-exp(-2.5*rho);
    vec3 ambient=mix(vec3(.027,.037,.06),vec3(.205,.285,.406),day);
    float rim=shade*(1.-rho)*(.12+.59*pow(mu,12.));
    vec3 lit=ambient*(.73+.57*shade)+warm*day*(shade*(.54+.12*hg+.54*powder)+rim+.105*exp(-.29*tau));
    lit=mix(lit,veil.rgb/max(veil.a,.001),.68*haze*smoothstep(9200.,24500.,d0));
    // Multiple scattering from sunlit cloud tops lifts deep daytime shadows.
    float skyAccess=smoothstep(1500.,5400.,p.y);
    lit+=day*(vec3(.16,.18,.21)*skyAccess*exp(-.31*tau)+vec3(.12,.106,.083)*powder);
    moment+=trans*opacity*mix(d0,d1,.5);
    light+=trans*opacity*lit;
    trans*=1.-opacity;
    if(trans<.01)break;
  }
  // Near-field vapour moves past the aircraft even when extinction
  // saturates. Fixed world-space probes keep the motion independent of jitter.
  if(!groundClouds&&start<85.&&trans<.4){
    vec3 nearPos=airOrigin+vec3(11.,0.,4.)*airWeather.x;
    float mist=cloud(airOrigin+ray*80.,80.,true);
    vec2 w=textureLod(billows,(nearPos+ray*124.)*.0027,0.).rg;
    vec2 v=textureLod(billows,(nearPos+ray*205.)*vec3(.0047,.008,.0047),0.).rg;
    float stream=.56*w.r+.24*w.g+.13*v.r+.07*v.g;
    float weight=smoothstep(.24,.86,mist)*(1.-smoothstep(.05,.4,trans));
    light*=1.+weight*clamp((stream-.5)*1.72,-.37,.43);
    light+=weight*day*vec3(.08,.09,.11)*smoothstep(.52,.74,stream);
  }
  gl_FragColor=vec4(light,1.-trans)+trans*veil;
  if(airOrigin.y>=10600.)gl_FragColor=cirrus+gl_FragColor*(1.-cirrus.a);
  // Reproject the opacity-weighted position, rejecting disocclusions,
  // weather changes and aircraft silhouettes before the HDR tone curve.
  if(historyWeight>0.&&trans<.995){
    vec4 clip=lastView*vec4(airOrigin+ray*(moment/(1.-trans)),1.);
    vec2 uv=clip.xy/max(.001,clip.w)*.5+.5;
    if(clip.w>0.&&all(greaterThan(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.)))){
      vec4 prev=textureLod(lastCloudMap,uv,0.);
      float trust=1.-smoothstep(.24,.7,abs(prev.a-gl_FragColor.a));
      trust*=1.-smoothstep(.38,1.1,abs(dot(prev.rgb-gl_FragColor.rgb,Y)));
      gl_FragColor=mix(gl_FragColor,prev,trust*historyWeight);
    }
  }
}`;
