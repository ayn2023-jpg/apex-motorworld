import {mergeGeometries} from './vendor/utils/BufferGeometryUtils.js';
import {ocean,seaCode,waveCode,captureSea} from './ocean.js';
import {dusk,lampPool} from './dusk.js';
import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';

export function worldMaterials(roofs,edition,options){
  const time={value:0},wet={value:0},night={value:0},wake={value:new T.Vector4()},heading={value:0};
  const common={...ocean,sunDir:{value:new T.Vector3()},time,wet,night,wake,heading,origin:{value:new T.Vector2()},trail:{value:Array.from({length:12},()=>new T.Vector4(0,0,-1e5,0))}};
  const standard=(color,roughness)=>new T.MeshStandardMaterial({color,roughness,side:T.DoubleSide});
  const building=standard(0xe3ded2,.77);
  const loader=new T.TextureLoader();
  function texture(name,color){
    const upgraded=name.startsWith('nyc-pbr/');
    const asset=upgraded?name.replace('nyc-pbr/','gt-materials/'):name;
    const tex=loader.load(new URL('./assets/'+asset,import.meta.url).href,()=>{
      if(!upgraded||!options?.gtAsset)return;
      void options.gtAsset(asset.split('/').pop()).then(async blob=>{
        if(!blob)return;
        const bitmap=await createImageBitmap(blob,{imageOrientation:'flipY'});
        if(tex.userData.released){bitmap.close();return;}
        tex.image=bitmap;tex.flipY=false;tex.needsUpdate=true;
      }).catch(()=>{});
    });
    tex.addEventListener('dispose',()=>{tex.userData.released=true;tex.image?.close?.();});
    if(color)tex.colorSpace=T.SRGBColorSpace;
    tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.anisotropy=4;
    return tex;
  }
  const brick=texture('nyc-pbr/brick-color.jpg',true),glass=texture('facade-glass.webp',true);
  const brickNormal=texture('nyc-pbr/brick-normal.jpg',false),brickRoughness=texture('nyc-pbr/brick-roughness.jpg',false);
  const roadColor=texture('nyc-pbr/asphalt-color.jpg',true),roadNormal=texture('nyc-pbr/asphalt-normal.jpg',false);
  const roadRoughness=texture('nyc-pbr/asphalt-roughness.jpg',false);
  const paving=texture('nyc-pbr/sidewalk-color.jpg',true);
  const walk=standard(0xc3c3ba,.91);
  walk.addEventListener('dispose',()=>paving.dispose());
  walk.onBeforeCompile=s=>{
    s.uniforms.paving={value:paving};
    s.vertexShader='varying vec2 walkUV;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nwalkUV=position.xz*.29;');
    s.fragmentShader='uniform sampler2D paving;varying vec2 walkUV;\n'+s.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\ndiffuseColor.rgb*=texture2D(paving,walkUV).rgb+.16;');
  };
  building.addEventListener('dispose',()=>[brick,glass,brickNormal,brickRoughness].forEach(tex=>tex.dispose()));
  building.onBeforeCompile=function(s){
    s.uniforms.roofDetail={value:roofs.map};s.uniforms.roofCenter={value:roofs.center};s.uniforms.tileBase={value:this.userData.base};
    s.uniforms.brickMap={value:brick};s.uniforms.glassMap={value:glass};
    s.uniforms.brickNormal={value:brickNormal};s.uniforms.brickRoughness={value:brickRoughness};
    s.uniforms.roofAtlas={value:this.userData.roofAtlas};s.uniforms.footprintSpan={value:this.userData.span};
    s.uniforms.dark=night;
    s.vertexShader='attribute vec4 facadeClass;attribute float streetLevel;varying vec4 styleId;varying float heightAboveStreet;varying vec3 roomPos;varying vec3 face;varying vec3 eyeDir;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nstyleId=facadeClass;heightAboveStreet=position.y-streetLevel;roomPos=position;face=normal;eyeDir=cameraPosition-(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader='uniform sampler2D brickMap,glassMap,roofAtlas,roofDetail,brickNormal,brickRoughness;uniform vec2 tileBase,roofCenter;uniform float footprintSpan,dark;varying vec4 styleId;varying float heightAboveStreet;varying vec3 roomPos;varying vec3 face;varying vec3 eyeDir;\n'+s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    vec3 n=normalize(face);vec3 tangent=normalize(vec3(-n.z+.0001,0.,n.x));
    float kind=styleId.x,variation=styleId.y;
    bool rows=kind<.5,stoneBlock=kind>.5&&kind<1.5,curtainWall=kind>1.5&&kind<2.5;
    bool ribbonBlock=kind>2.5&&kind<3.5,loft=kind>3.5&&kind<4.5;
    bool house=kind>4.5&&kind<5.5,shed=kind>5.5&&kind<6.5,apartment=kind>6.5;
    float tower=float(curtainWall||ribbonBlock),masonry=float(rows||loft);
    vec2 bay=vec2(dot(tangent,roomPos)/styleId.z,heightAboveStreet/styleId.w);
    vec2 uv=fract(bay),border=min(uv,1.-uv);
    vec2 frame=curtainWall?vec2(.021,.038):ribbonBlock?vec2(.035,.21):loft?vec2(.11,.14):house?vec2(.22,.23):apartment?vec2(.15,.13):vec2(.19,.21);
    bool shop=heightAboveStreet<styleId.w && (loft||stoneBlock||rows)&&variation>.36;
    if(shop)frame=vec2(.075,.10);
    vec2 cellPixel=fwidth(bay);
    float pixelSpan=max(cellPixel.x,cellPixel.y);
    float unresolved=smoothstep(.20,.78,pixelSpan);
    float trim=1.-smoothstep(.028,.19,pixelSpan);
    vec2 aa=clamp(cellPixel,vec2(.001),vec2(.19));
    vec2 edge=smoothstep(frame-aa,frame+aa,border);
    float windowArea=(1.-2.*frame.x)*(1.-2.*frame.y);
    float pane=mix(edge.x*edge.y,windowArea,unresolved)*(1.-smoothstep(.25,.7,abs(n.y)));
    float seed=fract(sin(dot(floor(bay),vec2(23.17,71.7)))*4375.6);
    vec3 ray=normalize(eyeDir);
    vec2 through=-vec2(dot(ray,tangent),ray.y)/max(.16,abs(dot(ray,n)));
    float recess=curtainWall?.085:loft?.31:.22;
    vec2 inner=uv+through*recess/styleId.zw;
    float jamb=1.-smoothstep(.0,.036,min(min(inner.x-frame.x,1.-frame.x-inner.x),min(inner.y-frame.y,1.-frame.y-inner.y)));
    vec2 back=clamp(inner+through*(.16+.48*seed),0.,1.);
    if(shed)pane*=mix(step(.68,uv.y)*step(.28,seed),.23,unresolved);
    if(house)pane*=mix(step(.07,seed),.93,unresolved);
    vec3 room=mix(vec3(.075,.13,.16),vec3(.27,.23,.17),step(.25,back.y));
    room*=1.-.3*step(.9,abs(back.x-.5)*2.);
    float cabinet=step(.16,back.x)*step(back.x,.7)*step(back.y,.38);
    float lamp=1.-smoothstep(.02,.09,length(back-vec2(.74,.52)));
    room=mix(room,vec3(.105,.073,.045),cabinet);
    float occupied=smoothstep(.31,.74,seed);
    float blinds=smoothstep(.03,.08,abs(fract(back.y*7.+seed)-.5))*(1.-smoothstep(.3,1.,fwidth(back.y)*7.));
    room=mix(room,vec3(.30,.30,.28)*(.84+.16*blinds),step(seed,.26)*step(.29+seed,back.y));
    room+=vec3(.8,.53,.24)*lamp*occupied*dark;
    room=mix(room,vec3(.17,.17,.16),unresolved);
    vec3 wall=mix(vec3(.54,.56,.55),vec3(.49,.30,.22),masonry);
    float grazing=pow(1.-clamp(abs(dot(ray,n)),0.,1.),3.);
    vec2 wallMeters=vec2(dot(tangent,roomPos),roomPos.y);
    // Physical mortar joints are already present in all three PBR maps.
    vec2 masonryUV=wallMeters*.25;
    vec3 stone=texture2D(brickMap,masonryUV).rgb;
    wall*=mix(vec3(1.),.62+1.05*stone,.58+.37*masonry);
    wall*=mix(vec3(.82,.80,.73),vec3(1.12,1.05,1.0),variation);
    vec3 reflected=reflect(-ray,n);
    float angle=atan(reflected.z,reflected.x);
    vec2 facingUV=vec2(angle*.72+variation,reflected.y*.67+.3);
    vec3 reflectedCity=texture2D(glassMap,facingUV).rgb;
    vec3 glassTint=mix(vec3(.38,.53,.63),vec3(.64,.66,.60),variation);
    vec3 reflection=(reflectedCity*.86+vec3(.12,.20,.27)*smoothstep(.01,.72,reflected.y))*glassTint;
    vec3 glazing=mix(room*.47,reflection,(.48+.39*grazing)*(.82+.18*tower))*(1.-dark*.68);
    float spandrel=mix(.11,1.-smoothstep(.035,.075+aa.y,border.y),trim)*tower;
    wall=mix(wall,glassTint*.36,spandrel);
    float curtain=float(curtainWall);
    float ribbons=float(ribbonBlock);
    vec3 blueGlass=mix(vec3(.12,.24,.29),vec3(.30,.43,.49),reflectedCity.r);
    glazing=mix(glazing,blueGlass*(.67+.50*reflected.y)*(1.-dark*.78),curtain*.55);
    wall=mix(wall,glazing*.79,curtain*.88);
    wall=mix(wall,vec3(.24,.25,.24),ribbons*.65);
    float floorBand=mix(.12,1.-smoothstep(.04,.08+aa.y,border.y),trim);
    wall+=floorBand*(ribbons*.10+curtain*.035);
    if(rows||loft)wall*=mix(vec3(.70,.43,.31),vec3(1.13,.82,.61),variation);
    if(stoneBlock)wall*=mix(vec3(.80,.71,.58),vec3(1.11,1.07,.98),variation);
    if(house)wall=mix(vec3(.32,.39,.39),vec3(.66,.56,.41),variation)*mix(.98,.70+.30*smoothstep(.0,.16,fract(heightAboveStreet*5.6)),1.-smoothstep(.015,.12,fwidth(heightAboveStreet)));
    if(shed)wall=mix(vec3(.42,.45,.44),vec3(.48,.38,.29),variation)*(.84+.16*cos(wallMeters.x*35.)*(1.-smoothstep(.04,.20,fwidth(wallMeters.x))));
    float bar=loft?min(abs(fract(uv.x*3.)-.5),abs(uv.y-.56)):abs(uv.x-.5);
    float mullion=(1.-smoothstep(.009,.009+aa.x,bar))*float(!shed&&!curtainWall);
    glazing=mix(glazing,wall*.34,mullion*.84*trim);
    glazing=mix(glazing,wall*(.42+.20*max(0.,dot(ray,n))),jamb*.86*trim);
    if(shop)wall*=mix(.54,.92,smoothstep(.10,.21,uv.y));
    float floorDirt=1.-smoothstep(0.,1.4,heightAboveStreet);
    vec3 side=mix(wall*(1.-floorDirt*.22),glazing,pane);
    float seam=max(1.-smoothstep(.006,.017+aa.x,border.x),1.-smoothstep(.006,.021+aa.y,border.y));
    side=mix(side,vec3(.28,.31,.31),tower*seam*.58*trim);
    vec2 roofUV=vec2(roomPos.x/footprintSpan,1.-roomPos.z/footprintSpan);
    vec4 photo=texture2D(roofAtlas,roofUV);
    vec2 subTile=roomPos.xz/footprintSpan*16.;
    if(all(lessThan(abs(floor(subTile)+tileBase-roofCenter),vec2(1.5)))&&n.y>.65){
      vec2 detailUV=subTile*.25;vec4 detail=texture2D(roofDetail,vec2(detailUV.x,1.-detailUV.y));
      photo=mix(photo,detail,detail.a);
    }
    vec3 roofing=mix(vec3(.25+.16*variation)*(.84+.28*stone.r),photo.rgb,photo.a*.91);
    diffuseColor.rgb*=mix(side,roofing,smoothstep(.65,.93,n.y));
    `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      roughnessFactor=mix(mix(roughnessFactor,texture2D(brickRoughness,masonryUV).g,masonry*.55),.21,pane);
    `).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      vec2 relief=texture2D(brickNormal,masonryUV).xy*2.-1.;
      normal=normalize(normal+mat3(viewMatrix)*(relief.x*tangent+vec3(0.,relief.y,0.))*masonry*(1.-pane)*(1.-abs(n.y))*.32);
    `).replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\n totalEmissiveRadiance+=dark*pane*mix(step(.67,seed),.33,unresolved)*room*2.4;');
  };
  const road=standard(0x8f9096,.9);
  road.polygonOffset=true;road.polygonOffsetFactor=-1;road.polygonOffsetUnits=-1;
  road.addEventListener('dispose',()=>[roadColor,roadNormal,roadRoughness].forEach(tex=>tex.dispose()));
  road.onBeforeCompile=s=>{
    s.uniforms.wet=wet;
    s.uniforms.asphaltColor={value:roadColor};s.uniforms.asphaltNormal={value:roadNormal};s.uniforms.asphaltRoughness={value:roadRoughness};
    s.vertexShader='varying vec3 pavement;varying float meters;\n'+s.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\npavement=position;meters=length(mvPosition.xyz);');
    s.fragmentShader='uniform float wet;uniform sampler2D asphaltColor,asphaltNormal,asphaltRoughness;varying vec3 pavement;varying float meters;\n'+s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    vec2 p=pavement.xz;float closeDetail=1.-smoothstep(45.,80.,meters);
    float grain=fract(sin(dot(floor(p*18.),vec2(12.81,78.23)))*4375.1);
    float fissure=abs(sin(p.x*.61+sin(p.y*.82)*.44+sin(p.y*3.12)*.07));
    float puddle=smoothstep(.1,.7,sin(p.x*.29)*cos(p.y*.37))*wet;
    vec2 asphaltUV=p*.68;
    vec3 aggregate=texture2D(asphaltColor,asphaltUV).rgb;
    float wear=1.+closeDetail*((grain-.5)*.14-.13*(1.-smoothstep(.0,.038+fwidth(fissure),fissure)))-.25*puddle;
    diffuseColor.rgb*=mix(vec3(.21),aggregate*1.21+vec3(.038),.4+.6*closeDetail)*wear;
    `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      roughnessFactor=mix(.64+.32*texture2D(asphaltRoughness,asphaltUV).g,.17,puddle);
    `).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      vec2 aggregateNormal=texture2D(asphaltNormal,asphaltUV).xy*2.-1.;
      normal=normalize(normal+mat3(viewMatrix)*vec3(aggregateNormal.x,0.,aggregateNormal.y)*.24*closeDetail);
    `);
  };
  const water=new T.ShaderMaterial({side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,uniforms:common,
    vertexShader:`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 sea;varying vec2 localWater;varying float crest;
      uniform float time,wet;uniform vec2 origin;
      ${waveCode}
      varying float fold;
      void main(){
        localWater=position.xz;vec4 wp=modelMatrix*vec4(position,1.);
        vec2 p=mod(wp.xz+origin,32768.);
        vec3 motion=breakers(p,time,fold);
        wp.xyz+=motion*(1.+wet*.65)*(1.-freeze);sea=wp.xyz;crest=motion.y;
        gl_Position=projectionMatrix*viewMatrix*wp;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader:`
    #include <logdepthbuf_pars_fragment>
    varying vec3 sea;varying vec2 localWater;varying float crest;
    varying float fold;
    ${seaCode}
    uniform vec3 sunDir;uniform sampler2D coast;uniform float tileSize;uniform vec4 trail[12];uniform float time,night,wet,heading;uniform vec4 wake;uniform vec2 origin;
    void main(){
    #include <logdepthbuf_fragment>
    vec2 p=mod(sea.xz+origin,32768.),worldXZ=sea.xz+origin,wind=normalize(vec2(.8,.45));vec2 n=vec2(0.);
    for(int i=0;i<4;i++){float fi=float(i),phase=dot(p,wind)*(.21+fi*.34)-time*(1.2+fi*.47);
    n+=wind*cos(phase)*(.075/(1.+fi))*(1.-smoothstep(.55,2.8,fwidth(phase)));wind=mat2(.68,-.73,.73,.68)*wind;}
    vec3 N=normalize(vec3(n.x,1.,n.y)),V=normalize(cameraPosition-sea);
    float fres=pow(1.-max(.0,dot(N,V)),4.);
    vec2 forward=vec2(sin(heading),cos(heading)),d=worldXZ-wake.xy;float behind=-dot(d,forward);
    float foam=(1.-smoothstep(.0,1.7,abs(abs(dot(d,vec2(forward.y,-forward.x)))-max(0.,behind)*.26-1.4)))
    *smoothstep(0.,3.,behind)*(1.-smoothstep(7.,66.,behind))*wake.z;
    for(int i=0;i<12;i++){float age=time-trail[i].z;if(age>=0.&&age<5.){float reach=length(worldXZ-trail[i].xy);
      foam+=.19*trail[i].w*(1.-smoothstep(.3,1.7,abs(reach-age*2.4)))*(1.-age*.2);}}
    vec2 uv=localWater/tileSize;vec2 off=vec2(4./tileSize,0.);
    float deep=(texture2D(coast,uv+off).r+texture2D(coast,uv-off).r+texture2D(coast,uv+off.yx).r+texture2D(coast,uv-off.yx).r)*.25;
    float shoreline=(1.-smoothstep(.04,.32,deep));
    vec2 cells=p*.89+vec2(sin(p.y*.41+time*.6),sin(p.x*.6-time*.58))*.26;
    float bubbles=length(fract(cells)-.5);
    foam+=shoreline*smoothstep(.32,.67,bubbles)*smoothstep(.15,.82,sin(deep*16.-time*1.3+sin(p.y*.13)))*.75;
    foam+=capFoam(p,time,fold)*(.7+wet*.25);
    float ripple=sin(dot(d,forward)*1.6-time*3.8)*exp(-abs(dot(d,vec2(forward.y,-forward.x)))*.21);
    n+=forward*ripple*wake.z*.12*smoothstep(0.,5.,behind)*(1.-smoothstep(4.,55.,behind));
    n+=swellSlope(p)+rippleSlope(p,time);
    N=normalize(vec3(n.x,1.,n.y));
    float incidence=clamp(dot(N,V),0.,1.);
    fres=.022+.978*pow(1.-incidence,5.);
    vec3 R=reflect(-V,N);
    float path=(.25+deep*13.)/sqrt(.44+.56*incidence*incidence);
    vec3 transmission=exp(-path*vec3(.54,.19,.105));
    vec3 scatter=mix(vec3(.024,.32,.32),vec3(.008,.068,.155),smoothstep(.5,12.,path));
    vec3 body=vec3(.34,.52,.43)*transmission+scatter*(1.-transmission);
    vec3 sky=mix(vec3(.63,.79,.97),vec3(.065,.28,.72),sqrt(clamp(R.y,0.,1.)));
    float sunHit=clamp(dot(R,sunDir),0.,1.);
    sky=screenWater(sea,R,n,coastalSky(sky,R,length(cameraPosition-sea)),body,transmission,foam);
    body+=vec3(.002,.16,.21)*smoothstep(.05,.31,crest)*(.23+.77*sunHit)*(1.-night);
    vec3 color=mix(body,mix(sky,vec3(.35,.44,.54),wet),fres)
      +vec3(1.,.79,.46)*(pow(sunHit,170.)*2.7+pow(sunHit,18.)*.18)*(1.-wet)*(1.-night);
    float opacity=mix(.38,.982,smoothstep(0.,.93,deep));
    opacity=mix(opacity,1.,clamp(fres+foam*.56,0.,1.));
    gl_FragColor=vec4(mix(mix(color,vec3(.65,.77,.78),clamp(foam*.8,0.,1.)),sheetIce(sea.xz),freeze)*(1.-night*.79),mix(opacity,1.,freeze));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`});
  water.onBeforeRender=captureSea;
  const stripe=color=>Object.assign(standard(color,.68),{polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-3});
  return {building,water,road,walk,bridge:standard(0x634035,.74),roofVent:standard(0x42484a,.86),white:stripe(0xf1efe4),yellow:stripe(0xe6bd56),trim:standard(0x938e81,.84),common};
}

export function detailBubble(scene,edition,options){
  const root=new T.Group();scene.add(root);
  const parts=[];
  function pool(geometry,color,max){
    const mat=color?.isMaterial?color:new T.MeshStandardMaterial({color,roughness:.85});
    const mesh=new T.InstancedMesh(geometry,mat,max);mesh.count=0;mesh.frustumCulled=false;
    root.add(mesh);parts.push(mesh);return mesh;
  }
  const crowns=pool(new T.IcosahedronGeometry(1,1),0x54734a,1200),trunks=pool(new T.CylinderGeometry(.19,.31,1,7),0x645449,1200);
  const bushes=pool(new T.IcosahedronGeometry(1,0),0x697e50,1000),rocks=pool(new T.DodecahedronGeometry(1),0x827f70,400);
  const grassGeometry=new T.BufferGeometry();
  {
    const blade=[-.034,0,0,.034,0,0,-.022,.35,.035,.022,.35,.035,.026,.71,.13],verts=[];
    for(const offset of [0,2.09,4.18]){
      const cos=Math.cos(offset),sin=Math.sin(offset);
      for(const i of [0,1,2,1,3,2,2,3,4]){
        const [x,y,z]=blade.slice(i*3,i*3+3);verts.push(x*cos-z*sin,y,x*sin+z*cos);
      }
    }
    grassGeometry.setAttribute('position',new T.Float32BufferAttribute(verts,3));grassGeometry.computeVertexNormals();
  }
  const grass=pool(grassGeometry,0x78814e,6500);
  const wind={value:0};crowns.material.onBeforeCompile=s=>{s.uniforms.wind=wind;s.vertexShader='uniform float wind;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n transformed.x+=.035*sin(wind+instanceMatrix[3].x)*position.y;');};
  {
    grass.material.side=T.DoubleSide;
    grass.material.onBeforeCompile=s=>{
      s.uniforms.clock=wind;
      s.vertexShader='uniform float clock;\n'+s.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n transformed.x+=.25*position.y*position.y*sin(clock*2.+instanceMatrix[3].x*.36+instanceMatrix[3].z*.22);');
    };
  }
  function cast(parts){
    const geometry=mergeGeometries(parts);for(const part of parts)part.dispose();return geometry;
  }
  const poles=pool(cast([
    new T.CylinderGeometry(.055,.105,6.9,12),
    new T.CylinderGeometry(.15,.19,.39,12).translate(0,-3.28,0),
    new T.CylinderGeometry(.043,.057,1.37,10).rotateZ(-1.38).translate(.65,3.54,0),
    new T.SphereGeometry(.23,16,8).scale(1.6,.40,.74).translate(1.36,3.60,0),
  ]),0x5e656b,180);
  const bulbs=pool(new T.SphereGeometry(.2,12,6).scale(1.50,.23,.69),0xffe8c9,180);
  const hydrants=pool(cast([
    new T.CylinderGeometry(.116,.139,.46,16),
    new T.SphereGeometry(.124,16,10).scale(1,.82,1).translate(0,.22,0),
    new T.CylinderGeometry(.164,.17,.049,16).translate(0,-.22,0),
    new T.CylinderGeometry(.139,.139,.036,16).translate(0,.15,0),
    new T.CylinderGeometry(.082,.082,.33,12).rotateZ(Math.PI/2),
    new T.CylinderGeometry(.086,.089,.045,8).rotateZ(Math.PI/2).translate(.174,0,0),
    new T.CylinderGeometry(.086,.089,.045,8).rotateZ(Math.PI/2).translate(-.174,0,0),
  ]),0xa64130,60);
  const rails=pool(new T.BoxGeometry(1,.32,.15),0xa8adb0,400);
  const lamps=lampPool(scene);bulbs.geometry.computeBoundingSphere();lamps.sites.add(bulbs);
  const transform=new T.Object3D();let lastX=Infinity,lastZ=Infinity,lastVersion=-1;
  const detailedTrees=[],treeTextures=new Set();
  let disposed=false,lastDensity=null;
  new GLTFLoader().load(new URL('./assets/vegetation/quaternius-tree.glb',import.meta.url).href,({scene:model})=>{
    model.updateMatrixWorld(true);
    const bounds=new T.Box3().setFromObject(model),center=bounds.getCenter(new T.Vector3());
    const scale=1/Math.max(.01,bounds.max.y-bounds.min.y);
    model.traverse(mesh=>{
      if(!mesh.isMesh)return;
      const material=mesh.material;
      for(const value of Object.values(material))if(value?.isTexture)treeTextures.add(value);
      if(disposed){mesh.geometry.dispose();material.dispose();return;}
      mesh.geometry.applyMatrix4(mesh.matrixWorld).translate(-center.x,-bounds.min.y,-center.z).scale(scale,scale,scale);
      if(/leaves/i.test(material.name)){
        material.transparent=false;
        material.alphaTest=.40;
        material.onBeforeCompile=shader=>{
          shader.uniforms.treeWind=wind;
          shader.vertexShader='uniform float treeWind;\n'+shader.vertexShader.replace('#include <begin_vertex>',
            '#include <begin_vertex>\nvec2 rootXZ=instanceMatrix[3].xz;float bend=position.y*position.y;transformed.x+=bend*.026*sin(treeWind*1.9+rootXZ.x*.08);transformed.z+=bend*.013*sin(treeWind*1.3+rootXZ.y*.08);');
        };
      }
      detailedTrees.push(pool(mesh.geometry,material,80));
    });
    if(disposed){for(const texture of treeTextures)texture.dispose();treeTextures.clear();}
    lastVersion=-1;
  },undefined,()=>{});
  function place(mesh,x,y,z,a=1,b=1,c=1,yaw=0){
    if(mesh.count>=mesh.instanceMatrix.count)return;
    transform.rotation.y=yaw;transform.position.set(x,y,z);transform.scale.set(a,b,c);transform.updateMatrix();mesh.setMatrixAt(mesh.count++,transform.matrix);
  }
  return {update(pos,tiles,version,t,dark){
    wind.value=t;bulbs.material.emissive.setHex(0xffc97a);bulbs.material.emissiveIntensity=.06+4*dusk(dark);
    lamps.update(pos,t,dark);
    const density=options?.foliageDensity??'normal';
    if(Math.hypot(lastX-pos.x,lastZ-pos.z)<10&&version===lastVersion&&density===lastDensity)return;
    lastX=pos.x;lastZ=pos.z;lastVersion=version;lastDensity=density;root.position.set(pos.x,0,pos.z);
    for(const part of parts)part.count=0;
    const chunks=edition?[...tiles]:tiles;
    for(const tile of chunks){if(!tile.features||pos.x<tile.ox-80||pos.z<tile.oz-80||pos.x>tile.ox+tile.size+80||pos.z>tile.oz+tile.size+80)continue;
      for(const p of [...tile.features.trees,...tile.features.fixtures]){
        const x=tile.ox+p.x-pos.x,z=tile.oz+p.z-pos.z,r=Math.hypot(x,z);if(r>80)continue;
        const y=p.y??tile.height(p.x,p.z);
        if(p.seed!==undefined){
          const h=4+p.seed*5,detailRadius=density==='low'?25:density==='dense'?78:53;
          if(detailedTrees.length&&r<detailRadius&&detailedTrees[0].count<80){
            for(const mesh of detailedTrees)place(mesh,x,y,z,h*.92,h,h*.92,p.seed*6.28);
          }else{
            place(trunks,x,y+h*.32,z,1,h*.64,1);place(crowns,x,y+h*.77,z,h*.29,h*.4,h*.28);
          }
          place(bushes,x+1,y+.58,z+1,1.1,.75,1);if(p.seed>.72)place(rocks,x+2,y+.19,z-1,.75,.39,.54);
        }else{
          if(p.rails){const a=p.angle??0;for(const offset of p.rails){place(rails,x+Math.cos(a)*offset,y+.82,z+Math.sin(a)*offset,10,1,1,-a);}}
          if(p.lighting===false)continue;
          const yaw=-p.angle-Math.PI/2;
          place(poles,x,y+3.5,z,1,1,1,yaw);
          place(bulbs,x+1.36*Math.cos(yaw),y+7.04,z-1.36*Math.sin(yaw));
          if(p.hydrant)place(hydrants,x+Math.cos(p.angle)*1.3,y+.25,z+Math.sin(p.angle)*1.3,1,1,1,yaw);
          }
      }
    }
    if(grass.count<6500){
      const radius=density==='low'?37:density==='dense'?96:66,spacing=density==='dense'?1.8:2.45;
      for(const tile of chunks){
        if(!tile.features||pos.x<tile.ox-radius||pos.z<tile.oz-radius||pos.x>tile.ox+tile.size+radius||pos.z>tile.oz+tile.size+radius)continue;
        const cx=pos.x-tile.ox,cz=pos.z-tile.oz;
        for(let z=Math.max(0,Math.floor((cz-radius)/spacing)*spacing);z<Math.min(tile.size,cz+radius);z+=spacing){
          for(let x=Math.max(0,Math.floor((cx-radius)/spacing)*spacing);x<Math.min(tile.size,cx+radius);x+=spacing){
            if(grass.count>=6500)break;
            if((x-cx)**2+(z-cz)**2>radius**2||tile.features.cell(x,z)!==4||
               tile.features.buildingCell(x,z)||tile.features.surface(x,z))continue;
            const seed=Math.abs(Math.sin(x*37.1+z*91.3));
            place(grass,x-cx,tile.height(x,z),z-cz,1,.19+.53*seed,1,seed*6.28);
          }
        }
      }
    }
    for(const m of parts)m.instanceMatrix.needsUpdate=true;
  },dispose(){disposed=true;lamps.dispose();scene.remove(root);for(const m of parts){m.geometry.dispose();m.material.dispose();m.dispose();}for(const texture of treeTextures)texture.dispose();treeTextures.clear();}};
}
