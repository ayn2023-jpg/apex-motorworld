import * as T from './vendor/three.module.js';
import {fixtures,concourse} from './concourse.js';
const {clamp}=T.MathUtils;
const gold=0xba8652,limestone=0xe3c8a9,bronze=0x584035,ink=0x26323a;
export function mallSize(a){
  const span=a.span||a.width;
  const large=!!a.landmark||!a.station&&(span>=15||a.depth>=18||a.levels>=10);
  return large?{half:clamp(span*.5,a.landmark?20:11,65),
    depth:clamp(a.depth||span*.93,a.landmark?43:23,144),step:4.3}:
    {half:2.5,depth:8.2,step:3.25};
}
export function makeAtrium(room,a,n,fill){
  const root=room.root,{half:w,depth:d,step:h}=mallSize(a),resources=[];
  const own=obj=>(resources.push(obj),obj);
  const steel=own(new T.MeshStandardMaterial({metalness:.24,roughness:.36}));
  const glow=own(new T.MeshBasicMaterial());
  const batch=[],lamps=[];
  function beam(x,y,z,sx,sy,sz,color,angle=0,lit=false){
    (lit?lamps:batch).push([x,y,z,sx,sy,sz,color,angle]);
  }
  const box=own(new T.BoxGeometry()),leaf=own(new T.SphereGeometry(1,12,8)),leaves=[];
  const glass=own(new T.MeshPhysicalMaterial({color:0x96d7e3,transparent:true,opacity:.29,depthWrite:false,
    side:T.DoubleSide,roughness:.13,metalness:.18,clearcoat:.7}));
  const panes=room.panes=[];
  function pane(x,y,z,sx,sy,sz){
    const m=new T.Mesh(box,glass);m.position.set(x,y,z);m.scale.set(sx,sy,sz);
    m.userData.glass=true;root.add(m);panes.push(m);
  }
  function stamp(list,geometry,material){
    const o=new T.Object3D(),mesh=new T.InstancedMesh(geometry,material,list.length);
    list.forEach(([x,y,z,sx,sy,sz,c,angle,ry=0],i)=>{
      o.position.set(x,y,z);o.rotation.set(angle,ry,0,'YXZ');o.scale.set(sx,sy,sz);o.updateMatrix();
      mesh.setMatrixAt(i,o.matrix);mesh.setColorAt(i,new T.Color(c));
    });
    mesh.receiveShadow=true;root.add(mesh);own(mesh);
  }
  function sign(text,x,y,z,angle,width,color){
    if(typeof document==='undefined')return;
    const canvas=document.createElement('canvas');canvas.width=768;canvas.height=96;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=color;ctx.fillRect(0,0,768,96);
    ctx.fillStyle='#ffe9bb';ctx.font='600 49px Georgia';ctx.textAlign='center';
    ctx.fillText(text,384,65,712);
    const map=own(new T.CanvasTexture(canvas));map.colorSpace=T.SRGBColorSpace;
    const mesh=new T.Mesh(own(new T.PlaneGeometry(width,.72)),own(new T.MeshBasicMaterial({map})));
    mesh.position.set(x,y,z);mesh.rotation.y=angle;root.add(mesh);
  }
  const steps=n<a.levels?2:1,roof=h*steps+.66;
  room.light.position.set(0,4.8,-d*.44);room.light.color.setHex(0xffd4a5);room.light.intensity=78;room.light.distance=22;
  const sky=new T.HemisphereLight(0xfff9ef,0xf3aa73,1.5);
  root.add(sky);
  for(const side of [-1,1]){
    const l=new T.PointLight(side<0?0xffac70:0x95cafa,59,18);
    l.position.set(side*(w-3),3.2,-d*.65);root.add(l);
  }
  // Polished stone with fine veins, offset tile variation and a skylight reflection.
  const floor=own(new T.MeshStandardMaterial({color:0xdac7af,roughness:.24,metalness:.14}));
  if(typeof document!=='undefined'){
    const map=own(new T.TextureLoader().load(new URL('./assets/interiors/stone.jpg',import.meta.url).href,tex=>{floor.map=tex;floor.needsUpdate=true;}));
    map.wrapS=map.wrapT=T.RepeatWrapping;map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
    floor.color.setHex(0xf7efe9);
  }
  floor.onBeforeCompile=s=>{
    if(floor.map)s.vertexShader=s.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nvMapUv=position.xz*.38;');
    s.fragmentShader=s.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 tile=vMapUv;
      vec2 f=abs(fract(tile)-.5);
      float joint=smoothstep(.493,.499,max(f.x,f.y));
      float wave=sin(1.2*tile.x+tile.y*2.8+sin(tile.x*5.2)*.72+sin(tile.y*13.)*.21);
      float vein=pow(max(0.,wave),34.);
      diffuseColor.rgb*=vec3(.93+.07*sin(dot(floor(tile),vec2(21.,33.)))-.15*vein-.32*joint);
    `.replace('vMapUv','vHudsonTile'));
    if(room.rayGlass){
      // A single reflected ray intersects the skylight or the nearest
      // shopfront plane in room coordinates. No second scene render.
      s.uniforms.hudsonRoom={value:new T.Vector3(w-3.12,roof,d)};
      s.vertexShader='varying vec3 vHudsonEye;\n'+s.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvHudsonEye=position-(inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz;');
      s.fragmentShader='uniform vec3 hudsonRoom;varying vec3 vHudsonEye;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
        vec3 r=reflect(normalize(vHudsonEye),vec3(0.,1.,0.));
        float ceiling=hudsonRoom.y/max(.001,r.y);
        float wall=(hudsonRoom.x-sign(r.x)*vHudsonTile.x)/max(.001,abs(r.x));
        vec2 p=vHudsonTile+r.xz*min(ceiling,wall);
        float valid=step(-hudsonRoom.z,p.y)*step(p.y,0.)*step(.01,wall);
        float glass=(1.-smoothstep(.32,.51,abs(p.x)/hudsonRoom.x))*(.56+.44*smoothstep(.01,.09,abs(fract(p.y/2.2)-.5)));
        float trim=exp(-abs(mod(wall*r.y,4.3)-2.65)*5.);
        vec3 bounce=ceiling<wall?vec3(.89,1.,1.16)*glass:vec3(1.,.65,.34)*trim;
        outgoingLight+=valid*(.047+.20*pow(1.-max(r.y,0.),3.))*bounce;
        #include <opaque_fragment>
      `);
    }
    s.vertexShader='varying vec2 vHudsonTile;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvHudsonTile=position.xz;');
    s.fragmentShader='varying vec2 vHudsonTile;\n'+s.fragmentShader;
  };
  floor.customProgramCacheKey=()=>room.rayGlass?'hudson-mirror':'hudson-stone';
  function slab(x1,x2,z1,z2){
    const tile=new T.Mesh(own(new T.BoxGeometry(x2-x1,.18,z2-z1).translate((x1+x2)*.5,-.09,(z1+z2)*.5)),floor);
    root.add(tile);
  }
  concourse(room,n,a.levels,slab,beam,pane,own,box);room.counters=[];fixtures(room,roof);
  // Leave an open central light well between the covered galleries.
  for(const s of [-1,1]){
    beam(s*w*.71,roof,-d/2,w*.58,.22,d,limestone);
    beam(0,roof,-d/2+s*d*.465,w*.84,.22,d*.07,limestone);
    beam(s*w*.42,roof-.14,-d/2,.13,.14,d,0xffdfa0,0,true);
  }
  for(let j=1;j<d;j+=2.2)beam(0,roof-.26,-j,w*.92,.13,.095,gold);
  for(const s of [-1,1]){
    // Curtain wall, city silhouettes and glass balustrades.
    beam(s*(w+5),4,-d/2,.2,23,d+1,0x8cc3df,0,true);
    for(let j=1;j<d;j+=2){
      const tall=3+Math.sin(j*14+s)*2.4-n*.085;
      beam(s*(w+2.9),tall-5,-j,1.4,10,1.92,0x647883);
      for(let k=0;k<5;k++)beam(s*(w+2.17),tall-.6-k*1.36,-j,.06,.64,1.6,k%3?0xacc5cf:0xefdca2,0,true);
      beam(s*w,roof/2,-j,.12,roof,.12,bronze);
    }
    for(let j=2;j<d;j+=4)pane(s*w,roof/2,-j,.06,roof,3.98);
    beam(s*(w/2+.62),roof/2,0,w-1.24,roof,.24,limestone);
    beam(s*(w/2+.64),roof/2,-d,w-1.28,roof,.25,limestone);
    beam(s*(w-1.18),roof/2,-d/2,.74,roof,d,0x5e483b);
    for(let z=-5;z> -d+3;z-=6.4){
      const x=s*(w-5.05);
      beam(x,roof/2,z,.72,roof,.72,limestone);
      beam(x,.53,z,.81,1.06,.81,bronze);
      beam(x,1.12,z,.85,.06,.85,gold);
      beam(x,3.42,z,.86,.062,.86,0xffdc93,0,true);
      beam(x,4.04,z,.95,.44,.95,bronze);
      const px=x-s*.88;
      beam(px,.39,z,.84,.78,.84,0x61503e);
      beam(px,.79,z,.78,.04,.78,0x302d23);
      for(let j=0;j<19;j++){
        const angle=j*2.4,r=.15+j*.014;
        leaves.push([px+r*Math.sin(angle),1.16+.22*Math.sin(j),z+r*Math.cos(angle),.11,.55,.07,
          [0x287557,0x6c9146,0x1f5238][j%3],.33+j*.049,angle]);
      }
    }
    for(let level=0;level<steps;level++){
      const y=level*h;
      if(level){
        beam(s*(w-2.69),y-.18,-d/2,5.37,.34,d,limestone);
        beam(s*(w-5.39),y+1.01,-d/2,.17,.12,d,gold);
        pane(s*(w-5.39),y+.5,-d/2,.047,1,d);
        beam(s*(w-5.37),y-.26,-d/2,.15,.12,d,0xffdda0,0,true);
      }
      for(let j=0;j<Math.floor((d-3)/6.4);j++){
        const z=-4.4-j*6.4;
        const palette=[0x103f4b,0x8c3b32,0x235447,0x5c394c];
        const k=(j+level+(s>0?1:0))%4;
        const x=s*(w-3.12);
        beam(x,y+3.12,z,.24,.92,6.26,palette[k]);
        beam(x,y+2.65,z,.32,.047,6.24,0xffd699,0,true);
        pane(x,y+1.31,z+1.8,.045,2.62,2.54);
        pane(x,y+1.31,z-1.8,.045,2.62,2.54);
        sign(['H U D S O N','M E R C E R','F L O R A','S T U D I O   9'][k],x-s*.14,y+3.12,z,-s*Math.PI/2,5.78,['#103f4b','#853a33','#205345','#58344c'][k]);
        if(!level&&!j){beam(s*(w-3.83),.476,-4.4,.9,.95,3.92,0x594536);beam(s*(w-3.83),.95,-4.4,.96,.04,4,0xcab49a);continue;}
        for(let r=-1;r<=1;r++){
          beam(x+s*.65,y+.47,z+r*1.69,1,.94,1.44,0xe8d6b8);
          beam(x+s*.65,y+1.23,z+r*1.69,.5,.57,.76,palette[(k+2+r)%4]);
        }
      }
    }
    if(n===1)beam(s*3,.006,-d/2,.096,.01,d,bronze);
    if(n===1)beam(s*3.14,.006,-d/2,.052,.01,d,gold);
    for(let j=3;j<d;j+=3.2)beam(s*(w-3.9),3.85,-j,.32,.1,.32,0xffebbf,0,true);
  }
  beam(0,roof*.5+1.36,-d,2.59,roof-2.72,.25,ink);
  if(a.levels===1)beam(0,1.36,-d,2.59,2.72,.25,limestone);
  const fixture=own(new T.TorusGeometry(.84,.054,8,48)),brass=own(new T.MeshStandardMaterial({color:gold,roughness:.27,metalness:.54}));
  for(let i=4;i<d-3;i+=7){
    const ring=new T.Mesh(fixture,brass);ring.rotation.x=Math.PI/2;ring.position.set(0,roof-1.59,-i);root.add(ring);
    const disk=new T.Mesh(own(new T.CylinderGeometry(.8,.8,.06,40)),own(new T.MeshBasicMaterial({color:0xffedcc})));
    disk.position.copy(ring.position);root.add(disk);
    for(const s of [-1,1])beam(s*.6,roof-.8,-i,.02,1.5,.02,bronze);
  }
  if(a.levels>1)sign('L I F T     /     '+String(n).padStart(2,'0'),0,3.19,-d+.18,0,3.9,'#283243');
  beam(0,roof/2+1.32,0,2.6,roof-2.64,.24,ink);
  sign('E X I T',0,3,-.15,Math.PI,2.34,'#1a604d');
  // Walkable separate stair flights on opposite sides of the lift.
  for(const s of [-1,1]){
    if(n+s<1||n+s>a.levels)continue;
    for(let j=0;j<24;j++){
      beam(s*3.95,s*(j+.5)*h/24,-d+7.8-j*.28,1.87,.185,.29,limestone);
      beam(s*3.95,s*(j+1)*h/24,-d+7.94-j*.28,1.87,.03,.02,0xffd591,0,true);
      if(j%3===0)for(const r of [-1,1])beam(s*3.95+r*.9,s*(j+1)*h/24+.53,-d+7.8-j*.28,.045,1.06,.045,ink);
    }
    for(const r of [-1,1])beam(s*3.95+r*.9,s*h*.5+1.06,-d+4.56,.09,.08,7.98,gold,s*.57);
    sign(s>0?'UP   +1':'DOWN   -1',s*3.95,5.39,-d+.18,0,2.26,'#223245');
  }
  // Two furnished lounges use the existing library and retain their interactions.
  const suites=[];
  room.sockets=[];room.objects=room.counters;room.portables=[];
  for(const side of (w>=14||n===1&&d>=32?[-1,1]:[])){
    const content=new T.Group(),suite={content,light:new T.PointLight(0xffd6ad,7,9)};
    const shift=side*Math.min(11,w-6.25),z=-d+16;
    content.position.set(shift,0,z);suite.light.position.set(0,2.79,-3);content.add(suite.light);root.add(content);
    fill(suite,side===1?room.index:((room.index+19)%150),a.id+'/'+n+'/'+side);suites.push(suite);
    for(const o of suite.sockets){o.x+=shift;o.z+=z;room.sockets.push(o);}
    for(const o of suite.portables)room.portables.push({...o,x:o.x+shift,z:o.z+z});
    for(const o of suite.objects)room.objects.push({...o,x:o.x+shift,z:o.z+z});
  }
  for(const s of [-1,1]){
    for(let z=-5;z> -d+3;z-=6.4){
      room.objects.push({x:s*(w-5.05),z,d:.73,w:.73},{x:s*(w-5.93),z,d:.82,w:.82});
    }
    if(w>17)for(let x=9;x<w-8;x+=6.5)for(let z=-7;z>-d+10;z-=10){
      if(x<13&&Math.abs(z+d*.39+3)<6)continue;
      beam(s*x,.22,z,2.9,.44,.87,bronze);beam(s*x,.47,z,2.95,.09,.92,limestone);
      room.objects.push({x:s*x,z,d:2.95,w:.92});
      room.sockets.push({kind:'seat_socket',label:'bench',x:s*x,z,height:1,angle:s>0?0:Math.PI});
    }
  }
  stamp(batch,box,steel);stamp(lamps,box,glow);stamp(leaves,leaf,steel);
  room.plan={name:a.landmark||suites[1]?.plan.name||'Hudson Galleria'};
  room.tick=dt=>{room.roll(dt);suites.forEach(s=>s.tick(dt));};
  room.cleanup=()=>resources.forEach(r=>r.dispose());
}
