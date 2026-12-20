const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const { mkdir, readFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Readable, Transform } = require('node:stream');

const repo = 'ayn2023-jpg/apex-motorworld';
const versionPattern = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

// Keep comparison in safe integer range by comparing each version component.
function versionOrder(a, b) {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function identify(releases, installed) {
  return releases.flatMap(release => {
    const tag = release.tag_name;
    const version = /^grand-touring-v([^/]+)$/.exec(tag)?.[1];
    if (release.draft || release.prerelease || !versionPattern.test(version ?? '') ||
        versionOrder(version, installed) <= 0) return [];
    const url = `https://github.com/${repo}/releases/download/${tag}/Grand.Touring.Setup.exe`;
    const asset = release.assets.find(candidate => candidate.browser_download_url === url &&
      candidate.name === 'Grand.Touring.Setup.exe' && candidate.state === 'uploaded' &&
      /^sha256:[a-f0-9]{64}$/.test(candidate.digest ?? '') &&
      Number.isSafeInteger(candidate.size) && candidate.size > 0 && candidate.size < 2_000_000_000);
    return asset ? [{version, url, size: asset.size, sha: asset.digest.slice(7)}] : [];
  }).sort((a, b) => versionOrder(b.version, a.version))[0];
}

function register({app, ipcMain, window}) {
  const installed = app.getVersion();
  let offered, busy = false;
  function authorize(event) {
    const contents = window()?.webContents;
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame ||
        !event.senderFrame.url.startsWith('apex://game/')) throw new Error('Update controls are restricted to the launcher.');
  }

  ipcMain.handle('apex-update-check', async event => {
    authorize(event);
    if (busy) return {installed, available: offered?.version ?? null};
    try{
      const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`,
        {signal: AbortSignal.timeout(12_000), headers: {Accept: 'application/vnd.github+json'}});
      if(!response.ok)throw new Error('GitHub could not check for an update.');
      offered=identify(await response.json(),installed);
      return {installed,available:offered?.version??null};
    }catch{
      return {installed,available:offered?.version??null,offline:true};
    }
  });

  ipcMain.handle('apex-update-install', async event => {
    authorize(event);
    if (!offered || busy) throw new Error('No update is ready to install.');
    const release = offered;
    const state = join(process.env.LOCALAPPDATA, 'GT 101');
    const staged = join(state, `gt-setup-${randomUUID()}.exe`);
    busy = true;
    const download=new AbortController();
    let idle;
    function resetTimeout(){
      clearTimeout(idle);
      idle=setTimeout(()=>download.abort(),45_000);
    }
    const cancel=()=>download.abort();
    app.once('before-quit',cancel);
    try {
      await mkdir(state, {recursive: true});
      resetTimeout();
      const response = await fetch(release.url, {signal: download.signal});
      if (!response.ok || !response.body) throw new Error('Setup download failed.');
      const hash = createHash('sha256');
      let bytes = 0,lastProgress=0;
      await pipeline(Readable.fromWeb(response.body), new Transform({
        transform(chunk, _encoding, callback) {
          resetTimeout();
          bytes += chunk.length;
          if (bytes > release.size) return callback(new Error('Setup is larger than expected.'));
          hash.update(chunk);
          const now=Date.now();
          if((bytes===release.size||now-lastProgress>=125)&&!event.sender.isDestroyed()){
            event.sender.send('apex-update-progress',bytes,release.size);
            lastProgress=now;
          }
          callback(null, chunk);
        },
      }), createWriteStream(staged, {flags: 'wx'}));
      if (bytes !== release.size || hash.digest('hex') !== release.sha) throw new Error('Setup failed verification.');
      const helper = await readFile(join(__dirname, 'restart-update.ps1'), 'utf8');
      const configuration = Buffer.from(JSON.stringify({pid: process.pid, current: process.execPath,
        staged, sha: release.sha, state, version: release.version, relaunch: true})).toString('base64');
      const command = Buffer.from(helper.replace('__UPDATE_DATA__', configuration), 'utf16le').toString('base64');
      const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', command],
        {detached: true, stdio: 'ignore', windowsHide: true});
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      child.unref();
      setImmediate(() => app.quit());
    } catch (error) {
      await rm(staged, {force: true}).catch(() => {});
      throw error;
    } finally {
      clearTimeout(idle);
      app.removeListener('before-quit',cancel);
      busy = false;
    }
  });
}

module.exports = {register};
