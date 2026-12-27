const {readFileSync} = require('node:fs');
const {join, dirname} = require('node:path');
const config = JSON.parse(readFileSync(0, 'utf8'));
const app = join(dirname(config.current), 'resources', 'app');
const {handoff} = require(join(app, 'windows-updates.cjs'));
handoff({...config, pid:process.pid}, join(app, 'restart-update.ps1')).catch(error=>{
  console.error(error);
  process.exitCode=1;
});
