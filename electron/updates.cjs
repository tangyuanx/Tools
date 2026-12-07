'use strict';
const {EventEmitter}=require('node:events');
const fs=require('node:fs/promises');
const {createReadStream}=require('node:fs');
const {createHash}=require('node:crypto');
const {spawn}=require('node:child_process');
const path=require('node:path');
const {CancellationToken}=require('electron-updater');

const RELEASES='https://github.com/tangyuanx/Tools/releases';
const RELEASE_API='https://api.github.com/repos/tangyuanx/Tools/releases/latest';
const STARTUP_DELAY=25_000;
const CHECK_INTERVAL=2*60*60_000;
const ACTIVITY_COOLDOWN=30*60_000;
const SNOOZE_INTERVAL=24*60*60_000;
const EMPTY_PROGRESS={progress:0,transferred:0,total:0};

function stableVersion(value){
  const match=/^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(value));
  return match?match.slice(1).map(Number):null;
}
function newer(a,b){
  const x=stableVersion(a),y=stableVersion(b);
  if(!x||!y)return false;
  for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i];
  return false;
}
function releasePage(version){
  return stableVersion(version)?`${RELEASES}/tag/v${version.replace(/^v/,'')}`:`${RELEASES}/latest`;
}
function notes(value){
  const text=Array.isArray(value)?value.map(item=>item?.note||'').join('\n'):String(value||'');
  return text.slice(0,4000);
}
function errorText(stage,error){
  if(/sha512|checksum|signature/i.test(String(error?.message)))return '安装包校验失败，可从发布页面手动下载安装包';
  if(stage==='install')return '无法准备或启动安装程序，请重试或前往发布页面';
  if(stage==='check'&&/404|latest\.yml/i.test(String(error?.message)))return 'GitHub 暂未提供可用的更新信息，请稍后重试';
  return '请检查 GitHub 网络连接后重试';
}

// electron-updater verifies the standalone NSIS package on download. Confirm the
// cached file still matches before each launch and wait for Windows to spawn it.
async function launchWindowsInstaller({file,sha512},directory){
  const hash=createHash('sha512');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  if(hash.digest('base64')!==sha512)throw new Error('Installer SHA512 mismatch');
  const child=spawn(file,['--updated','/S','--force-run',`/D=${directory}`],
    {detached:true,stdio:'ignore',windowsHide:true});
  await new Promise((resolve,reject)=>{
    child.once('spawn',resolve);
    child.once('error',reject);
  });
  child.unref();
}

class Updates extends EventEmitter {
  constructor({updater=null,version,platform=process.platform,packaged=true,fetchRelease=null,
    preferencesFile,launchInstaller,clock=globalThis,now=Date.now,
    startupDelay=STARTUP_DELAY,interval=CHECK_INTERVAL,cooldown=ACTIVITY_COOLDOWN,snooze=SNOOZE_INTERVAL}){
    super();
    Object.assign(this,{updater,version,fetchRelease,preferencesFile,launchInstaller,clock,now,startupDelay,interval,cooldown,snooze});
    this.state={revision:0,phase:'idle',currentVersion:version,
      supported:platform==='win32'&&packaged&&!!updater,availableVersion:null,
      releaseNotes:'',error:null,errorStage:null,automaticNotice:false,...EMPTY_PROGRESS};
    this.preferences={};
    this.preferenceWrites=Promise.resolve();
    this.lastAttempt=-Infinity;
    if(this.state.supported){
      Object.assign(updater,{autoDownload:false,autoInstallOnAppQuit:false,allowDowngrade:false,
        allowPrerelease:false,disableDifferentialDownload:true,disableWebInstaller:true});
      // Check/download failures are handled by their promises. Unscoped terminal
      // events can arrive after cancellation and cannot commit the next attempt.
      updater.on('error',()=>{});
      updater.on('download-progress',progress=>{
        if(!this.downloadAttempt||this.downloadAttempt.token.cancelled)return;
        this.set({progress:Math.max(0,Math.min(100,Number(progress.percent)||0)),
          transferred:Number(progress.transferred)||0,total:Number(progress.total)||0});
      });
    }
  }
  snapshot(){
    const preference=this.preferences[this.state.availableVersion];
    return {...this.state,reminder:preference==='skip'?'skip':preference>this.now()?'later':null};
  }
  set(patch={}){
    Object.assign(this.state,patch);
    this.state.revision++;
    const state=this.snapshot();
    this.emit('state',state);
    return state;
  }
  async start(){
    if(this.started)return;
    this.started=true;
    if(!this.state.supported)return;
    if(this.preferencesFile){
      try{
        const records=JSON.parse(await fs.readFile(this.preferencesFile,'utf8'));
        for(const [version,value] of Object.entries(records)){
          if(newer(version,this.version)&&(value==='skip'||Number.isFinite(value)))this.preferences[version]=value;
        }
      }catch(error){if(error.code!=='ENOENT')console.warn('无法读取更新提醒设置',error.code||error.name);}
    }
    if(!this.started)return;
    this.lastAttempt=this.now();
    this.startupTimer=this.clock.setTimeout(()=>void this.check('automatic'),this.startupDelay);
    this.intervalTimer=this.clock.setInterval(()=>void this.check('automatic'),this.interval);
    this.startupTimer?.unref?.();
    this.intervalTimer?.unref?.();
    this.set();
  }
  stop(){
    this.started=false;
    this.clock.clearTimeout(this.startupTimer);
    this.clock.clearTimeout(this.reminderTimer);
    this.clock.clearInterval(this.intervalTimer);
    this.downloadAttempt?.token.cancel();
  }
  activity(){
    if(this.started&&this.state.supported&&this.now()-this.lastAttempt>=this.cooldown)return this.check('automatic');
  }
  scheduleReminder(){
    this.clock.clearTimeout(this.reminderTimer);
    const preference=this.preferences[this.state.availableVersion];
    if(preference>this.now()){
      this.reminderTimer=this.clock.setTimeout(()=>this.set(),preference-this.now());
      this.reminderTimer?.unref?.();
    }
  }
  remind(version,choice){
    if(!this.state.supported||!newer(version,this.version)||!['later','skip'].includes(choice))throw new Error('更新提醒设置无效');
    const write=this.preferenceWrites.then(async()=>{
      const next={...this.preferences,[version]:choice==='skip'?'skip':this.now()+this.snooze};
      if(this.preferencesFile){
        const temp=this.preferencesFile+'.tmp';
        try{
          await fs.writeFile(temp,JSON.stringify(next));
          await fs.rename(temp,this.preferencesFile);
        }finally{await fs.rm(temp,{force:true}).catch(()=>{});}
      }
      this.preferences=next;
      this.scheduleReminder();
      return this.set();
    });
    this.preferenceWrites=write.catch(()=>{});
    return write;
  }
  check(source='manual'){
    const manual=source==='manual';
    const {phase,errorStage}=this.state;
    if(!manual&&!this.state.supported)return Promise.resolve(this.snapshot());
    const retainRetry=phase==='error'&&(errorStage==='install'||!manual&&errorStage==='download');
    if(this.downloadAttempt||retainRetry||['downloaded','preparing','installing'].includes(phase))return Promise.resolve(this.snapshot());
    if(this.checkAttempt){
      if(manual&&!this.checkAttempt.manual){
        this.checkAttempt.manual=true;
        this.set({phase:'checking',error:null,errorStage:null});
      }
      return this.checkAttempt.promise;
    }
    this.lastAttempt=this.now();
    const attempt={manual,automatic:!manual};
    this.checkAttempt=attempt;
    attempt.promise=Promise.resolve().then(async()=>{
      try{
        let info;
        if(this.state.supported){
          const result=await this.updater.checkForUpdates();
          if(!result)throw new Error('No update info');
          if(result.isUpdateAvailable)info=result.updateInfo;
        }else{
          const release=await this.fetchRelease(RELEASE_API);
          if(release.draft||release.prerelease||!stableVersion(release.tag_name))throw new Error('Invalid release');
          info={version:release.tag_name,releaseNotes:release.body};
        }
        if(newer(info?.version,this.version)){
          this.updateInfo=info;
          const availableVersion=info.version.replace(/^v/,'');
          this.set({phase:'available',availableVersion,releaseNotes:notes(info.releaseNotes),
            automaticNotice:attempt.automatic||availableVersion===this.state.availableVersion&&this.state.automaticNotice,
            error:null,errorStage:null,...EMPTY_PROGRESS});
          this.scheduleReminder();
        }else{
          this.updateInfo=null;
          this.set({phase:'current',availableVersion:null,releaseNotes:'',automaticNotice:false,error:null,errorStage:null,...EMPTY_PROGRESS});
          this.scheduleReminder();
        }
      }catch(error){
        if(attempt.manual)this.fail('check',error);
      }finally{this.checkAttempt=null;}
      return this.snapshot();
    });
    if(manual)this.set({phase:'checking',error:null,errorStage:null});
    return attempt.promise;
  }
  fail(stage,error){return this.set({phase:'error',errorStage:stage,error:errorText(stage,error)});}
  async download(version=this.state.availableVersion){
    if(!this.state.supported)throw new Error('请从发布页面下载安装包');
    if(this.downloadAttempt)return this.downloadAttempt.promise;
    if(this.checkAttempt)await this.checkAttempt.promise;
    if(this.downloadAttempt)return this.downloadAttempt.promise;
    const {phase,errorStage,availableVersion}=this.state;
    if(version!==availableVersion||!version||!(phase==='available'||phase==='error'&&errorStage==='download'))return this.snapshot();
    const attempt={token:new CancellationToken()};
    this.downloadAttempt=attempt;
    const info=this.updateInfo;
    attempt.promise=Promise.resolve().then(async()=>{
      try{
        const files=attempt.token.cancelled?[]:await this.updater.downloadUpdate(attempt.token);
        if(!attempt.token.cancelled){
          const [file]=files;
          const asset=info.files?.find(entry=>/\.exe(?:$|\?)/i.test(entry.url));
          const sha512=asset?.sha512||info.sha512;
          if(!path.isAbsolute(file||'')||!sha512)throw new Error('Missing installer SHA512');
          this.installer={file,sha512};
          this.set({phase:'downloaded',progress:100,transferred:this.state.total||asset?.size||this.state.transferred});
        }
      }catch(error){
        if(!attempt.token.cancelled)this.fail('download',error);
      }finally{
        this.downloadAttempt=null;
        this.set({cancelling:false});
      }
      return this.snapshot();
    });
    this.set({phase:'downloading',error:null,errorStage:null,...EMPTY_PROGRESS});
    return attempt.promise;
  }
  cancelDownload(){
    if(this.state.phase!=='downloading'||!this.downloadAttempt)return this.snapshot();
    this.downloadAttempt.token.cancel();
    return this.set({phase:'available',cancelling:true,...EMPTY_PROGRESS});
  }
  prepareInstall(){
    if(!this.state.supported||!this.installer||
      !(this.state.phase==='downloaded'||this.state.phase==='error'&&this.state.errorStage==='install'))return false;
    this.set({phase:'preparing',error:null,errorStage:null});
    return true;
  }
  cancelInstall(){
    if(this.state.phase==='preparing')this.set({phase:'downloaded'});
  }
  async install(){
    if(this.state.phase!=='preparing')return false;
    await this.launchInstaller(this.installer);
    this.set({phase:'installing'});
    return true;
  }
}

module.exports={Updates,newer,releasePage,launchWindowsInstaller,STARTUP_DELAY,CHECK_INTERVAL,ACTIVITY_COOLDOWN,SNOOZE_INTERVAL};
