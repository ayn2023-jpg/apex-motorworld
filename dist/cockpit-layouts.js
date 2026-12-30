import * as THREE from './vendor/three.module.js';
import {bezel, screenShape, trimDetails} from './panoramic-dash.js?v=34';
import {clamp} from './data.js';

// Choose the hardware and instrument language independently of the paint or trim options.
import {analogCluster} from './analog-cluster.js';
const layouts={
  'apex-van':'van','bentley-mulliner':'mulliner','mercedes-eqs':'glass','mercedes-amg-gt':'amg',
  mustang:'pony','nissan-titan':'truck','tesla-model-x':'modelX','toyota-supra':'supra','lotus-77':'historic',
  c44:'race', executive:'glass', electric:'glass',
  vesper:'fighter', apex:'track', 'flat-six':'tach',
  limousine:'coach', solstice:'grand', muscle:'muscle', retro:'heritage',
  kestrel:'touring', hatch:'touring', summit:'portrait', range:'utility',
  'delivery-truck':'fleet', 'city-bus':'fleet', semi:'fleet',
};
export const cockpitLayout=car=>layouts[car.baseId??car.id]??(car.commercial?'fleet':'touring');

const families={
  van:{shape:[.235,.096],media:[.207,.092],dial:'twins',face:'#191e20',accent:'#fac984',chrome:0x646865},
  mulliner:{shape:[.398,.148],media:[.324,.148],dial:'ivory',face:'#271b13',accent:'#ebce93',chrome:0xdfc696},
  amg:{shape:[.361,.151],media:[.295,.122],dial:'twins',face:'#1d1114',accent:'#f26b4f',chrome:0xadb3b6},
  pony:{shape:[.413,.168],media:[.244,.149],dial:'twins',face:'#111824',accent:'#68c8ff',chrome:0xb1b4b4},
  truck:{shape:[.405,.152],media:[.252,.177],dial:'twins',face:'#201b17',accent:'#ffaf78',chrome:0x999696},
  modelX:{shape:[.343,.121],media:[.294,.363],dial:'electric',face:'#10202a',accent:'#92cafd',chrome:0x616975},
  supra:{shape:[.352,.137],media:[.303,.106],dial:'tach',face:'#161414',accent:'#fa5a45',chrome:0x717479},
  fighter:{shape:[.365,.138],media:[.320,.158],dial:'strip',face:'#100d17',accent:'#ff9d60',chrome:0x494a55},
  track:{shape:[.353,.115],media:[.304,.104],dial:'strip',face:'#101217',accent:'#f7d25f',chrome:0x73787b},
  tach:{shape:[.369,.143],media:[.363,.108],dial:'tach',face:'#191a1a',accent:'#c6dc9d',chrome:0xa3a39d},
  coach:{shape:[.407,.156],media:[.318,.139],dial:'ivory',face:'#221f1c',accent:'#ffd3a3',chrome:0xc5a477},
  grand:{shape:[.387,.149],media:[.335,.123],dial:'twins',face:'#1d1916',accent:'#ebc1a0',chrome:0xab8d75},
  muscle:{shape:[.390,.147],media:[.283,.105],dial:'twins',face:'#150d10',accent:'#ff775b',chrome:0x8e9297},
  heritage:{shape:[.292,.147],media:[.243,.096],dial:'singular',face:'#152022',accent:'#f6d59a',chrome:0x99958e},
  touring:{shape:[.347,.122],media:[.364,.127],dial:'hybrid',face:'#141d26',accent:'#8bcff3',chrome:0x8c9eac},
  portrait:{shape:[.348,.121],media:[.230,.201],dial:'hybrid',face:'#102222',accent:'#8ae3d0',chrome:0xadbcb5},
  utility:{shape:[.349,.121],media:[.293,.149],dial:'hybrid',face:'#171e18',accent:'#b8dcad',chrome:0x92998c},
  fleet:{shape:[.310,.103],media:[.319,.120],dial:'hybrid',face:'#172427',accent:'#a3dad1',chrome:0x79898c},
};

function makeSurface(w,h,x,metal,housing){
  const panel=new THREE.Group();panel.position.copy(x);panel.rotation.set(-.105,Math.PI,0,'YXZ');
  const radius=Math.min(w*.10,h*.20);
  const back=new THREE.Mesh(bezel(w+.017,h+.012,radius,.045,.006),housing);
  back.position.z=-.056;panel.add(back);
  const bright=new THREE.Mesh(bezel(w+.004,h+.004,radius-.002,.004,.002),metal);
  bright.position.z=-.010;panel.add(bright);
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=Math.round(canvas.width*h/w);
  const ctx=canvas.getContext('2d',{alpha:false});
  const tex=new THREE.CanvasTexture(canvas);
  tex.colorSpace=THREE.SRGBColorSpace;tex.generateMipmaps=false;tex.minFilter=THREE.LinearFilter;
  const surface=new THREE.Mesh(screenShape(w,h,radius-.005),new THREE.MeshBasicMaterial({map:tex,toneMapped:false}));
  panel.add(surface);
  const glass=new THREE.Mesh(surface.geometry,new THREE.MeshPhysicalMaterial({
    color:0xa8bccc,metalness:.29,roughness:.16,clearcoat:1,clearcoatRoughness:.12,
    opacity:.105,transparent:true,depthWrite:false,envMapIntensity:.6,
  }));
  glass.position.z=.0015;panel.add(glass);
  const W=512,H=canvas.height/2;
  function fill(x,y,w,h,color,radius=0){
    ctx.fillStyle=color;
    if(!radius){ctx.fillRect(x,y,w,h);return;}
    ctx.beginPath();ctx.roundRect(x,y,w,h,radius);ctx.fill();
  }
  function text(value,x,y,size,color='#eaf3fa',align='left',max=512,weight=640){
    ctx.font=weight+' '+size+'px system-ui,sans-serif';ctx.fillStyle=color;ctx.textAlign=align;
    ctx.fillText(String(value),x,y,max);ctx.textAlign='left';
  }
  return {panel,surface,ctx,tex,W,H,w,h,fill,text};
}

function dial(ctx,d,opts){
  const {x,y,r,value,max,suffix,face,ink,accent}=opts;
  const start=Math.PI*.76,travel=Math.PI*1.48;
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=face;ctx.fill();
  ctx.beginPath();ctx.arc(x,y,r*.91,0,Math.PI*2);
  ctx.strokeStyle=ink;ctx.lineWidth=1.7;ctx.globalAlpha=.46;ctx.stroke();ctx.globalAlpha=1;
  for(let i=0;i<=20;i++){
    const a=start+travel*i/20,c=Math.cos(a),s=Math.sin(a),major=i%4===0;
    ctx.beginPath();ctx.moveTo(x+c*r*.83,y+s*r*.83);ctx.lineTo(x+c*r*(major?.66:.76),y+s*r*(major?.66:.76));
    ctx.strokeStyle=i>=17&&suffix==='RPM'?'#fd675a':ink;ctx.lineWidth=major?2.5:1.2;ctx.stroke();
    if(major)d.text(Math.round(i*max/20),x+c*r*.53,y+s*r*.53+4,11,ink,'center');
  }
  const a=start+travel*clamp(value,0,1);
  ctx.beginPath();ctx.moveTo(x-Math.cos(a)*r*.11,y-Math.sin(a)*r*.11);
  ctx.lineTo(x+Math.cos(a)*r*.72,y+Math.sin(a)*r*.72);
  ctx.lineWidth=3.4;ctx.strokeStyle=accent;ctx.stroke();
  ctx.beginPath();ctx.arc(x,y,r*.075,0,Math.PI*2);ctx.fillStyle=ink;ctx.fill();
  d.text(suffix,x,y+r*.45,12,ink,'center');
}

function gaugeSkin(d,f,car,state,options){
  const {ctx,W,H,text,fill}=d;
  const unit=options.units==='mph'?'MPH':'KM/H';
  const speed=Math.round(Math.hypot(state.v,state.lateral??0)*(unit==='MPH'?2.236936:3.6));
  const ratio=clamp(state.rpm/car.redline,0,1);
  const gear=state.parked?'P':state.gear<0?'R':state.gear;
  const ivory=f.dial==='ivory';
  const grad=ctx.createLinearGradient(0,0,0,H);
  grad.addColorStop(0,f.face);grad.addColorStop(1,'#090c10');fill(0,0,W,H,grad);
  if(f.dial==='electric'){
    text(speed,112,H*.65,64,'#f3f9ff','center',170,600);
    text(unit,112,H*.84,16,'#a6b6c0','center');
    const active=state.driverAssist?.active;
    text(active?'FSD ULTRA':'MODEL X',332,32,18,f.accent,'center');
    for(const sign of [-1,1]){
      ctx.beginPath();ctx.moveTo(332+sign*77,H-13);ctx.lineTo(332+sign*14,48);
      ctx.strokeStyle=active?'#3cd0ff':'#617687';ctx.lineWidth=4;ctx.stroke();
    }
    fill(313,H*.55,38,51,'#c6d3da',10);fill(318,H*.55+9,28,16,'#203647',4);
    text(gear,470,H*.55,24,f.accent,'center');
  }else if(f.dial==='strip'){
    for(let i=0;i<16;i++){
      const x=21+i*29;
      fill(x,28,23,10,i/16<ratio?(i>=12?'#ff604a':f.accent):'#2d2c36',2);
    }
    text(Math.round(state.rpm)+' RPM',23,60,24,f.accent);
    text(speed,24,H*.76,Math.min(H*.47,86),'#f4f6ff','left',207,810);
    text(unit,28,H-15,20,'#abb5c6');
    text(gear,474,H*.76,Math.min(H*.46,77),'#f5f7ff','right',90,790);
    text('GEAR',474,H-15,18,f.accent,'right');
    text('SPORT',475,59,17,f.accent,'right');
  }else if(f.dial==='hybrid'){
    const y=H*.60;
    ctx.beginPath();ctx.arc(120,y,H*.38,Math.PI*1.04,Math.PI*1.96);ctx.strokeStyle='#2d4147';ctx.lineWidth=8;ctx.stroke();
    ctx.beginPath();ctx.arc(120,y,H*.38,Math.PI*1.04,Math.PI*(1.04+.92*ratio));ctx.strokeStyle=f.accent;ctx.stroke();
    text(speed,120,y+22,H*.40,'#f2f7ff','center',170,800);
    text(unit,120,H-16,16,'#acbecb','center');
    fill(226,H*.34,1,H*.40,'#3b4d54');text(gear,368,y+8,H*.33, f.accent,'center',95);
    text(Math.round(state.rpm)+' RPM',368,H-17,18,'#acbecb','center');
  }else{
    const dialFace=ivory?'#dbccb0':'#151a1c',dialInk=ivory?'#312a22':'#dbe3e6';
    const twin=f.dial==='twins'||ivory;
    const r=H*.383,y=H*.515;
    const high=unit==='MPH'?200:320;
    if(twin){
      dial(ctx,d,{x:106,y,r,value:speed/high,max:high,suffix:unit,face:dialFace,ink:dialInk,accent:f.accent});
      dial(ctx,d,{x:406,y,r,value:ratio,max:Math.ceil(car.redline/1000),suffix:'RPM',face:dialFace,ink:dialInk,accent:f.accent});
    }else dial(ctx,d,{x:135,y,r,value:f.dial==='tach'?ratio:speed/high,max:f.dial==='tach'?Math.ceil(car.redline/1000):high,
      suffix:f.dial==='tach'?'RPM':unit,face:dialFace,ink:dialInk,accent:f.accent});
    const x=twin?256:376;
    text(speed,x,y+7,Math.min(H*.36,66),'#fff6e9','center',twin?102:160,760);
    text(unit,x,y+30,15,'#e1d6c5','center');
    text(gear,x,H-14,22,f.accent,'center');
  }
  const imperial=unit==='MPH';
  const odo=((state.odometer||0)/(imperial?1609.344:1000)).toFixed(1);
  fill(9,H-23,124,20,'#080d12',3);
  text(odo+(imperial?' mi':' km'),71,H-8,14,'#c6dbde','center',116,600);
  const flags=[state.absActive?'ABS':'',state.fuel<.12?'FUEL':'',state.systems?.powertrain>.30?'SERVICE':'',state.driverAssist?.aeb==='Braking'?'BRAKE':'',state.snow>.12?'WINTER':''].filter(Boolean);
  text(flags.join(' · '),256,18,14,'#ffaf73','center',307);
  if(state.signalOn&&(state.signal<0||state.signal===2))text('◀',24,20,18,'#7af0aa');
  if(state.signalOn&&(state.signal===1||state.signal===2))text('▶',488,20,18,'#7af0aa','right');
}

const tabs=[['media','Media'],['navigation','Map'],['vehicle','Drive'],['audio','Audio']];

function mediaSkin(d,f,state,options,page,areas){
  const {ctx,W,H,fill,text}=d,bar=Math.max(25,H*.185),room=H-bar,accent=f.accent;
  const back=ctx.createLinearGradient(0,0,W,H);back.addColorStop(0,f.face);back.addColorStop(1,'#080e13');fill(0,0,W,H,back);
  const note='#b2c3ca';
  function button(action,label,x,y,w,h,on=false){
    fill(x,y,w,h,on?accent:'#243138',5);
    text(label,x+w*.5,y+h*.70,Math.min(20,h*.66),on?'#13181b':'#edf5fa','center',w-7,700);
    areas.push({action,x,y,w,h});
  }
  const clampTitle=(s,x,y,w=465)=>text(s,x,y,Math.min(43,room*.29),'#f2f6f9','left',w,755);
  if(H>320&&(page==='media'||page==='navigation')){
    const isNav=page==='navigation',music=options.nowPlaying,nav=options.navigation;
    const cardH=room*.56,cardW=460,x=26,y=14;
    const pic=isNav?options.minimap:music?.art;
    fill(x,y,cardW,cardH,'#172a31',11);
    const iw=pic?.naturalWidth??pic?.width,ih=pic?.naturalHeight??pic?.height;
    if(iw&&ih){
      const scale=Math.min(cardW/iw,cardH/ih),w=iw*scale,h=ih*scale;
      ctx.drawImage(pic,x+(cardW-w)/2,y+(cardH-h)/2,w,h);
    }else text(isNav?'◇':'♪',256,y+cardH*.68,73,accent,'center');
    text(isNav?'NAVIGATION':music?.paused?'PAUSED':'MEDIA',26,cardH+47,18,accent);
    text(isNav?(nav?.maneuver??'Choose a destination'):(music?.title??'No tracks loaded'),26,cardH+91,36,'#f2f6f9','left',460,755);
    text(isNav?(nav?.label??''):(music?.artist??'My Music'),27,cardH+119,20,note,'left',460);
    if(isNav&&options.canOpenMap)button('map','Open map',26,room-41,190,33);
    if(!isNav) [['prev','Prev'],['play',music?.paused===false?'Pause':'Play'],['next','Next'],['shuffle','Mix'],['open','List']]
      .forEach(([id,label],i)=>button(id,label,26+i*93,room-41,87,33));
  }else if(page==='navigation'){
    const image=options.minimap;
    const x=260,y=7,w=244,h=room-12;
    fill(x,y,w,h,'#142630',8);
    if(image?.width&&image.height){
      const s=Math.min(w/image.width,h/image.height),iw=image.width*s,ih=image.height*s;
      ctx.drawImage(image,x+(w-iw)/2,y+(h-ih)/2,iw,ih);
    }
    const nav=options.navigation;
    text('ROUTE',14,24,17,accent);clampTitle(nav?.maneuver??'Explore the map',14,Math.min(61,room*.53),234);
    if(nav){const miles=options.units==='mph';text((nav.meters/(miles?1609.344:1000)).toFixed(1)+(miles?' mi · ':' km · ')+nav.label,14,Math.min(84,room*.73),17,note,'left',232);}
    if(options.canOpenMap)button('map','Open map',14,room-30,142,24);
  }else if(page==='vehicle'){
    const g=Math.hypot(state.load??0,state.v*(state.rotation??0))/9.81;
    text('VEHICLE',14,25,17,accent);
    clampTitle(g.toFixed(2)+' g',14,room*.70,208);
    text(options.trial?'Lap '+options.lap:(state.fuelAmount??0).toFixed(1)+' '+(state.fuelUnit??'gal'),246,room*.70,26,note);
    text(state.driverAssist?.cruise??'Cruise off',246,room*.88,16,note,'left',244);
  }else if(page==='audio'){
    text('AUDIO',14,25,18,accent);
    clampTitle(options.nowPlaying?.title??'My Music',14,room*.56);
    button('open','Mixer',15,room-31,140,26);
  }else{
    const music=options.nowPlaying,size=Math.min(room-17,142),x=size+22;
    fill(8,8,size,size,'#233037',6);
    if(music?.art?.naturalWidth&&music.art.naturalHeight){
      const art=music.art,s=Math.min(size/art.naturalWidth,size/art.naturalHeight),w=art.naturalWidth*s,h=art.naturalHeight*s;
      ctx.drawImage(art,8+(size-w)*.5,8+(size-h)*.5,w,h);
    }else text('♪',8+size*.50,8+size*.68,Math.min(57,size*.63),accent,'center');
    text(music?.paused?'PAUSED':'MEDIA',x,23,16,accent);
    clampTitle(music?.title??'No tracks loaded',x,Math.min(61,room*.53),W-x-9);
    if(room>147)text(music?.artist??'My Music',x,88,20,note,'left',W-x-9);
    const bw=(W-x-13)/5;
    [['prev','Prev'],['play',music?.paused===false?'Pause':'Play'],['next','Next'],['shuffle','Mix'],['open','List']]
      .forEach(([id,label],i)=>button(id,label,x+i*bw,room-31,bw-4,25));
  }
  const bw=(W-14)/4;
  tabs.forEach(([id,label],i)=>button(id,label,8+i*bw,room+3,bw-5,bar-7,page===id));
}

// Individual console fittings, batched by shape. All dimensions are metres in cabin space.
function addSwitchgear(frame,panel,layout,w,h,metal,housing,style){
  if(layout==='modelX')return;
  const pods=new THREE.Group();pods.position.copy(panel.position);frame.add(pods);
  const silver=new THREE.MeshStandardMaterial({color:style.premium?0xd8bc90:0xb7bdc1,metalness:.75,roughness:.26});
  const trim=new THREE.MeshStandardMaterial({color:style.leather,roughness:.54});
  function piece(geo,mat,x,y,z){
    const mesh=new THREE.Mesh(geo,mat);mesh.position.set(x,y,z);pods.add(mesh);return mesh;
  }
  function block(x,y,z,a,b,c,mat){return piece(new THREE.BoxGeometry(a,b,c),mat,x,y,z);}
  function knob(x,y,r,z=-.04){
    piece(new THREE.CylinderGeometry(r,r,.025,24).rotateX(Math.PI/2),metal,x,y,z);
    piece(new THREE.CylinderGeometry(r*.8,r*.8,.027,24).rotateX(Math.PI/2),housing,x,y,z-.002);
    block(x,y+r*.6,z-.017,.0018,.006,.002,silver);
  }
  const vintage=layout==='heritage'||layout==='van';
  const vents=({amg:4,pony:3,mulliner:2,coach:2,grand:2,muscle:3})[layout]??0;
  const shift=({fighter:'toggles',track:'paddles',supra:'sport',mulliner:'knurled',amg:'sport',pony:'manual',heritage:'manual',muscle:'manual',truck:'column',van:'manual'})[layout];
  if(vintage){
    block(0,0,.027,w+.03,h+.038,.065,trim);
    block(0,.01,-.01,w*.64,.03,.013,housing);
    for(let i=-6;i<=6;i++)block(i*.010,.01,-.018,.0015,i%3===0?.014:.007,.002,silver);
    for(const side of [-1,1])knob(side*w*.405,0,.019,-.019);
  }
  for(let i=0;i<vents;i++){
    const x=(i-(vents-1)*.5)*.086,y=h*.5+.058;
    piece(new THREE.TorusGeometry(.032,.004,8,28),silver,x,y,.002);
    piece(new THREE.CylinderGeometry(.031,.031,.015,24).rotateX(Math.PI/2),housing,x,y,.011);
    for(const d of [-1,0,1])block(x,y+d*.011,0,.049,.0024,.008,metal);
  }
  if(shift==='knurled')knob(0,h*.5+.058,.023,0);
  if(shift==='column'){block(.26,-.112,-.15,.15,.024,.026,housing).rotation.z=.42;return;}
  if(shift==='paddles'||shift==='toggles'){
    for(let i=-3;i<=3;i++)block(.033*i,-h*.5-.04,-.023,.012,.032,.015,i===0?trim:silver).rotation.x=-.3;
  }else if(shift){
    const x=shift==='sport'?.042:0,y=-h*.5-.21;
    block(0,y-.06,-.17,.226,.063,.36,trim);
    block(x,y-.022,-.21,.105,.015,.15,metal);
    piece(new THREE.CylinderGeometry(.011,.027,.124,18),silver,x,y+.036,-.21).rotation.x=.12;
    if(shift==='manual')piece(new THREE.SphereGeometry(.032,22,14),trim,x,y+.108,-.202);
    else block(x,y+.112,-.206,.047,.056,.08,shift==='knurled'?silver:housing);
  }
}

// The 77 has three instrument faces in the source mesh. Reuse the glass,
// bezels and column, and apply moving dial textures to their existing faces.
export function historicDials(interior){
  const instruments=[];
  interior.updateWorldMatrix(true,true);
  const point=new THREE.Vector3();
  for(const [key,label,max,value] of [
    [2,'RPM x 1000',12,s=>(s.rpm||0)/1000],
    [3,'FUEL',1,s=>s.fuel??1],
    [4,'MPH',200,s=>Math.abs(s.v||0)/.44704]
  ]){
    const mesh=interior.getObjectByName('dials_Cylinder010_'+key);
    if(!mesh?.isMesh)continue;
    const bounds=new THREE.Box3().setFromObject(mesh,true),span=bounds.getSize(new THREE.Vector3());
    const pos=mesh.geometry.attributes.position,uv=new Float32Array(pos.count*2);
    for(let i=0;i<pos.count;i++){
      point.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
      uv[2*i]=(bounds.max.x-point.x)/span.x;
      uv[2*i+1]=(point.y-bounds.min.y)/span.y;
    }
    mesh.geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
    const canvas=document.createElement('canvas');canvas.width=canvas.height=192;
    const ctx=canvas.getContext('2d'),map=new THREE.CanvasTexture(canvas);
    map.colorSpace=THREE.SRGBColorSpace;
    mesh.material=new THREE.MeshBasicMaterial({map,toneMapped:false,side:THREE.DoubleSide});
    instruments.push(s=>{
      ctx.setTransform(1,0,0,1,96,96);
      ctx.fillStyle='#111519';ctx.fillRect(-96,-96,192,192);
      ctx.font='bold 16px Arial';ctx.textAlign='center';
      for(let j=0;j<=40;j++){
        const a=2.36+j*.1178,x=Math.cos(a),y=Math.sin(a);
        ctx.strokeStyle=j>=34&&key===2?'#ed462e':'#ebe6cd';
        ctx.lineWidth=j%5?1.5:4;
        const r=j%5?80:73;
        ctx.beginPath();ctx.moveTo(88*x,88*y);ctx.lineTo(r*x,r*y);ctx.stroke();
        ctx.fillStyle='#eee6d4';
        if(j%10===0)ctx.fillText(String(j*max/40),x*57,y*57+5);
      }
      ctx.fillText(label,0,34);
      if(key===4){
        ctx.save();ctx.beginPath();ctx.rect(-42,46,84,19);ctx.clip();
        ctx.font='bold 15px monospace';
        const mi=(s.odometer||0)/1609.344;
        for(let i=0;i<6;i++){
          const n=mi/10**i,num=Math.floor(n),x=35-i*14;
          const shift=Math.max(0,(n-num-1)*10**i+1)*19;
          ctx.fillStyle='#040607';ctx.fillRect(x-6,46,12,19);
          ctx.fillStyle='#eee6d4';ctx.fillText(num%10,x,61-shift);ctx.fillText((num+1)%10,x,80-shift);
        }
        ctx.restore();
      }
      ctx.rotate(2.36+4.712*clamp(value(s)/max,0,1));
      ctx.fillStyle='#fe663d';ctx.fillRect(-16,-2,94,4);
      ctx.fillStyle='#e9dfcc';ctx.beginPath();ctx.arc(0,0,6,0,Math.PI*2);ctx.fill();
      map.needsUpdate=true;
    });
  }
  let last=-1;
  return {update(time,inside,state){
    if(!inside||time>=last&&time-last<.07)return;
    for(const draw of instruments)draw(state);
    last=time;
  }};
}

export function createSeparateDash(parent,wheel,anchor,style,car,{scale=1,details=true}={}){
  const layout=cockpitLayout(car);
  const f={...(families[layout]??families.touring)};
  if(['touring','fleet'].includes(layout))f.accent=style.accent;
  if(car.commercial==='semi'){f.dial='twins';f.shape=[.37,.131];f.face='#211d19';}
  if(car.commercial==='bus'){f.media=[.326,.137];f.face='#14252a';}
  const frame=new THREE.Group();frame.visible=false;parent.add(frame);
  const metal=new THREE.MeshStandardMaterial({color:f.chrome,metalness:.75,roughness:.31});
  const housing=new THREE.MeshPhysicalMaterial({color:style.base,roughness:.59,clearcoat:.22,clearcoatRoughness:.39});
  const gaugePos=new THREE.Vector3(layout==='van'?anchor.x:wheel.x,anchor.y,anchor.z);
  const [gw,gh]=f.shape.map(n=>n*scale);
  const [mw,mh]=f.media.map(n=>n*scale);
  const mediaPos=new THREE.Vector3(wheel.x*.032-.028*scale,anchor.y-(layout==='portrait'?.114:layout==='fighter'?.077:.081)*scale,anchor.z+.010);
  const gauges=makeSurface(gw,gh,gaugePos,metal,housing),media=makeSurface(mw,mh,mediaPos,metal,housing);
  if(layout==='supra')media.panel.position.set(-.008,.883,.076);
  if(layout==='amg')media.panel.position.set(.002,.849,.083);
  if(layout==='modelX'){
    media.panel.position.set(0,wheel.y-.134,wheel.z+.098);
    media.panel.rotation.x=-.21;
  }
  frame.add(gauges.panel,media.panel);
  const mechanical=['heritage','van','touring','fleet','muscle','pony','truck','grand','utility','supra','tach'].includes(layout);
  const period=mechanical;
  let instruments;
  if(mechanical){
    gauges.panel.children.forEach(child=>{if(child!==gauges.panel.children[0])child.visible=false;});
    instruments=analogCluster(gauges.panel,gw,gh,car,layout,metal);
  }
  if(period)media.panel.visible=false;
  const factory=['supra','mulliner','amg','modelX','truck'].includes(layout);
  if(!factory&&!mechanical)addSwitchgear(frame,media.panel,layout,mw,mh,metal,housing,style);
  if(layout==='fleet'){
    // Extend the cluster down to the original dash pad. The sloping back forms a glare hood.
    const cowlShape=new THREE.Shape();
    cowlShape.moveTo(-gw*.66,-gh*1.8);cowlShape.lineTo(-gw*.60,gh*.28);
    cowlShape.quadraticCurveTo(-gw*.58,gh*.67,-gw*.38,gh*.69);
    cowlShape.lineTo(gw*.38,gh*.69);cowlShape.quadraticCurveTo(gw*.58,gh*.67,gw*.60,gh*.28);
    cowlShape.lineTo(gw*.66,-gh*1.8);cowlShape.closePath();
    const hood=new THREE.Mesh(new THREE.ExtrudeGeometry(cowlShape,{depth:.12*scale,bevelEnabled:true,bevelSize:.010,bevelThickness:.008,bevelSegments:4,curveSegments:18}),housing);
    hood.position.z=-.16*scale;gauges.panel.add(hood);
    const consoleMount=new THREE.Mesh(bezel(mw*1.15,mh*2.12,.027,.118,.008),housing);
    consoleMount.position.set(0,-mh*.51,-.131);media.panel.add(consoleMount);
    const keys=new THREE.InstancedMesh(bezel(mw*.112,.018,.003,.007,.001),metal,5);
    const dummy=new THREE.Object3D();
    for(let i=0;i<5;i++){
      dummy.position.set((i-2)*mw*.16,-mh*.65,-.008);dummy.updateMatrix();keys.setMatrixAt(i,dummy.matrix);
      keys.setColorAt(i,new THREE.Color(i===4?0xb34838:0x75818a));
    }
    media.panel.add(keys);
  }
  if(details&&!period&&!factory){
    const fascia=new THREE.Group();
    fascia.position.set(mediaPos.x,mediaPos.y,mediaPos.z+.036);
    fascia.rotation.y=Math.PI;frame.add(fascia);
    trimDetails(fascia,style,mw*1.24,mh,layout==='track'||layout==='fighter');
  }
  const width=f.dial==='ivory'||f.dial==='twins'?gw*.83:gw*.82;
  const ambient=new THREE.MeshStandardMaterial({color:f.chrome,emissive:new THREE.Color(f.accent),emissiveIntensity:.21,roughness:.36});
  const ribbon=new THREE.Mesh(bezel(width,.0017,.0007,.003,.0002),ambient);
  ribbon.position.set(0,-gh*.5-.008,-.002);gauges.panel.add(ribbon);
  if(!mechanical&&['ivory','twins','tach','singular'].includes(f.dial)){
    const twin=['ivory','twins'].includes(f.dial);
    const rim=new THREE.TorusGeometry(gh*.384,.0029*scale,10,64);
    for(const x of twin?[106,406]:[135]){
      const ring=new THREE.Mesh(rim,metal);ring.position.set((x/512-.5)*gw,-gh*.015,.003);gauges.panel.add(ring);
    }
  }
  const area=[];
  media.surface.material.userData.console=true;
  media.surface.material.userData.control=uv=>{
    if(!uv)return 'open';
    const x=uv.x*media.W,y=(1-uv.y)*media.H;
    return area.find(p=>x>=p.x&&x<p.x+p.w&&y>=p.y&&y<p.y+p.h)?.action??'open';
  };
  let last=-Infinity,screenAt=-Infinity,lastPage;
  function update(time,inside,state,options){
    frame.visible=inside;
    if(!inside){last=screenAt=-Infinity;return;}
    ambient.emissiveIntensity=options.lights?.69:.19;
    if(instruments)instruments(state,options.lights,options.units);
    else if(time<last||time-last>=.09){
      last=time;gauges.ctx.setTransform(2,0,0,2,0,0);
      gaugeSkin(gauges,f,car,state,options);gauges.tex.needsUpdate=true;
    }
    const page=options.consolePage??'media';
    if(!period&&(page!==lastPage||time<screenAt||time-screenAt>=.22)){
      screenAt=time;lastPage=page;area.length=0;media.ctx.setTransform(2,0,0,2,0,0);
      mediaSkin(media,f,state,options,page,area);media.tex.needsUpdate=true;
    }
  }
  return {surface:period?null:media.surface,update};
}
