import { clamp } from './data.js';
import { boundMapCenter, isOnMap, mapBearing, projectMap, sameRunway, zoomMap } from './navigation.js';
import { routeLength } from './road-navigation.js';
import { metersPerMile } from './economy.js';
import { rangeShops } from './range-gear.js';

import {directory} from './nyc-guide.js';
export function createCityMap() {
  const get=id=>document.getElementById(id);
  const dialog=get('city-map'),view=get('map-viewport'),stage=get('city-map-stage');
  const image=get('city-map-image'),markers=get('city-map-markers'),search=get('map-search');
  const list=get('city-map-spawns'),layer=get('map-layer'),status=get('map-status');
  let data,meta,race,units,waypoint,selected,destinations=[],pins=new Map(),listButtons=new Map();
  let center,zoom=1,scale=1,lastMode,aerial=false,busy=false,drag=null,suppressClick=false;
  let setWaypoint,moveCar,waypointPin,previewRoute,stations=[],garagesOnly=false,preview=null,route=null;
  const routeLine=get('map-route-line');
  const overview=()=>({x:meta.minX+meta.width/2,z:meta.minZ+meta.depth/2});
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
  const fitScale=()=>{
    const c=Math.abs(Math.cos(angle())),s=Math.abs(Math.sin(angle()));
    return Math.min(view.clientWidth/(meta.width*c+meta.depth*s),view.clientHeight/(meta.depth*c+meta.width*s));
  };

  const angle=()=>race?race.yaw-Math.PI:0;
  function delta(x,y){
    const c=Math.cos(angle()),s=Math.sin(angle());
    return {x:(x*c+y*s)/scale,z:(y*c-x*s)/scale};
  }
  function layout() {
    if(!meta||!view.clientWidth||!view.clientHeight)return;
    scale=fitScale()*zoom;
    center=boundMapCenter(meta,center,view.clientWidth,view.clientHeight,scale);
    stage.style.width=meta.width*scale+'px';
    stage.style.height=meta.depth*scale+'px';
    stage.style.left=view.clientWidth*.5+(meta.minX-center.x)*scale+'px';
    stage.style.top=view.clientHeight*.5+(meta.minZ-center.z)*scale+'px';
    stage.style.transformOrigin=(center.x-meta.minX)*scale+'px '+(center.z-meta.minZ)*scale+'px';
    stage.style.rotate=angle()+'rad';
    for(const pin of markers.children)if(!pin.classList.contains('map-runway-line'))pin.style.rotate=-angle()+'rad';
    stage.classList.toggle('map-close-view',zoom>=3);
    stage.classList.toggle('map-detail-view',zoom>=5);
    for(const strip of markers.querySelectorAll('.map-runway-line')){
      strip.style.width=Number(strip.dataset.length)*scale+'px';
    }
    const unit=units==='mph'?1609.344:1000;
    const maxDistance=102/(scale*unit),factor=10**Math.floor(Math.log10(maxDistance));
    const value=([5,2,1].find(step=>step*factor<=maxDistance)??1)*factor;
    get('map-scale-label').textContent=`${Number(value.toPrecision(2))} ${units==='mph'?'mi':'km'}`;
    get('map-scale-line').style.width=value*unit*scale+'px';
    get('map-minus').disabled=zoom<=1;
    get('map-plus').disabled=zoom>=16;
    paintRoute();
  }

  function paintRoute(){
    if(!meta||!view.clientWidth)return;
    const width=Math.max(1,Math.ceil(Math.hypot(view.clientWidth,view.clientHeight))),height=width;
    if(routeLine.width!==width||routeLine.height!==height){routeLine.width=width;routeLine.height=height;}
    const g=routeLine.getContext('2d');g.clearRect(0,0,width,height);
    routeLine.style.width=width+'px';routeLine.style.height=height+'px';
    routeLine.style.left=-(width/2+(meta.minX-center.x)*scale)+'px';
    routeLine.style.top=-(height/2+(meta.minZ-center.z)*scale)+'px';
    const points=preview??route;
    if(!points?.length)return;
    g.beginPath();
    for(const p of points)g.lineTo(width/2+(p.x-center.x)*scale,height/2+(p.z-center.z)*scale);
    g.lineJoin='round';g.strokeStyle='#142943';g.lineWidth=7;g.stroke();g.strokeStyle='#6ed0ff';g.lineWidth=3.5;g.stroke();
  }

  function fit() {
    zoom=1;center=overview();layout();
  }
  function zoomTo(multiplier,x=view.clientWidth*.5,y=view.clientHeight*.5) {
    const next=clamp(zoom*multiplier,1,16);
    if(next===zoom)return;
    const d=delta(x-view.clientWidth*.5,y-view.clientHeight*.5),anchor={x:center.x+d.x,z:center.z+d.z};
    center=zoomMap(center,anchor,scale,fitScale()*next);
    zoom=next;layout();
  }
  function locate(point) {
    if(!point)return;
    if(!isOnMap(meta,point)){fit();return;}
    zoom=Math.max(3,zoom);
    center={x:point.x,z:point.z};
    layout();
  }
  function setLayer(value) {
    aerial=value&&!!data.aerial;
    layer.hidden=!data.aerial;
    layer.setAttribute('aria-pressed',String(aerial));
    get('map-image-error').hidden=true;
    image.src=aerial?data.aerial:data.image;
  }
  image.addEventListener('error',()=>{get('map-image-error').hidden=false;});
  image.addEventListener('load',()=>{get('map-image-error').hidden=true;});

  function place(element,point) {
    const {u,v}=projectMap(meta,point);
    element.style.left=u*100+'%';element.style.top=v*100+'%';
  }
  function updateWaypoint(point) {
    waypoint=point;
    setWaypoint(point);
    waypointPin.hidden=!point;
    if(point)place(waypointPin,point);
    route=point?preview:null;
    paintSelection();
  }
  function paintSelection() {
    for(const item of destinations){
      const active=item.id===selected?.id;
      pins.get(item.id)?.setAttribute('aria-pressed',String(active));
      listButtons.get(item.id)?.setAttribute('aria-pressed',String(active));
    }
    get('map-selection-name').textContent=selected?.name??'Select a destination';
    let detail='';
    if(selected&&race){
      const nm=race.flying||race.boat||selected.marina,unit=nm?1852:units==='mph'?metersPerMile:1000;
      const heading=String(mapBearing(race,selected)).padStart(3,'0');
      detail=preview?`${(routeLength(preview)/unit).toFixed(2)} ${units==='mph'?'mi':'km'} by road`:
        `${(distance(race,selected)/unit).toFixed(2)} ${nm?'NM':units==='mph'?'mi':'km'} direct · ${heading}°`;
    }
    get('map-selection-distance').textContent=detail;
    get('map-waypoint').disabled=!selected||busy;
    get('map-travel').hidden=!!race?.flying;
    get('map-travel').textContent=selected?.marina?'Launch boat here':'Move car here';
    get('map-travel').disabled=!selected||!!selected.waypointOnly||busy;
    get('map-clear').hidden=!waypoint;
    get('map-clear').disabled=busy;
    get('close-map').disabled=busy;
    paintRoute();
  }
  function select(point,centerView) {
    if(busy)return;
    selected=point;
    preview=previewRoute(point);
    if(centerView)locate(point);
    status.textContent='';
    paintSelection();
  }
  function populate() {
    const query=search.value.trim().toLocaleLowerCase();
    list.replaceChildren();listButtons.clear();
    const hits=query&&!garagesOnly?directory(data).search(query,race||{x:0,z:0}):[];
    for(const point of [...hits,...destinations]){
      if(garagesOnly&&!point.garage&&!point.marina)continue;
      if(!point.kind&&!point.name.toLocaleLowerCase().includes(query))continue;
      const button=document.createElement('button');
      button.type='button';button.className='map-result';
      button.textContent=point.name;
      button.onclick=()=>select(point,true);
      list.append(button);listButtons.set(point.id,button);
    }
    if(!listButtons.size){
      const empty=document.createElement('p');empty.textContent='No matching destinations.';list.append(empty);
    }
    paintSelection();
  }
  function drawMarkers() {
    markers.replaceChildren();pins.clear();
    for(const airport of meta.airports??[])for(const runway of airport.runways){
      const [x,z]=runway.a,dx=runway.b[0]-x,dz=runway.b[1]-z;
      const node=document.createElement('i');
      node.className='map-runway-line'+(sameRunway(runway,race?.runway)?' active':'');
      node.dataset.length=Math.hypot(dx,dz);
      node.style.transform=`rotate(${Math.atan2(dz,dx)}rad)`;
      const label=document.createElement('span');
      label.textContent=runway.name;label.style.transform=`rotate(${-Math.atan2(dz,dx)}rad)`;node.append(label);
      place(node,{x,z});markers.append(node);
    }
    for(const point of destinations){
      const airport=point.name.endsWith('Airport');
      const pin=document.createElement('button');
      pin.type='button';pin.className=airport?'map-pin airport-pin':point.marina?'map-pin marina-pin':point.garage?'map-pin garage-pin':'map-pin';
      if(point.garage||point.marina)pin.append(document.createTextNode(point.marina?'⚓':'G'));
      if(point.rangeShop){
        pin.classList.add('range-shop-pin');
        const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
        icon.setAttribute('viewBox','0 0 22 18');
        icon.setAttribute('aria-hidden','true');
        const shape=document.createElementNS(icon.namespaceURI,'path');
        shape.setAttribute('d','M3 4h16v5h-6l-2 6H7l1-6H3Z');
        icon.append(shape);pin.append(icon);
      }
      pin.setAttribute('aria-label',point.name);
      const label=document.createElement('span');
      label.textContent=point.name;label.setAttribute('aria-hidden','true');pin.append(label);
      pin.onclick=()=>select(point,false);
      place(pin,point);markers.append(pin);pins.set(point.id,pin);
    }
    if(!race?.flying)for(const station of stations.filter(s=>s.heading===undefined)){
      const fuel=document.createElement('i');
      fuel.className='fuel-marker';fuel.textContent=station.heading===undefined?'F':'T';fuel.title=station.name;
      place(fuel,station);markers.append(fuel);
    }
    waypointPin=document.createElement('i');
    waypointPin.className='waypoint-marker';
    waypointPin.title='Waypoint';waypointPin.hidden=!waypoint;
    if(waypoint)place(waypointPin,waypoint);
    markers.append(waypointPin);
    if(race&&isOnMap(meta,race)){
      const you=document.createElement('i');
      you.className='you-marker';you.title=race.flying?'Your aircraft':'Your car';
      you.style.rotate=Math.PI-race.yaw+'rad';
      place(you,race);markers.append(you);
    }
  }

  new ResizeObserver(layout).observe(view);
  get('map-fit').onclick=fit;
  get('map-locate').onclick=()=>locate(race);
  get('map-plus').onclick=()=>zoomTo(1.45);
  get('map-minus').onclick=()=>zoomTo(1/1.45);
  get('map-garages').onclick=()=>{
    garagesOnly=!garagesOnly;get('map-garages').setAttribute('aria-pressed',String(garagesOnly));
    search.value='';populate();
  };
  layer.onclick=()=>setLayer(!aerial);
  search.oninput=populate;
  get('map-waypoint').onclick=()=>{
    if(!selected||busy)return;
    updateWaypoint(selected);
    status.textContent='Waypoint set to '+selected.name+'.';
  };
  get('map-clear').onclick=()=>{
    if(busy)return;
    selected=preview=null;updateWaypoint(null);paintRoute();
    status.textContent='Waypoint cleared.';
  };
  get('map-travel').onclick=async()=>{
    if(!selected||busy||race?.flying)return;
    busy=true;paintSelection();
    status.textContent='Loading '+selected.name+'…';
    try{
      if(await moveCar(selected))dialog.close();
    }catch{
      status.textContent='That district could not load. Try again.';
    }finally{busy=false;paintSelection();}
  };
  get('close-map').onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  view.addEventListener('wheel',event=>{
    event.preventDefault();
    const rect=view.getBoundingClientRect();
    const steps=event.deltaMode===1?event.deltaY*16:event.deltaMode===2?event.deltaY*view.clientHeight:event.deltaY;
    zoomTo(Math.exp(clamp(-steps*.0025,-.6,.6)),event.clientX-rect.left,event.clientY-rect.top);
  },{passive:false});
  view.addEventListener('pointerdown',event=>{
    if(event.button!==0||drag)return;
    suppressClick=false;
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
  });
  view.addEventListener('pointermove',event=>{
    if(event.pointerId!==drag?.id||!event.buttons)return;
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
    if(!drag.moved){
      if(Math.hypot(dx,dy)<5)return;
      view.setPointerCapture(event.pointerId);drag.moved=true;view.classList.add('dragging');
    }
    const d=delta(dx,dy);center={x:center.x-d.x,z:center.z-d.z};
    drag.x=event.clientX;drag.y=event.clientY;layout();
  });
  const endDrag=event=>{
    if(event.pointerId!==drag?.id)return;
    suppressClick=drag.moved;drag=null;view.classList.remove('dragging');
  };
  view.addEventListener('pointerup',endDrag);
  view.addEventListener('pointercancel',endDrag);
  view.addEventListener('lostpointercapture',endDrag);
  view.addEventListener('pointerleave',event=>{if(!drag?.moved)endDrag(event);});
  view.addEventListener('click',event=>{
    if(suppressClick&&event.detail){event.preventDefault();event.stopPropagation();}
    suppressClick=false;
  },true);
  view.addEventListener('click',event=>{
    if(!event.detail||event.target.closest('button')||!meta||busy)return;
    const rect=view.getBoundingClientRect();
    const d=delta(event.clientX-rect.left-view.clientWidth*.5,event.clientY-rect.top-view.clientHeight*.5);
    const point={id:'map-point',name:'Map waypoint',waypointOnly:true,
      x:center.x+d.x,z:center.z+d.z};
    if(isOnMap(meta,point))select(point,false);
  });
  view.addEventListener('keydown',event=>{
    if(event.target!==view)return;
    const offsets={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    const offset=offsets[event.key];
    if(offset){
      const d=delta(offset[0]*42,offset[1]*42);center={x:center.x+d.x,z:center.z+d.z};layout();
    }else if(event.key==='+'||event.key==='=')zoomTo(1.45);
    else if(event.key==='-')zoomTo(1/1.45);
    else if(event.key==='0')fit();
    else return;
    event.preventDefault();
  });
  return {
    open(options){
      const changed=data!==options.data;
      ({data,race,units,waypoint,setWaypoint,moveCar,stations,previewRoute}=options);
      meta=data.meta;
      if(changed||!center){center=overview();zoom=1;}
      const mode=!!race?.flying;
      if(changed||lastMode!==mode)setLayer(mode);
      lastMode=mode;
      busy=false;selected=waypoint;search.value='';status.textContent='';
      garagesOnly=false;get('map-garages').hidden=mode;get('map-garages').setAttribute('aria-pressed','false');
      preview=route=waypoint?previewRoute(waypoint):null;
      const garages=mode?[]:stations.filter(s=>s.heading!==undefined).map((s,i)=>({...s,id:`garage-${i}`,garage:true}));
      const shops=mode?[]:rangeShops(data);
      destinations=[...meta.spawns,...(meta.landmarks??[]),...garages,...(mode?[]:options.docks??[]),...shops].sort((a,b)=>
        Number(!!b.marina)-Number(!!a.marina)||Number(b.name.endsWith('Airport'))-Number(a.name.endsWith('Airport'))||a.name.localeCompare(b.name));
      get('map-position').textContent=race&&!isOnMap(meta,race)?'You are beyond the edge of the mapped area.':mode?'Teal shows your departure runway.':'';
      get('map-locate').disabled=!race;
      drawMarkers();populate();dialog.showModal();layout();
    },
    reset(){data=null;center=null;drag=null;view.classList.remove('dragging');},
  };
}
