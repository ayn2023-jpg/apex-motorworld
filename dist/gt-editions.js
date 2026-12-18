import {gtCities,gtPack,gtFull} from './gt-source.js';
import {mercator} from './world-sources.js';

const read=key=>{try{return localStorage.getItem('gt11-'+key);}catch{return null;}};
const save=(key,value)=>{try{localStorage.setItem('gt11-'+key,value);}catch{}};
const device=read('device')||Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
save('device',device);

export function setupGT({get,launch,session,onGraphics}){
  let endpoint,status,pro=false,active=null,socket,timer,peers=[],observer,poseState,configId=0;
  const server=get('gt-server'),menuStatus=get('gt-status'),buy=get('gt-buy');
  const checkoutURL=new URL(location.href),payment=checkoutURL.searchParams.get('session_id');
  const incomingRoom=checkoutURL.searchParams.get('room');
  if(checkoutURL.searchParams.has('dev')){
    checkoutURL.searchParams.delete('dev');
    history.replaceState(null,'',checkoutURL);
  }
  server.value=read('server')||document.querySelector('meta[name="gt-api"]')?.content||'';
  get('gt-join').checked=!!incomingRoom||read('join')==='yes';
  get('gt-room').value=/^[A-Za-z0-9-]{1,32}$/.test(incomingRoom??'')?incomingRoom:'';
  const report=value=>{menuStatus.textContent=value;get('gt-launch-status').textContent=value;};
  const tokenKey=()=>endpoint?'token:'+endpoint.origin:'token';
  function baseURL(){
    const url=new URL(server.value.trim()||location.origin);
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw Error('Enter a game server URL.');
    return url;
  }
  async function api(path,options={},auth){
    if(!endpoint)throw Error('Connect a GT1:1 server first.');
    const target=new URL(path,endpoint);
    const response=await fetch(target,{...options,credentials:target.origin===location.origin?'same-origin':'omit',
      signal:AbortSignal.timeout(9500),headers:{
        ...(options.body?{'Content-Type':'application/json'}:{}),...(auth?{'X-GT-Device':device}:{}),
        ...options.headers}});
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data)throw Error(typeof data?.detail==='string'?data.detail:'GT1:1 server unavailable.');
    return data;
  }
  function premium(value){
    pro=value;
    buy.disabled=!status?.checkout||pro;
    buy.textContent=pro?'GT1:1 Pro active':'Pay $5.00 with Stripe';
    get('frameLimit').querySelector('[value="1000"]').disabled=!pro;
    if(active)onGraphics(graphics);
  }
  async function connect(){
    const id=++configId;
    endpoint=baseURL();
    status=null;premium(false);
    try{
      const result=await api('/api/status');
      if(id!==configId)return false;
      status=result;
      const token=read(tokenKey());
      if(token)try{await api('/api/entitlement',{headers:{Authorization:'Bearer '+token}},true);}catch{premium(false);return true;}
      if(id!==configId)return false;
      premium(!!token);save('server',server.value.trim());
      return true;
    }catch{if(id===configId){status=null;premium(false);}return false;}
  }
  const startup=connect().then(async connected=>{
    if(!payment)return;
    if(!connected){report('Connect the checkout server to verify your payment.');return;}
    await confirmPayment();
  }).catch(error=>report(error.message));
  async function confirmPayment(){
    if(!payment)return;
    try{
      const data=await api('/api/verify-payment?session_id='+encodeURIComponent(payment),{},true);
      save(tokenKey(),data.token);premium(true);
      checkoutURL.searchParams.delete('session_id');history.replaceState(null,'',checkoutURL);
      report('GT1:1 Pro is active on this device.');
    }catch(error){report(error.message);}
  }
  get('gt-server-check').onclick=async()=>{
    report('Checking server…');
    try{
      const connected=await connect();
      report(connected?'Server connected.':'Server unavailable. Browser demos can still run.');
      if(connected&&payment)await confirmPayment();
    }catch(error){report(error.message);}
  };
  buy.onclick=async()=>{
    buy.disabled=true;
    try{
      const {url}=await api('/api/create-checkout-session',{method:'POST'},true);
      const checkout=new URL(url);
      if(checkout.protocol!=='https:'||checkout.hostname!=='checkout.stripe.com')throw Error('Invalid Stripe Checkout address.');
      location.assign(checkout);
    }catch(error){report(error.message);buy.disabled=!status?.checkout||pro;}
  };
  function developerDialog(){
    if(get('gt-dev'))return;
    const dialog=document.createElement('dialog'),form=document.createElement('form'),field=document.createElement('input');
    const title=document.createElement('h2'),note=document.createElement('p'),submit=document.createElement('button');
    title.textContent='Developer unlock';dialog.id='gt-dev';field.type='password';field.inputMode='numeric';
    field.placeholder='Developer code';field.setAttribute('aria-label','Developer code');field.maxLength=10;
    submit.textContent='Verify';form.append(title,field,submit,note);dialog.append(form);document.body.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();submit.disabled=true;
      try{
        const data=await api('/api/verify-dev-code',{method:'POST',body:JSON.stringify({code:field.value})},true);
        save(tokenKey(),data.token);premium(true);report('GT1:1 Pro is active on this device.');dialog.close();
      }catch(error){note.textContent=error.message;}
      finally{field.value='';submit.disabled=false;}
    };
    dialog.showModal();
  }
  window.addEventListener('keydown',e=>{
    if(e.ctrlKey&&e.shiftKey&&e.code==='KeyD'&&!e.repeat&&!document.querySelector('dialog[open]')){
      e.preventDefault();developerDialog();
    }
  });
  function setPeers(next){
    peers=next;observer?.(peers);
  }
  function disconnect(){
    clearInterval(timer);socket?.close();socket=null;poseState=null;setPeers([]);
  }
  function join(){
    disconnect();
    if(!active||!status?.multiplayer||!get('gt-join').checked)return;
    const room=get('gt-room').value.trim()||active.region;
    if(!/^[A-Za-z0-9-]{1,32}$/.test(room)){report('Use letters, numbers or hyphens in the room code.');return;}
    save('join','yes');
    const url=new URL('/ws/multiplayer/'+room,endpoint);
    url.protocol=url.protocol==='https:'?'wss:':'ws:';
    const connection=new WebSocket(url);
    socket=connection;
    connection.onopen=()=>{
      if(connection!==socket)return;
      get('gt-room-live').textContent='Room '+room;
      timer=setInterval(()=>{
        const pose=session()?.roomPose();
        if(!pose||connection.readyState!==WebSocket.OPEN||connection.bufferedAmount>1024)return;
        const {lat,lon}=active.data.toGPS(pose.x,pose.z);
        updateWorldCenter(lat,lon,pose,pose.yaw,pose.type);
      },50);
    };
    connection.onmessage=event=>{
      if(connection!==socket)return;
      const players=JSON.parse(event.data).players;
      if(!Array.isArray(players)||!active)return;
      setPeers(players.map(p=>{
        const {u,v}=mercator(p.lat,p.lon),xz=active.data.local(u,v);
        return {...xz,region:active.region,y:p.altitude,id:p.id,type:p.vehicleType,
          quaternion:p.quaternion,name:p.name,velocity:p.velocity};
      }));
      get('gt-room-live').textContent='Room '+room+' · '+(peers.length+1)+' online';
    };
    connection.onclose=()=>{
      if(connection!==socket)return;
      disconnect();get('gt-room-live').textContent='Room disconnected';
    };
  }
  function updateWorldCenter(lat,lon,position,heading,vehicleType){
    if(!active||![lat,lon,heading,position?.x,position?.y,position?.z].every(Number.isFinite))return;
    get('gt-boundary').textContent=active.source.status?.(lat,lon)||'';
    active.data.updateWorldCenter?.(lat,lon);
    if(socket?.readyState!==WebSocket.OPEN)return;
    const now=performance.now(),dt=Math.max(.05,(now-(poseState?.time??now))/1000);
    const velocity=['x','y','z'].map(axis=>poseState?Math.max(-1200,Math.min(1200,(position[axis]-poseState[axis])/dt)):0);
    poseState={...position,time:now};
    socket.send(JSON.stringify({lat,lon,altitude:position.y,velocity,
      quaternion:position.quaternion??[0,Math.sin(heading/2),0,Math.cos(heading/2)],vehicleType,
      name:get('gt-name').value.trim()||'Driver',weather:get('hud-weather').textContent,
      timeOfDay:active.daylight}));
  }
  function graphics(settings){
    const ultra=pro&&settings.resolution==='2160';
    return {...settings,quality:ultra?'ultra':'high',
      resolution:ultra?'2160':'1080',
      frameLimit:pro&&settings.frameLimit==='1000'?'1000':'60',
      gtPremium:pro,gtAsset:ultra?async name=>{
        const token=read(tokenKey());
        if(!token)return null;
        const response=await fetch(new URL('/api/pro-assets/'+name,endpoint),{
          headers:{Authorization:'Bearer '+token,'X-GT-Device':device},signal:AbortSignal.timeout(18000)});
        return response.ok?await response.blob():null;
      }:null,adaptiveResolution:'on'};
  }
  async function choose(city,start=0){
    try{
      let source;
      if(city==='full'){
        report('Connecting to Full US App…');
        if(!status?.world&&!await connect())throw Error('Start world_server.py or enter a hosted server URL.');
        source=await gtFull(endpoint,status);
      }else source=await gtPack(city);
      report('Loading '+source.name+'…');
      await launch({source,start});
    }catch(error){report(error.message);}
  }
  for(const element of document.querySelectorAll('[data-gt-launch]'))
    element.onclick=()=>void choose(element.dataset.gtLaunch);
  const switcher=get('gt-city');
  switcher.onchange=()=>{
    if(!active)return;
    const value=switcher.value;
    const [city,start]=value.split(':');
    if(city)void choose(city,Number(start)||0);
  };
  window.GT11={updateWorldCenter,onRemotePlayersUpdated(callback){observer=typeof callback==='function'?callback:null;}};
  return {
    graphics,settings:()=>active?graphics:null,peers:()=>peers,
    activate(source,data,start,daylight){
      active={source,data,daylight,region:source.kind==='demo'?source.city+'-demo':'usa-full'};
      get('gt-hud').hidden=false;
      get('gt-boundary').textContent='';get('gt-room-live').textContent='';
      const opts=source.starts.map((p,i)=>new Option(p[2],(source.city??'full')+':'+i,false,i===start));
      if(source.kind==='demo')for(const [city,name] of Object.entries(gtCities))if(city!==source.city)opts.push(new Option(name,city+':0'));
      switcher.replaceChildren(...opts);
      void startup.then(()=>join());
      return active.region;
    },
    tick(pose,gps){if(active&&pose&&gps&&socket?.readyState!==WebSocket.OPEN)updateWorldCenter(gps.lat,gps.lon,pose,pose.yaw,pose.type);},
    end(){active=null;disconnect();get('gt-hud').hidden=true;},
  };
}
