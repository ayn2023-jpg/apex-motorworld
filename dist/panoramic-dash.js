import * as THREE from './vendor/three.module.js';
import {mergeGeometries} from './vendor/utils/BufferGeometryUtils.js';
import {clamp} from './data.js';

function outline(w,h,r){
  const a=w/2,b=h/2,s=new THREE.Shape();
  s.moveTo(-a+r,-b);s.lineTo(a-r,-b);s.quadraticCurveTo(a,-b,a,-b+r);
  s.lineTo(a,b-r);s.quadraticCurveTo(a,b,a-r,b);s.lineTo(-a+r,b);
  s.quadraticCurveTo(-a,b,-a,b-r);s.lineTo(-a,-b+r);s.quadraticCurveTo(-a,-b,-a+r,-b);
  return s;
}

export function bezel(w,h,r,depth,bevel){
  return new THREE.ExtrudeGeometry(outline(w,h,r),{depth,bevelEnabled:true,bevelSize:bevel,bevelThickness:bevel,bevelSegments:4,curveSegments:14});
}

export function screenShape(w,h,r){
  const geometry=new THREE.ShapeGeometry(outline(w,h,r),20);
  const p=geometry.attributes.position,uv=geometry.attributes.uv;
  for(let i=0;i<p.count;i++)uv.setXY(i,p.getX(i)/w+.5,p.getY(i)/h+.5);
  return geometry;
}

const pages=[['navigation','MAP'],['media','MEDIA'],['vehicle','DRIVE'],['audio','AUDIO']];
const matte=style=>new THREE.MeshPhysicalMaterial({color:style.base,roughness:.71,clearcoat:.22,clearcoatRoughness:.42});
function materialGrain(sport){
  const bitmap=document.createElement('canvas');bitmap.width=bitmap.height=128;
  const cx=bitmap.getContext('2d');
  if(sport){
    for(let y=0;y<16;y++)for(let x=0;x<16;x++){
      const g=cx.createLinearGradient(x*8,y*8,x*8+((x+y)%2?8:0),y*8+((x+y)%2?0:8));
      g.addColorStop(0,'#2a2c30');g.addColorStop(.52,'#a0a1a5');g.addColorStop(1,'#292b2d');
      cx.fillStyle=g;cx.fillRect(x*8,y*8,8,8);
    }
  }else{
    cx.fillStyle='#777';cx.fillRect(0,0,128,128);
    for(let y=0;y<128;y++){cx.strokeStyle=y%3?'#575757':'#a0a0a0';cx.globalAlpha=.35+Math.abs(Math.sin(y*.45))*.34;cx.beginPath();cx.moveTo(0,y);cx.lineTo(128,y);cx.stroke();}
  }
  const t=new THREE.CanvasTexture(bitmap);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(4,1);t.anisotropy=8;return t;
}

export function trimDetails(group,style,w,h,sport){
  const metal=new THREE.MeshStandardMaterial({color:style.premium?0xc4b6a3:0x98a7b1,metalness:.85,roughness:style.premium?.29:.38});
  const grain=materialGrain(sport);
  const decor=new THREE.MeshPhysicalMaterial({color:sport?0x25292e:style.premium?0x765039:0x424a51,
    roughness:sport?.32:.42,metalness:sport?.34:.14,clearcoat:sport?.82:.54,clearcoatRoughness:.26,bumpMap:grain,bumpScale:sport?.002:.003});
  const rubber=new THREE.MeshStandardMaterial({color:0x0c1014,roughness:.88});
  const strip=new THREE.Mesh(bezel(w*.93,.041,.015,.035,.005),decor);
  strip.position.set(0,-h*.5-.029,-.003);group.add(strip);
  const bladeParts=[new THREE.CylinderGeometry(.028,.030,.021,40).rotateX(Math.PI/2)];
  for(let i=0;i<11;i++){
    const a=i/11*Math.PI*2;
    bladeParts.push(new THREE.BoxGeometry(.019,.0027,.007).translate(.017,0,.012).rotateZ(a));
  }
  const grille=mergeGeometries(bladeParts);
  for(const g of bladeParts)g.dispose();
  const surround=new THREE.TorusGeometry(.032,.0041,12,56);
  const boss=new THREE.SphereGeometry(.008,24,12).scale(1,1,.46);
  for(const side of [-1,1]){
    const vent=new THREE.Group();
    vent.position.set(side*w*(sport?.31:.36),-h*.5-.052,.003);
    vent.add(new THREE.Mesh(surround,metal),new THREE.Mesh(grille,rubber),new THREE.Mesh(boss,metal));
    boss.computeBoundingSphere();
    group.add(vent);
  }
  const controls=new THREE.Mesh(bezel(w*.24,.031,.010,.02,.003),rubber);
  controls.position.set(-w*.08,-h*.5-.087,.005);group.add(controls);
  const key=bezel(.015,.010,.003,.004,.001);
  for(let i=0;i<7;i++){const button=new THREE.Mesh(key,metal);button.position.set(-w*.08+(i-3)*.023,-h*.5-.087,.028);group.add(button);}
}

export function createPanoramicDash(parent,anchor,style,car,{width=1.07,formula=false,keepTrim=true}={}){
  const sport=car.profile==='super'||formula;
  const height=width*(formula?470/1024:.25);
  const hardware=new THREE.Group();
  hardware.position.copy(anchor);
  // Local +Z on the display faces the driver, which is -Z on the vehicle.
  hardware.rotation.set(-.075,Math.PI,0,'YXZ');
  hardware.visible=false;parent.add(hardware);
  const lip=formula?.008:.015;
  const shell=new THREE.Mesh(bezel(width+lip*3,height+lip*2.7,.026,.073,.009),matte(style));
  shell.position.z=-.083;hardware.add(shell);
  const seam=new THREE.Mesh(bezel(width+lip,height+lip,.018,.014,.003),
    new THREE.MeshStandardMaterial({color:style.premium?0x827871:0x252b31,metalness:.77,roughness:.32}));
  seam.position.z=-.019;hardware.add(seam);
  if(keepTrim&&!formula)trimDetails(hardware,style,width,height,sport);

  const canvas=document.createElement('canvas');
  canvas.width=formula?1024:2048;canvas.height=formula?470:512;
  const ctx=canvas.getContext('2d',{alpha:false}),map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;map.generateMipmaps=false;
  map.minFilter=THREE.LinearFilter;map.magFilter=THREE.LinearFilter;
  const geometry=screenShape(width,height,.013);
  const surface=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map,toneMapped:false}));
  hardware.add(surface);
  const cover=new THREE.Mesh(geometry,new THREE.MeshPhysicalMaterial({
    color:0x859daf,metalness:.38,roughness:.15,clearcoat:1,clearcoatRoughness:.071,envMapIntensity:.62,
    opacity:.12,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
  }));
  cover.position.z=.0027;hardware.add(cover);
  let hit=[],last=-Infinity,lastPage,wasVisible;
  const W=formula?512:1024,H=256,split=410;
  const color=sport?'#ffb05d':style.accent??'#b6dcfa';
  const ink='#f2f7ff',sub='#afc2d1';
  surface.material.userData.console=true;
  surface.material.userData.control=uv=>{
    if(!uv)return 'open';
    const x=W*uv.x,y=H*(1-uv.y);
    return hit.find(p=>x>=p.x&&x<p.x+p.w&&y>=p.y&&y<p.y+p.h)?.action??'open';
  };
  function text(value,x,y,size,fill=ink,weight=650,max=1024,align='left'){
    ctx.font=weight+' '+size+'px system-ui, sans-serif';ctx.fillStyle=fill;ctx.textAlign=align;
    ctx.fillText(String(value??''),x,y,max);ctx.textAlign='left';
  }
  function fill(x,y,w,h,paint,r=0){
    ctx.fillStyle=paint;
    if(r){ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();}
    else ctx.fillRect(x,y,w,h);
  }
  function button(action,label,x,y,w,h,active=false){
    hit.push({action,x,y,w,h});
    fill(x,y,w,h,active?color:'#243544',8);
    text(label,x+w/2,y+h*.68,20,active?'#111a21':ink,730,w-8,'center');
  }
  function instruments(state,options){
    const wide=formula?512:split;
    const speed=Math.round(Math.hypot(state.v,state.lateral??0)*(options.units==='mph'?2.236936:3.6));
    const rpm=clamp(state.rpm/car.redline,0,1);
    const gear=state.parked?'P':state.gear<0?'R':state.gear;
    const bar=wide-42,cells=sport?16:24;
    for(let i=0;i<cells;i++){
      const lit=i/cells<rpm,tint=i/cells>.80?'#ff554c':i/cells>.60&&sport?'#ffd066':color;
      fill(21+i*bar/cells,31,bar/cells-3,9,lit?tint:'#293644',3);
    }
    text(car.profile==='electric'?'POWER':Math.round(state.rpm)+' RPM',22,65,21,color);
    text(formula?'RACE':sport?'SPORT':car.commercial?'ROAD':style.premium?'COMFORT':'TOUR',wide-23,65,21,sub,650,130,'right');
    text(speed,22,158,105,ink,780,wide*.62);
    text(options.units==='mph'?'MPH':'KM/H',27,191,23,sub);
    const imperial=options.units==='mph';
    text(((state.odometer||0)/(imperial?1609.344:1000)).toFixed(1)+(imperial?' mi':' km'),wide*.5,190,18,sub,620,wide*.46,'center');
    text(gear,wide-26,154,79,ink,760,96,'right');
    text('GEAR',wide-28,185,21,sub,650,80,'right');
    if(state.signalOn&&(state.signal<0||state.signal===2))text('◀',24,23,22,'#64eda8');
    if(state.signalOn&&(state.signal===1||state.signal===2))text('▶',wide-21,23,22,'#64eda8',750,35,'right');
    const suspension=state.systems&&Math.max(state.systems.frontLeft,state.systems.frontRight,state.systems.rearLeft,state.systems.rearRight)>.21;
    const warnings=[
      state.absActive?'ABS':'',state.fuel<.13?'LOW FUEL':'',state.systems?.powertrain>.30?'ENGINE':suspension?'SUSPENSION':'',
      state.driverAssist?.aeb==='Braking'?'BRAKE':state.driverAssist?.left||state.driverAssist?.right?'BLIND SPOT':'',
      state.snow>.12?'WINTER':'',state.headlights?'LIGHTS':'',
    ].filter(Boolean);
    text(warnings.join('  ·  ')||((state.fuelAmount??0).toFixed(1)+' '+(state.fuelUnit??'gal')),26,229,21,warnings.length?'#ffc588':sub,680,wide-49);
  }
  function infotainment(state,options,page){
    const X=split+22,x2=W-18,available=x2-X;
    const nav=options.navigation,music=options.nowPlaying;
    if(page==='navigation'){
      const image=options.minimap;
      fill(W-278,16,255,174,'#182531',12);
      if(image){
        const iw=image.width,ih=image.height;
        if(iw&&ih){
          const f=Math.min(243/iw,162/ih),w=iw*f,h=ih*f;
          ctx.drawImage(image,W-150.5-w/2,103-h/2,w,h);
        }
      }
      text('NAVIGATION',X,40,25,color);text(nav?.maneuver??'Choose a destination',X,83,28,ink,750,270);
      if(nav){
        const miles=options.units==='mph';
        text((nav.meters/(miles?1609.344:1000)).toFixed(1)+(miles?' mi · ':' km · ')+nav.label,X,115,23,sub,620,264);
      }
      if(options.canOpenMap)button('map','Open map',X,139,179,43);
    }else if(page==='vehicle'){
      const g=Math.hypot(state.load??0,state.v*(state.rotation??0))/9.81;
      const load=Math.round(clamp(state.throttle??0,0,1)*100);
      const size=(available-18)/3;
      const metrics=[
        ['ACCELERATION',g.toFixed(2)+' g'],
        [sport?'THROTTLE':'FUEL',(sport?load+'%':(state.fuelAmount??0).toFixed(1)+' '+(state.fuelUnit??'gal'))],
        options.trial?['LAP',options.lap]:['DRIVER ASSIST',state.driverAssist?.cruise??'Off'],
      ];
      text(sport?'PERFORMANCE':'VEHICLE STATUS',X,42,27,color);
      metrics.forEach(([label,value],i)=>{
        const x=X+i*(size+9);
        fill(x,62,size,94,'#172735',10);text(label,x+10,89,17,sub,670,size-19);text(value,x+10,133,35,ink,760,size-20);
      });
      text('Emergency braking '+(state.driverAssist?.aeb??'Off')+'   •   Lane '+(state.driverAssist?.lane??'Off'),X,185,20,sub,630,available);
    }else if(page==='audio'){
      text('AUDIO MIXER',X,46,27,color);text(music?.title??'My Music',X,102,38,ink,760,available);
      button('open','Open audio settings',X,138,244,44);
    }else{
      fill(X,17,145,145,'#1b2b36',8);
      const image=music?.art;
      if(image?.naturalWidth&&image.naturalHeight){
        const s=Math.min(145/image.naturalWidth,145/image.naturalHeight),w=image.naturalWidth*s,h=image.naturalHeight*s;
        ctx.drawImage(image,X+(145-w)/2,17+(145-h)/2,w,h);
      }else text('♪',X+73,117,69,color,650,130,'center');
      const start=X+162,w=x2-start;
      text(music?.paused?'PAUSED':'MY MUSIC',start,41,22,color);
      text(music?.title??'No tracks loaded',start,80,34,ink,760,w);
      text(music?.artist??(options.hasMusic?'Choose a track':'Add your own music'),start,112,22,sub,600,w);
      [['prev','Prev'],['play',music?.paused===false?'Pause':'Play'],['next','Next'],['shuffle','Mix'],['open','List']]
        .forEach(([id,label],i)=>button(id,label,start+i*(w/5),132,w/5-5,42));
    }
    const entry=available/pages.length;
    pages.forEach(([id,label],i)=>button(id,label,X+i*entry,203,entry-8,41,id===page));
  }
  function update(time,inside,state,options){
    hardware.visible=inside;
    if(!inside){wasVisible=false;return;}
    const page=options.consolePage??'media';
    if(wasVisible&&page===lastPage&&time>=last&&time-last<.11)return;
    wasVisible=true;last=time;lastPage=page;hit=[];
    ctx.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);
    const black=ctx.createLinearGradient(0,0,0,H);
    black.addColorStop(0,sport?'#15121a':'#10202b');black.addColorStop(1,'#080e16');fill(0,0,W,H,black);
    instruments(state,options);
    if(!formula){
      fill(split-1,17,1,223,'#526978');
      infotainment(state,options,page);
    }
    map.needsUpdate=true;
  }
  return {surface,update};
}
