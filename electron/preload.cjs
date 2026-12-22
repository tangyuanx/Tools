'use strict';
const {contextBridge,ipcRenderer,webUtils}=require('electron');
async function call(channel,...args){const result=await ipcRenderer.invoke(`desktop:${channel}`,...args);if(!result.ok)throw new Error(result.error);return result.value;}
function listen(channel,callback){const handler=(_event,data)=>callback(data);ipcRenderer.on(`desktop:${channel}`,handler);return ()=>ipcRenderer.removeListener(`desktop:${channel}`,handler);}

let hexOpening=false;
let hexDropListener;
async function openHex(channel,...args){
  if(hexOpening)return null;
  hexOpening=true;
  try{return await call(channel,...args);}finally{hexOpening=false;}
}
// Only a trusted Chromium file drop can supply a path to the private drop channel.
window.addEventListener('drop',async event=>{
  if(!event.dataTransfer?.types.includes('Files'))return;
  event.preventDefault();
  if(!event.isTrusted||!event.target.closest?.('#hexView:not([hidden])')||!hexDropListener||hexOpening)return;
  if(event.dataTransfer.files.length!==1){hexDropListener({error:'请一次拖入一个文件'});return;}
  const filename=webUtils.getPathForFile(event.dataTransfer.files[0]);
  if(!filename){hexDropListener({error:'无法获取拖入文件的位置'});return;}
  const opening=openHex('hex-drop',filename);
  hexDropListener({opening:true});
  try{hexDropListener({file:await opening});}catch(error){hexDropListener({error:error.message});}
},true);
contextBridge.exposeInMainWorld('desktop',{
  config:()=>call('config'),openFiles:()=>call('open'),saveFile:(id,text,options)=>call('save',id,text,options),closeFile:id=>call('close-file',id),
  togglePin:()=>call('pin'),openAccessibility:()=>call('accessibility'),pickTarget:options=>call('pick',options),cancelPick:()=>call('cancel-pick'),
  onPickReleased:callback=>listen('pick-released',callback),
  minimize:()=>call('window-minimize'),toggleMaximize:()=>call('window-maximize'),closeWindow:()=>call('window-close'),
  copyText:text=>call('copy-text',text),
  openHex:()=>openHex('hex-open'),onHexDrop:callback=>{hexDropListener=callback;},
  readHex:(id,offset,length)=>call('hex-read',id,offset,length),
  searchHex:(id,pattern,from,direction)=>call('hex-search',id,pattern,from,direction),
  cancelHexSearch:id=>call('hex-cancel-search',id),
  start:options=>call('start',options),pause:()=>call('pause'),resume:()=>call('resume'),stop:()=>call('stop'),closeResponse:(value,activeId)=>call('close-response',value,activeId),closePrepare:()=>call('close-prepare'),
  checkUpdate:()=>call('update-check'),downloadUpdate:version=>call('update-download',version),cancelUpdateDownload:()=>call('update-cancel'),setUpdateReminder:(version,choice)=>call('update-reminder',version,choice),installUpdate:()=>call('update-install'),openUpdatePage:()=>call('update-page'),onUpdate:callback=>listen('update',callback),
  saveSchedule:value=>call('schedule-save',value),scheduleAction:(id,action)=>call('schedule-action',id,action),releaseScheduleDraft:()=>call('schedule-draft-release'),onSchedules:callback=>listen('schedules',callback),
  moveSchedule:(id,position)=>call('schedule-move',id,position),saveScheduleGroup:value=>call('schedule-group-save',value),scheduleGroupAction:(id,action)=>call('schedule-group-action',id,action),onScheduleGroups:callback=>listen('schedule-groups',callback),
  logState:()=>call('log-state'),logArchive:()=>call('log-archive'),connectLog:()=>call('log-connect'),pickLog:()=>call('log-pick'),cancelLogPick:()=>call('log-cancel-pick'),
  retryLog:()=>call('log-retry'),toggleLog:()=>call('log-toggle'),chooseLogOutput:()=>call('log-output'),openLog:(...args)=>call('log-open',...args),onLogState:callback=>listen('log-state',callback),
  renameLog:(file,name)=>call('log-rename',file,name),openLogDirectory:file=>call('log-open-directory',file),
  onToolActivity:callback=>listen('tool-activity',callback),
  onQueue:callback=>listen('queue',callback),onClose:callback=>listen('request-close',callback),onOpen:callback=>listen('open-request',callback),onSave:callback=>listen('save-request',callback),onWindowState:callback=>listen('window-state',callback)
});


