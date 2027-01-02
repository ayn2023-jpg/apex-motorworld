'use strict';

const byId = id => document.getElementById(id);
const selectedText = id => byId(id).selectedOptions[0]?.textContent ?? '';
const selectedTab = tab => document.querySelector(`[data-tab="${tab}"]`);
const maps = {
  usa: 'assets/nyc-launcher.jpg',
  sapporo: 'assets/sapporo/map.png',
  mutsu: 'assets/mutsu/map.png',
  ajigasawa: 'assets/ajigasawa/map.png',
  morioka: 'assets/morioka/map.png',
  miyako: 'assets/miyako/map.png',
  muroran: 'assets/muroran/map.png',
  sarabetsu: 'assets/sarabetsu/map.png',
};

function panel(tag, className, content) {
  const element = document.createElement(tag);
  element.className = className;
  element.innerHTML = content;
  return element;
}

function buildNavigation() {
  const menu = byId('menu');
  const existing = menu.querySelector('.topbar');
  existing.className = 'desktop-sidebar';
  existing.querySelector('nav').setAttribute('aria-label', 'Launcher');
  const footer = panel('div', 'desktop-sidebar-footer', `
    <span class="desktop-local">Local profile</span>
    <span class="desktop-controller">Controller connected</span>
  `);
  const controls = byId('drive').querySelector('[data-open="controls"]');
  controls.className = 'desktop-secondary';
  controls.textContent = 'Controls';
  footer.prepend(controls);
  existing.append(footer);

  const header = panel('div', 'desktop-header', '<span id="desktop-page-title"></span>');
  header.append(existing.querySelector('.system'));
  header.querySelector('.system-label').textContent = location.protocol === 'apex:' ? 'Windows edition' : 'Browser edition';
  const main = menu.querySelector('main');
  main.before(header);
  const sync = () => {
    byId('desktop-page-title').textContent = existing.querySelector('[aria-current="page"]')?.textContent ?? 'Drive';
    main.scrollTop = 0;
  };
  const tabs = new MutationObserver(sync);
  existing.querySelectorAll('[data-tab]').forEach(tab => tabs.observe(tab, {
    attributes: true, attributeFilter: ['aria-current'],
  }));
  sync();
}

function buildDrive() {
  const drive = byId('drive');
  const hero = drive.querySelector('.hero');
  const actions = hero.querySelector('.hero-actions');
  const options = panel('section', 'desktop-session', `
    <h2>Session setup</h2>
    <div class="desktop-session-controls"></div>
    <div class="desktop-vehicle">
      <div><span>Vehicle</span><strong id="desktop-vehicle-name"></strong></div>
      <button class="desktop-secondary" type="button">Change</button>
    </div>
    <dl class="desktop-conditions">
      <div><dt>Weather</dt><dd id="desktop-weather"></dd></div>
      <div><dt>Resolution</dt><dd id="desktop-resolution"></dd></div>
    </dl>
  `);
  options.querySelector('.desktop-session-controls').append(
    byId('city-options'), byId('sapporo-options'),
  );
  options.querySelector('.desktop-vehicle button').onclick = () => {
    const garage = selectedTab('garage');
    garage.click();
    garage.focus();
  };
  options.append(actions.querySelector('.start'));
  hero.after(options);
  drive.append(panel('ul', 'desktop-shortcuts', `
    <li><kbd>C</kbd> Change camera</li>
    <li><kbd>M</kbd> City map</li>
    <li><kbd>Esc</kbd> Session menu</li>
  `));

  const loading = byId('loading');
  const card = loading.querySelector('.overlay-card');
  const art = panel('div', 'desktop-load-art', '');
  art.setAttribute('aria-hidden', 'true');
  loading.prepend(art);
  const identity = panel('div', 'desktop-load-identity', `
    <span class="desktop-kicker">Session loading</span>
    <span id="desktop-load-vehicle"></span>
  `);
  const stages = panel('ol', 'desktop-load-stages', `
    <li>Initialize engine</li>
    <li>Read world data</li>
    <li>Prepare vehicles</li>
    <li>Build streets</li>
    <li>Prepare interiors</li>
    <li>Light the scene</li>
    <li>Render first frame</li>
  `);
  stages.setAttribute('aria-label', 'Loading stages');
  card.querySelector('.brandmark').after(identity);
  byId('loading-note').after(stages);
  const progress = document.createElement('progress');
  progress.className = 'desktop-load-progress';
  progress.setAttribute('aria-label', 'Completed loading stages');
  progress.max = stages.children.length;
  progress.value = 0;
  stages.before(progress);
  const retry = panel('button', 'desktop-secondary desktop-load-retry', 'Retry with Balanced graphics');
  retry.type = 'button';
  retry.hidden = true;
  retry.onclick = () => {
    byId('cancel-load').click();
    const values = {quality:'balanced', resolution:'720', viewDistance:'compact', frameLimit:'30'};
    for (const [id, value] of Object.entries(values)) {
      byId(id).value = value;
      byId(id).dispatchEvent(new Event('input', { bubbles: true }));
      byId(id).dispatchEvent(new Event('change', { bubbles: true }));
    }
    options.querySelector('.start').click();
  };
  byId('cancel-load').before(retry);
  const messages = {
    engine: 'Starting the simulator.',
    world: 'Reading the selected map and preparing the starting location.',
    vehicle: 'Preparing your selected vehicle and the traffic fleet.',
    terrain: 'Preparing roads, weather and scenery around your starting point.',
    interiors: 'Furnishing nearby buildings and preparing pedestrians.',
    shaders: 'Warming lighting, street views and vehicle materials.',
    finalize: 'Starting the camera and drawing the first frame.',
    failed: 'Return to Settings and try Balanced graphics at 720p. Make sure hardware acceleration and WebGL 2 are available.',
  };

  function syncSession() {
    const track = drive.querySelector('[data-track].selected')?.dataset.track;
    const selectedMap = track === 'japan' ? byId('japanRegion').value : 'usa';
    const image = new URL(maps[selectedMap] ?? maps.usa, document.baseURI).href;
    hero.dataset.mapType = track === 'japan' ? 'map' : 'road';
    hero.style.setProperty('--desktop-location', `url("${image}")`);
    art.style.backgroundImage = `url("${image}")`;
    byId('desktop-vehicle-name').textContent = byId('car-name').textContent;
    byId('desktop-weather').textContent = selectedText('weather');
    byId('desktop-resolution').textContent = selectedText('resolution');
  }
  const locationObserver = new MutationObserver(syncSession);
  for (const id of ['drive-region', 'car-name']) {
    locationObserver.observe(byId(id), { childList: true, characterData: true, subtree: true });
  }
  locationObserver.observe(byId('track-list'), { attributes: true, attributeFilter: ['aria-pressed'], subtree: true });
  for (const id of ['japanRegion', 'resolution', 'weather']) byId(id).addEventListener('change', syncSession);
  syncSession();

  let currentStage = 0;
  const steps = ['engine', 'world', 'vehicle', 'terrain', 'interiors', 'shaders', 'finalize'];
  document.addEventListener('apex-session-load', ({ detail: stage }) => {
    const index = steps.indexOf(stage);
    if (index !== -1) currentStage = index;
    progress.value = currentStage;
    loading.dataset.stage = stage;
    identity.firstElementChild.textContent = stage === 'failed' ? 'Launch failed' : `Session loading · ${currentStage+1} / ${steps.length}`;
    byId('desktop-load-vehicle').textContent = byId('car-name').textContent;
    byId('loading-note').textContent = messages[stage];
    retry.hidden = stage !== 'failed';
    for (const [step, item] of Array.from(stages.children).entries()) {
      item.dataset.state = step < currentStage ? 'done' :
        step === currentStage ? (stage === 'failed' ? 'failed' : 'active') : 'waiting';
      if (item.dataset.state === 'active') item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    }
    if (stage === 'engine') byId('cancel-load').focus();
  });
}

function buildGarage() {
  const garage = byId('garage');
  const list = byId('car-list');
  const grid = panel('div', 'desktop-garage-workspace', '');
  const inventory = panel('section', 'desktop-inventory', `
    <label for="desktop-car-search">Find a vehicle</label>
    <input type="search" id="desktop-car-search" placeholder="Search by name or type">
    <p id="desktop-car-empty" hidden>No matching vehicles.</p>
  `);
  const workspace = garage.querySelector('.garage-layout');
  workspace.before(grid);
  inventory.append(list);
  grid.append(inventory, workspace);
  const search = byId('desktop-car-search');
  const filter = () => {
    const term = search.value.trim().toLowerCase();
    let matches = 0;
    for (const item of list.children) {
      item.hidden = !item.textContent.toLowerCase().includes(term);
      if (!item.hidden) matches++;
    }
    byId('desktop-car-empty').hidden = matches > 0;
  };
  search.addEventListener('input', filter);
  new MutationObserver(filter).observe(list, { childList: true });
}

function buildSettings() {
  const panels = byId('settings').querySelector('.settings-grid');
  panels.classList.add('desktop-settings');
  const [display, driving, multiplayer, services] = panels.children;
  const audio = panel('section', 'setting-panel desktop-audio', '<h2>Audio and radio</h2>');
  const content = panel('section', 'setting-panel', '<h2>Content</h2>');
  const clear = byId('clear-music');
  audio.append(
    byId('volume').closest('label'), byId('music-picker').closest('label'),
    clear.parentElement.querySelector('details'), clear,
  );
  driving.append(byId('abs').closest('label'), byId('units').closest('label'));
  content.append(byId('asset-pack-picker').closest('label'));
  panels.append(audio, content);
  const categories = panel('div', 'desktop-settings-categories', '');
  categories.setAttribute('aria-label', 'Settings categories');
  panels.before(categories);
  const search=panel('label','settings-search','<span>Find a setting</span><input type="search" placeholder="For example, shadows or steering">');
  const empty=panel('p','settings-no-results','No settings match that search.');
  empty.hidden=true;
  categories.before(search);
  panels.after(empty);
  const pilot=panel('section','setting-panel desktop-pilot','<h2>Driver assistance</h2><p>Tap N to set cruise while driving. With a waypoint, hold N for three seconds to follow the route. Braking cancels it.</p>');
  panels.append(pilot);
  import('./vehicle-history.js').then(({backups})=>backups(pilot));
  const status=panel('output','profile-state','Local driver profile');
  status.setAttribute('aria-live','polite');
  search.after(status);
  document.addEventListener('gt-preferences',({detail})=>{
    status.dataset.saved=String(detail.stored);
    status.textContent=detail.stored?'Settings saved on this device':'Settings only apply to this session';
  });
  const mirror=(parent,id,title,hint)=>{
    const control=byId('console-'+id);
    const row=panel('label','profile-control','<span>'+title+'<small>'+hint+'</small></span>');
    const copy=control.cloneNode(false);copy.id='profile-'+id;
    const value=document.createElement('output');
    const refresh=()=>{
      copy.checked=control.checked;copy.value=control.value;
      value.textContent=copy.type==='range'?copy.value+'%':copy.checked?'On':'Off';
    };
    copy.oninput=()=>{
      control.checked=copy.checked;control.value=copy.value;
      control.dispatchEvent(new Event('input',{bubbles:true}));
    };
    control.addEventListener('input',refresh);
    row.append(value,copy);parent.append(row);refresh();
  };
  mirror(pilot,'cruisePercent','Cruise target','Share of the current car’s top speed. Traffic, bends and signals can slow you down.');
  mirror(pilot,'laneAssist','Lane keeping','Nudge the steering to take over.');
  mirror(pilot,'aeb','Automatic braking','Brake when the gap closes too quickly.');
  mirror(pilot,'blindSpot','Blind spot warnings','Show nearby vehicles on either side.');
  mirror(audio,'engineMix','Powertrain','Engine, intake and electric motor');
  mirror(audio,'effectsMix','Road and effects','Tires, weather and impacts');
  mirror(audio,'musicMix','Music','Local tracks and playlists');
  for(const names of [['quality','resolution','frameLimit','adaptiveResolution','viewDistance','firearms','rayGlass','shadowDetail','foliageDensity','lightingStyle','camera'],
    ['transmission','steeringFeel','assist','abs','repair','units','traffic','pursuit','pedestrians','buildingInteriors','weather','daylight']]){
    for(const name of names){const row=byId(name).closest('label');row.parentNode.append(row);}
  }
  const sections = [display, driving, pilot, audio, multiplayer, content, services];
  if(window.apexUpdates){
    const updates=byId('desktop-updates');
    updates.classList.add('setting-panel');
    panels.append(updates);
    sections.push(updates);
  }
  let selected=sections[0];
  function showCategory(section){
    selected=section;
    section.dataset.index=String(sections.indexOf(section)+1).padStart(2,'0');
    const title=section.querySelector('h2');
    if(title)title.dataset.index=section.dataset.index+'   ';
    search.lastElementChild.value='';
    empty.hidden=true;
    for(const [index,candidate] of sections.entries()){
      candidate.hidden=candidate!==section;
      for(const label of candidate.querySelectorAll('label[data-settings-filtered]'))delete label.dataset.settingsFiltered;
      categories.children[index].setAttribute('aria-pressed',String(candidate===section));
    }
  }
  for (const section of sections) {
    const tab = panel('button', 'desktop-secondary', section.querySelector('h2').textContent);
    tab.type = 'button';
    tab.onclick=()=>showCategory(section);
    if(section.id==='desktop-updates')tab.id='open-windows-updates';
    categories.append(tab);
  }
  search.lastElementChild.addEventListener('input',event=>{
    const term=event.target.value.trim().toLowerCase();
    if(!term){showCategory(selected);return;}
    let matches=0;
    for(const [index,section] of sections.entries()){
      const categoryMatch=section.querySelector('h2').textContent.toLowerCase().includes(term);
      let found=categoryMatch;
      for(const label of section.querySelectorAll('label')){
        const hit=categoryMatch||label.textContent.toLowerCase().includes(term);
        if(hit){delete label.dataset.settingsFiltered;found=true;}
        else label.dataset.settingsFiltered='';
      }
      section.hidden=!found;
      categories.children[index].setAttribute('aria-pressed','false');
      matches+=Number(found);
    }
    empty.hidden=matches>0;
  });
  showCategory(selected);
}

document.addEventListener('DOMContentLoaded', () => {
  try {
    if (!byId('drive').querySelector('.start').onclick) throw new Error('Game menu did not initialize.');
    buildNavigation();
    buildDrive();
    buildGarage();
    buildSettings();
    bindGraphicsBackend();
    bindWindowsUpdates();
    byId('desktop-splash').hidden = true;
  } catch (error) {
    console.error(error);
    byId('desktop-splash').classList.add('desktop-boot-failed');
    byId('desktop-boot-status').textContent = 'The launcher could not open. Try reloading it.';
    const retry = byId('desktop-boot-retry');
    retry.hidden = false;
    retry.onclick = () => location.reload();
    retry.focus();
  }
});

async function bindGraphicsBackend(){
  if(!window.gtGraphics)return;
  const row=panel('label','','<span>Graphics API<small>Checking graphics driver…</small></span>'+
    '<select id="graphics-backend" disabled><option value="d3d11">DirectX 11</option>'+
    '<option value="d3d11on12">DirectX 12 (11On12)</option></select>');
  row.htmlFor='graphics-backend';
  byId('quality').closest('label').before(row);
  const select=row.querySelector('select'), note=row.querySelector('small');
  let saved;
  try{saved=await window.gtGraphics.read();}
  catch{note.textContent='Graphics preference unavailable.';return;}
  select.value=saved;
  const gl=document.createElement('canvas').getContext('webgl2');
  const debug=gl?.getExtension('WEBGL_debug_renderer_info');
  const device=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):'';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  const active=/Direct3D11on12/i.test(device)?'d3d11on12':/Direct3D11/i.test(device)?'d3d11':'';
  const current=active?'Active now · '+select.querySelector('[value="'+active+'"]').textContent:'Driver selected by system';
  function describe(changed){
    note.textContent=current+(changed&&active!==saved?'. Saved. Restart GT 1:1 to switch.':
      active&&active!==saved?'. Requested mode is inactive.':'. Changes apply after restart.');
  }
  describe(false);
  select.disabled=false;
  select.addEventListener('change',async()=>{
    select.disabled=true;
    try{saved=await window.gtGraphics.save(select.value);describe(true);}
    catch{select.value=saved;note.textContent='Could not save. Your previous selection is unchanged.';}
    finally{select.disabled=false;}
  });
}

function bindWindowsUpdates() {
  const updates = window.apexUpdates;
  if (!updates) return;
  const section = byId('desktop-updates');
  const status = byId('desktop-update-status');
  const progress = byId('desktop-update-progress');
  const check = byId('desktop-update-check');
  const install = byId('desktop-update-install');
  const pause=byId('desktop-update-pause');
  const shortcut=panel('button','desktop-secondary desktop-update-shortcut','Updates');
  shortcut.type='button';
  shortcut.onclick=()=>{
    selectedTab('settings').click();
    const tab=byId('open-windows-updates');
    tab.click();
    tab.focus();
  };
  document.querySelector('.desktop-sidebar-footer').prepend(shortcut);
  const automatic = panel('label', '', `<span>Automatic updates</span>
    <select aria-label="Automatic updates"><option value="on">Download and restart in menu</option>
      <option value="off">Check only</option></select>`);
  section.insertBefore(automatic, status);
  const policy = automatic.querySelector('select');
  const later = panel('button','desktop-secondary','Restart later');
  later.type = 'button';
  later.hidden = true;
  shortcut.after(later);
  const key = 'gt.windows.automatic';
  try { if (localStorage.getItem(key) === 'off') policy.value = 'off'; } catch {}
  const inMenu = () => !byId('menu').hidden && byId('game').hidden;
  let countdown, deferred = false, ready, downloading = false;
  function postpone() {
    clearInterval(countdown);
    countdown = undefined;
    deferred = true;
    later.hidden = true;
    if (ready) {
      shortcut.textContent = 'Restart to update';
      status.textContent = `Version ${ready} verified. Restart when you're ready.`;
      install.textContent = 'Restart and install';
      install.hidden = false;
      install.disabled = false;
    }
  }
  later.onclick = postpone;
  policy.onchange = () => {
    try { localStorage.setItem(key,policy.value); } catch {}
    if (policy.value === 'off') {
      postpone();
      if (downloading) void updates.pause();
    } else deferred = false;
  };
  new MutationObserver(() => {
    if (!inMenu()) {
      if (countdown) postpone();
      if (downloading) void updates.pause();
    }
  }).observe(byId('menu'), {attributes:true,attributeFilter:['hidden']});
  async function restart() {
    postpone();
    if (!inMenu()) return;
    const menu = byId('menu');
    menu.inert = true;
    shortcut.textContent = 'Preparing Setup…';
    status.textContent = 'Preparing Windows Setup. GT 1:1 will reopen after installation.';
    try {
      await updates.restart();
    } catch {
      menu.inert = false;
      ready = undefined;
      check.disabled = install.disabled = false;
      shortcut.textContent = 'Retry update';
      install.textContent = 'Retry update';
      status.textContent = 'Windows could not start Setup. Your game is still open. Retry or use Download Windows installer.';
    }
  }
  function scheduleRestart() {
    if (!inMenu() || document.hidden || deferred || policy.value === 'off') return postpone();
    let seconds = 15;
    later.hidden = false;
    function tick() {
      if (!inMenu() || document.hidden) return postpone();
      if (!seconds) return void restart();
      shortcut.textContent = `Restart in ${seconds}s`;
      status.textContent = `Version ${ready} verified. Restarting in ${seconds--} seconds. Select Restart later to keep playing.`;
    }
    countdown = setInterval(tick, 1000);
    tick();
  }
  updates.onProgress((received, size, phase) => {
    progress.max = size;
    progress.value = received;
    pause.hidden=phase==='verify';
    shortcut.textContent = phase === 'download' ? `Updating · ${Math.floor(100 * received / size)}%` : 'Verifying…';
    status.textContent = phase==='download'
      ? `Downloading update · ${Math.floor(100 * received / size)}% · ${(received/1048576).toFixed(0)} of ${(size/1048576).toFixed(0)} MiB`
      : 'Verifying the downloaded installer…';
  });
  pause.onclick=()=>{pause.hidden=true;void updates.pause();};
  async function checkRelease(auto) {
    if (check.disabled || ready) return;
    check.disabled = true;
    let start = false;
    status.textContent = 'Checking GitHub for updates…';
    try {
      const {installed, available, offline, retryOnly} = await updates.check();
      document.querySelector('.system-label').textContent = `Windows edition · ${gtEditionName(installed)} ${installed}`;
      status.textContent = offline ? `Installed ${installed} · Can't reach GitHub right now` :
        retryOnly ? `Installed ${installed} · Version ${available} did not finish installing. Retry when ready.` :
        available ? `Installed ${installed} · Version ${available} available` : `Version ${installed} is up to date.`;
      install.hidden = !available;
      shortcut.textContent=retryOnly?'Retry update':available?`Update to ${gtEditionName(available)} ${available}`:'Updates';
      start = auto && available && !offline && !retryOnly && !deferred &&
        policy.value === 'on' && inMenu() && !document.hidden;
    } catch {
      status.textContent = 'Could not check for an update. Try again online.';
    } finally {
      check.disabled = false;
    }
    if (start) await download(true);
  }
  async function download(auto) {
    downloading = true;
    check.disabled = install.disabled = true;
    progress.hidden = false;
    progress.removeAttribute('value');
    status.textContent = 'Connecting to GitHub…';
    pause.hidden=false;
    try {
      const result=await updates.install();
      if(result?.interrupted){
        deferred = true;
        shortcut.textContent = 'Resume update';
        status.textContent='Download interrupted. Resume to continue from the saved progress.';
        install.textContent='Resume download';
        check.disabled=install.disabled=false;
      } else {
        ready = result.ready;
        if (auto) scheduleRestart();
        else await restart();
      }
    } catch {
      deferred = true;
      shortcut.textContent = 'Retry update';
      status.textContent = 'Setup could not finish. Retry to resume the download or verify Setup again.';
      check.disabled = install.disabled = false;
    } finally {
      downloading = false;
      pause.hidden=true;
    }
  };
  check.onclick = () => checkRelease(false);
  install.onclick = () => ready ? restart() : download(false);
  void checkRelease(true);
  setInterval(()=>{
    if(!document.hidden && inMenu())void checkRelease(true);
  },15*60_000);
}
