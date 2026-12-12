const { app, BrowserWindow, dialog, net, protocol, session, shell } = require('electron');
const { join, resolve, relative, isAbsolute, sep } = require('node:path');
const { pathToFileURL } = require('node:url');

for(const feature of ['enable-webgl','enable-gpu-rasterization','ignore-gpu-blocklist'])app.commandLine.appendSwitch(feature);

const scheme = 'apex';
const origin = 'apex://game';
const releases = 'https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/ApexMotorworld-Setup.exe';
const assetCredits = origin + '/assets/credits.txt';
const smoke = process.argv.includes('--smoke-test');
let gameWindow;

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
    title: 'Apex Motorworld',
    width: 1456,
    height: 920,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#0c1118',
    autoHideMenuBar: true,
    show: !smoke,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  gameWindow = window;
  window.once('closed', () => { gameWindow = null; });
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
      ]).then(([map, data]) => {
        const bytes = new Uint8Array(map);
        document.querySelector('[data-tab="settings"]').click();
        const desktopReady = (
          document.querySelector('#desktop-splash').hidden &&
          document.querySelector('.desktop-sidebar') &&
          document.querySelector('.desktop-settings .desktop-audio')
        );
        return desktopReady && document.title.includes('Apex Motorworld') && !document.getElementById('settings').hidden &&
          bytes[0] === 31 && bytes[1] === 139 && data.cars.some(car => car.id === 'c44');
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

if (smoke) setTimeout(() => app.exit(1), 25000).unref();
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
