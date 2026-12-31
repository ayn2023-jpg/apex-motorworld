import {voiceFor,harmonics} from './powertrain.js';
import { readMusicTags } from './music-tags.js?v=21';
import { clamp, random } from './data.js';

const exhaustHarmonics=[0,1,.57,.31,.43,.19,.26,.11,.16,.083,.097,.057,.036,.045,.027,.020];
const cycleHarmonics=[0,1,.15,.19,.24,.094,.10,.060,.040];

export function makeAudio(volume,initialMix={}) {
  let tyres=[],timbre,boost=0,overrun=0,lastPulse=-1;
  const AudioCtor=window.AudioContext||window.webkitAudioContext;
  let context,master,engineBus,ambientBus,fxBus,musicBus,cabinFilter,mediaSource,noise,engine,intake,road,wind,skid,water,jet,wetFilter,impactId=-1,lastDepth=0,lastGear=1,lastSignal=false;
  const mix={music:.77,engine:.82,effects:.84,duck:true,...initialMix};
  let active=true,voices=0,tracks=[],trackIndex=0,media,url,coverUrl,loaded=0,paused=false,tags={},art=null,mediaError='';
  let shuffled=false,shuffleQueue=[],trackHistory=[];
  function connectMusic(){
    if(!media||!musicBus||mediaSource)return;
    try{mediaSource=context.createMediaElementSource(media);mediaSource.connect(musicBus);}
    catch{mediaSource=null;}
  }
  function randomTrack(){
    if(tracks.length<2)return trackIndex;
    if(!shuffleQueue.length){
      shuffleQueue=tracks.map((_,i)=>i).filter(i=>i!==trackIndex);
      for(let i=shuffleQueue.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[shuffleQueue[i],shuffleQueue[j]]=[shuffleQueue[j],shuffleQueue[i]];}
    }
    return shuffleQueue.pop();
  }
  function chooseTrack(index,remember=true){
    if(!tracks[index])return;
    if(media&&index!==trackIndex&&remember){
      trackHistory.push(trackIndex);
      if(trackHistory.length>128)trackHistory.shift();
    }
    trackIndex=index;loadTrack();
  }
  function playback(){
    if(!media)return;
    if(!active||paused){media.pause();return;}
    media.play().catch(error=>{if(error.name!=='AbortError')mediaError=error.name==='NotAllowedError'?'Press O to play':'Audio format unavailable';});
  }
  function loadTrack(){
    if(!tracks.length)return;
    media??=new Audio();media.pause();connectMusic();
    const file=tracks[trackIndex],request=++loaded;
    if(coverUrl)URL.revokeObjectURL(coverUrl);
    tags={};art=null;coverUrl=null;
    readMusicTags(file).then(result=>{
      if(request!==loaded)return;
      tags=result;
      if(result.cover){
        const picture=new Image();coverUrl=URL.createObjectURL(result.cover);
        picture.onload=()=>{if(request===loaded)art=picture;};picture.src=coverUrl;
      }
    }).catch(()=>{});
    if(url)URL.revokeObjectURL(url);
    url=URL.createObjectURL(tracks[trackIndex]);media.src=url;mediaError='';
    media.volume=mediaSource?1:clamp(volume*mix.music,0,1);
    media.onended=()=>{chooseTrack(shuffled?randomTrack():(trackIndex+1)%tracks.length);};
    media.onerror=()=>{mediaError='Audio format unavailable · press . to skip';};
    playback();
  }
  function filter(type,frequency,q=.71) {
    const node=context.createBiquadFilter();
    node.type=type;node.frequency.value=frequency;node.Q.value=q;
    return node;
  }
  function oscillator(harmonics,destination) {
    const node=context.createOscillator();
    node.setPeriodicWave(context.createPeriodicWave(new Float32Array(harmonics.length),Float32Array.from(harmonics)));
    const gain=context.createGain();
    gain.gain.value=0;node.connect(gain);gain.connect(destination);node.start();
    return {node,gain};
  }
  function noiseLoop(type,frequency,q) {
    const source=context.createBufferSource(),band=filter(type,frequency,q),gain=context.createGain();
    source.buffer=noise;source.loop=true;gain.gain.value=0;
    source.connect(band);band.connect(gain);gain.connect(ambientBus);source.start(0,Math.random()*2.3);
    return {band,gain};
  }
  function wake() {
    if(!AudioCtor||volume<=0)return;
    if(!context) {
      try {
        context=new AudioCtor();
        master=context.createGain();master.gain.value=active?volume*.78:0;master.connect(context.destination);
        const limiter=context.createDynamicsCompressor();limiter.threshold.value=-10;limiter.knee.value=14;limiter.ratio.value=4;
        limiter.connect(master);
        cabinFilter=filter('lowpass',13200,.62);cabinFilter.connect(limiter);
        engineBus=context.createGain();engineBus.connect(cabinFilter);
        ambientBus=context.createGain();ambientBus.connect(cabinFilter);
        fxBus=context.createGain();fxBus.gain.value=mix.effects;fxBus.connect(cabinFilter);
        musicBus=context.createGain();musicBus.gain.value=mix.music*.79;musicBus.connect(master);connectMusic();
        wetFilter=filter('lowpass',470);
        const resonance=filter('peaking',130,.95);resonance.gain.value=5;
        wetFilter.connect(resonance);resonance.connect(engineBus);
        engine=oscillator(exhaustHarmonics,wetFilter);intake=oscillator(cycleHarmonics,wetFilter);
        noise=context.createBuffer(1,context.sampleRate*3,context.sampleRate);
        const rng=random(365917),data=noise.getChannelData(0);
        for(let i=0;i<data.length;i++)data[i]=rng()*2-1;
        road=noiseLoop('bandpass',302,.64);wind=noiseLoop('lowpass',1070);
        skid=noiseLoop('bandpass',1560,2.14);water=noiseLoop('bandpass',780,.93);
        jet=noiseLoop('lowpass',490,.83);
        tyres=[-1,1,-1,1].map((pan,i)=>{
          const sound=noiseLoop('bandpass',540,1.6);
          if(context.createStereoPanner){
            const p=context.createStereoPanner();p.pan.value=pan*(i<2?.57:.42);
            sound.gain.disconnect();sound.gain.connect(p);p.connect(ambientBus);
          }
          return sound;
        });
      } catch {
        context?.close().catch(()=>{});context=null;
        return;
      }
    }
    if(context.state==='suspended')context.resume().catch(()=>{});
  }
  function target(param,value,rate=.045) {
    param.setTargetAtTime(value,context.currentTime,rate);
  }
  function burst(type,frequency,volume,duration,q=.8,destination=fxBus) {
    if(!active||!context||context.state!=='running'||volume<.005)return;
    const t=context.currentTime,sound=context.createBufferSource(),band=filter(type,frequency,q),gain=context.createGain();
    sound.buffer=noise;gain.gain.setValueAtTime(.001,t);
    gain.gain.linearRampToValueAtTime(volume,t+.008);
    gain.gain.exponentialRampToValueAtTime(.001,t+duration);
    sound.connect(band);band.connect(gain);gain.connect(destination);
    sound.start(t,Math.random()*1.8,duration+.025);
  }
  function tone(frequency,end,volume,duration,pan=0,type='sine',delay=0,destination=fxBus) {
    if(!active||!context||context.state!=='running'||voices>27)return;
    const t=context.currentTime+delay,sound=context.createOscillator(),gain=context.createGain();
    sound.type=type;sound.frequency.setValueAtTime(frequency,t);
    sound.frequency.exponentialRampToValueAtTime(Math.max(12,end),t+duration*.95);
    gain.gain.setValueAtTime(.001,t);
    gain.gain.linearRampToValueAtTime(volume,t+Math.min(.055,duration*.27));
    gain.gain.exponentialRampToValueAtTime(.001,t+duration);
    const panner=context.createStereoPanner?.();
    sound.connect(gain);
    if(panner){panner.pan.value=pan;gain.connect(panner);panner.connect(destination);}
    else gain.connect(destination);
    voices++;sound.onended=()=>{voices--;};
    sound.start(t);sound.stop(t+duration+.012);
  }
  function horn(x,z,player,voice=.65) {
    const dx=x-player.x,dz=z-player.z,distance=Math.hypot(dx,dz);
    if(distance>43)return;
    const pan=clamp((dz*Math.sin(player.yaw)-dx*Math.cos(player.yaw))/14,-.88,.88);
    const amplitude=clamp(1-distance/49,.14,1)*.15;
    const pitch=365+voice*168;
    tone(pitch,pitch*.982,amplitude,.39,pan,'triangle');
    tone(pitch*1.245,pitch*1.232,amplitude*.71,.41,pan,'triangle',.018);
    tone(pitch*2.49,pitch*2.47,amplitude*.19,.31,pan,'sine',.021);
  }
  function tick(state,weather,car,aircraft=0,inside=false) {
    if(!context||context.state!=='running')return;
    const speed=Math.hypot(state.v,state.lateral),rpm=state.rpm/60,depth=state.waterDepth??0;
    const electric=car.profile==='electric',pull=Math.max(state.throttle,state.v<0?state.brake*.68:0);
    const [order,induction,resonance,family]=voiceFor(car);
    const sport=electric?0:clamp((car.hp/(car.mass||1600)-.105)*3.15+(family==='race'?.44:family==='boxer'?.23:0),0,1);
    const load=clamp(pull*.76+Math.max(0,state.load||0)*.05,0,1);
    const coast=clamp(-(state.load||0)*.13,0,1)*(1-pull);
    if(timbre!==car.id){
      timbre=car.id;boost=overrun=0;lastGear=state.gear;
      for(const [source,wave] of [[engine,harmonics[family]],[intake,electric?harmonics.motor:cycleHarmonics]]){
        source.node.setPeriodicWave(context.createPeriodicWave(new Float32Array(wave.length),Float32Array.from(wave)));
      }
    }
    const wet=state.flood??0;
    const cough=wet>.44?(.77+.23*Math.sin(context.currentTime*31)*Math.sin(context.currentTime*7.5)):1;
    const firing=state.cranking?72+rpm*8:electric?Math.max(25,rpm*order):rpm*order*.5;
    const engineLevel=clamp(state.rpm/car.idle,0,1)*(1-wet)**1.6;
    const running=state.cranking?(.57+.35*Math.sin(context.currentTime*39)):clamp(state.rpm/car.idle,0,1)*cough;
    target(master.gain,active?volume*.82:0,.072);
    const duck=!!(mix.duck&&media&&!media.paused&&media.readyState>=2&&mix.music>.025);
    target(engineBus.gain,mix.engine*(duck?.40:1)*(inside?.91:1),duck?.12:.45);
    target(ambientBus.gain,mix.effects*(duck?.48:1)*(inside?.66:1),duck?.15:.42);
    target(fxBus.gain,mix.effects*(duck?.78:1),.13);
    target(cabinFilter.frequency,inside?2630:13100,.20);
    target(musicBus.gain,mix.music*.79,.12);
    target(engine.node.frequency,Math.max(16,firing*(1-.17*Number(state.shift>0))),.04);
    target(intake.node.frequency,Math.max(19,electric?firing*2.32:firing*.504),.055);
    target(wetFilter.frequency,(electric?580+rpm*9:210+rpm*(6+sport*2)+load*(820+sport*780)+coast*240)*resonance*(1-wet*.79),.071);
    target(engine.gain.gain,(.047+load*.142+coast*(.014+sport*.041))*(.89+.58*sport)*running*(electric?.28*clamp(speed/3,0,1):1)*(car.exhaust??1)*(state.shift>0?.48:1)*(1-wet)**1.54);
    target(intake.gain.gain,(.027+pull*.081)*running*induction*(electric?clamp(speed/4,0,1):1.37)*(1-wet)**1.65);
    target(jet.band.frequency,220+aircraft*840,.30);
    target(jet.gain.gain,aircraft*.39,.25);
    target(road.band.frequency,225+speed*8.8+(weather.rain??0)*190);
    target(road.gain.gain,clamp(speed*.0036,0,.20)*(state.surface==='park'?1.48:1)*(depth>0?.29:1));
    target(wind.gain.gain,clamp(speed*.0013+weather.rain*.084,0,.29)*(1-wet*.64),.083);
    let angle=0;
    for(let i=0;i<tyres.length;i++){
      const wheel=state.patches?.[i],sound=tyres[i],snow=state.ice?1:clamp(state.snow||0,0,1);
      const scrub=wheel?Math.abs(wheel.slip||0):0;
      const work=wheel?clamp((wheel.load||0)/Math.max(1,car.mass*2.45),0,1.7):0;
      const spin=Math.abs(wheel?.spin||0),lock=wheel?.lock||0;
      const rub=clamp((scrub-.047)*2.8+lock*.74+spin*.032,0,1);
      const travel=clamp((speed+spin)/5,0,1);
      const crunch=snow*(.36+.12*Math.sin(context.currentTime*(33+i*2+speed*.7)+i));
      target(sound.band.frequency,(870+rub*1090+speed*11+i*59)*(1-.71*snow),.061);
      target(sound.gain.gain,(rub*.074+crunch*.043)*travel*work*(depth>.02?.18:1),.048);
      angle+=scrub*.25;
    }
    angle=Math.min(.75,Math.max(angle,state.slip||0));
    const wheelspin=state.wheelSpin||0;
    target(skid.band.frequency,(980+angle*2090+Math.min(650,speed*14)+wheelspin*14)*(state.ice?.52:1),.049);
    const rev=state.rpm/car.redline;
    if(!electric&&!aircraft&&running&&depth<.16&&state.patches){
      if(pull>.58&&rev>.42){boost=Math.max(boost,rev*pull);overrun=rev;}
      if(pull<.18&&boost>.29&&context.currentTime-lastPulse>.37){
        if(family==='turbo'||/turbo|amg|mulliner/i.test(car.type+' '+car.id)){
          burst('bandpass',2250,boost*.135,.30,1.38,engineBus);
          tone(1920,560,.018*boost,.24,0,'sine',0,engineBus);
        }
        if(overrun>.49&&speed>7&&sport>.31){
          const strength=(car.exhaust??1)*overrun*(.42+.78*sport);
          burst('bandpass',178,.124*strength,.115,1.1,engineBus);
          tone(118,48,.043*strength,.112,-.12,'triangle',.085,engineBus);
          if(strength>.77)tone(163,64,.035*strength,.08,.16,'triangle',.184,engineBus);
        }
        lastPulse=context.currentTime;boost=overrun=0;
      }
      if(rev<.26)boost=overrun=0;
    }else boost=overrun=0;
    target(skid.gain.gain,.43*clamp(Math.max(0,angle-.10)*.58*clamp(speed/5,0,1)+(state.burnout??0)*.25+wheelspin*.008,0,.39)*(depth>0?.18:1));
    target(water.band.frequency,690+speed*44-wet*380);
    target(water.gain.gain,clamp(depth*.22+Math.min(depth,1)*speed*.025,0,.44)*(1-wet*.62),.10);
    if(lastDepth<.06&&depth>=.06&&speed>1)burst('bandpass',1090,clamp(speed*.031,.09,.63),.52);
    if(state.gear!==lastGear){
      if(state.gear>lastGear&&pull>.58&&!electric&&engineLevel>.12)burst('bandpass',245,.078*(car.exhaust??1),.18,1.2);
      lastGear=state.gear;
    }
    const signalOn=!!state.signalOn&&!!state.signal;
    if(state.signal&&signalOn!==lastSignal) {
      burst('bandpass',signalOn?2140:1640,.13,.055,1.6);
      tone(signalOn?730:520,signalOn?585:405,.026,.045);
    }
    lastSignal=signalOn;lastDepth=depth;
    if(state.impact&&state.impact.id!==impactId){
      impactId=state.impact.id;
      const {magnitude:m,kind}=state.impact,wood=kind==='wood';
      tone(58+42*m,29+19*m,.10+m*.37,.14+m*.24);
      burst('lowpass',660+m*650,.11+m*.54,.23+m*.49);
      burst('bandpass',wood?1640:2350,.13+m*.29,wood?.32:.18,wood?1.22:1.8);
    }
  }
  function siren(x,z,player){
    const distance=Math.hypot(x-player.x,z-player.z);
    const gain=.14*Math.max(0,1-distance/125);
    const pan=Math.max(-1,Math.min(1,((x-player.x)*Math.cos(player.yaw)-(z-player.z)*Math.sin(player.yaw))/36));
    tone(610,940,gain,.56,pan,'triangle');
    tone(940,610,gain,.63,pan,'triangle',.53);
  }
  const streetVoices=new Map();
  const speaking=new Set();
  let serial=0;
  async function shout(female,index,actor){
    wake();if(!context||!active||speaking.size>=4||actor?.stopSpeech)return false;
    const key=index>=4?'react-'+Number(female):female?'street-b':'street-a';
    const jaws=[];
    let source,filter,gain,frame,watchdog,ended=false;
    function finish(){
      if(ended)return;
      ended=true;clearTimeout(watchdog);speaking.delete(finish);
      if(actor?.stopSpeech===finish)actor.stopSpeech=null;
      if(frame)cancelAnimationFrame(frame);
      for(const [array,i] of jaws)array[i]=0;
      if(source){source.onended=null;try{source.stop();}catch{}source.disconnect();}
      filter?.disconnect();gain?.disconnect();
    }
    speaking.add(finish);
    if(actor)actor.stopSpeech=finish;
    try{
      if(!streetVoices.has(key))streetVoices.set(key,fetch(new URL('./assets/people/'+key+'.ogg',import.meta.url))
        .then(r=>{if(!r.ok)throw Error('Voice '+r.status);return r.arrayBuffer();}).then(b=>context.decodeAudioData(b)));
      const clip=await streetVoices.get(key);
      if(ended||!active||context.state==='closed'){finish();return false;}
      const profile=actor?(actor.voiceId??=serial++%1000):serial++%1000;
      const pitch=.95+(profile*317%1000)/9990;
      source=context.createBufferSource();source.buffer=clip;source.playbackRate.value=pitch;
      filter=context.createBiquadFilter();filter.type='peaking';filter.Q.value=.84;
      filter.frequency.value=1020+(profile*673%1000)*1.15;filter.gain.value=-1.4+(profile*107%1000)*.0028;
      gain=context.createGain();
      const t=context.currentTime,offset=2.5*(index%4),length=2.44/pitch;
      gain.gain.setValueAtTime(0,t).linearRampToValueAtTime(.19,t+.012).setValueAtTime(.19,t+length-.055).linearRampToValueAtTime(0,t+length);
      source.connect(filter).connect(gain).connect(fxBus);
      source.onended=finish;source.start(t,offset,2.44);
      // Audio time may stall when the output device is changed or suspended.
      watchdog=setTimeout(finish,Math.ceil(length*1000)+350);
      actor?.root?.traverse(o=>{
        const i=o.morphTargetDictionary?.jawOpen??o.morphTargetDictionary?.JawOpen??o.morphTargetDictionary?.mouthOpen;
        if(i!=null&&o.morphTargetInfluences)jaws.push([o.morphTargetInfluences,i]);
      });
      if(jaws.length){
        const samples=clip.getChannelData(0);
        const animate=()=>{
          if(ended)return;
          const k=Math.floor((offset+(context.currentTime-t)*pitch)*clip.sampleRate);let power=0;
          for(let j=0;j<512;j+=4)power+=(samples[k+j]??0)**2;
          for(const [array,i] of jaws)array[i]=Math.min(.7,Math.sqrt(power/128)*4);
          frame=requestAnimationFrame(animate);
        };animate();
      }
      return true;
    }catch(e){finish();streetVoices.delete(key);console.warn('Street audio',e);return false;}
  }
  return {wake,tick,horn,siren,shout,
    glass(){if(context){burst('highpass',3450,.32,.44);tone(2210,1740,.052,.21);tone(3710,3560,.038,.23,0,'sine',.09);}},
    rangeSelect(){wake();if(context)tone(480,710,.071,.083,0,'triangle');},
    doorSound(forced){
      wake();if(!context)return;
      burst('bandpass',forced?4700:1750,forced?.26:.092,forced?.19:.052,.68);
      tone(151,53,.105,.16,.18,'triangle',.055);
      tone(650,320,.026,.044,.18,'triangle',.127);
    },
    rangePulse(pitch,index=1,inside=false){
      wake();
      if(!context)return;
      const f=pitch*(.947+.108*Math.random()),tail=[0,.17,.26,.48,.21,.13][index]||.2;
      const size=index===5?.59:index===3?1.12:.91;
      burst('highpass',3100+f*3,.21*size,.035,.5);
      burst('bandpass',f*9,.55*size,tail*.67,.58);
      burst('lowpass',f*3,.38*size,tail,.88);
      tone(f*1.45,f*.32,.155*size,.103,0,'triangle');
      tone(f*5.2,f*2,.027,.034,.22,'square',.048+Math.random()*.012);
      for(const side of [-1,1])tone(f*1.7,f*.46,inside?.046:.023,tail,.54*side,'triangle',
        (inside?.031:.093)+Math.random()*.04);
    },
    setTracks(files){
      const current=tracks[trackIndex];
      tracks=files;shuffleQueue=[];trackHistory=[];
      trackIndex=tracks.findIndex(file=>file.name===current?.name&&file.size===current?.size);
      if(trackIndex<0)trackIndex=0;
      if(!tracks.length&&media){
        loaded++;paused=false;tags={};art=null;
        media.pause();media.removeAttribute('src');media.load();
        if(url)URL.revokeObjectURL(url);
        if(coverUrl)URL.revokeObjectURL(coverUrl);
        url=coverUrl=null;
      }
    },get hasMusic(){return tracks.length>0;},
    get radioTitle(){return media?mediaError||(tags.title??tracks[trackIndex]?.name.replace(/\s*\[[^\]]+\](?=\.[^.]+$)|\.[^.]+$/g,'')):null;},
    get nowPlaying(){return url&&tracks.length?{title:this.radioTitle,artist:tags.artist,album:tags.album,art,elapsed:media?.currentTime??0,duration:Number.isFinite(media?.duration)?media.duration:0,index:trackIndex+1,total:tracks.length,paused,error:mediaError}:null;},
    skipTrack(direction=1){if(tracks.length){const previous=direction<0&&shuffled?trackHistory.pop():undefined;
      chooseTrack(previous??(direction>0&&shuffled?randomTrack():(trackIndex+direction+tracks.length)%tracks.length),previous===undefined);}},
    random(){if(tracks.length){paused=false;chooseTrack(randomTrack());}},
    choose(index){if(Number.isInteger(index)&&tracks[index]){paused=false;shuffleQueue=shuffleQueue.filter(track=>track!==index);chooseTrack(index);}},
    get shuffle(){return shuffled;},
    setShuffle(value){shuffled=!!value;shuffleQueue=[];},
    setMix(value){Object.assign(mix,value);if(media&&!mediaSource)media.volume=clamp(volume*mix.music,0,1);},
    toggleMusic(){
      if(!tracks.length)return;
      if(!url){loadTrack();return;}
      paused=!paused;
      if(!paused)mediaError="";
      playback();
    },
    setActive(value){active=value;if(!value)speaking.forEach(end=>end());if(master)target(master.gain,value?volume*.78:0,.063);playback();},
    dispose(){active=false;speaking.forEach(end=>end());loaded++;if(coverUrl)URL.revokeObjectURL(coverUrl);if(media){media.pause();media.removeAttribute('src');media.load();}if(url)URL.revokeObjectURL(url);
      if(context&&context.state!=='closed')context.close().catch(()=>{});}};
}

