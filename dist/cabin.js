import * as THREE from './vendor/three.module.js';
import {metersPerMile} from './economy.js';

const palettes=[['#211d20','#6c4e43','#e4b284'],['#20262c','#525e66','#93d8ef'],['#29282b','#76633f','#eed5a2'],['#272021','#673a34','#efa587'],['#202728','#47615a','#afdac9']];
export function cabinStyle(car){
  const seed=[...car.id].reduce((n,c)=>n+c.charCodeAt(0),0);
  const [base,leather,accent]=palettes[seed%palettes.length];
  const face=car.profile==='electric'?'digital':car.profile==='super'?'sport':seed%2?'classic':'touring';
  return {base,leather,accent,face};
}

export function finishCabin(interior,style){
  const grain=document.createElement('canvas');grain.width=grain.height=128;
  const ctx=grain.getContext('2d');ctx.fillStyle='#828282';ctx.fillRect(0,0,128,128);
  let rng=28211;
  for(let i=0;i<4800;i++){
    rng=(Math.imul(rng,1664525)+1013904223)>>>0;
    const x=rng&127,y=(rng>>>8)&127;
    ctx.fillStyle=`rgba(${rng&1?'0,0,0':'255,255,255'},${.12+((rng>>>16)&255)/1200})`;
    ctx.fillRect(x,y,1+(rng%2),1);
  }
  const texture=new THREE.CanvasTexture(grain);texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(6,6);
  const seen=new Set();let used=false;
  interior.traverse(mesh=>{
    if(!mesh.isMesh)return;
    for(const mat of [].concat(mesh.material)){
      if(!mat?.color||seen.has(mat))continue;
      seen.add(mat);
      if(/^(seat|skin|headliner|door.?card|leather|trim.?leather)/i.test(mat.name)){
        mat.color.set(style.leather);mat.roughness=.49;mat.metalness=.02;
        if(!mat.bumpMap){mat.bumpMap=texture;mat.bumpScale=.006;mat.needsUpdate=true;used=true;}
      }else if(/^(plastic|trim|dash|console|steering|piano|carpet|stitch|speaker)/i.test(mat.name)){
        mat.color.set(/stitch/i.test(mat.name)?style.accent:style.base);
        mat.roughness=/piano/i.test(mat.name)?.24:.63;
        if(/dash|door|trim/i.test(mat.name)&&!mat.bumpMap){mat.bumpMap=texture;mat.bumpScale=.0021;mat.needsUpdate=true;used=true;}
      }
    }
  });
  if(!used)texture.dispose();
}

export function buildConsole(style,wheel,interior){
  const group=new THREE.Group();group.rotation.x=-.18;
  group.position.set(wheel.x*.13,wheel.y+.045,wheel.z+.14);
  const surround=new THREE.MeshStandardMaterial({color:style.base,roughness:.43,metalness:.19});
  const metal=new THREE.MeshStandardMaterial({color:0x8e9499,roughness:.33,metalness:.78});
  const black=new THREE.MeshStandardMaterial({color:0x0d1218,roughness:.53});
  const light=new THREE.MeshBasicMaterial({color:style.accent,toneMapped:false});
  function piece(w,h,d,x,y,z,mat){
    const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);m.position.set(x,y,z);group.add(m);return m;
  }
  piece(.338,.164,.059,0,0,0,surround);
  piece(.320,.106,.006,0,.012,-.032,metal);
  piece(.307,.101,.006,0,.012,-.035,black);
  piece(.318,.0016,.006,0,-.077,-.035,light);
  for(const side of [-1,1]){
    const knob=new THREE.Mesh(new THREE.CylinderGeometry(.019,.019,.015,24).rotateX(Math.PI/2),metal);
    knob.position.set(side*.119,-.052,-.037);group.add(knob);
    for(let i=0;i<3;i++)piece(.073,.0025,.007,side*.065,-.037-i*.008,-.034,black);
  }
  const bitmap=document.createElement('canvas');bitmap.width=2048;bitmap.height=704;
  const ctx=bitmap.getContext('2d'),map=new THREE.CanvasTexture(bitmap);map.colorSpace=THREE.SRGBColorSpace;
  ctx.scale(4,4);map.anisotropy=8;
  const screen=new THREE.Mesh(new THREE.PlaneGeometry(.301,.1003),new THREE.MeshBasicMaterial({map,toneMapped:false}));
  screen.rotation.y=Math.PI;screen.position.set(0,.012,-.040);screen.material.userData.console=true;group.add(screen);interior.add(group);
  let last=-Infinity,lastPage;
  const clock=seconds=>`${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
  function line(text,x,y,maxWidth){
    const letters=Array.from(text??'');
    if(ctx.measureText(letters.join('')).width<=maxWidth){ctx.fillText(letters.join(''),x,y);return;}
    while(letters.length&&ctx.measureText(letters.join('')+'…').width>maxWidth)letters.pop();
    ctx.fillText(letters.join('')+'…',x,y);
  }
  function update(time,visible,position,nav,mph,music,hasMusic,page='media',minimap=null){
    group.visible=visible;
    if(!visible||page===lastPage&&time-last<.26&&time>=last)return;
    last=time;lastPage=page;
    ctx.fillStyle='#10171e';ctx.fillRect(0,0,512,176);
    if(page==='vehicle'||page==='audio'){
      ctx.fillStyle=style.accent;ctx.font='600 21px sans-serif';ctx.fillText(page==='vehicle'?'VEHICLE':'AUDIO',20,30);
      ctx.fillStyle='#283847';ctx.fillRect(20,44,470,2);
      ctx.fillStyle='#e5f3fa';ctx.font='600 31px sans-serif';
      if(page==='vehicle'){
        const condition=position.driverAssist;
        const speed=Math.round(Math.abs(position.v)*(mph?2.236936:3.6));
        ctx.fillText(speed+' '+(mph?'mph':'km/h'),20,85);
        ctx.fillText((position.fuelAmount??0).toFixed(1)+' '+(position.fuelUnit??'gal'),296,85,196);
        ctx.fillStyle='#9fb4c2';ctx.font='600 19px sans-serif';
        ctx.fillText('ACC '+(condition?.cruise??'Off')+'   •   AEB '+(condition?.aeb??'Off'),20,126,465);
        ctx.fillText('Lane keep '+(condition?.lane??'Off'),20,151,465);
      }else{
        line(music?.title??(hasMusic?'My Music':'No tracks loaded'),20,85,465);
        ctx.fillStyle='#9fb4c2';ctx.font='21px sans-serif';ctx.fillText('Y  •  Open equal-level audio controls',20,134,465);
      }
      map.needsUpdate=true;return;
    }
    if(music&&page==='media'){
      const {art,title,artist,album,index,total,elapsed,duration,paused,error}=music;
      const gradient=ctx.createLinearGradient(154,0,512,176);
      gradient.addColorStop(0,'#253348');gradient.addColorStop(1,'#121922');
      ctx.fillStyle=gradient;ctx.fillRect(0,0,512,176);
      ctx.fillStyle='#0d131d';ctx.fillRect(10,10,156,156);
      if(art){
        const pixelAspect=(screen.material.userData.aspect??(.301/.1003))/(512/176);
        const scale=Math.min(156*pixelAspect/art.naturalWidth,156/art.naturalHeight);
        const w=art.naturalWidth*scale/pixelAspect,h=art.naturalHeight*scale;
        ctx.drawImage(art,88-w/2,88-h/2,w,h);
      }else{
        ctx.fillStyle=style.accent;ctx.font='68px sans-serif';ctx.fillText('♫',52,111);
      }
      ctx.fillStyle=style.accent;ctx.font='600 17px sans-serif';
      ctx.fillText(`${paused?'PAUSED':'MY MUSIC'} · ${index} / ${total}`,183,28);
      ctx.fillStyle='#f5f7fb';ctx.font='700 32px sans-serif';line(title,183,68,316);
      ctx.fillStyle='#cad9e6';ctx.font='600 22px sans-serif';line(artist||'Local library',183,97,315);
      ctx.fillStyle='#a7b7c9';ctx.font='16px sans-serif';line(error||album,183,120,315);
      ctx.fillStyle='#506074';ctx.fillRect(183,132,315,4);
      ctx.fillStyle=style.accent;ctx.fillRect(183,132,315*Math.min(1,duration>0?elapsed/duration:0),4);
      ctx.fillStyle='#dee9f2';ctx.fillText(clock(elapsed)+' / '+clock(duration),183,158);
      ctx.fillText('O Play/Pause  ·  , / . Tracks',306,158,192);
      map.needsUpdate=true;
      return;
    }
    ctx.fillStyle=style.accent;ctx.fillRect(20,127,472,2);ctx.font='600 23px sans-serif';ctx.fillText(page==='navigation'?'NAVIGATION':'MEDIA',20,34);
    const media=page==='navigation'?'Choose a destination':hasMusic?"My Music":"No tracks loaded";
    if(page==='navigation'&&(nav||minimap)){
      const unit=mph?'mi':'km',divisor=mph?metersPerMile:1000;
      ctx.fillStyle='#f1f5f8';ctx.font='600 32px sans-serif';ctx.fillText(nav?.maneuver??'Choose a destination',20,77,290);
      ctx.font='500 22px sans-serif';ctx.fillStyle='#b8d0df';if(nav)line((nav.meters/divisor).toFixed(2)+' '+unit+' · '+nav.label,20,112,295);
      ctx.save();ctx.beginPath();ctx.rect(317,12,179,112);ctx.clip();
      ctx.fillStyle='#1c2b39';ctx.fillRect(317,12,179,112);
      if(minimap){ctx.drawImage(minimap,330,12,154,112);}
      else if(nav?.points){
        ctx.beginPath();for(const p of nav.points)ctx.lineTo(405+(p.x-position.x)*.53,69+(p.z-position.z)*.53);
        ctx.lineWidth=7;ctx.lineJoin='round';ctx.strokeStyle='#62cfff';ctx.stroke();
      }
      if(!minimap){ctx.translate(405,69);ctx.rotate(Math.PI-position.yaw);ctx.fillStyle='#f2f4ff';ctx.beginPath();
        ctx.moveTo(0,-9);ctx.lineTo(-6,6);ctx.lineTo(6,6);ctx.fill();}
      ctx.restore();
    }else{
      ctx.fillStyle='#f1f5f8';ctx.font='600 42px sans-serif';ctx.fillText(media,20,100,466);
    }
    ctx.font="24px sans-serif";ctx.fillStyle="#bac2c8";ctx.fillText(page==='navigation'?'M  •  Set destination':hasMusic?'Y  •  Browse tracks':'Use Add music to import tracks',20,158);
    map.needsUpdate=true;
  }
  return {update,surface:screen,screenMaterial:screen.material,useEmbedded(){
    interior.remove(group);
    group.traverse(item=>{
      item.geometry?.dispose();
      if(item.material&&item.material!==screen.material)item.material.dispose();
    });
  }};
}
