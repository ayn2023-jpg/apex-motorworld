'use strict';

const byId = id => document.getElementById(id);
const selectedText = id => byId(id).selectedOptions[0]?.textContent ?? '';
const selectedTab = tab => document.querySelector(`[data-tab="${tab}"]`);
const maps = {
  manhattan: 'assets/manhattan/map.webp',
  sapporo: 'assets/sapporo/map.png',
  mutsu: 'assets/mutsu/map.png',
  ajigasawa: 'assets/ajigasawa/map.png',
  morioka: 'assets/morioka/map.png',
  miyako: 'assets/miyako/map.png',
  muroran: 'assets/muroran/map.png',
  sarabetsu: 'assets/sarabetsu/map.png',
  alpine: 'assets/alpine.jpg',
  canyon: 'assets/canyon.jpg',
  coast: 'assets/coast.jpg',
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
  hero.querySelector('h1').replaceChildren(byId('drive-region'));
  hero.querySelector('.city-coordinate').setAttribute('aria-hidden', 'true');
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
    drive.querySelector('.mode-picker'), byId('city-options'), byId('sapporo-options'),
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
    <li><kbd>Esc</kbd> Pause</li>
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
    <li>Stream starting area</li>
    <li>Render first frame</li>
  `);
  stages.setAttribute('aria-label', 'Loading stages');
  card.querySelector('.brandmark').after(identity);
  byId('loading-note').after(stages);
  const retry = panel('button', 'desktop-secondary desktop-load-retry', 'Retry with Balanced graphics');
  retry.type = 'button';
  retry.hidden = true;
  retry.onclick = () => {
    byId('cancel-load').click();
    const values = {ultraFx:'off',quality:'balanced', resolution:'720', viewDistance:'compact', frameLimit:'30'};
    for (const [id, value] of Object.entries(values)) {
      byId(id).value = value;
      byId(id).dispatchEvent(new Event('input', { bubbles: true }));
      byId(id).dispatchEvent(new Event('change', { bubbles: true }));
    }
    options.querySelector('.start').click();
  };
  byId('cancel-load').before(retry);
  const messages = {
    engine: 'Starting the simulator and reading your local radio library.',
    world: 'Reading the selected map and preparing the starting location.',
    vehicle: 'Preparing your selected vehicle and the traffic fleet.',
    terrain: 'Preparing roads, weather and scenery around your starting point.',
    finalize: 'Starting the camera and drawing the first frame.',
    failed: 'Return to Settings and try Balanced graphics at 720p. Make sure hardware acceleration and WebGL 2 are available.',
  };

  function syncSession() {
    const track = drive.querySelector('[data-track].selected')?.dataset.track;
    const selectedMap = track === 'japan' ? byId('japanRegion').value : track === 'usa' ? 'manhattan' : track;
    const image = new URL(maps[selectedMap] ?? maps.manhattan, document.baseURI).href;
    hero.dataset.mapType = track === 'usa' || track === 'manhattan' || track === 'japan' ? 'map' : 'circuit';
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
  for (const id of ['japanRegion', 'resolution', 'weather']) byId(id).addEventListener('change', syncSession);
  syncSession();

  let currentStage = 0;
  const steps = ['engine', 'world', 'vehicle', 'terrain', 'finalize'];
  document.addEventListener('apex-session-load', ({ detail: stage }) => {
    const index = steps.indexOf(stage);
    if (index !== -1) currentStage = index;
    loading.dataset.stage = stage;
    identity.firstElementChild.textContent = stage === 'failed' ? 'Launch failed' : 'Session loading';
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
  const [display, driving] = panels.children;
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
  const sections = [display, driving, audio, content];
  for (const section of sections) {
    const tab = panel('button', 'desktop-secondary', section.querySelector('h2').textContent);
    tab.type = 'button';
    tab.onclick = () => {
      for (const [index, candidate] of sections.entries()) {
        candidate.hidden = candidate !== section;
        categories.children[index].setAttribute('aria-pressed', String(candidate === section));
      }
    };
    categories.append(tab);
  }
  categories.firstElementChild.click();
}

document.addEventListener('DOMContentLoaded', () => {
  try {
    if (!byId('drive').querySelector('.start').onclick) throw new Error('Game menu did not initialize.');
    buildNavigation();
    buildDrive();
    buildGarage();
    buildSettings();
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
