import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {Updates,newer,releasePage,launchWindowsInstaller,STARTUP_DELAY,CHECK_INTERVAL,ACTIVITY_COOLDOWN,SNOOZE_INTERVAL}=require('../electron/updates.cjs');
const installer=path.resolve('verified.exe');
const next={version:'0.1.4',releaseNotes:'修复说明',files:[{url:'installer.exe',sha512:'fixture',size:100}]};
const available=updateInfo=>({isUpdateAvailable:true,updateInfo});
const turn=()=>new Promise(resolve=>setImmediate(resolve));

class FakeUpdater extends EventEmitter {
  checks=0;downloads=0;info=next;
  async checkForUpdates(){this.checks++;return available(this.info);}
  async downloadUpdate(){
    this.downloads++;
    this.emit('download-progress',{percent:35,total:100,transferred:35});
    return [installer];
  }
}
function setup(options={}){
  const updater=new FakeUpdater(),installs=[];
  const service=new Updates({updater,version:'0.1.3',platform:'win32',
    launchInstaller:async cache=>{installs.push(cache);},...options});
  return {updater,service,installs};
}
test('check, download, close negotiation and installer start are separate',async()=>{
  const {service,updater,installs}=setup(),states=[];
  service.on('state',state=>states.push(state));
  assert.equal(updater.autoDownload,false);
  assert.equal(updater.autoInstallOnAppQuit,false);
  assert.equal(updater.allowDowngrade,false);
  assert.equal(updater.disableWebInstaller,true);
  assert.equal(service.prepareInstall(),false);
  assert.equal((await service.check()).phase,'available');
  assert.equal(updater.downloads,0);
  assert.equal(service.prepareInstall(),false);
  assert.equal((await service.download()).phase,'downloaded');
  assert.ok(states.some(state=>state.phase==='downloading'&&state.progress===35));
  assert.deepEqual(installs,[]);
  assert.equal((await service.check()).phase,'downloaded');
  assert.equal(updater.checks,1);
  assert.equal(service.prepareInstall(),true);
  assert.equal(service.snapshot().phase,'preparing');
  assert.deepEqual(installs,[]);
  service.cancelInstall();
  assert.equal(await service.install(),false);
  assert.equal(service.snapshot().phase,'downloaded');
  service.prepareInstall();
  await service.install();
  assert.equal(service.snapshot().phase,'installing');
  assert.deepEqual(installs,[{file:installer,sha512:'fixture'}]);
});

test('startup, periodic and focus/resume use a shared flight and cooldown',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:0});
  const {service,updater}=setup();
  t.after(()=>service.stop());
  let resolveCheck;
  updater.checkForUpdates=async()=>{updater.checks++;return new Promise(resolve=>{resolveCheck=resolve;});};
  await service.start();
  t.mock.timers.tick(STARTUP_DELAY-1);
  assert.equal(service.activity(),undefined);
  assert.equal(updater.checks,0);
  t.mock.timers.tick(1);
  await turn();
  assert.equal(updater.checks,1);
  assert.equal(service.snapshot().phase,'idle');
  const manual=service.check();
  assert.equal(service.snapshot().phase,'checking');
  assert.equal(service.check(),manual);
  resolveCheck(available(next));
  assert.equal((await manual).automaticNotice,true);
  t.mock.timers.tick(ACTIVITY_COOLDOWN-1);
  assert.equal(service.activity(),undefined);
  t.mock.timers.tick(1);
  const focus=service.activity();
  assert.equal(service.activity(),undefined);
  await turn();
  assert.equal(updater.checks,2);
  resolveCheck(available(next));
  await focus;
  t.mock.timers.tick(CHECK_INTERVAL-STARTUP_DELAY-ACTIVITY_COOLDOWN);
  await turn();
  assert.equal(updater.checks,3);
  resolveCheck(available(next));
  await turn();
  service.stop();
  t.mock.timers.tick(CHECK_INTERVAL);
  assert.equal(updater.checks,3);
});

test('background check failures stay quiet and a joined manual check reports failure',async()=>{
  const {service,updater}=setup();
  await service.check('automatic');
  const before=service.snapshot();
  updater.checkForUpdates=async()=>{throw new Error('network down');};
  assert.deepEqual(await service.check('automatic'),before);
  void service.check('automatic');
  const failure=await service.check();
  assert.equal(failure.errorStage,'check');
  assert.equal(failure.availableVersion,next.version);
  assert.match(failure.error,/GitHub/);
});

test('snooze and skip are per version, survive a fresh service and allow manual download',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:0});
  const dir=await mkdtemp(path.join(tmpdir(),'tools-update-test-'));
  const preferencesFile=path.join(dir,'preferences.json');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const first=setup({preferencesFile});
  await first.service.check('automatic');
  await first.service.remind(next.version,'later');
  assert.equal(first.service.snapshot().reminder,'later');
  assert.deepEqual(JSON.parse(await readFile(preferencesFile,'utf8')),{[next.version]:SNOOZE_INTERVAL});
  first.service.stop();
  const second=setup({preferencesFile,startupDelay:SNOOZE_INTERVAL+1000,interval:SNOOZE_INTERVAL+1000});
  await second.service.start();
  t.after(()=>second.service.stop());
  assert.equal((await second.service.check()).reminder,'later');
  t.mock.timers.tick(SNOOZE_INTERVAL);
  assert.equal(second.service.snapshot().reminder,null);
  await second.service.remind(next.version,'skip');
  second.service.stop();
  const third=setup({preferencesFile});
  await third.service.start();
  t.after(()=>third.service.stop());
  const skipped=await third.service.check();
  assert.equal(skipped.reminder,'skip');
  assert.equal(skipped.availableVersion,next.version);
  third.updater.info={...next,version:'0.1.5'};
  assert.equal((await third.service.check('automatic')).reminder,null);
  third.updater.info=next;
  await third.service.check();
  assert.equal((await third.service.download()).phase,'downloaded');
});

test('cancelled events cannot commit an old download and retry resets all progress',async()=>{
  const {service,updater}=setup();
  await service.check();
  let complete,token;
  updater.downloadUpdate=async attempt=>{
    updater.downloads++;token=attempt;
    return new Promise(resolve=>{complete=resolve;});
  };
  const old=service.download(),same=service.download();
  await turn();
  assert.equal(updater.downloads,1);
  updater.emit('download-progress',{percent:75,transferred:75,total:100});
  assert.equal(service.snapshot().progress,75);
  assert.equal(service.cancelDownload().phase,'available');
  assert.equal(token.cancelled,true);
  updater.emit('download-progress',{percent:99,transferred:99,total:100});
  updater.emit('update-downloaded',next);
  updater.emit('update-cancelled',next);
  updater.emit('error',new Error('late failure'));
  complete([installer]);
  await Promise.all([old,same]);
  assert.equal(service.snapshot().phase,'available');
  assert.equal(service.snapshot().total,0);
  const retry=service.download();
  assert.deepEqual([service.snapshot().progress,service.snapshot().transferred,service.snapshot().total],[0,0,0]);
  await turn();
  assert.equal(updater.downloads,2);
  complete([installer]);
  assert.equal((await retry).phase,'downloaded');
});

test('download and install errors retry their own stage, with verified cache retained',async()=>{
  const {service,updater,installs}=setup();
  await service.check();
  const successfulDownload=updater.downloadUpdate.bind(updater);
  updater.downloadUpdate=async()=>{
    updater.emit('download-progress',{percent:75,transferred:75,total:100});
    throw new Error('SHA512 checksum mismatch');
  };
  const failed=await service.download();
  assert.equal(failed.errorStage,'download');
  assert.match(failed.error,/校验失败/);
  assert.equal(service.prepareInstall(),false);
  updater.downloadUpdate=successfulDownload;
  const retry=service.download();
  assert.deepEqual([service.snapshot().progress,service.snapshot().transferred,service.snapshot().total],[0,0,0]);
  assert.equal((await retry).phase,'downloaded');
  const launch=service.launchInstaller;
  service.launchInstaller=async()=>{throw new Error('Windows failed to start installer');};
  service.prepareInstall();
  await assert.rejects(service.install(),error=>{service.fail('install',error);return true;});
  assert.equal(service.snapshot().errorStage,'install');
  assert.equal((await service.check()).errorStage,'install');
  service.launchInstaller=launch;
  service.prepareInstall();
  await service.install();
  assert.equal(updater.downloads,1);
  assert.equal(installs[0].file,installer);
});

test('modified cached installer is rejected before starting a process',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'tools-cache-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'installer.exe');
  await writeFile(file,'changed');
  await assert.rejects(launchWindowsInstaller({file,sha512:'original'},dir),/SHA512 mismatch/);
});

test('version comparison and release links are limited to known stable versions',()=>{
  for(const v of ['0.1.2','0.1.3','0.1.4-beta.1','garbage'])assert.equal(newer(v,'0.1.3'),false);
  assert.equal(newer('v0.1.10','0.1.3'),true);
  assert.equal(newer('1.0.0','0.99.99'),true);
  assert.equal(releasePage('v0.1.4'),'https://github.com/tangyuanx/Tools/releases/tag/v0.1.4');
  assert.equal(releasePage('../error'),'https://github.com/tangyuanx/Tools/releases/latest');
});

test('other platforms check the public stable release only on manual request',async()=>{
  let calls=0;
  const service=new Updates({version:'0.1.3',platform:'darwin',fetchRelease:async url=>{
    calls++;
    assert.equal(url,'https://api.github.com/repos/tangyuanx/Tools/releases/latest');
    return {tag_name:'v0.1.4',body:'新版本'};
  }});
  await service.start();
  service.activity();
  await service.check('automatic');
  assert.equal(calls,0);
  assert.equal((await service.check()).availableVersion,'0.1.4');
  assert.equal(service.snapshot().supported,false);
  await assert.rejects(service.download(),/发布页面/);
});
