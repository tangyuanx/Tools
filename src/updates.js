import {renderReleaseNotes} from './release-notes.js';

export function initUpdates({desktop,showDialog,toast}){
  const $=id=>document.getElementById(id);
  const dialog=$('updateDialog'),card=$('updateCard'),badge=$('updateButton');
  let state={phase:'idle',revision:-1};
  let collapsedVersion,preferredAction;
  const text=(id,value)=>{
    if($(id).textContent!==value)$(id).textContent=value;
  };
  const mb=bytes=>(bytes/1048576).toFixed(1);

  function render(){
    const {phase,currentVersion,availableVersion,supported,progress,transferred,total,
      error,errorStage,releaseNotes,automaticNotice,reminder,cancelling}=state;
    const version=availableVersion?'v'+availableVersion:'';
    const active=document.activeElement;
    const busy=['checking','downloading','preparing','installing'].includes(phase)||cancelling;
    const errorLabels={check:'检查',download:'下载',install:'安装'};
    const messages={
      idle:'检查 GitHub 上的最新版本。',
      checking:'正在检查新版本…',
      current:'当前已是最新版本。',
      available:`发现新版本 ${version}`,
      downloading:`正在下载 ${version}`,
      downloaded:`${version} 已下载并通过校验。`,
      preparing:'正在准备安装…',
      installing:'正在重启以安装更新…',
      error:`${errorLabels[errorStage]}失败：${error}`,
    };
    const status=cancelling?'正在取消下载…':messages[phase];
    const badgeText={
      downloading:'下载中',downloaded:'待安装',preparing:'准备安装',installing:'重启安装',
    }[phase]||(phase==='error'&&errorStage!=='check'?'更新失败':version&&!reminder?'有更新':'');
    text('updateButton',currentVersion?'v'+currentVersion:'版本');
    badge.dataset.status=badgeText;
    badge.title=badgeText?`版本与更新 · ${version} ${badgeText}`:'版本与更新';
    badge.setAttribute('aria-label',`${badge.title} · 当前 ${badge.textContent}`);
    text('updateCurrent',`当前版本 ${badge.textContent}`);
    text('updateStatus',phase==='downloading'&&total>0?`${status} · ${Math.round(progress)}%`:status);
    $('updateReminder').hidden=!reminder||phase!=='available';
    text('updateReminder',reminder==='skip'?'已跳过此版本的自动提醒。':'已暂停此版本的提醒，24 小时后可再次提醒。');

    const choice=phase==='error'?errorStage:({available:'download',downloaded:'install'})[phase];
    const canDownload=supported&&choice==='download';
    const canInstall=supported&&choice==='install';
    const label=canDownload?(phase==='error'?'重试下载':'立即下载'):(phase==='error'?'重试安装':'重启安装');
    preferredAction=canDownload?'download':canInstall?'install':null;
    for(const id of ['installUpdate','cardUpdateMain']){
      $(id).hidden=!preferredAction;
      $(id).disabled=Boolean(cancelling);
      text(id,label);
    }
    const canCheck=!busy&&phase!=='downloaded'&&!(phase==='error'&&errorStage==='install');
    $('checkUpdate').disabled=!canCheck;
    text('checkUpdate',phase==='error'&&errorStage==='check'?'重试检查':'重新检查');
    $('updateReleasePage').hidden=!(phase==='error'||!supported&&version);
    $('cardUpdatePage').hidden=phase!=='error';
    for(const id of ['cancelUpdateDownload','cardUpdateCancel'])$(id).hidden=phase!=='downloading';
    text('closeUpdate',phase==='downloading'?'收起':'关闭');

    const showProgress=phase==='downloading'||phase==='installing';
    for(const id of ['updateProgress','updateCardProgress']){
      const bar=$(id);
      bar.hidden=!showProgress;
      if(phase==='downloading'&&!total)bar.removeAttribute('value');
      else bar.value=phase==='installing'?100:progress||0;
    }
    const bytes=phase==='downloading'?(total>0?`${mb(transferred)} / ${mb(total)} MB`:`已下载 ${mb(transferred)} MB`):'';
    $('updateDetail').hidden=!bytes;
    text('updateDetail',bytes);
    renderReleaseNotes($('updateNotes'),version?releaseNotes:'');
    const firstNote=$('updateNotes').querySelector('li,p');
    const summary=firstNote?.textContent.trim()||'更新说明可在详情中查看。';

    card.hidden=!supported||!version||collapsedVersion===availableVersion||
      !automaticNotice||phase==='checking'||phase==='current'||
      phase==='available'&&Boolean(reminder)||phase==='error'&&errorStage==='check';
    text('updateCardTitle',phase==='error'?`${version} ${errorLabels[errorStage]}失败`:status);
    text('updateSummary',phase==='available'&&!cancelling?summary.slice(0,150):
      phase==='error'?error:phase==='downloaded'?'你可以继续使用，或重启以安装更新。':bytes);
    $('updateSummary').hidden=!$('updateSummary').textContent;
    $('laterUpdate').hidden=phase!=='available'||Boolean(cancelling);
    $('skipUpdate').hidden=$('laterUpdate').hidden;

    if(active?.closest('[hidden]')||active?.disabled){
      if(card.contains(active))(card.hidden?badge:$('cardUpdateDetails')).focus({preventScroll:true});
      else if(dialog.contains(active)&&dialog.open){
        [ $('installUpdate'),$('cancelUpdateDownload'),$('checkUpdate'),$('closeUpdate') ]
          .find(button=>!button.hidden&&!button.disabled)?.focus({preventScroll:true});
      }
    }
  }

  function receive(snapshot){
    if(snapshot.revision<state.revision)return;
    if(snapshot.availableVersion&&snapshot.availableVersion!==state.availableVersion)collapsedVersion=null;
    state=snapshot;
    render();
  }
  function open(){
    showDialog('updateDialog');
    if(['idle','current'].includes(state.phase))void act(()=>desktop.checkUpdate());
  }
  function collapse(){
    collapsedVersion=state.availableVersion;
    render();
  }
  async function act(action){
    try{await action();}catch(error){toast(error.message);}
  }
  function runPrimary(){
    if(preferredAction==='download')void act(()=>desktop.downloadUpdate(state.availableVersion));
    if(preferredAction==='install')void act(()=>desktop.installUpdate());
  }
  badge.addEventListener('click',open);
  $('cardUpdateDetails').addEventListener('click',open);
  $('collapseUpdate').addEventListener('click',collapse);
  card.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();collapse();}
  });
  $('closeUpdate').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    if(state.phase==='downloading')collapse();
    if(!document.querySelector('dialog[open]'))badge.focus({preventScroll:true});
  });
  $('checkUpdate').addEventListener('click',()=>void act(()=>desktop.checkUpdate()));
  for(const id of ['installUpdate','cardUpdateMain'])$(id).addEventListener('click',runPrimary);
  for(const id of ['updateReleasePage','cardUpdatePage'])$(id).addEventListener('click',()=>void act(()=>desktop.openUpdatePage()));
  for(const id of ['cancelUpdateDownload','cardUpdateCancel'])$(id).addEventListener('click',()=>void act(()=>desktop.cancelUpdateDownload()));
  $('laterUpdate').addEventListener('click',()=>void act(()=>desktop.setUpdateReminder(state.availableVersion,'later')));
  $('skipUpdate').addEventListener('click',()=>void act(()=>desktop.setUpdateReminder(state.availableVersion,'skip')));
  desktop.onUpdate(receive);
  return receive;
}
