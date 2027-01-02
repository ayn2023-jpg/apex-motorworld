const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } = require('electron');
const { join, resolve, relative, isAbsolute, sep } = require('node:path');
const { pathToFileURL } = require('node:url');
const { appendFileSync, existsSync, mkdirSync, mkdtempSync } = require('node:fs');

const scheme = 'apex';
const origin = 'apex://game';
const releases = 'https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe';
const title = 'GT 1:1';
const assetCredits = origin + '/assets/credits.txt';
const smoke = process.argv.includes('--smoke-test');
let gameWindow;
app.setName('GT 1-1');
// Opt in before Chromium starts its GPU process. On some Windows drivers
// ANGLE's desktop GL backend creates a valid context but presents black frames.
if(process.platform==='win32'&&process.argv.includes('--gt-opengl')&&!app.commandLine.hasSwitch('use-angle')){
  app.commandLine.appendSwitch('use-angle','gl');
  // DirectComposition can corrupt the OpenGL swap chain on Windows.
  app.commandLine.appendSwitch('disable-direct-composition');
}
const previousProfile=join(app.getPath('appData'),'Apex Motorworld');
if(smoke){
  const fixture=process.argv.includes('--seed-profile')||process.argv.includes('--check-profile');
  if(fixture&&!/^[a-f0-9]{32}$/i.test(process.env.GT_PROFILE_RUN||''))throw new Error('Invalid test profile ID.');
  app.setPath('userData',fixture?join(app.getPath('temp'),'gt11-smoke-'+process.env.GT_PROFILE_RUN):
    mkdtempSync(join(app.getPath('temp'),'gt11-smoke-')));
}
else if(existsSync(previousProfile))app.setPath('userData',previousProfile);
// ANGLE chooses a backend when Chromium starts, before the launcher loads.
if(process.platform==='win32'){
  const {readFileSync,writeFileSync}=require('node:fs');
  const file=join(app.getPath('userData'),'graphics-backend.txt');
  const defaults='d3d11';
  let selected=defaults;
  try{
    if(readFileSync(file,'utf8').trim()==='d3d11on12')selected='d3d11on12';
  }catch(error){if(error.code!=='ENOENT')console.warn('Graphics preference unavailable');}
  if(!app.commandLine.hasSwitch('use-angle'))app.commandLine.appendSwitch('use-angle',selected);
  ipcMain.handle('gt-resources', event=>{
    if(event.sender!==gameWindow?.webContents||event.senderFrame!==event.sender.mainFrame||
       !event.senderFrame.url.startsWith(origin+'/'))throw Error('Unknown graphics caller');
    const os=require('node:os');
    return {threads:os.availableParallelism(),totalGB:Math.ceil(os.totalmem()/2**30),freeGB:Math.floor(os.freemem()/2**30)};
  });
  ipcMain.handle('gt-graphics', (event,value)=>{
    if(event.sender!==gameWindow?.webContents||event.senderFrame!==event.sender.mainFrame||
        !event.senderFrame.url.startsWith(origin+'/'))throw Error('Unknown graphics settings caller');
    if(value!==undefined){
      if(value!==defaults&&value!=='d3d11on12')throw Error('Unsupported graphics mode');
      writeFileSync(file,value,'utf8');
      selected=value;
    }
    return selected;
  });
}
function reportRendererFailure(reason,code){
  try{
    const folder=app.getPath('logs');
    mkdirSync(folder,{recursive:true});
    appendFileSync(join(folder,'launcher.log'),`${new Date().toISOString()} Renderer ${reason} (${code})\n`);
  }catch(error){console.error(error);}
}
if (app.isPackaged && process.platform === 'win32') {
  require('./windows-updates.cjs').register({app, ipcMain, window: () => gameWindow});
}

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

let survey;
async function readSurvey(root,key,head) {
  const fs=require('node:fs/promises');
  survey??=fs.readFile(join(root,'survey-index.json'),'utf8').then(async raw=>{
    const index=JSON.parse(raw);
    const file=await fs.open(join(root,'survey.pak'),'r');
    return {index,file};
  }).catch(error=>{survey=null;throw error});
  const {index,file}=await survey;
  if(!Object.hasOwn(index,key))return new Response(null,{status:404});
  const [offset,size]=index[key];
  const data=head?null:Buffer.alloc(size);
  if(!head){
    // Concurrent requests share one handle. Never seek its global cursor.
    for(let n=0;n<size;){
      const {bytesRead}=await file.read(data,n,size-n,offset+n);
      if(!bytesRead)throw Error('Truncated survey pack');
      n+=bytesRead;
    }
  }
  return new Response(data,{headers:{'Content-Type':'application/octet-stream','Content-Length':String(size)}});
}
async function serveGame(request) {
  const url = new URL(request.url);
  if (url.protocol !== scheme + ':' || url.host !== 'game') return new Response(null, { status: 404 });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  try {
    const pathname = decodeURIComponent(url.pathname);
    const gameRoot = app.isPackaged ? join(process.resourcesPath, 'game') : join(__dirname, '..', 'dist');
    const file = resolve(gameRoot, '.' + (pathname === '/' ? '/index.html' : pathname));
    const inside = relative(gameRoot, file);
    if (!inside || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) {
      return new Response(null, { status: 404 });
    }
    if(app.isPackaged && inside.endsWith('.bin.gz')){
      return await readSurvey(gameRoot,inside.split(sep).join('/'),request.method==='HEAD');
    }
    if(/^survey(?:\.pak|-index\.json)$/i.test(inside))return new Response(null,{status:404});
    return net.fetch(pathToFileURL(file).href, {
      method: request.method,
      headers: request.headers.has('range') ? { Range: request.headers.get('range') } : {},
    }).catch(() => new Response(null, { status: 404 }));
  } catch {
    return new Response(null, { status: 400 });
  }
}

async function openGame() {
  const window = new BrowserWindow({
    title,
    icon: app.isPackaged ? join(__dirname, 'grand-touring.ico') : join(__dirname, '..', 'site', 'grand-touring.ico'),
    width: 1456,
    height: 920,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#0c1118',
    autoHideMenuBar: true,
    show: !smoke,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      ...(app.isPackaged && process.platform === 'win32' ? {preload: join(__dirname, 'preload.cjs')} : {}),
    },
  });
  gameWindow = window;
  window.once('closed', () => { gameWindow = null; });
  window.on('page-title-updated', event => event.preventDefault());
  let recoveryPending=false;
  async function recover(reason,code){
    if(smoke||recoveryPending||window.isDestroyed())return;
    recoveryPending=true;
    reportRendererFailure(reason,code);
    try{
      const {response}=await dialog.showMessageBox(window,{
        type:'warning',title,message:'The game renderer stopped responding.',
        detail:'You can return to the launcher without changing your settings.',
        buttons:['Return to launcher','Close game'],defaultId:0,cancelId:1,
      });
      if(window.isDestroyed())return;
      if(response===0)await window.loadURL(origin+'/');
      else window.destroy();
    }catch(error){startupFailed(error);}
    finally{recoveryPending=false;}
  }
  window.webContents.on('render-process-gone',(_event,details)=>void recover(details.reason,details.exitCode));
  window.on('unresponsive',()=>void recover('unresponsive',0));
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url === assetCredits) return { action: 'allow' };
    if (url === releases) shell.openExternal(releases).catch(console.error);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(origin + '/')) event.preventDefault();
  });
  await window.loadURL(origin + '/');
  if (smoke) {
    // The previous install seeds 87 mph on the 319 km/h Vesper, which rounds to 44%.
    if(process.argv.includes('--seed-profile')){
      await window.webContents.executeJavaScript(`
        for(const [id,value] of [['units','mph'],['volume','39'],['profile-cruisePercent','44']]){
          const field=document.getElementById(id);
          field.value=value;
          field.dispatchEvent(new Event('input',{bubbles:true}));
        }
      `);
      await window.webContents.session.flushStorageData();
      app.quit();return;
    }
    if(process.argv.includes('--check-profile')){
      const restored=await window.webContents.executeJavaScript(`
        document.getElementById('units').value==='mph' &&
        document.getElementById('volume').value==='39' &&
        document.getElementById('profile-cruisePercent').value==='44'
      `);
      if(!restored)throw new Error('Driver profile lost during installation.');
    }
    const result = await window.webContents.executeJavaScript(`
      Promise.all([
        fetch('/assets/manhattan/world.json.gz').then(r => r.arrayBuffer()),
        import('/data.js'),
        import('/cars.js'),
        import('/worldStreamer.js'),
        import('/vendor/three.module.js'),
      ]).then(async ([map, data, visuals, world, THREE]) => {
        const bytes = new Uint8Array(map);
        const tile=await fetch('/assets/manhattan/shore-depth.bin.gz');
        const raw=await tile.arrayBuffer();
        if(!tile.ok||raw.byteLength<100000||new Uint8Array(raw)[0]!==31)throw Error('NYC pack unavailable');
        await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        await import('/sim.js');
        document.querySelector('[data-tab="settings"]').click();
        const desktopReady = (
          document.querySelector('#desktop-splash').hidden &&
          document.querySelector('.desktop-sidebar') &&
          document.querySelector('.desktop-settings .desktop-audio')
        );
        if (!desktopReady || document.title !== 'GT 1:1' ||
            document.getElementById('settings').hidden || bytes[0] !== 31 || bytes[1] !== 139) {
          throw new Error('The original launcher or bundled New York assets did not load.');
        }
        if (!document.getElementById('lightingStyle') || !document.querySelector('.settings-search input') ||
            document.getElementById('room-region').options.length!==3 ||
            (${app.isPackaged && process.platform === 'win32'} && !document.querySelector('.desktop-update-shortcut'))) {
          throw new Error('Launcher settings or installed update shortcut are missing.');
        }
        const ids = data.cars.filter(car => car.importedLength);
        if (ids.length !== 9 || document.querySelector('[data-gt-launch]') ||
            !world.destinations.some(place=>place[0]==='Miami') ||
            !world.destinations.some(place=>place[0]==='Minneapolis')) {
          throw new Error('Fleet entries or World destinations are missing.');
        }
        for (const car of ids) {
          const visual = await visuals.loadVehicleVisual(car, { cockpit: true });
          if(visual.size.width>2.75||visual.size.height>2.6)throw new Error('Oversized vehicle envelope on '+car.id);
          if(car.id!=='mustang'&&!visual.root.getObjectByName('Original steering assembly')?.children.length)
            throw new Error('Missing original steering geometry on '+car.id);
          const wheel = visual.root.getObjectByName('Wheel_FL');
          const spinner = wheel?.parent;
          if (!spinner || ['FL', 'FR', 'RL', 'RR'].some(side => !visual.root.getObjectByName('Wheel_' + side))) {
            throw new Error('Missing wheel rig on ' + car.id);
          }
          for(const side of ['FL','FR','RL','RR']){
            const node=visual.root.getObjectByName('Wheel_'+side);
            const hub=node.getWorldPosition(new THREE.Vector3());
            const center=new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3());
            if(hub.distanceTo(center)>.16)throw new Error('Displaced wheel mesh on '+car.id+' '+side);
          }
          const spin = spinner.rotation.x;
          const alignment = spinner.parent.quaternion.clone();
          visual.update({v: 10, steer: .2, brake: 0, gear: 1}, 0, .016, 1, {});
          if (!Number.isFinite(visual.size.length) || spinner.rotation.x === spin ||
              spinner.parent.quaternion.equals(alignment)) {
            throw new Error('Wheel animation or geometry failed on ' + car.id);
          }
          if(car.id==='tesla-model-x'){
            const wheelGroup=visual.root.getObjectByName('Original steering assembly');
            if(!wheelGroup||Math.abs(wheelGroup.quaternion.w)>.999999||visual.driver.x*wheelGroup.position.x<=0)
              throw new Error('Model X steering or driver position failed.');
            const trim=await import('/vehicle-trim.js');
            const door=visual.root.getObjectByName('Door_RL');
            const height=()=>{
              visual.root.updateMatrixWorld(true);
              return new THREE.Box3().setFromObject(door).getCenter(new THREE.Vector3()).y;
            };
            const closed=height();
            trim.setModelXDoors(visual.doors,0,1);
            const open=height();
            trim.setModelXDoors(visual.doors,0,0);
            if(open-closed<.25||Math.abs(height()-closed)>.001)throw new Error('Model X rear hinge geometry failed.');
          }
          const textures = new Set();
          visual.root.traverse(node => {
            node.geometry?.dispose();
            for (const mat of [].concat(node.material ?? [])) {
              for (const value of Object.values(mat)) if (value?.isTexture) textures.add(value);
              mat.dispose();
            }
          });
          for (const texture of textures) texture.dispose();
        }
        return true;
      })
    `);
    app.exit(result ? 0 : 1);
  }
}

function startupFailed(error) {
  console.error(error);
  if (!smoke) dialog.showErrorBox('GT 1:1 could not open', error.message);
  app.exit(1);
}

if (smoke || app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!gameWindow) return;
    if (gameWindow.isMinimized()) gameWindow.restore();
    gameWindow.focus();
  });
  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('GrandTouring11.Windows');
    protocol.handle(scheme, serveGame);
    // Only identify the bundled atlas with its providers. Never change arbitrary user requests.
    const providers=['basemap.nationalmap.gov','s3.amazonaws.com','services.arcgisonline.com',
      'tiles.openfreemap.org','tile.opentopomap.org','tile.openstreetmap.org','tiles.versatiles.org',
      'a.tiles.openrailwaymap.org','planetarycomputer.microsoft.com'];
    session.defaultSession.webRequest.onBeforeSendHeaders({urls:providers.map(host=>'https://'+host+'/*')},(details,reply)=>{
      const h=details.requestHeaders;
      for(const key in h)if(/^(user-agent|referer)$/i.test(key))delete h[key];
      h['User-Agent']='GrandTouring/'+app.getVersion()+' (+https://github.com/ayn2023-jpg/apex-motorworld)';
      h.Referer='https://github.com/ayn2023-jpg/apex-motorworld/';
      reply({requestHeaders:h});
    });
    session.defaultSession.setPermissionRequestHandler((contents, permission, reply, details) => {
      reply(permission === 'fullscreen' && contents === gameWindow?.webContents &&
        details.isMainFrame && details.requestingUrl?.startsWith(origin + '/') === true);
    });
    await openGame();
    app.on('activate', () => {
      if (!gameWindow) openGame().catch(startupFailed);
    });
  }).catch(startupFailed);
} else {
  app.quit();
}

if (smoke) setTimeout(() => app.exit(1), 180000).unref();
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
