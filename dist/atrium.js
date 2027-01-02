import {finishMap,finishStyle} from './surface-library.js';
import {slot} from './hudson-props.js';
import {retailPlan} from './market.js';
import * as T from './vendor/three.module.js';
import {fixtures,concourse} from './concourse.js';
const {clamp}=T.MathUtils;
const gold=0xba8652,limestone=0xe3c8a9,bronze=0x584035,ink=0x26323a;
export function mallSize(a){
  const span=a.span||a.width;
  const large=!!a.landmark||!a.station&&(span>=15||a.depth>=18||a.levels>=10);
  return large?{half:clamp(span*.5,a.landmark?20:11,65),
    depth:clamp(a.depth||span*.93,a.landmark?43:23,144),step:a.rise&&a.levels>1?clamp(a.rise/a.levels,2.84,4.3):4.3}:
    {half:2.5,depth:8.2,step:a.rise&&a.levels>1?clamp(a.rise/a.levels,2.84,3.62):3.25};
}
export function makeAtrium(room,a,n,fill){
  const plan=room.layout=retailPlan(a,n);
  const root=room.root,{half:w,depth:d,step:h}=mallSize(a),resources=[];
  const own=obj=>(resources.push(obj),obj);
  const steel=own(new T.MeshStandardMaterial({metalness:.24,roughness:.36}));
  const glow=own(new T.MeshBasicMaterial());
  const batch=[],lamps=[];
  function beam(x,y,z,sx,sy,sz,color,angle=0,lit=false){
    (lit?lamps:batch).push([x,y,z,sx,sy,sz,color,angle]);
  }
  const box=own(new T.BoxGeometry());
  const glass=own(new T.MeshPhysicalMaterial({color:0x96d7e3,transparent:true,opacity:.29,depthWrite:false,
    side:T.DoubleSide,roughness:.13,metalness:.18,clearcoat:.7}));
  const panes=room.panes=[];
  function pane(x,y,z,sx,sy,sz){
    const m=new T.Mesh(box,glass);m.position.set(x,y,z);m.scale.set(sx,sy,sz);
    m.userData.glass=true;root.add(m);panes.push(m);return m;
  }
  function stamp(list,geometry,material){
    const o=new T.Object3D(),mesh=new T.InstancedMesh(geometry,material,list.length);
    list.forEach(([x,y,z,sx,sy,sz,c,angle,ry=0],i)=>{
      o.position.set(x,y,z);o.rotation.set(angle,ry,0,'YXZ');o.scale.set(sx,sy,sz);o.updateMatrix();
      mesh.setMatrixAt(i,o.matrix);mesh.setColorAt(i,new T.Color(c));
    });
    mesh.receiveShadow=true;mesh.castShadow=material===steel;root.add(mesh);own(mesh);
  }
  function sign(text,x,y,z,angle,width,color){
    if(typeof document==='undefined')return;
    const canvas=document.createElement('canvas');canvas.width=768;canvas.height=96;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=color;ctx.fillRect(0,0,768,96);
    ctx.fillStyle='#ffe9bb';ctx.font='600 49px Georgia';ctx.textAlign='center';
    ctx.fillText(text,384,65,712);
    const map=own(new T.CanvasTexture(canvas));map.colorSpace=T.SRGBColorSpace;
    const mesh=new T.Mesh(own(new T.PlaneGeometry(width,Math.min(.64,h*.16))),own(new T.MeshBasicMaterial({map})));
    mesh.position.set(x,y,z);mesh.rotation.y=angle;root.add(mesh);
  }
  const steps=n<a.levels?2:1,roof=h*steps-.06;
  room.light.position.set(0,4.8,-d*.44);room.light.color.setHex(0xffd4a5);room.light.intensity=46;room.light.distance=22;
  const sky=new T.HemisphereLight(0xfff9ef,0xf3aa73,1.5);
  sky.intensity=.54;root.add(sky);
  for(const side of [-1,1]){
    const l=new T.PointLight(side<0?0xffac70:0x95cafa,34,18);
    l.position.set(side*(w-3),3.2,-d*.65);root.add(l);
  }
  // Polished stone with fine veins, offset tile variation and a skylight reflection.
  const floor=own(new T.MeshStandardMaterial({color:0xdac7af,roughness:.24,metalness:.14}));
  if(typeof document!=='undefined'){
    floor.map=finishMap(room,finishStyle(room));floor.roughnessMap=finishMap(room,finishStyle(room),true);
    floor.normalMap=finishMap(room,finishStyle(room),'normal');floor.normalScale.set(.36,.36);
    floor.color.setHex([0xe4d6c6,0xa4b5c6,0xf4eee2,0xdde5d3,0xddc8bb][plan.theme]);
  }
  floor.onBeforeCompile=s=>{
    s.uniforms.retailHalf={value:w};
    if(floor.map)s.vertexShader=s.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nvMapUv=position.xz*.38;\nvNormalMapUv=vMapUv;\n#ifdef USE_ROUGHNESSMAP\nvRoughnessMapUv=vMapUv;\n#endif\n');
    s.fragmentShader=s.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 tile=vMapUv;
      vec2 f=abs(fract(tile)-.5);
      float joint=smoothstep(.493,.499,max(f.x,f.y));
      float edgeDist=retailHalf-abs(tile.x);
      float shop=(1.-smoothstep(3.75,4.15,edgeDist));
      float contact=min(min(edgeDist,abs(tile.y)),abs(edgeDist-.62));
      diffuseColor.rgb*=1.-.31*exp(-max(0.,contact)*4.)-.09*shop;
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
    s.fragmentShader='uniform float retailHalf;varying vec2 vHudsonTile;\n'+s.fragmentShader;
  };
  floor.customProgramCacheKey=()=>room.rayGlass?'hudson-mirror':'hudson-stone';
  function slab(x1,x2,z1,z2){
    const tile=new T.Mesh(own(new T.BoxGeometry(x2-x1,.18,z2-z1).translate((x1+x2)*.5,-.09,(z1+z2)*.5)),floor);
    tile.receiveShadow=true;root.add(tile);
  }
  concourse(room,n,a.levels,slab,beam,pane,own,box);room.counters=[];room.shops=[];fixtures(room,roof);
  // Leave an open central light well between the covered galleries.
  for(const s of [-1,1]){
    beam(s*w*.71,roof,-d/2,w*.58,.22,d,limestone);
    beam(0,roof,-d/2+s*d*.465,w*.84,.22,d*.07,limestone);
    beam(s*w*.42,roof-.14,-d/2,.13,.14,d,0xffdfa0,0,true);
  }
  for(let j=1;j<d;j+=2.2)beam(0,roof-.26,-j,w*.92,.13,.095,gold);
  beam(0,roof+.04,-d/2,w*.84,.085,d*.86,0xbcd9de,0,true);
  for(const s of [-1,1]){
    beam(s*w,roof/2,-d/2,.12,roof,d,limestone);
    beam(s*(w/2+.64),roof/2,-d,w-1.28,roof,.25,limestone);
    for(let z=-7.59;z> -d+3;z-=6.4){
      if(z>-14&&w-5.93<Math.min(5,w*.21)+2.55)continue;
      const x=s*(w-5.05);
      beam(x,roof/2,z,.72,roof,.72,limestone);
      beam(x,.53,z,.81,1.06,.81,bronze);
      beam(x,1.12,z,.85,.06,.85,gold);
      beam(x,h-.46,z,.86,.062,.86,0xffdc93,0,true);
      beam(x,h-.22,z,.95,.4,.95,bronze);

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
        const z=-4.4-j*6.4,x=s*(w-3.94),k=(j+level+plan.theme+(s>0?1:0))%4;
        const palette=[0x103f4b,0x823a2e,0x205345,0x523448];
        const head=Math.min(h-.55,2.6),lintel=(h+head)/2;
        beam(x,y+lintel,z,.18,h-head,6.36,palette[k]);
        beam(x,y+head,z,.24,.045,6.36,0xffdfa4,0,true);
        sign(!j&&!level?plan.name.toUpperCase():['H U D S O N','M E R C E R','F L O R A','S T U D I O   9'][k],x-s*.13,y+lintel,z,-s*Math.PI/2,4.62,['#103f4b','#853a33','#205345','#58344c'][k]);
        // Two fixed display panes leave a 2.32 m walk-through. Every solid
        // below head height gets a matching collision rectangle.
        for(const side of [-1,1]){
          const line=z+side*2.15;
          const glass=pane(x,y+head*.5,line,.038,head,1.98);
          beam(x,y+head/2,z+side*1.16,.055,head,.055,ink);
          if(!level)room.counters.push({x,z:line,w:1.98,d:.038,pane:glass});
        }
        beam(s*(w-1.98),y+h*.5,z-3.17,3.92,h,.087,limestone);
        const u=s*(w-2.57),line=z+1.98;
        beam(u,y+.44,line,1.68,.88,.71,0x634430);
        beam(u,y+.91,line,1.77,.06,.78,0xdac4aa);
        const back=s*(w-.54);
        beam(back,y+1.14,z,.086,2.28,4.94,0x775539);
        for(let tier=0;tier<3;tier++){
          const shelfY=y+.46+tier*.64;
          beam(back-s*.18,shelfY,z,.49,.053,4.94,0xc7a680);
          for(let item=-1;item<=1;item++){
            const display=['collectibles','housewares','gourmet','hardware'][k];
            slot(root,tier===1?display:k===2?'produce':'retail',back-s*.22,shelfY+.028,z+item*1.44,.36,.55,-s*Math.PI/2);
          }
        }
        beam(back-s*.32,y+2.21,z,.08,.05,4.66,0xffd39d,0,true);
        if(!level){
          room.counters.push({x:u,z:line,d:1.78,w:.78},{x:back-s*.18,z,d:.5,w:4.94},
            {x:s*(w-1.98),z:z-3.17,d:3.92,w:.09});
          const shelfX=s*(w-2.35);
          slot(root,'shelf',shelfX,.01,z-2.12,1.22,1.84,-s*Math.PI/2);
          room.counters.push({x:shelfX,z:z-2.12,d:1.19,w:1.19});
          room.shops.push({x,z,s,u,line,k});
        }
      }
    }
    if(n===1)beam(s*3,.006,-d/2,.096,.01,d,bronze);
    if(n===1)beam(s*3.14,.006,-d/2,.052,.01,d,gold);
    for(let j=3;j<d;j+=3.2)beam(s*(w-3.16),h-.17,-j,.32,.1,.32,0xffebbf,0,true);
  }
  beam(0,roof*.5+1.36,-d,2.59,roof-2.72,.25,ink);
  if(a.levels===1)beam(0,1.36,-d,2.59,2.72,.25,limestone);
  const fixture=own(new T.TorusGeometry(.84,.054,8,48)),brass=own(new T.MeshStandardMaterial({color:gold,roughness:.27,metalness:.54}));
  for(let i=4;i<d-3;i+=7){
    const ring=new T.Mesh(fixture,brass);ring.rotation.x=Math.PI/2;ring.position.set(0,roof-Math.min(1.59,roof-2.52),-i);root.add(ring);
    const disk=new T.Mesh(own(new T.CylinderGeometry(.8,.8,.06,40)),own(new T.MeshBasicMaterial({color:0xffedcc})));
    disk.position.copy(ring.position);root.add(disk);
    for(const s of [-1,1])beam(s*.6,roof-Math.min(.8,(roof-2.52)/2),-i,.02,Math.min(1.5,roof-2.52),.02,bronze);
  }
  if(a.levels>1)sign('L I F T     /     '+String(n).padStart(2,'0'),0,3.19,-d+.18,0,3.9,'#283243');


  // Walkable separate stair flights on opposite sides of the lift.
  for(const s of [-1,1]){
    if(n+s<1||n+s>a.levels)continue;
    for(let j=0;j<24;j++){
      beam(s*3.95,s*(j+1)*h/24-.0925,-d+7.8-j*.28,1.87,.185,.29,limestone);
      beam(s*3.95,s*(j+1)*h/24,-d+7.94-j*.28,1.87,.03,.02,0xffd591,0,true);
      if(j%3===0)for(const r of [-1,1])beam(s*3.95+r*.9,s*(j+1)*h/24+.53,-d+7.8-j*.28,.045,1.06,.045,ink);
    }
    for(const r of [-1,1])beam(s*3.95+r*.9,s*h*.5+1.06,-d+4.56,.09,.08,7.98,gold,s*.57);
    sign(s>0?'UP   +1':'DOWN   -1',s*3.95,5.39,-d+.18,0,2.26,'#223245');
  }
  // Two furnished lounges use the existing library and retain their interactions.
  const suites=[];
  room.sockets=[];room.objects=room.counters;room.portables=[];
  for(const side of (w>=20&&d>=32?[-1,1]:[])){
    const content=new T.Group(),suite={content,light:new T.PointLight(0xffd6ad,7,9)};
    const shift=side*Math.min(11,w-6.25),z=-d+13.8+plan.shift;
    content.position.set(shift,0,z);suite.light.position.set(0,2.79,-3);content.add(suite.light);root.add(content);
    fill(suite,side===1?room.index:((room.index+19)%150),a.id+'/'+n+'/'+side);suites.push(suite);
    for(const o of suite.sockets){o.x+=shift;o.z+=z;room.sockets.push(o);}
    for(const o of suite.portables)room.portables.push({...o,x:o.x+shift,z:o.z+z});
    for(const o of suite.objects)room.objects.push({...o,x:o.x+shift,z:o.z+z});
  }
  for(const s of [-1,1]){
    for(let z=-7.59;z> -d+3;z-=6.4){
      if(z>-14&&w-5.93<Math.min(5,w*.21)+2.55)continue;
      room.objects.push({x:s*(w-5.05),z,d:.73,w:.73});
    }
    if(w>17)for(let x=9+plan.shift;x<w-8;x+=plan.spacing)for(let z=-7-plan.shift;z>-d+16;z-=9+plan.shift){
      if(x<13&&Math.abs(z+d*.39+3)<6)continue;
      beam(s*x,.22,z,2.9,.44,.87,bronze);beam(s*x,.47,z,2.95,.09,.92,limestone);
      room.objects.push({x:s*x,z,d:2.95,w:.92});
      room.sockets.push({kind:'seat_socket',label:'bench',x:s*x,z,height:1,angle:s>0?0:Math.PI});
    }
  }
  stamp(batch,box,steel);stamp(lamps,box,glow);
  room.plan={name:a.landmark||plan.name};
  room.tick=dt=>{room.roll(dt);suites.forEach(s=>s.tick(dt));};
  room.cleanup=()=>resources.forEach(r=>r.dispose());
}
