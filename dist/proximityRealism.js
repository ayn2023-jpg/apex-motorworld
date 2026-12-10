import * as T from './vendor/three.module.js';

export function worldMaterials(){
  const time={value:0},wet={value:0},night={value:0},wake={value:new T.Vector4()},heading={value:0};
  const common={time,wet,night,wake,heading,origin:{value:new T.Vector2()},trail:{value:Array.from({length:12},()=>new T.Vector4(0,0,-1e5,0))}};
  const standard=(color,roughness)=>new T.MeshStandardMaterial({color,roughness,side:T.DoubleSide});
  const building=standard(0xe3ded2,.77);
  building.onBeforeCompile=s=>{
    s.uniforms.dark=night;
    s.vertexShader='varying vec3 roomPos;varying vec3 face;varying vec3 eyeDir;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nroomPos=position;face=normal;eyeDir=cameraPosition-(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader='uniform float dark;varying vec3 roomPos;varying vec3 face;varying vec3 eyeDir;\n'+s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    vec3 n=normalize(face);vec3 tangent=normalize(vec3(-n.z+.0001,0.,n.x));
    vec2 bay=vec2(dot(tangent,roomPos)/2.8,roomPos.y/3.55);
    vec2 uv=fract(bay);vec2 border=min(uv,1.-uv);
    vec2 edge=smoothstep(vec2(.085,.15)-fwidth(bay),vec2(.085,.15)+fwidth(bay),border);
    float pane=edge.x*edge.y*(1.-smoothstep(.25,.7,abs(n.y)));
    float seed=fract(sin(dot(floor(bay),vec2(23.17,71.7)))*4375.6);
    vec3 ray=normalize(eyeDir);vec2 back=uv+.28*vec2(dot(ray,tangent),ray.y)/max(.27,abs(dot(ray,n)));
    vec3 room=mix(vec3(.075,.13,.16),vec3(.27,.23,.17),step(.25,back.y));
    room*=1.-.3*step(.9,abs(back.x-.5)*2.);
    float cabinet=step(.16,back.x)*step(back.x,.7)*step(back.y,.38);
    float lamp=1.-smoothstep(.02,.09,length(back-vec2(.74,.52)));
    room=mix(room,vec3(.105,.073,.045),cabinet);
    room+=vec3(.8,.53,.24)*lamp;
    float brick=fract(roomPos.y*3.8);
    diffuseColor.rgb*=mix(mix(vec3(.48,.39,.32),vec3(.71,.68,.61),smoothstep(.02,.14,brick)),room,pane);
    `).replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\n totalEmissiveRadiance+=dark*pane*step(.67,seed)*room*2.4;');
  };
  const road=standard(0x515258,.9);
  road.onBeforeCompile=s=>{
    s.uniforms.wet=wet;s.vertexShader='varying vec3 pavement;varying float meters;\n'+s.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\npavement=position;meters=length(mvPosition.xyz);');
    s.fragmentShader='uniform float wet;varying vec3 pavement;varying float meters;\n'+s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    vec2 p=pavement.xz;float closeDetail=1.-smoothstep(45.,80.,meters);
    float grain=fract(sin(dot(floor(p*18.),vec2(12.81,78.23)))*4375.1);
    float fissure=abs(sin(p.x*.61+sin(p.y*.82)*.44+sin(p.y*3.12)*.07));
    float puddle=smoothstep(.1,.7,sin(p.x*.29)*cos(p.y*.37))*wet;
    diffuseColor.rgb*=1.+closeDetail*((grain-.5)*.23-.38*(1.-smoothstep(.0,.045+fwidth(fissure),fissure)))-.27*puddle;
    `).replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\n roughnessFactor=mix(roughnessFactor,.12,puddle);')
    .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n normal=normalize(normal+vec3((grain-.5)*.044*closeDetail,0.,0.));');
  };
  const water=new T.ShaderMaterial({side:T.DoubleSide,uniforms:common,
    vertexShader:`varying vec3 sea;varying vec2 localWater;uniform float time,wet;uniform vec2 origin;void main(){
      localWater=position.xz;vec4 wp=modelMatrix*vec4(position,1.);sea=wp.xyz;vec2 p=wp.xz+origin;
      float a=dot(p,vec2(.36,.26))-time*1.55+sin(dot(p,vec2(-.102,.119))+time*.42)*.56;
      wp.y+=(.15*sin(a)+.029*sin(2.*a+.45)+.079*sin(dot(p,vec2(-.32,.68))+time*2.25)+.033*sin(dot(p,vec2(.86,-.45))-time*2.7))*(1.+wet*.65);
      wp.xz+=vec2(.12,.08)*cos(a);gl_Position=projectionMatrix*viewMatrix*wp;}`,
    fragmentShader:`varying vec3 sea;varying vec2 localWater;uniform sampler2D coast;uniform float tileSize;uniform vec4 trail[12];uniform float time,night,wet,heading;uniform vec4 wake;uniform vec2 origin;
    void main(){vec2 p=sea.xz+origin,wind=normalize(vec2(.8,.45));vec2 n=vec2(0.);
    for(int i=0;i<4;i++){float fi=float(i),phase=dot(p,wind)*(.21+fi*.34)-time*(1.2+fi*.47);
    n+=wind*cos(phase)*(.075/(1.+fi));wind=mat2(.68,-.73,.73,.68)*wind;}
    vec3 N=normalize(vec3(n.x,1.,n.y)),V=normalize(cameraPosition-sea);
    float fres=pow(1.-max(.0,dot(N,V)),4.);
    vec2 forward=vec2(sin(heading),cos(heading)),d=p-wake.xy;float behind=-dot(d,forward);
    float foam=(1.-smoothstep(.0,1.7,abs(abs(dot(d,vec2(forward.y,-forward.x)))-max(0.,behind)*.26-1.4)))
    *smoothstep(0.,3.,behind)*(1.-smoothstep(7.,66.,behind))*wake.z;
    for(int i=0;i<12;i++){float age=time-trail[i].z;if(age>=0.&&age<5.){float reach=length(p-trail[i].xy);
      foam+=.19*trail[i].w*(1.-smoothstep(.3,1.7,abs(reach-age*2.4)))*(1.-age*.2);}}
    vec2 uv=localWater/tileSize;vec2 off=vec2(4./tileSize,0.);
    float deep=(texture2D(coast,uv+off).r+texture2D(coast,uv-off).r+texture2D(coast,uv+off.yx).r+texture2D(coast,uv-off.yx).r)*.25;
    foam+=(1.-deep)*(.5+.25*sin(time*1.7+p.y*.33));
    vec3 color=mix(mix(vec3(.11,.31,.27),vec3(.026,.13,.16),deep),vec3(.32,.50,.62),fres)+vec3(pow(max(.0,dot(reflect(-V,N),normalize(vec3(-.4,.61,.7)))),82.))*.85;
    gl_FragColor=vec4(mix(color,vec3(.65,.77,.78),clamp(foam*.8,0.,1.))*(1.-night*.79),1.);
    #include <colorspace_fragment>
    }`});
  return {building,water,road,white:standard(0xf1efe4,.68),yellow:standard(0xe6bd56,.74),trim:standard(0x938e81,.84),common};
}

export function detailBubble(scene){
  const root=new T.Group();scene.add(root);
  const parts=[];
  function pool(geometry,color,max){
    const mat=new T.MeshStandardMaterial({color,roughness:.85});
    const mesh=new T.InstancedMesh(geometry,mat,max);mesh.count=0;mesh.frustumCulled=false;
    root.add(mesh);parts.push(mesh);return mesh;
  }
  const crowns=pool(new T.IcosahedronGeometry(1,1),0x54734a,1200),trunks=pool(new T.CylinderGeometry(.19,.31,1,7),0x645449,1200);
  const bushes=pool(new T.IcosahedronGeometry(1,0),0x697e50,1000),rocks=pool(new T.DodecahedronGeometry(1),0x827f70,400);
  const grass=pool(new T.ConeGeometry(.38,1.2,4),0x78814e,2048);
  const wind={value:0};crowns.material.onBeforeCompile=s=>{s.uniforms.wind=wind;s.vertexShader='uniform float wind;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n transformed.x+=.035*sin(wind+instanceMatrix[3].x)*position.y;');};
  const poles=pool(new T.CylinderGeometry(.07,.13,7,8),0x555f60,180),bulbs=pool(new T.SphereGeometry(.30,8,6),0xffdc9f,180);
  const hydrants=pool(new T.CapsuleGeometry(.18,.48,3,8),0xa64130,60);
  const rails=pool(new T.BoxGeometry(1,.32,.15),0xa8adb0,400);
  const light=new T.PointLight(0xffdfa3,0,35);root.add(light);
  const transform=new T.Object3D();let lastX=Infinity,lastZ=Infinity,lastVersion=-1;
  function place(mesh,x,y,z,a=1,b=1,c=1){
    if(mesh.count>=mesh.instanceMatrix.count)return;
    transform.position.set(x,y,z);transform.scale.set(a,b,c);transform.updateMatrix();mesh.setMatrixAt(mesh.count++,transform.matrix);
  }
  return {update(pos,tiles,version,t,dark){
    wind.value=t;bulbs.material.emissive.setHex(0xffc97a);bulbs.material.emissiveIntensity=dark*2;
    light.intensity=dark*42;
    if(Math.hypot(lastX-pos.x,lastZ-pos.z)<10&&version===lastVersion)return;
    lastX=pos.x;lastZ=pos.z;lastVersion=version;root.position.set(pos.x,0,pos.z);
    for(const part of parts)part.count=0;let nearest=Infinity;
    for(const tile of tiles){if(!tile.features||pos.x<tile.ox-80||pos.z<tile.oz-80||pos.x>tile.ox+tile.size+80||pos.z>tile.oz+tile.size+80)continue;
      for(const p of [...tile.features.trees,...tile.features.fixtures]){
        const x=tile.ox+p.x-pos.x,z=tile.oz+p.z-pos.z,r=Math.hypot(x,z);if(r>80)continue;
        const y=tile.height(p.x,p.z);
        if(p.seed!==undefined){const h=4+p.seed*5;place(trunks,x,y+h*.32,z,1,h*.64,1);place(crowns,x,y+h*.77,z,h*.29,h*.4,h*.28);
          place(bushes,x+1,y+.58,z+1,1.1,.75,1);place(grass,x-1,y+.45,z+1);if(p.seed>.72)place(rocks,x+2,y+.19,z-1,.75,.39,.54);
        }else{
          if(p.highway){const a=p.angle??0;for(const offset of [-10,0,10]){place(rails,x+Math.cos(a)*offset,y+.82,z+Math.sin(a)*offset,10,1,1);if(rails.count){transform.rotation.y=-a;transform.updateMatrix();rails.setMatrixAt(rails.count-1,transform.matrix);transform.rotation.y=0;}}}
          place(poles,x,y+3.5,z);place(bulbs,x,y+7,z);if(!p.highway)place(hydrants,x+1,y+.4,z+.5);
          if(r<nearest){nearest=r;light.position.set(x,y+6.7,z);}}
      }
    }
    light.visible=Number.isFinite(nearest);for(const m of parts)m.instanceMatrix.needsUpdate=true;
  },dispose(){scene.remove(root);for(const m of parts){m.geometry.dispose();m.material.dispose();m.dispose();}}};
}
