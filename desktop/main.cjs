const { app, BrowserWindow, net, protocol } = require('electron');
const { join, resolve, relative, isAbsolute, sep } = require('node:path');
const { pathToFileURL } = require('node:url');

const scheme = 'apex';
const origin = 'apex://game';
const smoke = process.argv.includes('--smoke-test');

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

function serveGame(request) {
  const url = new URL(request.url);
  if (url.protocol !== scheme + ':' || url.host !== 'game') return new Response(null, { status: 404 });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  try {
    const root = app.isPackaged ? join(process.resourcesPath, 'game') : join(__dirname, '..', 'dist');
    const pathname = decodeURIComponent(url.pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    const inside = relative(root, file);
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
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(origin + '/')) event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _name, reply) => reply(false));
  await window.loadURL(origin + '/');
  if (smoke) {
    const result = await window.webContents.executeJavaScript(`
      Promise.all([
        fetch('/assets/manhattan/world.json.gz').then(r => r.arrayBuffer()),
        import('/data.js'),
      ]).then(([map, data]) => {
        const bytes = new Uint8Array(map);
        return document.title.includes('Apex Motorworld') &&
          bytes[0] === 31 && bytes[1] === 139 && data.cars.some(car => car.id === 'c44');
      })
    `);
    app.exit(result ? 0 : 1);
  }
}

app.whenReady().then(async () => {
  protocol.handle(scheme, serveGame);
  await openGame();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) openGame().catch(console.error);
  });
}).catch(error => { console.error(error); app.exit(1); });

if (smoke) setTimeout(() => app.exit(1), 25000).unref();
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
