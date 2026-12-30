// Exercise the shipped PowerShell bootstrap against tiny isolated Windows
// programs. No real profile, installation directory or GitHub access needed.
const {execFileSync, spawn} = require('node:child_process');
const {createHash} = require('node:crypto');
const {once, EventEmitter} = require('node:events');
const {copyFile, mkdir, mkdtemp, readFile, rm, writeFile} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {setTimeout:sleep} = require('node:timers/promises');
const assert = require('node:assert/strict');
const {handoff, identify, register} = require('../desktop/windows-updates.cjs');

const release = version => ({
  tag_name: 'grand-touring-v' + version,
  assets: [{
    name: 'Grand.Touring.Setup.exe', size: 1024, state:'uploaded', digest:'sha256:' + 'a'.repeat(64),
    browser_download_url: 'https://github.com/ayn2023-jpg/apex-motorworld/releases/download/grand-touring-v' +
      version + '/Grand.Touring.Setup.exe',
  }],
});

async function verifyChecks(folder) {
  const invalid = release('4.0.0');
  invalid.assets[0].digest = null;
  const feed = [release('1.9.32'), release('1.9.9'), {...release('3.0.0'),prerelease:true},
    invalid, release('1.10.0')];
  assert.equal(identify(feed, '1.9.32').version, '1.10.0');
  assert.equal(identify(feed, '1.10.0'), undefined);
  process.env.LOCALAPPDATA = folder;
  const state = join(folder, 'GT 101');
  await mkdir(state);
  const ticket = '1'.repeat(32);
  process.argv.push('--gt-updated=' + ticket);
  const app = Object.assign(new EventEmitter(), {getVersion: () => '1.9.32'});
  const ipc = {};
  const sender = {mainFrame:{url:'apex://game/'}};
  register({app, ipcMain:{handle:(name,handler) => {ipc[name] = handler;}}, window:()=>({webContents:sender})});
  const event = {sender, senderFrame:sender.mainFrame};
  global.fetch = async () => Response.json(feed);
  await assert.rejects(ipc['apex-update-check']({...event,senderFrame:{url:'https://example.com/'}}), /restricted/);
  await assert.rejects(ipc['apex-update-restart'](event), /Verify Setup/);
  await writeFile(join(state, 'failed-update.txt'), '1.10.0');
  assert.equal((await ipc['apex-update-check'](event)).retryOnly, true);
  assert.equal(await readFile(join(state, ticket + '.launched'), 'utf8'), '1.9.32');
  await writeFile(join(state, 'failed-update.txt'), '1.9.33');
  assert.equal((await ipc['apex-update-check'](event)).retryOnly, false);
}

async function verifyHelper(folder) {
  const state = join(folder, 'GT 101');
  const source = join(folder, 'fixture.cs');
  const staged = join(state, 'test-setup.exe');
  const location = join(folder, 'Game folder');
  const current = join(location, 'Grand.Touring.exe');
  const marker = join(state, 'failed-update.txt');
  const helper = join(__dirname, '..', 'engine', 'restart-update.ps1');
  await mkdir(location);
  await writeFile(source, String.raw`
using System;
using System.IO;
class Fixture {
  static int Main(string[] args) {
    if (args[0].StartsWith("--gt-updated=")) {
      string ticket = args[0].Split('=')[1];
      using (var stream = new FileStream(Path.Combine(@"..\GT 101", ticket + ".launched"), FileMode.Create, FileAccess.Write, FileShare.None))
      using (var writer = new StreamWriter(stream)) {
        System.Threading.Thread.Sleep(800);
        writer.Write("1.10.0");
      }
      return 0;
    }
    foreach (string arg in args) if (arg.StartsWith("/DIR=")) {
      Directory.SetCurrentDirectory(arg.Substring(5));
      Directory.CreateDirectory("_internal");
      Directory.CreateDirectory(@"resources\app");
      File.WriteAllText(@"_internal\VERSION", "1.10.0");
      File.WriteAllText(@"resources\app\package.json", "{\"version\":\"1.10.0\"}");
      return 0;
    }
    return 1;
  }
}`);
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(compiler, ['/nologo','/target:winexe','/out:' + current, source], {windowsHide:true});
  await copyFile(current, staged);
  const sha = createHash('sha256').update(await readFile(staged)).digest('hex');
  const config = {current,staged,sha,state,version:'1.10.0',relaunch:true};
  await assert.rejects(handoff({...config, pid:process.pid, sha:'0'.repeat(64)}, helper), /update helper/);
  assert.match(await readFile(join(state, 'update-status.txt'), 'utf8'), /checksum/);
  await copyFile(current, staged);
  await writeFile(marker, config.version);
  // Real handoff from a process that must exit before Setup can run.
  const game = spawn(process.execPath, [__filename,'--fixture-parent',JSON.stringify(config)],
    {windowsHide:true,stdio:['pipe','pipe','inherit']});
  try {
    const completion = once(game,'exit');
    const result = await Promise.race([once(game.stdout,'data',{signal:AbortSignal.timeout(30_000)}),completion]);
    assert.equal(result[0]?.toString(),'ready');
    await assert.rejects(readFile(join(location,'_internal','VERSION')), {code:'ENOENT'});
    game.stdin.end();
    assert.equal((await completion)[0], 0);
    const deadline = Date.now() + 30_000;
    while ((await readFile(staged).catch(() => null)) && Date.now() < deadline) await sleep(200);
    assert.match(await readFile(join(state, 'update-status.txt'), 'utf8'), /1\.10\.0 installed successfully/);
    await assert.rejects(readFile(marker), {code:'ENOENT'});
    await assert.rejects(readFile(staged), {code:'ENOENT'});
  } finally {
    if (game.exitCode === null) game.kill();
  }
}

async function main() {
  if (process.argv[2] === '--fixture-parent') {
    const config = JSON.parse(process.argv[3]);
    await handoff({...config,pid:process.pid}, join(__dirname,'..','engine','restart-update.ps1'));
    process.stdout.write('ready');
    process.stdin.resume();
    return;
  }
  const folder = await mkdtemp(join(tmpdir(), 'GT test & update '));
  try {
    await verifyChecks(folder);
    if (process.platform === 'win32') await verifyHelper(folder);
    console.log('Update feed, launch confirmation and retry guard passed.' +
      (process.platform === 'win32' ? ' Verified Windows helper handoff, checksum and relaunch.' : ' Windows helper skipped.'));
  } finally {
    await rm(folder, {recursive:true, force:true, maxRetries:3});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
