const { spawn } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, readFile, rename, rm, stat, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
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
      Number.isSafeInteger(candidate.size) && candidate.size > 0 && candidate.size < 2 ** 31);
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

// A spawned PowerShell process may still fail to parse its script or read the
// installer. Keep the game open until the helper confirms a second checksum.
async function handoff(config, helperPath = join(__dirname, 'restart-update.ps1')) {
  const ticket = randomBytes(16).toString('hex');
  const ready = join(config.state, ticket + '.ready');
  const helper = await readFile(helperPath, 'utf8');
  const data = Buffer.from(JSON.stringify({...config, ticket})).toString('base64');
  // Detached Windows PowerShell can silently exit without running a script.
  // Give it a hidden command host that survives the game's process tree.
  // Pass only a fixed bootstrap to cmd, keeping paths and release metadata
  // out of shell parsing and below its 8191 character command-line limit.
  const bootstrap = '$source=$env:GT_UPDATE_SOURCE; Remove-Item Env:GT_UPDATE_SOURCE; & ([scriptblock]::Create($source))';
  const command = Buffer.from(bootstrap, 'utf16le').toString('base64');
  const args = '""%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -EncodedCommand ' + command + '"';
  const child = spawn(join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/s', '/c', args], {
    cwd: config.state, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments:true,
    env: {...process.env, GT_UPDATE_SOURCE:helper.replace('__UPDATE_DATA__', data)},
  });
  let failure;
  child.once('error', error => { failure = error; });
  child.once('exit', () => { failure ??= new Error('Windows could not start the update helper.'); });
  try {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      if (failure) throw failure;
      const status = await readFile(ready, 'utf8').catch(error => {
        if (error.code !== 'ENOENT' && error.code !== 'EBUSY') throw error;
      });
      if (status === config.version) {
        await writeFile(join(config.state, ticket + '.commit'), config.version);
        child.unref();
        return child;
      }
      await sleep(150);
    }
    throw new Error('Windows was unable to prepare the update in time.');
  } catch (error) {
    if (child.pid && !failure) child.kill();
    throw error;
  } finally {
    await rm(ready, {force:true}).catch(() => {});
  }
}

function register({app, ipcMain, window}) {
  const installed = app.getVersion();
  const state = join(process.env.LOCALAPPDATA, 'GT 101');
  const blocked = join(state, 'failed-update.txt');
  const smoke = process.argv.includes('--smoke-test');
  let ticket = process.argv.find(arg => /^--gt-updated=[a-f0-9]{32}$/.test(arg))?.split('=')[1];
  let offered, verified, busy = false, activeDownload, confirming;
  async function confirmStartup(id) {
    // Older helpers read the receipt as soon as its name appears.
    const receipt = join(state, id + '.launched');
    const temp = receipt + '.' + process.pid + '.tmp';
    try {
      await writeFile(temp, installed);
      await rename(temp, receipt);
      ticket = undefined;
    } finally {
      await rm(temp, {force:true}).catch(() => {});
      confirming = undefined;
    }
  }
  function authorize(event) {
    const contents = window()?.webContents;
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame ||
        !event.senderFrame.url.startsWith('apex://game/')) throw new Error('Update controls are restricted to the launcher.');
  }

  ipcMain.handle('apex-update-check', async event => {
    authorize(event);
    // Only the packaged launcher's initialized UI sends this request. Never
    // acknowledge success just because the process was created or a file exists.
    if (ticket) await (confirming ??= confirmStartup(ticket));
    if (smoke) return {installed, available:null};
    if (busy) return {installed, available: offered?.version ?? null};
    try{
      const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`,
        {signal: AbortSignal.timeout(12_000), headers: {Accept: 'application/vnd.github+json'}});
      if(!response.ok)throw new Error('GitHub could not check for an update.');
      offered=identify(await response.json(),installed);
      const previous = await readFile(blocked, 'utf8').catch(() => '');
      return {installed,available:offered?.version??null,retryOnly:previous.trim() === offered?.version};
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
        window()?.setProgressBar(phase==='verify' ? 2 : bytes / size);
        if(!event.sender.isDestroyed())event.sender.send('apex-update-progress',bytes,size,phase);
      });
      verified = {staged, release};
      return {ready:release.version};
    } catch (error) {
      if(download.signal.aborted)return {interrupted:true};
      throw error;
    } finally {
      window()?.setProgressBar(-1);
      clearTimeout(idle);
      app.removeListener('before-quit',cancel);
      busy = false;
      activeDownload=undefined;
    }
  });

  ipcMain.handle('apex-update-restart', async event => {
    authorize(event);
    if (!verified || verified.release !== offered || busy || smoke) throw new Error('Verify Setup again.');
    busy = true;
    const {staged, release} = verified;
    try {
      // Only a successful launch clears this guard. A failed install must not
      // automatically close the same older build again on its next launch.
      await writeFile(blocked, release.version);
      event.sender.session.flushStorageData();
      await handoff({pid: process.pid, current: process.execPath, staged, sha: release.sha,
        state, version: release.version, relaunch:true});
      setImmediate(() => app.quit());
    } catch (error) {
      busy = false;
      throw error;
    }
  });
}

module.exports = {register,fetchSetup,identify,handoff};
