import * as THREE from './vendor/three.module.js';
import {metersPerMile} from './economy.js';

const proportions={wide:[.412,.129,-.13],portrait:[.280,.230,-.31],stack:[.347,.167,-.24],compact:[.313,.123,-.16]};
const tabs=[['media','MEDIA'],['navigation','MAP'],['vehicle','VEHICLE'],['audio','AUDIO']];

export function buildConsole(style,wheel,interior){
  const [width,height,tilt]=proportions[style.consoleShape]??proportions.wide;
  const group=new THREE.Group();group.rotation.x=tilt;
  const portrait=style.consoleShape==='portrait';
  group.position.set(wheel.x*.13,wheel.y+(portrait?.045:.036),wheel.z+(portrait?.125:.165));
  const surround=new THREE.MeshStandardMaterial({color:style.base,roughness:.49,metalness:.16});
  const metal=new THREE.MeshStandardMaterial({color:style.premium?0xc8ad86:0x88949d,roughness:.36,metalness:.72});
  const light=new THREE.MeshBasicMaterial({color:style.accent,toneMapped:false});
  function piece(w,h,d,x,y,z,material){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.position.set(x,y,z);group.add(mesh);return mesh;
  }
  piece(width+.023,height+.029,.056,0,0,0,surround);
  piece(width+.008,height+.009,.004,0,0,-.027,metal);
  piece(width,.002,.004,0,-height*.5-.008,-.030,light);
  if(style.consoleShape==='compact'||style.consoleShape==='stack'){
    for(const side of [-1,1]){
      const knob=new THREE.Mesh(new THREE.CylinderGeometry(.013,.013,.013,20).rotateX(Math.PI/2),metal);
      knob.position.set(side*(width*.50+.026),-height*.32,-.030);group.add(knob);
    }
  }
  const bitmap=document.createElement('canvas'),ctx=bitmap.getContext('2d');
  const map=new THREE.CanvasTexture(bitmap);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=8;
  const screen=new THREE.Mesh(new THREE.PlaneGeometry(width,height),new THREE.MeshBasicMaterial({map,toneMapped:false}));
  screen.rotation.y=Math.PI;screen.position.z=-.031;
  screen.material.userData.console=true;group.add(screen);interior.add(group);
  let last=-Infinity,lastPage,aspect=0,h=0;
  let hitAreas=[];
  const w=640;
  const timer=seconds=>Math.floor((seconds||0)/60)+':'+String(Math.floor((seconds||0)%60)).padStart(2,'0');
  const font=(size,weight=600)=>{ctx.font=weight+' '+size+'px system-ui, sans-serif';};
  function label(text,x,y,max){ctx.fillText(String(text??''),x,y,max);}
  function action(id,text,x,y,wide,tall,active=false){
    hitAreas.push({id,x,y,wide,tall});
    ctx.fillStyle=active?style.accent:'#24323d';ctx.fillRect(x,y,wide,tall);
    ctx.fillStyle=active?'#101216':'#e8f3fa';
    font(Math.min(23,tall*.58));ctx.textAlign='center';label(text,x+wide*.5,y+tall*.69,wide-6);ctx.textAlign='left';
  }
  screen.material.userData.control=uv=>{
    if(!uv)return 'open';
    const x=uv.x*w,y=(1-uv.y)*h;
    return hitAreas.find(a=>x>=a.x&&y>=a.y&&x<a.x+a.wide&&y<a.y+a.tall)?.id??'open';
  };
  function update(time,visible,position,nav,mph,music,hasMusic,page='media',minimap=null){
    group.visible=visible;
    if(!visible||page===lastPage&&time-last<.21&&time>=last)return;
    last=time;lastPage=page;
    const next=screen.material.userData.aspect??width/height;
    if(next!==aspect){
      aspect=next;h=THREE.MathUtils.clamp(Math.round(w/aspect),166,570);
      bitmap.width=1920;bitmap.height=h*3;ctx.setTransform(3,0,0,3,0,0);
    }
    hitAreas=[];
    const compact=h<225,bar=Math.round(THREE.MathUtils.clamp(h*.17,29,56)),content=h-bar;
    const bg=ctx.createLinearGradient(0,0,w,h);
    bg.addColorStop(0,style.premium?'#2a2233':'#18313b');bg.addColorStop(1,'#0a1118');
    ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
    if(page==='media'){
      const buttons=compact?30:42,gap=10;
      const artSize=Math.min(content-20,w*.34),x=artSize+24,body=w-x-14;
      ctx.fillStyle='#0d1720';ctx.fillRect(10,10,artSize,artSize);
      const art=music?.art;
      if(art?.naturalWidth&&art.naturalHeight){
        const scale=Math.min(artSize/art.naturalWidth,artSize/art.naturalHeight);
        const aw=art.naturalWidth*scale,ah=art.naturalHeight*scale;
        ctx.drawImage(art,10+(artSize-aw)*.5,10+(artSize-ah)*.5,aw,ah);
      }else{
        ctx.fillStyle=style.accent;font(Math.min(72,artSize*.60));ctx.textAlign='center';
        label('♫',10+artSize*.5,10+artSize*.69,artSize);ctx.textAlign='left';
      }
      ctx.fillStyle=style.accent;font(compact?15:20);label(music?.paused?'PAUSED':'MY MUSIC',x,24,body);
      ctx.fillStyle='#f3f7fb';font(compact?25:39,750);label(music?.title??(hasMusic?'Choose a track':'No tracks loaded'),x,compact?50:65,body);
      if(!compact){ctx.fillStyle='#bacbd8';font(22);label(music?.artist||music?.album||'',x,96,body);}
      const y=Math.max(compact?58:108,content-buttons-gap);
      const bw=(body-4*gap)/5;
      [['prev','‹'],['play',music?.paused===false?'Ⅱ':'▶'],['next','›'],['shuffle','Mix'],['open','List']].forEach(([id,name],i)=>action(id,name,x+i*(bw+gap),y,bw,buttons));
      const progress=music?.duration?THREE.MathUtils.clamp(music.elapsed/music.duration,0,1):0;
      if(content>175){
        ctx.fillStyle='#526677';ctx.fillRect(x,y-21,body,3);
        ctx.fillStyle=style.accent;ctx.fillRect(x,y-21,body*progress,3);
        font(16);label(timer(music?.elapsed)+' / '+timer(music?.duration),x,y-28,body);
      }
    }else if(page==='navigation'){
      const mapW=w*.51,mapH=content-16,mapX=w-mapW-9;
      ctx.fillStyle='#182934';ctx.fillRect(mapX,8,mapW,mapH);
      if(minimap){
        const scale=Math.min(mapW/minimap.width,mapH/minimap.height);
        const width=minimap.width*scale,height=minimap.height*scale;
        ctx.drawImage(minimap,mapX+(mapW-width)*.5,8+(mapH-height)*.5,width,height);
      }
      ctx.fillStyle=style.accent;font(compact?16:22);label('ROUTE GUIDANCE',13,29,mapX-25);
      ctx.fillStyle='#eaf2f7';font(compact?22:31,750);label(nav?.maneuver??'Choose a destination',13,61,mapX-25);
      if(nav){
        font(compact?15:21);
        label((nav.meters/(mph?metersPerMile:1000)).toFixed(2)+' '+(mph?'mi':'km')+' · '+nav.label,13,86,mapX-25);
      }
      action('map','Open city map',13,content-34,mapX-25,27);
    }else{
      const telemetry=position.driverAssist,knots=style.knots;
      const speed=Math.round(Math.abs(knots?(position.indicated??position.v):position.v)*(knots?3600/1852:mph?2.236936:3.6));
      ctx.fillStyle=style.accent;font(compact?18:24);label(page==='audio'?'AUDIO MIXER':'VEHICLE STATUS',16,30,w-32);
      ctx.fillStyle='#f4f7fa';font(compact?25:39,750);
      label(page==='audio'?(music?.title??'My Music'):speed+' '+(knots?'kt':mph?'mph':'km/h'),16,65,w-32);
      ctx.fillStyle='#acc2cf';font(compact?16:21);
      if(page==='vehicle'){
        label('ACC '+(telemetry?.cruise??'Off')+'    AEB '+(telemetry?.aeb??'Off')+'    Lane '+(telemetry?.lane??'Off'),16,91,w-32);
        if(content>155&&position.fuelAmount!=null)label(position.fuelAmount.toFixed(1)+' '+position.fuelUnit,16,119,w-32);
      }
      action('open',page==='audio'?'Open mixer':'Driver controls',w-207,content-35,197,28);
    }
    const key=(w-20)/tabs.length;
    tabs.forEach(([id,title],i)=>action(id,title,7+i*(key+2),content+3,key,bar-7,id===page));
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
