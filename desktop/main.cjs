const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } = require('electron');
const { join, resolve, relative, isAbsolute, sep } = require('node:path');
const { pathToFileURL } = require('node:url');

const scheme = 'apex';
const origin = 'apex://game';
const releases = 'https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe';
const title = 'Apex Motorworld GT 1:1';
const assetCredits = origin + '/assets/credits.txt';
const smoke = process.argv.includes('--smoke-test');
let gameWindow;
app.setName('Apex Motorworld');
if (app.isPackaged && process.platform === 'win32') {
  require('./windows-updates.cjs').register({app, ipcMain, window: () => gameWindow});
}

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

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
    const result = await window.webContents.executeJavaScript(`
      Promise.all([
        fetch('/assets/manhattan/world.json.gz').then(r => r.arrayBuffer()),
        import('/data.js'),
        import('/cars.js'),
        import('/gt-source.js'),
      ]).then(async ([map, data, visuals, editions]) => {
        const bytes = new Uint8Array(map);
        document.querySelector('[data-tab="settings"]').click();
        const desktopReady = (
          document.querySelector('#desktop-splash').hidden &&
          document.querySelector('.desktop-sidebar') &&
          document.querySelector('.desktop-settings .desktop-audio')
        );
        if (!desktopReady || !document.title.includes('Apex Motorworld') ||
            document.getElementById('settings').hidden || bytes[0] !== 31 || bytes[1] !== 139) {
          throw new Error('The original launcher or bundled New York assets did not load.');
        }
        const ids = data.cars.filter(car => car.importedLength);
        if (ids.length !== 9 || document.querySelectorAll('[data-gt-launch]').length < 3) {
          throw new Error('Fleet entries or city demo buttons missing.');
        }
        for (const city of ['miami', 'minneapolis', 'nyc']) {
          await editions.gtPack(city);
        }
        for (const car of ids) {
          const visual = await visuals.loadVehicleVisual(car, { cockpit: true });
          const wheel = visual.root.getObjectByName('Wheel_FL');
          const spinner = wheel?.parent;
          if (!spinner || ['FL', 'FR', 'RL', 'RR'].some(side => !visual.root.getObjectByName('Wheel_' + side))) {
            throw new Error('Missing wheel rig on ' + car.id);
          }
          const spin = spinner.rotation.x;
          const alignment = spinner.parent.quaternion.clone();
          visual.update({v: 10, steer: .2, brake: 0, gear: 1}, 0, .016, 1, {});
          if (!Number.isFinite(visual.size.length) || spinner.rotation.x === spin ||
              spinner.parent.quaternion.equals(alignment)) {
            throw new Error('Wheel animation or geometry failed on ' + car.id);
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
  if (!smoke) dialog.showErrorBox('Apex Motorworld could not open', error.message);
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
