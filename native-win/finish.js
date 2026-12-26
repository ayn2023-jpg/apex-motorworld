// Shared tile shaders. Room rays intersect a unit box behind the glazing.
export function finishes(scene){
 const B=BABYLON;
 const sun=scene.getLightByName('Sun'),sky=scene.getLightByName('Sky');
 const mats=['Bricks074','Asphalt031'].map((set,k)=>{
 const m=new B.ShaderMaterial(set,scene,{
 vertexSource:`precision highp float;
 attribute vec3 position,normal;
 attribute vec4 color;
 uniform mat4 world,viewProjection;
 varying vec3 P,N,C;
 void main(){
 vec4 w=world*vec4(position,1.);
 P=w.xyz;N=normal;C=color.rgb;gl_Position=viewProjection*w;
 }`,
 fragmentSource:`precision highp float;
 varying vec3 P,N,C;
 uniform vec3 eye,lightDir;
 uniform float day,rain,haze;
 uniform sampler2D baseMap,normalMap,roughMap,aoMap;
 void main(){
 vec3 V=normalize(eye-P),n=normalize(N);
 if(dot(n,V)<0.)n=-n;
 bool wall=abs(n.y)<.5;
 vec3 T=wall?normalize(vec3(n.z,0.,-n.x)):vec3(1.,0.,0.);
 vec3 U=normalize(cross(n,T));
 vec2 uv=wall?vec2(dot(P,T),P.y):P.xz;
 vec2 st=uv/${k?'5.':'3.'};
 vec3 alb=texture2D(baseMap,st).rgb;
 float ao=texture2D(aoMap,st).r,rough=texture2D(roughMap,st).r;
 vec3 bump=texture2D(normalMap,st).xyz*2.-1.;
 vec3 glow=vec3(0.);
 ${k?`
 float water=1.-smoothstep(.02,.055,distance(C,vec3(.137,.329,.435)));
 float street=1.-smoothstep(.01,.08,distance(C,vec3(.204,.22,.243)));
 alb=mix(C,alb*(1.-.34*rain),street);
 rough=mix(.94,max(.17,rough*(1.-rain)),street);
 bump*=street;rough=mix(rough,1.,water);alb=mix(alb,vec3(.075,.41,.49),water);ao=mix(1.,ao,street);`:`
 vec2 cell=uv/vec2(2.75,3.32),f=fract(cell);
 float seed=fract(sin(dot(floor(cell),vec2(43.2,17.3)))*4183.);
 alb*=.86+.22*seed;
 if(!wall)alb=vec3(.38,.4,.43);
 float detail=1.-smoothstep(65.,195.,distance(P,eye));
 vec3 baseWall=alb;
 if(wall&&detail>.001&&f.x>.11&&f.x<.89&&f.y>.21&&f.y<.9&&abs(f.x-.5)>.012){
   vec3 ray=vec3(-dot(V,T),-V.y,max(.01,dot(V,n)));
   vec3 pos=vec3((f-vec2(.11,.21))/vec2(.78,.69),0.);
   vec3 hit=(step(vec3(0.),ray)-pos)/mix(vec3(.0001),ray,step(vec3(.0001),abs(ray)));
   vec3 room=pos+ray*min(hit.x,min(hit.y,hit.z));
   float shade=room.y<.01?.22:(room.z>.99?.54:.38);
   if(room.z>.99&&room.y<.35&&room.x>.3)shade*=.32;
   glow=shade*mix(vec3(.2,.32,.46),vec3(1.,.71,.39),step(.56,seed)*(1.-day));
   alb=vec3(.08,.15,.21);rough=.14;bump*=0.;ao=1.;
 }
 if(wall){alb=mix(baseWall*.76,alb,detail);glow*=detail;rough=mix(.86,rough,detail);bump*=detail;}`}
 n=normalize(n+.32*(T*bump.x+U*bump.y));
 vec3 L=normalize(lightDir),H=normalize(L+V);
 float nl=max(0.,dot(n,L)),nv=max(.001,dot(n,V)),nh=max(0.,dot(n,H));
 float a=max(.025,rough*rough),d=nh*nh*(a*a-1.)+1.,g=(rough+1.)*(rough+1.)*.125;
 float spec=a*a/(12.566*d*d*mix(nv,1.,g)*mix(nl,1.,g));
 float F=.04+.96*pow(1.-clamp(dot(H,V),0.,1.),5.);
 vec3 skyColor=mix(vec3(.025,.045,.10),vec3(.42,.69,.95),day);
 vec3 col=alb*(.19+.37*day)*ao+glow;
 col+=(alb+min(1.,spec*F))*nl*day*vec3(.79,.68,.51);
 col+=skyColor*(1.-rough)*(.09+.72*pow(max(0.,1.-nv),4.));
 gl_FragColor=vec4(mix(col,skyColor,smoothstep(155.,haze,distance(P,eye))),1.);
 }`},{attributes:['position','normal','color'],uniforms:['world','viewProjection','eye','day','rain','lightDir','haze'],samplers:['baseMap','normalMap','roughMap','aoMap']});
 m.backFaceCulling=false;
 ['Color','NormalGL','Roughness','AmbientOcclusion'].forEach((s,i)=>m.setTexture(['baseMap','normalMap','roughMap','aoMap'][i],new B.Texture('app:///assets/materials/'+set+'-'+s+'.jpg',scene,false,false)));
 return m;
 });
 let day=1;
 return {wall:mats[0],ground:mats[1],update(t,rain){
 day=.5+.5*Math.cos(t*.009);
 sun.direction.set(.55*Math.cos(t*.009),-.12-.73*day,-.35);
 sun.intensity=day*(1.8-rain);sky.intensity=.24+.76*day;
 sun.diffuse.set(1,.62+.24*day,.38+.26*day);
 scene.fogColor.set(.025+.395*day,.045+.645*day,.10+.85*day);
 scene.clearColor.set(scene.fogColor.r,scene.fogColor.g,scene.fogColor.b,1);
 for(const m of mats)m.setVector3('eye',scene.activeCamera.position).setVector3('lightDir',sun.direction.scale(-1)).setFloat('day',day).setFloat('rain',rain).setFloat('haze',scene.fogEnd);
 }};
}
