export function setupInfotainment({get,session,openMap,drawRoads,settings,save,apply}){
  const panel=get('infotainment');
  const tabs=[...panel.querySelectorAll('[data-screen]')];
  let page=settings.consolePage??'media',mapFrame=-Infinity;
  function choose(id){
    page=id;settings.consolePage=id;save();mapFrame=-Infinity;
    for(const tab of tabs){
      const active=tab.dataset.screen===page;
      tab.setAttribute('aria-selected',String(active));
      get('screen-'+tab.dataset.screen).hidden=!active;
    }
  }
  for(const tab of tabs)tab.onclick=()=>choose(tab.dataset.screen);
  const settingsIds=['aeb','laneAssist','blindSpot','damageModel','ducking'];
  const sliders=['musicMix','engineMix','effectsMix','cruisePercent'];
  const suffix=id=>'%';
  const elements=[...settingsIds,...sliders];
  for(const id of elements){
    const field=get('console-'+id);
    field.oninput=()=>{
      settings[id]=field.type==='checkbox'?(field.checked?'on':'off'):field.value;
      save();apply(settings);
      if(field.type==='range')get('console-'+id+'-value').textContent=field.value+suffix(id);
    };
  }
  function sync(){
    for (const id of elements){
      const field=get('console-'+id);
      if(field.type==='checkbox')field.checked=settings[id]!=='off';
      else {field.value=settings[id];get('console-'+id+'-value').textContent=field.value+suffix(id);}
    }
  }
  function toggle(force){
    if(force!==false&&!session())return;
    panel.hidden=force===undefined?!panel.hidden:!force;
    get('console-open').setAttribute('aria-expanded',String(!panel.hidden));
    if(!panel.hidden){sync();mapFrame=-Infinity;}
  }
  get('console-open').onclick=()=>toggle();
  get('console-close').onclick=()=>toggle(false);
  get('console-map').onclick=()=>{toggle(false);openMap();};
  get('console-play').onclick=()=>session()?.music.toggleMusic();
  get('console-prev').onclick=()=>session()?.music.skipTrack(-1);
  get('console-next').onclick=()=>session()?.music.skipTrack(1);
  get('console-random').onclick=()=>session()?.music.random();
  get('console-shuffle').onclick=()=>{
    const music=session()?.music;
    if(!music)return;
    settings.shuffle=music.shuffle?'off':'on';music.setShuffle(settings.shuffle==='on');save();
  };
  get('console-song').onchange=()=>{const control=get('console-song');if(control.value!=='')session()?.music.choose(Number(control.value));};
  for(const [id,signal] of [['left',-1],['hazards',2],['right',1]])get('console-'+id).onclick=()=>session()?.toggleSignal(signal);
  get('console-cruise').onclick=()=>session()?.toggleCruise();
  get('console-route').onclick=()=>session()?.toggleRoute();
  function library(tracks){
    const select=get('console-song');
    select.replaceChildren(new Option('Choose a track',''));
    tracks.forEach((file,i)=>select.append(new Option(file.name.replace(/\s*\[[^\]]+\](?=\.[^.]+$)|\.[^.]+$/g,''),String(i))));
  }
  function render(race,route,music){
    if(panel.hidden)return;
    const text=(id,value)=>{const el=get(id);if(el.textContent!==String(value))el.textContent=value;};
    const car=!race.flying&&!race.boat,metros=settings.units!=='mph';
    get('console-cruise').disabled=!car;
    const routeButton=get('console-route');
    routeButton.disabled=!car||(!route?.drivePath?.length&&!race.driverAssist?.route);
    routeButton.setAttribute('aria-pressed',String(!!race.driverAssist?.route));
    for(const [id,signal] of [['left',-1],['hazards',2],['right',1]]){
      const button=get('console-'+id);
      button.disabled=!car;button.setAttribute('aria-pressed',String(race.signalSetting===signal));
    }
    if(page==='media'){
      const song=music?.nowPlaying;
      for(const id of ['play','prev','next','random','shuffle','song'])get('console-'+id).disabled=!music?.hasMusic;
      get('console-shuffle').setAttribute('aria-pressed',String(!!music?.shuffle));
      text('console-play',song&&!song.paused&&!song.error?'Pause':'Play');
      text('console-track',song?.title??(music?.hasMusic?'Choose a track':'Your music library is empty'));
      text('console-artist',song?.artist??'');
      const art=get('console-art'),src=song?.art?.src;
      if(src&&art.getAttribute('src')!==src)art.src=src;
      art.hidden=!src;
      const select=get('console-song'),track=song?String(song.index-1):'';
      if(select.value!==track)select.value=track;
      get('console-progress').value=song?.duration?song.elapsed/song.duration:0;
    }else if(page==='navigation'){
      text('console-turn',route?.maneuver??'Choose a destination');
      text('console-destination',route?`${(route.meters/(metros?1000:1609.344)).toFixed(2)} ${metros?'km':'mi'} remaining · ${route.label}`:race.district??'');
      const source=get('minimap'),canvas=get('console-navigation'),ctx=canvas.getContext('2d');
      const now=performance.now();
      if(now-mapFrame>125){
        mapFrame=now;
        if(!drawRoads(ctx,race,route)){
          ctx.clearRect(0,0,canvas.width,canvas.height);
          const renderHeight=canvas.height,renderWidth=source.width*renderHeight/source.height;
          ctx.drawImage(source,(canvas.width-renderWidth)/2,0,renderWidth,renderHeight);
        }
      }
      get('console-map').disabled=get('map-button').disabled;
    }else if(page==='vehicle'){
      const telemetry=race.driverAssist,knots=race.boat||race.flying;
      text('console-speed',Math.round(knots?race.speed*3600/1852:race.speed*(metros?3.6:2.236936))+' '+(knots?'kt':metros?'km/h':'mph'));
      text('console-gear',race.flying?(race.gearDown?'Down':'Up'):race.parked?'P':race.gear<0?'R':race.gear);
      text('console-energy',car?`${(race.fuelAmount??0).toFixed(1)} ${race.fuelUnit??'gal'}`:'—');
      text('console-condition',race.condition??'Normal');
      text('console-aeb-state',telemetry?.aeb??'Standby');
      text('console-lane-state',telemetry?.lane??'Standby');
      text('console-cruise-state',telemetry?.target?telemetry.cruise+' · '+settings.cruisePercent+'% · '+Math.round(telemetry.target*(metros?3.6:2.23694))+(metros?' km/h':' mph'):telemetry?.route?telemetry.cruise:'Off');
      get('console-cruise').setAttribute('aria-pressed',String((telemetry?.cruise??'Off')!=='Off'));
      text('console-blind-state',settings.blindSpot==='off'?'Off':telemetry?.left&&telemetry?.right?'Both sides':telemetry?.left?'Left':telemetry?.right?'Right':'Clear');
    }
  }
  choose(page);sync();
  return {choose,toggle,library,render,get page(){return page;}};
}
