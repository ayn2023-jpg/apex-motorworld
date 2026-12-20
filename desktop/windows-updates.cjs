const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, readFile, rm, stat } = require('node:fs/promises');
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

async function fetchSetup(release,staged,signal,activity,progress){
  const existing=await stat(staged).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  let bytes=existing?.size??0;
  if(bytes>release.size){
    await rm(staged);
    bytes=0;
  }
  if(bytes<release.size){
    activity();
    const request={signal,headers:bytes?{Range:`bytes=${bytes}-`}:{}};
    const response=await fetch(release.url,request);
    if(!response.ok||!response.body)throw new Error('Setup download failed.');
    if(response.status===206){
      const range=response.headers.get('content-range');
      if(range!==`bytes ${bytes}-${release.size-1}/${release.size}`){
        await response.body.cancel();
        await rm(staged,{force:true});
        throw new Error('Setup resume range changed.');
      }
    }else bytes=0;
    let lastProgress=0;
    progress(bytes,release.size,'download');
    await pipeline(Readable.fromWeb(response.body),new Transform({
      transform(chunk,_encoding,callback){
        activity();
        bytes+=chunk.length;
        if(bytes>release.size)return callback(new Error('Setup is larger than expected.'));
        const now=Date.now();
        if(bytes===release.size||now-lastProgress>=125){
          progress(bytes,release.size,'download');
          lastProgress=now;
        }
        callback(null,chunk);
      },
    }),createWriteStream(staged,{flags:bytes?'a':'w'}),{signal});
  }
  if(bytes!==release.size)throw new Error('Setup download is incomplete.');
  progress(bytes,release.size,'verify');
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(staged,{signal})){activity();hash.update(chunk);}
  if(hash.digest('hex')!==release.sha){
    await rm(staged,{force:true});
    throw new Error('Setup failed verification.');
  }
}

function register({app, ipcMain, window}) {
  const installed = app.getVersion();
  let offered, busy = false, activeDownload;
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

  ipcMain.handle('apex-update-pause',event=>{
    authorize(event);
    activeDownload?.abort();
  });

  ipcMain.handle('apex-update-install', async event => {
    authorize(event);
    if (!offered || busy) throw new Error('No update is ready to install.');
    const release = offered;
    const state = join(process.env.LOCALAPPDATA, 'GT 101');
    const staged = join(state, `gt-setup-${release.version}-${release.sha.slice(0,16)}.exe`);
    busy = true;
    const download=new AbortController();
    activeDownload=download;
    let idle;
    function resetTimeout(){
      clearTimeout(idle);
      idle=setTimeout(()=>download.abort(),45_000);
    }
    const cancel=()=>download.abort();
    app.once('before-quit',cancel);
    try {
      await mkdir(state, {recursive: true});
      await fetchSetup(release,staged,download.signal,resetTimeout,(bytes,size,phase)=>{
        if(phase==='verify')activeDownload=undefined;
        if(!event.sender.isDestroyed())event.sender.send('apex-update-progress',bytes,size,phase);
      });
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
      if(download.signal.aborted)return {interrupted:true};
      throw error;
    } finally {
      clearTimeout(idle);
      app.removeListener('before-quit',cancel);
      busy = false;
      activeDownload=undefined;
    }
  });
}

module.exports = {register,fetchSetup};
