import {cycleLight} from './winter.js';
import { makeSky } from './atmosphere.js?v=27';
import * as THREE from './vendor/three.module.js';
import { clamp, mix, random } from './data.js';

const smooth=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
const hash=(x,z)=>{
  let h=Math.imul(x+14579,374761393)^Math.imul(z-12941,668265263);
  h=Math.imul(h^(h>>>13),1274126177);
  return ((h^(h>>>16))>>>0)/4294967295;
};
function noise(x,z) {
  const i=Math.floor(x),j=Math.floor(z),u=x-i,v=z-j;
  const fx=u*u*(3-2*u),fz=v*v*(3-2*v);
  return mix(mix(hash(i,j),hash(i+1,j),fx),mix(hash(i,j+1),hash(i+1,j+1),fx),fz);
}
const rough=(x,z)=>.52*noise(x,z)+.29*noise(x*2.07+2,z*2.07)+.13*noise(x*4.29,z*4.29+12)+.06*noise(x*8.45-7,z*8.45);
const peak=(x,z,px,pz,sx,sz,h)=>h*Math.exp(-(((x-px)/sx)**2+((z-pz)/sz)**2));
function mesa(x,z,px,pz,sx,sz,height) {
  const u=(x-px)/sx,v=(z-pz)/sz;
  const distance=(Math.abs(u)**3.6+Math.abs(v)**3.6)**(1/3.6);
  const ribs=(noise(x*.013,z*.016)-.5)*.46+(noise(x*.045,z*.037)-.5)*.11;
  const slope=1-smooth(.63,1.21,distance+ribs);
  const ledges=1-smooth(.53,.81,distance+ribs*.74);
  return height*(slope*.70+ledges*.30);
}

const landscape={
  alpine:{
    palette:[0x343b30,0x586346,0x515457,0x777c80,0xd5dde2], fog:0x8795a0, ground:0x8a8276,
    sun:[-.63,.47,.52], sky:[0x4381b0,0xb3c1c9,0xffe3b6], clearance:9, props:970,
    height(x,z,n){
      const mass=peak(x,z,64,530,190,170,304)+peak(x,z,368,442,152,200,250)+peak(x,z,-500,214,165,295,296)+peak(x,z,-480,610,230,192,192)+peak(x,z,519,-15,168,215,239)+peak(x,z,-391,-366,128,256,112)+peak(x,z,136,-709,292,226,109);
      const ridges=Math.abs(noise(x*.023+z*.008,z*.009)-.53)*mass*.35;
      return 1+34*noise(x*.006,z*.006)+(mass+6)*(n*.95+.62)-ridges-Math.abs(noise(x*.012,z*.012)-.51)*mass*.49;
    },
  },
  canyon:{
    palette:[0x70503e,0xab7852,0x985841,0xa37059,0xddaa89], fog:0xba9d8f, ground:0x806551,
    sun:[-.72,.32,-.57], sky:[0x527eac,0xe0b996,0xffbc76], clearance:10, props:390,
    height(x,z,n){
      const mass=mesa(x,z,-409,221,175,173,231)+mesa(x,z,-263,-92,124,166,150)+mesa(x,z,180,465,212,134,208)+mesa(x,z,496,54,153,210,225)+mesa(x,z,-166,570,91,106,216)+mesa(x,z,444,-388,130,172,106);
      const strata=Math.floor(mass/13)*13+smooth(.16,.88,(mass%13)/13)*13;
      return 1+noise(x*.009,z*.009)*21+strata*(.92+n*.17)+(n-.5)*9;
    },
  },
  coast:{
    palette:[0x32442f,0x596341,0x646362,0x757c7b,0x90918c], fog:0x223c55, ground:0x3d4740,
    sun:[.61,.32,.68], sky:[0x0d1e37,0x49708a,0xc5e1ff], clearance:9, props:670,
    shoreline:z=>352+Math.sin(z*.0075)*31+Math.sin(z*.0225)*14,
    height(x,z,n){
      const coast=352+Math.sin(z*.0075)*31+Math.sin(z*.0225)*14;
      const inland=1-smooth(coast-53,coast+7,x);
      const mass=peak(x,z,-379,60,197,353,211)+peak(x,z,-190,493,232,172,206)+peak(x,z,-371,-334,235,184,144)+peak(x,z,123,653,288,147,135);
      return -11+inland*(25+noise(x*.009,z*.009)*22+mass*(.67+n*.56));
    },
  },
};

function terrainHeight(course,style,x,z) {
  const n=rough(x*.014,z*.014);
  const natural=style.height(x,z,n);
  if (course.nearest(x,z)===null) return natural;
  const p=course.locate(x,z);
  const d=Math.abs(p.offset);
  const blend=smooth(course.spec.width+3,course.spec.width+41,d);
  return mix(p.y+p.bank*p.offset-.41,natural,blend)+(n-.52)*smooth(course.spec.width+5,course.spec.width+15,d)*1.2;
}

function surfaceTexture(renderer,file,color=true) {
  const texture=new THREE.TextureLoader().load('assets/'+file);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  if(color) texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=Math.min(12,renderer.capabilities.getMaxAnisotropy());
  return texture;
}

function makeTerrain(course,style,quality,texture) {
  const g=new THREE.PlaneGeometry(1820,1820,quality.terrain,quality.terrain);
  g.rotateX(-Math.PI/2);
  const pos=g.getAttribute('position');
  const uv=g.getAttribute('uv');
  const colors=[];
  const [dark,grass,stone,dust,snow]=style.palette.map(c=>new THREE.Color(c));
  const temp=new THREE.Color();
  for (let i=0;i<pos.count;i++) {
    const x=pos.getX(i),z=pos.getZ(i);
    const y=terrainHeight(course,style,x,z);
    const n=rough(x*.034,z*.034);
    const grit=noise(x*.16,z*.16);
    pos.setY(i,y);
    uv.setXY(i,x*.21,z*.21);
    temp.copy(dark).lerp(grass,smooth(.16,.68,n));
    if (course.spec.id==='canyon') {
      temp.lerp(stone,smooth(25,180,y)*.88).lerp(dust,(.5+.5*Math.sin(y*.29))*smooth(34,170,y)*.52);
      temp.lerp(snow,smooth(140,300,y)*.14);
    } else {
      temp.lerp(stone,smooth(60,155,y)*.82+smooth(.56,.78,n)*.13);
      temp.lerp(dust,smooth(115,235,y)*.48);
      if (course.spec.id==='alpine') temp.lerp(snow,smooth(183,250,y+(n-.55)*105)*.91);
    }
    temp.multiplyScalar(.79+.37*grit);
    colors.push(temp.r,temp.g,temp.b);
  }
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.computeVertexNormals();
  const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,bumpMap:texture.rockHeight,bumpScale:.24});
  material.onBeforeCompile=shader=>{
    shader.uniforms.soilDetail={value:texture.soil};
    shader.uniforms.rockDetail={value:texture.rock};
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
      varying vec3 vGround;
      varying vec3 vGroundNormal;
    `).replace('#include <begin_vertex>',`#include <begin_vertex>
      vGround=position;
      vGroundNormal=normal;
    `);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      uniform sampler2D soilDetail;
      uniform sampler2D rockDetail;
      varying vec3 vGround;
      varying vec3 vGroundNormal;
    `).replace('#include <color_fragment>',`#include <color_fragment>
      vec3 worldNorm=normalize(vGroundNormal);
      vec2 g=vGround.xz;
      vec3 soilA=texture2D(soilDetail,g*.51).rgb;
      vec3 soilB=texture2D(soilDetail,mat2(.87,.50,-.50,.87)*g*.127).rgb;
      vec3 stoneTop=texture2D(rockDetail,g*.142).rgb;
      vec3 stoneFace=texture2D(rockDetail,vec2((vGround.x-vGround.z)*.102,vGround.y*.156)).rgb;
      float steep=1.-smoothstep(.53,.93,worldNorm.y);
      float weathering=(sin(vGround.x*.062+sin(vGround.z*.057))*sin(vGround.z*.024))*.126;
      float rocky=clamp(steep*.87+smoothstep(85.,175.,vGround.y)*.62+weathering,0.,1.);
      vec3 detail=mix(mix(soilA,soilB,.49),mix(stoneTop,stoneFace,steep),rocky);
      diffuseColor.rgb*=.47+detail*2.66;
      ${course.spec.id==='canyon'?`
        float strata=sin(vGround.y*.37+sin(g.x*.031)*.66+sin(g.y*.021)*.82);
        float fineBand=sin(vGround.y*.94+sin(g.x*.027)*1.1)*.5+.5;
        float cliff=smoothstep(16.,46.,vGround.y)*.86;
        diffuseColor.rgb*=mix(vec3(1.),mix(vec3(.79,.60,.52),vec3(1.09,1.13,1.11),strata*.35+.47)*(.91+fineBand*.15),cliff);
      `:''}
    `);
  };
  material.customProgramCacheKey=()=>course.spec.id;
  const ground=new THREE.Mesh(g,material);
  ground.receiveShadow=true;
  return ground;
}

function strips(course,width,parts,y1,y2,mat,repeat=8) {
  const pos=[],uv=[],index=[];
  for (const part of parts) {
    const [start,end,left,right]=part;
    const segments=Math.ceil((end-start)/2.4);
    const base=pos.length/3;
    for (let j=0;j<=segments;j++) {
      const s=mix(start,end,j/segments);
      const p=course.sample(s);
      pos.push(p.x+p.rx*left,p.y+p.bank*left+y1,p.z+p.rz*left,p.x+p.rx*right,p.y+p.bank*right+y2,p.z+p.rz*right);
      uv.push((left+width)/repeat,s/repeat,(right+width)/repeat,s/repeat);
      if (j<segments) {
        const k=base+j*2;
        index.push(k,k+2,k+1,k+1,k+2,k+3);
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(index);
  g.computeVertexNormals();
  const item=new THREE.Mesh(g,mat);
  item.receiveShadow=true;
  return item;
}

function makeRoad(scene,course,style,texture) {
  const w=course.spec.width,l=course.length,id=course.spec.id;
  const road=new THREE.MeshPhysicalMaterial({
    color:0x999a9d,map:texture.asphalt,normalMap:texture.asphaltNormal,normalScale:new THREE.Vector2(.48,.48),
    roughnessMap:texture.asphaltRough,roughness:.9,metalness:.02,clearcoat:.035,clearcoatRoughness:.37,envMapIntensity:.63,
  });
  road.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
      vec2 road=vMapUv*3.6;
      float middle=1.-smoothstep(.15,.75,abs(road.x-5.8));
      float variation=.86+.12*sin(road.y*.083+road.x*.76)+.066*sin(road.y*.29-road.x*1.30);
      diffuseColor.rgb *= variation+middle*.14;
    `);
  };
  scene.add(strips(course,w,[[0,l,-w,w]],0,0,road,3.6));
  const gravel=new THREE.MeshStandardMaterial({color:style.ground,map:texture.rock,bumpMap:texture.rockHeight,bumpScale:.18,roughness:1});
  scene.add(strips(course,w,[[0,l,w,w+4.5]],-.003,-.29,gravel,3.2),strips(course,w,[[0,l,-w-4.5,-w]],-.29,-.003,gravel,3.2));
  const paint=new THREE.MeshStandardMaterial({color:0xdadcdd,roughness:.7});
  const centerPaint=new THREE.MeshStandardMaterial({color:id==='canyon'?0xe7b858:0xd8dbdf,roughness:.71});
  scene.add(strips(course,w,[[0,l,-w+.15,-w+.28],[0,l,w-.28,w-.15]],.013,.013,paint));
  const dashes=[];
  const n=Math.round(l/11.5);
  for (let j=0;j<n;j++) {
    const s=j*l/n;
    dashes.push([s,s+4.2,-.079,.079]);
    if (id==='canyon') dashes.push([s,s+4.2,.15,.30]);
  }
  scene.add(strips(course,w,dashes,.013,.013,centerPaint));
  const start=[];
  for(let i=0;i<16;i++) for(let j=0;j<2;j++) {
    const left=mix(-w,w,i/16),right=mix(-w,w,(i+1)/16);
    if ((i+j)%2===0) start.push([25+j*.55,25+(j+1)*.55,left,right]);
  }
  scene.add(strips(course,w,start,.018,.018,paint));
  const metal=new THREE.MeshStandardMaterial({color:id==='coast'?0xa7b2b5:0x939b9e,roughness:.54,metalness:.66,side:THREE.DoubleSide});
  const rails=[],posts=[],markers=[],caps=[];
  for (const sign of [-1,1]) {
    for (let s=4;s<l;s+=5) {
      const p=course.sample(s);
      const curved=Math.abs(course.sample(s+10).bank)>.012;
      const add=id==='coast'||curved||Math.sin(s*.009+sign*1.8)>(id==='alpine'?.02:.68);
      const offset=sign*(w+3.05);
      if (add) {
        rails.push([s-3.4,Math.min(s+3.4,l),offset-.09,offset+.09]);
        posts.push({x:p.x+p.rx*offset,y:p.y+p.bank*offset+.33,z:p.z+p.rz*offset,yaw:p.heading});
      } else if (Math.round(s/5)%4===0) {
        const dx=sign*(w+.82);
        markers.push({x:p.x+p.rx*dx,y:p.y+p.bank*dx+.33,z:p.z+p.rz*dx,yaw:p.heading});
        caps.push({x:p.x+p.rx*dx,y:p.y+p.bank*dx+.60,z:p.z+p.rz*dx,yaw:p.heading});
      }
    }
  }
  scene.add(strips(course,w,rails,.71,.59,metal),strips(course,w,rails,.42,.35,metal));
  addInstances(scene,new THREE.BoxGeometry(.11,1.1,.13),metal,posts,false);
  addInstances(scene,new THREE.BoxGeometry(.136,.72,.1),paint,markers,false);
  addInstances(scene,new THREE.BoxGeometry(.143,.12,.104),new THREE.MeshStandardMaterial({color:0x303540}),caps,false);
  return road;
}

function addInstances(scene,geom,mat,points,shadow) {
  if (!points.length) {geom.dispose();return;}
  const instance=new THREE.InstancedMesh(geom,mat,points.length);
  const dummy=new THREE.Object3D();
  for (let i=0;i<points.length;i++) {
    const p=points[i];
    dummy.position.set(p.x,p.y,p.z);
    dummy.rotation.set(p.tilt||0,p.yaw||0,p.roll||0);
    dummy.scale.set(p.sx||1,p.sy||1,p.sz||1);
    dummy.updateMatrix();
    instance.setMatrixAt(i,dummy.matrix);
    if (p.color) instance.setColorAt(i,p.color);
  }
  instance.castShadow=shadow;
  instance.receiveShadow=true;
  scene.add(instance);
}

function makeScenery(scene,course,style,quality,texture) {
  const id=course.spec.id,rng=random(course.spec.seed+17),trees=[],trunks=[],rocks=[],shrubs=[],blades=[],tufts=[];
  const treeColor=new THREE.Color(id==='coast'?0x465039:0x35483a);
  for (let j=0;j<style.props*quality.scenery*3.2;j++) {
    const s=course.sample(rng()*course.length);
    const side=rng()<.5?-1:1;
    const distance=side*(style.clearance+4+rng()**1.7*210);
    const x=s.x+s.rx*distance,z=s.z+s.rz*distance;
    const index=course.nearest(x,z);
    if (index!==null && Math.abs(course.locate(x,z).offset)<style.clearance+3.3) continue;
    const y=terrainHeight(course,style,x,z),yaw=rng()*6.284;
    if (id==='coast'&&x>style.shoreline(z)-25||y<-.7) continue;
    const density=noise(x*.021,z*.021);
    const size=.68+rng()*1.45;
    const roll=rng();
    if (roll<.15||id==='canyon'&&roll<.48||y>180) {
      const wide=.28+size*size*(rng()*.8+.25);
      const color=new THREE.Color(id==='canyon'?0x946046:0x777b7a).multiplyScalar(.62+.57*rng());
      rocks.push({x,y:y+wide*.13,z,yaw,sx:wide,sy:wide*(.58+rng()*.83),sz:wide*(.54+rng()*.97),tilt:rng()*1.8,roll:rng(),color});
    } else if (id!=='canyon'&&density>.43&&roll<.69&&y<155&&trees.length<style.props*quality.scenery*1.6) {
      const color=treeColor.clone().multiplyScalar(.51+rng()*.69);
      const height=(3.8+rng()*7.1)*size;
      const width=height*(.13+.066*rng());
      trunks.push({x,y:y+height*.28,z,yaw,sx:width*.078,sy:height*.61,sz:width*.078});
      trees.push({x,y:y+height*.31,z,yaw,sx:width,sy:height,sz:width,tilt:(rng()-.5)*.053,color});
    } else if (density>.36) {
      const color=new THREE.Color(id==='canyon'?0x818050:0x596142).multiplyScalar(.63+.65*rng());
      shrubs.push({x,y:y+.30*size,z,yaw,sx:size*.73,sy:size*.40,sz:size*.71,color});
      if (id==='canyon'&&rng()>.57) for (let k=0;k<4;k++) blades.push({x,y:y+.45*size,z,yaw:yaw+k*1.58,sx:.085*size,sy:1.2*size,sz:.085*size,roll:.65+rng()*.45,color});
    }
  }
  if(id!=='canyon') for(let j=0;j<3800*quality.scenery;j++) {
    const p=course.sample(rng()*course.length);
    const side=rng()<.5?-1:1,offset=side*(course.spec.width+5+rng()**1.4*20);
    const x=p.x+p.rx*offset,z=p.z+p.rz*offset;
    if(Math.abs(course.locate(x,z).offset)<course.spec.width+4.7) continue;
    const y=terrainHeight(course,style,x,z);
    if(y<1||id==='coast'&&x>style.shoreline(z)-6) continue;
    const size=.34+rng()*1.23;
    const color=new THREE.Color(0x746f42).lerp(new THREE.Color(0x455238),rng());
    tufts.push({x,y,z,yaw:rng()*6.28,sx:size,sy:size,sz:size,color});
  }
  const tuftGeo=new THREE.BufferGeometry();
  const bladesGeometry=[];
  for(let i=0;i<6;i++){
    const a=i*Math.PI/3,d=rng()*.17,r=.11+rng()*.25,h=.14+rng()*.48;
    const x=Math.sin(a)*d,z=Math.cos(a)*d;
    bladesGeometry.push(x-.048,0,z,x+.048,0,z,Math.sin(a)*r,h,Math.cos(a)*r);
  }
  tuftGeo.setAttribute('position',new THREE.Float32BufferAttribute(bladesGeometry,3));
  tuftGeo.computeVertexNormals();
  addInstances(scene,tuftGeo,new THREE.MeshStandardMaterial({side:THREE.DoubleSide,roughness:1}),tufts,false);
  addInstances(scene,new THREE.DodecahedronGeometry(.95,1),new THREE.MeshStandardMaterial({roughness:1,map:texture.rock,bumpMap:texture.rockHeight,bumpScale:.17}),rocks,true);
  addInstances(scene,new THREE.IcosahedronGeometry(1,0),new THREE.MeshStandardMaterial({roughness:1}),shrubs,false);
  addInstances(scene,new THREE.ConeGeometry(1,1,5),new THREE.MeshStandardMaterial({roughness:.94}),blades,false);
  addInstances(scene,new THREE.CylinderGeometry(.63,1,1,6),new THREE.MeshStandardMaterial({color:0x37332d,roughness:.99}),trunks,true);
  const treeLayer=new THREE.LatheGeometry([
    new THREE.Vector2(.13,-.17),new THREE.Vector2(.94,-.15),new THREE.Vector2(.68,-.06),new THREE.Vector2(.47,.065),
    new THREE.Vector2(.77,.04),new THREE.Vector2(.51,.165),new THREE.Vector2(.33,.28),new THREE.Vector2(.54,.26),
    new THREE.Vector2(.32,.40),new THREE.Vector2(.17,.50),new THREE.Vector2(.28,.48),new THREE.Vector2(.145,.60),new THREE.Vector2(.016,.70),
  ],19);
  const needles=treeLayer.getAttribute('position');
  for(let j=0;j<needles.count;j++){
    const x=needles.getX(j),z=needles.getZ(j),y=needles.getY(j);
    const angle=Math.atan2(z,x);
    const asym=.96+Math.sin(angle*7+y*31)*.13+Math.sin(angle*13+y*21)*.09;
    needles.setXYZ(j,x*asym,y+Math.sin(angle*8+y*23)*.023,z*asym);
  }
  treeLayer.computeVertexNormals();
  addInstances(scene,treeLayer,new THREE.MeshStandardMaterial({roughness:1,side:THREE.DoubleSide}),trees,true);
}

export function makeEnvironment(renderer,colors,night=false,studio=false) {
  const w=384,h=192,c=document.createElement('canvas');
  c.width=w;c.height=h;
  const ctx=c.getContext('2d');
  const g=ctx.createLinearGradient(0,0,0,h);
  g.addColorStop(0,studio?'#313740':'#'+colors[0].toString(16).padStart(6,'0'));
  g.addColorStop(.47,studio?'#a9acb1':'#'+colors[1].toString(16).padStart(6,'0'));
  g.addColorStop(.52,night?'#334457':studio?'#777a85':'#b2b2ac');
  g.addColorStop(.67,studio?'#30343b':'#514e49');
  g.addColorStop(1,'#22252a');
  ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
  if(studio){
    for(const [x,y,ww,hh] of [[19,25,90,22],[145,32,76,19],[260,25,112,24],[104,63,41,8],[231,66,55,11]]) {
      ctx.fillStyle='#f8f9fd';ctx.fillRect(x,y,ww,hh);
    }
  } else {
    const glow=ctx.createRadialGradient(98,61,1,98,61,41);
    glow.addColorStop(0,night?'#c9e1ff':'#fff2cd');glow.addColorStop(1,'#ffffff00');
    ctx.fillStyle=glow;ctx.fillRect(0,0,w,h);
  }
  const image=new THREE.CanvasTexture(c);
  image.mapping=THREE.EquirectangularReflectionMapping;
  image.colorSpace=THREE.SRGBColorSpace;
  const pmrem=new THREE.PMREMGenerator(renderer);
  const target=pmrem.fromEquirectangular(image);
  image.dispose();pmrem.dispose();
  return target;
}

function makeOcean(scene) {
  const material=new THREE.ShaderMaterial({
    uniforms:{clock:{value:0}},
    vertexShader:`varying vec3 world;
      void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`,
    fragmentShader:`uniform float clock;varying vec3 world;
      void main(){
        vec2 p=world.xz;
        float f=sin(p.x*.13+p.y*.095-clock*1.83)*.072+sin(p.x*.37-p.y*.33+clock*.91)*.026+sin(p.y*.8+p.x*.46+clock*1.19)*.011;
        vec3 n=normalize(vec3(f,1.,sin(p.y*.14+p.x*.04-clock*1.45)*.058));
        vec3 v=normalize(cameraPosition-world);
        float fresnel=pow(max(0.,1.-dot(n,v)),4.);
        vec3 c=mix(vec3(.016,.044,.073),vec3(.104,.189,.267),fresnel);
        float light=pow(max(0.,dot(reflect(-normalize(vec3(.61,.32,.68)),n),v)),145.);
        c+=vec3(.56,.72,.95)*light*.73;
        vec3 fog=vec3(.020,.048,.091);
        gl_FragColor=vec4(mix(c,fog,smoothstep(530.,1700.,length(cameraPosition-world))),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sea=new THREE.Mesh(new THREE.PlaneGeometry(3550,4180),material);
  sea.rotation.x=-Math.PI/2;
  sea.position.set(1900,-.8,0);
  scene.add(sea);
  return material;
}

function makeStartingLine(scene,course) {
  const width=course.spec.width;
  const p=course.sample(14);
  const stand=new THREE.Group();
  const metal=new THREE.MeshStandardMaterial({color:0x292e35,metalness:.34,roughness:.51});
  const trim=new THREE.MeshStandardMaterial({color:0xff583e,emissive:0xf52f15,emissiveIntensity:.24});
  const banner=document.createElement('canvas');
  banner.width=1024;banner.height=112;
  const ctx=banner.getContext('2d');
  ctx.fillStyle='#191c24';ctx.fillRect(0,0,1024,112);
  ctx.fillStyle='#ff553d';ctx.fillRect(0,0,1024,10);
  ctx.fillStyle='#f1f0ee';ctx.textAlign='center';ctx.font='bold italic 66px Arial';
  ctx.fillText('APEX WEATHER',512,84);
  const tex=new THREE.CanvasTexture(banner);tex.colorSpace=THREE.SRGBColorSpace;
  const slogan=new THREE.MeshBasicMaterial({map:tex,side:THREE.DoubleSide});
  const place=(w,h,d,mat,x,y,z=0)=>{
    const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
    m.position.set(x,y,z);m.castShadow=true;stand.add(m);
  };
  for(const side of [-1,1]) {
    place(.24,5.25,.26,metal,side*(width+1.1),2.5);
    place(.41,.78,.34,trim,side*(width+1.1),.42);
  }
  place((width+1.25)*2,1.0,.37,metal,0,5.14);
  const plate=new THREE.Mesh(new THREE.PlaneGeometry(9.15,.96),slogan);
  plate.rotation.y=Math.PI;plate.position.set(0,5.14,-.193);stand.add(plate);
  stand.rotation.y=p.heading;
  stand.position.set(p.x,p.y,p.z);
  scene.add(stand);
}

export function makeLandscape(scene,renderer,course,quality,options={}) {
  const style=landscape[course.spec.id],night=options.daylight==='night'||(course.spec.id==='coast'&&options.daylight!=='day');
  const cycling=options.daylight==='cycle';
  let snow={value:0},darkness=night?1:0;
  const env=makeEnvironment(renderer,style.sky,night);
  const texture={
    soil:surfaceTexture(renderer,course.spec.id==='canyon'?'sand-color.webp':'grass-color.webp'),
    rock:surfaceTexture(renderer,'rock-color.webp'),
    rockHeight:surfaceTexture(renderer,'rock-height.webp',false),
    asphalt:surfaceTexture(renderer,'asphalt-color.webp'),
    asphaltNormal:surfaceTexture(renderer,'asphalt-normal.webp',false),
    asphaltRough:surfaceTexture(renderer,'asphalt-rough.webp',false),
  };
  scene.environment=env.texture;
  scene.fog=new THREE.Fog(style.fog,38,1050);
  const terrain=makeTerrain(course,style,quality,texture);
  scene.add(terrain);
  const icy=new THREE.Color(0xa3b1c1),asphalt=new THREE.Color();
  terrain.traverse(mesh=>{
    if(!mesh.isMesh||!mesh.material?.color)return;
    const mat=mesh.material;
    const compile=mat.onBeforeCompile;
    mat.onBeforeCompile=function(shader){
      compile.call(this,shader);
      shader.uniforms.snowCover=snow;
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nuniform float snowCover;')
        .replace('#include <opaque_fragment>','outgoingLight=mix(outgoingLight,vec3(.58,.66,.75)*clamp(length(outgoingLight)+.14,.18,1.),smoothstep(0.,.74,snowCover));\n#include <opaque_fragment>');
    };
  });
  const road=makeRoad(scene,course,style,texture);
  makeScenery(scene,course,style,quality,texture);
  makeStartingLine(scene,course);
  const ocean=night?makeOcean(scene):null;
  const {sky,uni}=makeSky(style,quality,night);
  scene.add(sky);
  const sun=new THREE.DirectionalLight(style.sky[2],night?1.34:3.25);
  const sunDirection=uni.sunDir.value.clone().multiplyScalar(96);
  sun.castShadow=true;
  sun.shadow.mapSize.set(quality.shadow,quality.shadow);
  Object.assign(sun.shadow.camera,{left:-50,right:50,top:50,bottom:-50,near:8,far:218});
  sun.shadow.normalBias=.22;sun.shadow.bias=-.00035;
  const fill=new THREE.HemisphereLight(night?0x90b9f3:0xe4efff,night?0x4c4a46:0xb4a08a,night?1.25:1.44);
  scene.add(fill,sun,sun.target);
  const fogClear=new THREE.Color(style.fog);
  const fogWet=new THREE.Color(night?0x455671:0x84949d);
  const fogHeavy=new THREE.Color(night?0x5e697c:0xaab4bb);
  const nightSky=new THREE.Color(0x13243b),sunset=new THREE.Color(0xbb7967);
  function update(camera,carPosition,time,rain,fog) {
    const light=cycling?cycleLight(time):null;
    if(light){
      darkness=1-light.day;uni.night.value=darkness;
      uni.sunDir.value.set(Math.cos(light.angle),Math.max(.08,Math.sin(light.angle)),.38).normalize();
      sunDirection.copy(uni.sunDir.value).multiplyScalar(96);
    }
    sky.position.copy(camera.position);
    uni.clock.value=time;
    uni.mist.value=clamp(fog*1.1,0,1);
    uni.storm.value=clamp(rain*.91+fog*.48,0,1);
    uni.zenith.value.set(style.sky[0]).lerp(fogWet,rain*.55);
    uni.horizon.value.copy(fogClear).lerp(fogWet,rain*.83).lerp(fogHeavy,fog*.87);
    sun.target.position.set(carPosition.x,carPosition.y,carPosition.z+10);
    sun.position.copy(sun.target.position).add(sunDirection);
    if(light){uni.zenith.value.lerp(nightSky,darkness);uni.horizon.value.lerp(nightSky,darkness*.86).lerp(sunset,light.twilight*.61);}
    sun.intensity=mix(3.2,cycling?.48:1.30,darkness)*(1-rain*.75-fog*.28);
    fill.intensity=mix(1.49,cycling?.65:1.21,darkness)*(1-rain*.20);
    scene.fog.near=mix(night?43:105,11,clamp(rain*.48+fog,0,1));
    scene.fog.far=mix(night?920:1120,108,clamp(rain*.43+fog*.91,0,1));
    scene.fog.color.copy(uni.horizon.value);
    road.roughness=mix(.91,.61,rain);
    road.clearcoat=mix(.04,.53,rain);
    road.envMapIntensity=mix(.43,.58,rain);
    road.color.copy(asphalt.setScalar(mix(.63,.37,rain))).lerp(icy,THREE.MathUtils.smoothstep(snow.value,.03,.65));
    if(ocean) ocean.uniforms.clock.value=time;
  }
  function surfaceHeight(x,z) {
    const road=course.locate(x,z);
    const natural=terrainHeight(course,style,x,z);
    return Math.abs(road.offset)<course.spec.width+1?Math.max(natural,road.y+road.bank*road.offset):natural;
  }
  return {update,env,get night(){return darkness>.48;},setSnow(amount){snow=amount;},surfaceHeight,dispose(){env.dispose();for(const t of Object.values(texture)) t.dispose();}};
}
