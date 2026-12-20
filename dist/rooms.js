export function setupRooms({get,preferences,save,session,canChat}){
  const roomForm=get('room-form'),chat=get('room-chat'),chatInput=get('room-message');
  const status=get('room-status'),messages=get('room-messages');
  const region=get('room-region');
  let membership=null,timer,peers=[],busy=false,cursor=0,failures=0,chatTurn=0;
  const chatEnabled=()=>preferences.roomChat===true;
  const report=value=>{status.textContent=value;get('room-hud').textContent=value;};
  function controls(){
    roomForm.hidden=!preferences.roomMultiplayer;
    get('room-server').disabled=busy||!!membership;
    region.disabled=busy||!!membership;
    get('room-quick').disabled=busy||!!membership;
    get('room-name').disabled=busy||!!membership;
    get('room-code').disabled=busy||!!membership;
    get('room-create').disabled=busy||!!membership;
    get('room-join').disabled=busy||!!membership;
    get('room-leave').disabled=!membership;
    get('room-hud').hidden=!membership;
    get('room-hud').disabled=!chatEnabled();
  }
  function endpoint(){
    const value=get('room-server').value.trim();
    if(!value){
      if(location.hostname.endsWith('.github.io')||!['http:','https:'].includes(location.protocol))throw new Error('This region needs a hosted room server address.');
      return new URL('/api/rooms',location.href).href;
    }
    const server=new URL(value);
    if(!['http:','https:'].includes(server.protocol)||server.username||server.password)throw new Error('Enter an HTTP or HTTPS server address.');
    if(location.protocol==='https:'&&server.protocol!=='https:')throw new Error('Enter an HTTPS room server address.');
    return new URL('/api/rooms',server).href;
  }
  async function request(url,body,keepalive=false){
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body),keepalive,signal:AbortSignal.timeout(7500)});
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data)throw Object.assign(new Error(data?.error||'Room server is unavailable.'),{status:response.status});
    return data;
  }
  function leave(message='Room disconnected.'){
    const previous=membership;
    membership=null;clearTimeout(timer);peers=[];messages.replaceChildren();
    if(chat.open)chat.close();
    if(previous)void request(previous.url,{code:previous.code,token:previous.token,action:'leave'},true).catch(()=>{});
    report(message);controls();
  }
  function append(entries){
    for(const entry of entries){
      const line=document.createElement('li'),name=document.createElement('strong');
      name.textContent=entry.name;
      line.append(name,document.createTextNode(' '+entry.text));
      messages.append(line);
    }
    while(messages.childElementCount>32)messages.firstElementChild.remove();
    messages.scrollTop=messages.scrollHeight;
  }
  async function sync(room){
    if(room!==membership)return;
    const pose=session()?.roomPose();
    const showChat=chatEnabled(),turn=chatTurn,message=room.pending;
    try{
      const result=await request(room.url,{code:room.code,token:room.token,action:'sync',
        pose,chat:showChat,cursor,message});
      if(room!==membership)return;
      failures=0;
      cursor=result.cursor;
      peers=result.peers;
      if(message&&room.pending===message)room.pending='';
      if(showChat&&chatEnabled()&&turn===chatTurn)append(result.messages);
      const label=`${room.label} · Room ${room.code} · ${result.players} ${result.players===1?'driver':'drivers'}`;
      if(status.textContent!==label)report(label);
    }catch(error){
      if(room!==membership)return;
      if(error.status===404){leave(error.message);return;}
      if(++failures>=2){peers=[];report(`Room ${room.code} · reconnecting`);}
    }
    timer=setTimeout(()=>sync(room),failures?Math.min(4000,500*2**failures):pose?180:1800);
  }
  roomForm.onsubmit=async event=>{
    event.preventDefault();
    if(busy||membership)return;
    const action=event.submitter===get('room-quick')?'quick':event.submitter===get('room-create')?'create':'join';
    const code=get('room-code').value.trim().toUpperCase();
    if(action==='join'&&!/^[0-9A-F]{8}$/.test(code)){report('Enter the eight-character room code.');return;}
    busy=true;controls();report(action==='quick'?'Finding a regional lobby…':action==='create'?'Creating room…':'Joining room…');
    try{
      const url=endpoint();
      const result=await request(url,{action,code,name:get('room-name').value,region:region.value});
      membership={code:result.code,token:result.token,url,pending:'',label:region.selectedOptions[0].textContent};
      if(!preferences.roomMultiplayer){leave();return;}
      cursor=result.cursor;failures=0;
      get('room-code').value=result.code;
      preferences.roomServers={...preferences.roomServers,[region.value]:get('room-server').value.trim()};
      preferences.roomName=get('room-name').value.trim();
      save();
      void sync(membership);
    }catch(error){report(error.message==='Failed to fetch'?'Could not reach the room server.':error.message);}
    finally{busy=false;controls();}
  };
  get('room-leave').onclick=()=>leave();
  const multiplayer=get('room-multiplayer'),chatSetting=get('room-chat-enabled');
  multiplayer.checked=preferences.roomMultiplayer===true;
  chatSetting.checked=chatEnabled();
  region.value=['us-east','us-midwest','us-west'].includes(preferences.roomRegion)?preferences.roomRegion:'us-east';
  const serverField=get('room-server');
  if(!preferences.roomServers&&preferences.roomServer)preferences.roomServers={'us-east':preferences.roomServer};
  serverField.value=preferences.roomServers?.[region.value]||'';
  serverField.addEventListener('change',()=>{
    preferences.roomServers={...preferences.roomServers,[region.value]:serverField.value.trim()};
    save();
  });
  region.onchange=()=>{
    preferences.roomRegion=region.value;
    serverField.value=preferences.roomServers?.[region.value]||'';
    save();
  };
  get('room-name').value=preferences.roomName||'';
  multiplayer.onchange=()=>{
    preferences.roomMultiplayer=multiplayer.checked;save();
    if(!multiplayer.checked)leave();
    controls();
  };
  chatSetting.onchange=()=>{
    preferences.roomChat=chatSetting.checked;save();chatTurn++;
    messages.replaceChildren();
    if(membership)membership.pending='';
    if(chat.open)chat.close();
    controls();
  };
  chat.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    const value=chatInput.value.trim();
    if(!membership||!chatEnabled()||!value)return;
    if(membership.pending||Date.now()-(membership.sentAt||0)<1000){
      get('room-chat-status').textContent='Wait a moment before sending again.';
      return;
    }
    membership.pending=value;membership.sentAt=Date.now();chatInput.value='';
    get('room-chat-status').textContent='';
  };
  get('room-chat-close').onclick=()=>chat.close();
  function openChat(){
    if(!membership||!chatEnabled()||!canChat())return false;
    session()?.clearInput();
    chat.showModal();chatInput.focus();
    return true;
  }
  get('room-hud').onclick=openChat;
  window.addEventListener('pagehide',event=>{if(!event.persisted&&membership)leave();});
  controls();
  return {openChat,getPeers:()=>peers};
}
