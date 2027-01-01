import {atlasSearch} from './nyc-guide.js';
import {aerialTile,fetchTile,tileURL,sources,mercator,geographic,coverURL} from './world-sources.js';
import {destinations} from './worldStreamer.js';
import {rangeShops} from './range-gear.js';
const shopIcon=new Path2D('M3 4h16v5h-6l-2 6H7l1-6H3Z');
export function openAtlas(data,player,actions){
  const dialog=document.querySelector('#live-atlas'),canvas=dialog.querySelector('canvas'),g=canvas.getContext('2d');
  const get=id=>dialog.querySelector('[data-'+id+']'),layer=get('layer'),note=get('note'),controller=new AbortController(),signal=controller.signal;
  const angle=(player?.yaw??Math.PI)-Math.PI,c=Math.cos(angle),sine=Math.sin(angle);
  const inverse=(x,y)=>[x*c+y*sine,y*c-x*sine];
  get('end').hidden=!actions.active;
  const resident=new Map();let center=data.uv(player?.x??0,player?.z??0),zoom=15,pin=null,drag=null,frame=0,busy=false;
  const listen=(o,e,f)=>o.addEventListener(e,f,{signal});layer.value='imagery';
  const local=data.tileSource,places=local?local.starts.map(([lat,lon,name])=>[name,lat,lon]):destinations;
  layer.hidden=!!local;
  const picker=get('places');picker.replaceChildren(new Option('Choose a location',''),...places.map((p,i)=>new Option(p[0],i)),...data.marinas.map((p,i)=>new Option(p.name+' · Boat garage','dock'+i)));
  let shops=[];
  function refreshShops(){
    picker.querySelectorAll('option[value^="range"]').forEach(o=>o.remove());
    shops=rangeShops(data).map(shop=>({...data.uv(shop.x,shop.z),shop}));
    shops.forEach(({shop},i)=>picker.append(new Option(shop.name,'range'+i)));
    invalidate();
  }
  refreshShops();listen(window,'gt-shops',refreshShops);
  function invalidate(){if(!frame&&!signal.aborted)frame=requestAnimationFrame(draw);}
  function draw(){
    frame=0;const w=canvas.width=canvas.clientWidth,h=canvas.height=canvas.clientHeight;if(!w||!h)return;
    g.fillStyle='#293843';g.fillRect(0,0,w,h);const n=2**zoom,cx=center.u*n,cy=center.v*n,visible=new Set();
    g.translate(w/2,h/2);g.rotate(angle);g.translate(-w/2,-h/2);
    const spanX=w*Math.abs(c)+h*Math.abs(sine),spanY=h*Math.abs(c)+w*Math.abs(sine);
    const base=layer.value,overlays=['transport','hydro','rail'].includes(base)?['imagery',base]:[base];
    if(local){
      const screen=(u,v)=>[w/2+(u-center.u)*n*256,h/2+(v-center.v)*n*256];
      if(local.kind==='demo'){
        g.fillStyle='#4c5d51';const size=n*256/16384;
        const px=Math.floor(center.u*16384),py=Math.floor(center.v*16384),radius=Math.min(24,Math.ceil(Math.max(w,h)/size/2));
        for(let y=py-radius;y<=py+radius;y++)for(let x=px-radius;x<=px+radius;x++){
          if(local.supported(x,y))g.fillRect(...screen(x/16384,y/16384),size-.5,size-.5);
        }
      }
      const graph=data.traffic;
      g.beginPath();g.strokeStyle='#b8b399';g.lineWidth=1.25;
      for(const [i,j] of graph?.edges??[]){
        const [x,z]=graph.points[i],[a,b]=graph.points[j];
        const p=data.uv(x,z),q=data.uv(a,b);g.moveTo(...screen(p.u,p.v));g.lineTo(...screen(q.u,q.v));
      }
      g.stroke();
    }
    if(!local)for(const style of overlays)for(let y=Math.max(0,Math.floor(cy-spanY/512));y<=Math.min(n-1,Math.floor(cy+spanY/512));y++){
      for(let x=Math.floor(cx-spanX/512);x<=Math.floor(cx+spanX/512);x++){
        const xx=((x%n)+n)%n,k=[style,zoom,xx,y].join('/');visible.add(k);
        let t=resident.get(k);if(!t){
          t={controller:new AbortController()};resident.set(k,t);
          const abort=AbortSignal.any([signal,t.controller.signal]);
          const url=style==='cover'?coverURL(zoom,xx,y):tileURL(sources[style],zoom,xx,y);
          const task=style==='imagery'?aerialTile(zoom,xx,y,abort,-6):fetchTile(url,abort,-6,false);
          task.then(blob=>createImageBitmap(blob)).then(img=>{if(abort.aborted){img.close();return;}t.img=img;invalidate();})
            .catch(()=>{if(!abort.aborted)note.textContent='Some map tiles are unavailable. Try another layer or zoom level.';});
        }
        if(t.img)g.drawImage(t.img,Math.round(w/2+(x-cx)*256),Math.round(h/2+(y-cy)*256),256,256);
      }
    }
    for(const [k,t] of resident)if(!visible.has(k)){t.controller.abort();t.img?.close();resident.delete(k);}
    function trace(points,color,width){
      if(!points?.length)return;
      g.save();g.lineJoin='round';g.lineCap='round';g.beginPath();
      for(const p of points){
        const q=data.uv(p.x??p[0],p.z??p[1]);
        g.lineTo(w/2+(q.u-center.u)*n*256,h/2+(q.v-center.v)*n*256);
      }
      g.lineWidth=width+3;g.strokeStyle='#102237';g.stroke();g.strokeStyle=color;g.lineWidth=width;g.stroke();g.restore();
    }
    trace(actions.route,'#57b6ff',4);
    if(player?.driverAssist?.active)trace([player,...player.driverAssist.preview],'#57ffcc',3);
    function mark(p,color,r){if(!p)return;g.beginPath();g.arc(w/2+(p.u-center.u)*n*256,h/2+(p.v-center.v)*n*256,r,0,Math.PI*2);g.fillStyle=color;g.fill();g.strokeStyle='white';g.lineWidth=2;g.stroke();}
    const pos=data.uv(player?.x??0,player?.z??0);
    g.save();g.translate(w/2+(pos.u-center.u)*n*256,h/2+(pos.v-center.v)*n*256);g.rotate(-angle);
    g.beginPath();g.moveTo(0,-13);g.lineTo(9,9);g.lineTo(0,5);g.lineTo(-9,9);g.closePath();
    g.fillStyle='#1282fa';g.fill();g.strokeStyle='#fff';g.lineWidth=2;g.stroke();g.restore();mark(pin,'#d96736',7);
    for(const marker of shops){
      mark(marker,marker.shop===pin?.shop?'#d96736':'#25304a',12);
      g.save();
      g.translate(w/2+(marker.u-center.u)*n*256-10,h/2+(marker.v-center.v)*n*256-9);
      g.fillStyle='#f4dfaa';
      g.fill(shopIcon);
      g.restore();
    }
  }
  function zoomBy(delta){zoom=Math.min(18,Math.max(2,zoom+delta));invalidate();}
  listen(get('out'),'click',()=>zoomBy(-1));listen(get('in'),'click',()=>zoomBy(1));listen(layer,'change',invalidate);
  listen(canvas,'wheel',e=>{e.preventDefault();zoomBy(-Math.sign(e.deltaY));});
  listen(canvas,'pointerdown',e=>{canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,...center};});
  listen(canvas,'pointermove',e=>{if(drag){const s=256*2**zoom,[dx,dy]=inverse(e.clientX-drag.x,e.clientY-drag.y);center={u:drag.u-dx/s,v:Math.min(.999,Math.max(.001,drag.v-dy/s))};invalidate();}});
  function select(p){pin=p;const {lat,lon}=geographic(p.u,p.v);note.textContent=p.shop?.name??(lat.toFixed(5)+'°, '+lon.toFixed(5)+'°');get('go').disabled=get('waypoint').disabled=false;invalidate();}
  listen(canvas,'pointerup',e=>{if(drag&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5){
    const r=canvas.getBoundingClientRect(),s=256*2**zoom;
    const [dx,dy]=inverse(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2);
    const hit={u:center.u+dx/s,v:center.v+dy/s};
    select(shops.find(m=>Math.hypot(m.u-hit.u,m.v-hit.v)*s<14)??hit);
  }drag=null;});listen(canvas,'pointercancel',()=>{drag=null;});
  listen(picker,'change',()=>{
    if(picker.value==='')return;
    if(picker.value.startsWith('range')){
      const marker=shops[Number(picker.value.slice(5))];
      center={u:marker.u,v:marker.v};zoom=16;select(marker);return;
    }
    if(picker.value.startsWith('dock')){const dock=data.marinas[Number(picker.value.slice(4))];center=data.uv(dock.x,dock.z);zoom=15;select({...center,dock});return;}
    const [,a,b]=places[Number(picker.value)];center=mercator(a,b);zoom=15;select(center);
  });
  if(!local&&data.survey)atlasSearch(dialog,data,p=>{
    center=data.uv(p.x,p.z);zoom=17;select({...center,place:p});note.textContent=p.name;
  },signal,player);
  const point=()=>pin.place?{...pin.place,livePoint:true,heading:0}:pin.shop??pin.dock??({...data.local(pin.u,pin.v),heading:0,name:'GPS destination',livePoint:true});
  listen(get('go'),'click',async()=>{if(!pin||busy)return;busy=true;get('go').disabled=true;note.textContent='Loading destination…';
    try{await actions.move(point());dialog.close();}catch{note.textContent='Destination could not load. Try another point.';}finally{busy=false;get('go').disabled=false;}});
  listen(get('end'),'click',()=>{if(!busy){actions.waypoint(null);dialog.close();}});
  listen(get('waypoint'),'click',()=>{if(pin){actions.waypoint(point());dialog.close();}});
  listen(get('close'),'click',()=>dialog.close());listen(dialog,'cancel',e=>{if(busy)e.preventDefault();});
  listen(dialog,'close',()=>{controller.abort();cancelAnimationFrame(frame);for(const t of resident.values())t.img?.close();actions.close();});
  get('go').disabled=get('waypoint').disabled=true;note.textContent='Drag to pan. Click the map to choose a destination.';
  dialog.showModal();invalidate();
}
