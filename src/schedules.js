import {bindTargetDrag,pickHint} from './target-drag.js';
import {linesOf,scenesOf,validCommand} from './core.js';
const $=id=>document.getElementById(id);
const statuses={unbound:'待绑定',paused:'已暂停',scheduled:'已启用',waiting:'排队中',running:'发送中',completed:'已完成',failed:'失败',missed:'已错过'};
const time=value=>value?new Date(value).toLocaleString():'';
function targetLabel(target){
  const {alias,name,title,sessionName,sessionAddress,sessionPort}=target;
  const address=sessionAddress?.includes(':')&&sessionPort?`[${sessionAddress}]`:sessionAddress;
  const endpoint=address?`${address}${sessionPort?`:${sessionPort}`:''}`:sessionName;
  return [...new Set([alias||name||title,endpoint].filter(Boolean))].join(' · ')||'已绑定';
}
const pad=value=>String(value).padStart(2,'0');
const presets={
  countdown:[['5秒',5000,1000],['30秒',30000,1000],['1分',60000,60000],['5分',300000,60000],['15分',900000,60000],['30分',1800000,60000]],
  once:[['1 分钟后',60000],['5 分钟后',300000],['30 分钟后',1800000],['1 小时后',3600000]]
};
function remaining(at){const seconds=Math.max(0,Math.ceil((at-Date.now())/1000));return `${pad(Math.floor(seconds/3600))}:${pad(Math.floor(seconds/60)%60)}:${pad(seconds%60)}`;}
export function initSchedules({desktop,initial,initialGroups=[],icon,getSourceCommands,getFiles,beginEditorPick,getSettings,canPick,toast}){
  let jobs=initial,groups=initialGroups,id=null,target=null,picking=false,busy=false,ticker=null,groupEditId=null,dragId=null,dragSource=null,dropPosition=null;
  const dialog=$('schedulesDialog'),commandsField=$('scheduleCommands'),filePicker=$('scheduleFilePicker');
  let timingMode='countdown',timingUnit=1000,editorPicking=false,pickFiles=[];
  const buttons=(id)=>$(id).querySelectorAll('button');
  const validLines=text=>linesOf(text).filter(line=>validCommand(line.raw,getSettings().prefixes));
  function updateCommandCount(){
    $('scheduleCommandCount').textContent=`${validLines(commandsField.value).length} 条有效`;
  }
  function insertCommands(action,commands){
    if(action==='return')return;
    const existing=commandsField.value;
    const prefix=action==='append'&&existing?existing+(existing.endsWith('\n')?'':'\n'):'';
    commandsField.value=prefix+commands.join('\n');
    updateCommandCount();
    error();
  }
  function pickedCommands(){
    return [...$('schedulePickList').querySelectorAll('.schedule-pick-command:checked')].map(input=>input.value);
  }
  function updatePickedCount(){
    const count=pickedCommands().length;
    $('schedulePickCount').textContent=`已勾 ${count} 条`;
    $('schedulePickAppend').disabled=$('schedulePickReplace').disabled=count===0;
  }
  function closeFilePicker(focus=false){
    filePicker.hidden=true;
    $('scheduleFilePick').setAttribute('aria-expanded','false');
    if(focus)$('scheduleFilePick').focus();
  }
  function pickRow(className,text){
    const label=document.createElement('label');
    label.className=className;
    const check=document.createElement('input');
    check.type='checkbox';check.className='schedule-pick-check';
    const caption=document.createElement('span');
    caption.textContent=text;caption.title=text;
    label.append(check,caption);
    return {label,check};
  }
  function renderFilePicker(){
    const list=$('schedulePickList'),file=pickFiles.find(f=>f.id===$('schedulePickFile').value);
    list.replaceChildren();list.scrollTop=0;
    const commands=file?validLines(file.text):[];
    if(!commands.length){
      const message=document.createElement('p');
      message.className='schedule-pick-empty';
      message.textContent=file?'此文件没有有效指令':'暂无打开的 TXT 文件';
      list.append(message);updatePickedCount();return;
    }
    const scenes=[{name:'未分组命令',index:-1},...scenesOf(file.text)];
    let cursor=0;
    for(const [i,scene] of scenes.entries()){
      const start=cursor,end=scenes[i+1]?.index??Infinity;
      while(cursor<commands.length&&commands[cursor].index<end)cursor++;
      if(start===cursor)continue;
      const group=document.createElement('div');group.className='schedule-pick-scene';
      const head=pickRow('schedule-pick-scene-heading',scene.name);
      const count=document.createElement('span');count.className='schedule-group-count';count.textContent=String(cursor-start);
      head.label.append(count);group.append(head.label);
      const checks=commands.slice(start,cursor).map(({raw})=>{
        const row=pickRow('schedule-pick-item',raw);
        row.check.classList.add('schedule-pick-command');row.check.value=raw;
        group.append(row.label);
        return row.check;
      });
      group.addEventListener('change',event=>{
        if(event.target===head.check)for(const check of checks)check.checked=head.check.checked;
        const selected=checks.filter(check=>check.checked).length;
        head.check.checked=selected===checks.length;
        head.check.indeterminate=selected>0&&selected<checks.length;
        updatePickedCount();
      });
      list.append(group);
    }
    updatePickedCount();
  }
  function openDialog(){
    dialog.showModal();
    updateRemaining();
    ticker=setInterval(updateRemaining,250);
  }
  function stopTicker(){clearInterval(ticker);ticker=null;}
  commandsField.addEventListener('input',updateCommandCount);
  $('scheduleFilePick').addEventListener('click',()=>{
    if(!filePicker.hidden){closeFilePicker(true);return;}
    pickFiles=getFiles();
    const select=$('schedulePickFile');
    select.replaceChildren(...pickFiles.map(file=>{
      const option=new Option(file.name,file.id);
      option.title=file.path||file.name;
      return option;
    }));
    select.value=(pickFiles.find(file=>file.active)||pickFiles[0])?.id||'';
    select.disabled=!pickFiles.length;
    $('scheduleOptions').open=false;
    renderFilePicker();
    filePicker.hidden=false;
    $('scheduleFilePick').setAttribute('aria-expanded','true');
    (select.disabled?$('schedulePickClose'):select).focus();
  });
  $('schedulePickFile').addEventListener('change',renderFilePicker);
  $('schedulePickClose').addEventListener('click',()=>closeFilePicker(true));
  for(const [id,action] of [['schedulePickAppend','append'],['schedulePickReplace','replace']]){
    $(id).addEventListener('click',()=>{
      insertCommands(action,pickedCommands());
      closeFilePicker(true);
    });
  }
  $('scheduleEditorPick').addEventListener('click',()=>{
    if(busy||picking)return;
    // Keep the live form, task ID and native draft target while the editor is active.
    editorPicking=true;
    closeFilePicker();
    stopTicker();
    dialog.close();
    beginEditorPick($('scheduleName').value.trim()||'定时任务',(action,commands)=>{
      editorPicking=false;
      insertCommands(action,commands);
      openDialog();
      $('scheduleEditorPick').focus();
    });
  });
  dialog.addEventListener('click',event=>{
    if(!event.target.closest('#scheduleFilePicker, #scheduleFilePick'))closeFilePicker();
    if(!event.target.closest('#scheduleOptions'))$('scheduleOptions').open=false;
  });
  $('scheduleForm').addEventListener('invalid',event=>{
    if(event.target.closest('#scheduleOptions'))$('scheduleOptions').open=true;
  },true);
  const collapsedGroups=new Set();
  function error(message=''){$('scheduleError').textContent=message;$('scheduleError').hidden=!message;}
  function renderTarget(){
    const button=$('scheduleTarget');
    const name=picking?pickHint[picking]:target?targetLabel(target):'按住拖到目标输入区';
    $('scheduleTargetLabel').textContent=name;
    button.classList.toggle('unbound',!target);
    button.classList.toggle('picking',picking);
    button.setAttribute('aria-label',`发送目标：${name}`);
    button.title=picking?name:target?`${name}\n按住拖动可更换`:'按住并拖到目标输入区';
  }
  function setDate(date){
    $('scheduleDate').value=`${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;
    $('scheduleTime').value=`${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }
  function readDate(){
    const date=$('scheduleDate').value,clock=$('scheduleTime').value;
    if(!date||!clock)return NaN;
    const [h,m,seconds=0]=clock.split(':').map(Number);
    const value=new Date(`${date}T${pad(h)}:${pad(m)}:${pad(seconds)}`);
    // Reject nonexistent local times during daylight-saving clock changes.
    return value.getHours()===h&&value.getMinutes()===m&&value.getSeconds()===seconds?value.getTime():NaN;
  }
  function setMode(value){
    timingMode=value;
    const once=value==='once';
    $('schedulePeriodRow').hidden=once;$('scheduleAtRow').hidden=!once;
    for(const name of ['scheduleDate','scheduleTime']){$(name).required=once;$(name).disabled=!once;}
    $('schedulePeriod').required=!once;$('schedulePeriod').disabled=once;
    for(const button of buttons('scheduleMode'))button.setAttribute('aria-pressed',String(button.dataset.mode===value));
    $('schedulePresets').replaceChildren(...presets[value].map(([label,ms,unit])=>{
      const button=document.createElement('button');button.type='button';button.textContent=label;
      if(!once)button.dataset.period=String(ms);
      button.addEventListener('click',()=>{
        if(once)setDate(new Date(Date.now()+ms));
        else{$('schedulePeriod').value=String(ms/unit);setUnit(unit);}
        error();
      });
      return button;
    }));
    syncCountdownPreset();
  }
  function syncCountdownPreset(){
    const period=Number($('schedulePeriod').value)*timingUnit;
    for(const button of $('schedulePresets').querySelectorAll('[data-period]')){
      button.setAttribute('aria-pressed',String(Number(button.dataset.period)===period));
    }
  }
  $('schedulePeriod').addEventListener('input',syncCountdownPreset);
  function setUnit(unit){
    timingUnit=unit;
    for(const button of buttons('scheduleUnit'))button.setAttribute('aria-pressed',String(Number(button.dataset.unit)===unit));
    $('schedulePeriod').max=String(86400000/unit);
    $('schedulePeriod').min=String(1000/unit);
    syncCountdownPreset();
  }
  for(const button of buttons('scheduleMode'))button.addEventListener('click',()=>{setMode(button.dataset.mode);error();});
  for(const button of buttons('scheduleUnit'))button.addEventListener('click',()=>{setUnit(Number(button.dataset.unit));error();});
  function updateRemaining(){
    for(const node of $('scheduleList').querySelectorAll('[data-next-at]'))node.textContent=remaining(Number(node.dataset.nextAt));
  }
  function groupError(message=''){$('scheduleGroupError').textContent=message;$('scheduleGroupError').hidden=!message;}
  function groupOptions(){
    const select=$('scheduleGroup'),value=select.value;select.replaceChildren(new Option('未分组',''),...groups.map(g=>new Option(g.name,g.id)));select.value=groups.some(g=>g.id===value)?value:'';
  }
  function editGroup(group=null){
    if(busy||picking)return;groupEditId=group?.id||null;$('scheduleGroupName').value=group?.name||'';$('scheduleGroupDelete').hidden=!group;$('scheduleGroupForm').hidden=false;groupError();$('scheduleGroupName').focus();
  }
  async function groupAction(group,action){
    if(busy||picking)return;busy=true;render();error();groupError();
    try{
      if(group.id)jobs=await desktop.scheduleGroupAction(group.id,action);
      else{
        const start=action==='start';
        const members=jobs.filter(job=>!job.groupId&&job.enabled!==start);
        const unbound=start&&members.find(job=>!job.target);
        if(unbound)throw new Error(`「${unbound.name}」请先绑定发送目标`);
        for(const job of members)jobs=await desktop.scheduleAction(job.id,action);
      }
      if(action==='delete'){$('scheduleGroupForm').hidden=true;groupEditId=null;}}
    catch(e){if(action==='delete')groupError(e.message);else error(e.message);toast(e.message);}finally{busy=false;render();}
  }
  function clearDrop(){dropPosition=null;for(const node of $('scheduleList').querySelectorAll('.drop-before,.drop-after,.drop-group'))node.classList.remove('drop-before','drop-after','drop-group');}
  function endDrag(){dragId=null;dragSource=null;clearDrop();render();}
  async function moveTask(job,position,keyboard=false){
    if(busy||picking)return;busy=true;render();error();
    try{
      jobs=await desktop.moveSchedule(job.id,position);
      collapsedGroups.delete(position.groupId);
      if(id===job.id)$('scheduleGroup').value=position.groupId||'';
      $('scheduleOrderStatus').textContent=`已移动「${job.name}」并保存顺序`;
    }
    catch(e){error(e.message);toast(e.message);}finally{busy=false;render();if(keyboard)[...$('scheduleList').querySelectorAll('[data-drag-handle]')].find(n=>n.dataset.dragHandle===job.id)?.focus();}
  }
  function renderJob(j,parent){
    const row=document.createElement('article');row.className='schedule-job'+(id===j.id?' selected':'');row.dataset.job=j.id;
    const handle=document.createElement('button');handle.type='button';handle.className='schedule-drag-handle';handle.dataset.dragHandle=j.id;handle.dataset.focusKey='move:'+j.id;handle.draggable=!busy&&!picking;handle.disabled=busy||picking;handle.title='拖动排序；Alt + 上/下移动';handle.setAttribute('aria-label',`移动 ${j.name}`);
    handle.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
    handle.innerHTML='<svg viewBox="0 0 16 20" aria-hidden="true" fill="currentColor"><circle cx="5" cy="5" r="1"/><circle cx="11" cy="5" r="1"/><circle cx="5" cy="10" r="1"/><circle cx="11" cy="10" r="1"/><circle cx="5" cy="15" r="1"/><circle cx="11" cy="15" r="1"/></svg>';
    handle.addEventListener('dragstart',event=>{if(busy||picking){event.preventDefault();return;}dragId=j.id;dragSource=handle;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',j.id);event.dataTransfer.setDragImage(row,12,12);});
    // A cancelled Windows native drag can finish after the list has rerendered.
    // An old source must never clear a newer drag's destination.
    handle.addEventListener('dragend',()=>{if(dragSource===handle)endDrag();});
    handle.addEventListener('keydown',event=>{
      if(!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key)||busy||picking)return;event.preventDefault();
      const members=jobs.filter(x=>(x.groupId||null)===(j.groupId||null)),index=members.findIndex(x=>x.id===j.id),up=event.key==='ArrowUp';
      if(up?index>0:index<members.length-1)void moveTask(j,{groupId:j.groupId||null,beforeId:up?members[index-1].id:members[index+2]?.id||null},true);
    });
    const title=document.createElement('strong');title.textContent=j.name;title.title=j.name;
    const editButton=document.createElement('button');editButton.type='button';editButton.className='schedule-job-name';editButton.title=j.name;
    editButton.setAttribute('aria-label',`编辑 ${j.name}`);editButton.dataset.focusKey='edit:'+j.id;
    if(id===j.id)editButton.setAttribute('aria-current','true');
    editButton.disabled=busy||picking;editButton.addEventListener('click',()=>operate(j,'edit'));
    const toggle=document.createElement('button');toggle.type='button';toggle.className='schedule-toggle';toggle.dataset.focusKey='toggle:'+j.id;toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(j.enabled));toggle.setAttribute('aria-label',`${j.name}：${j.enabled?'暂停':'启动'}`);toggle.title=j.enabled?'暂停':'启动';toggle.disabled=busy||picking||(!j.enabled&&!j.target);toggle.addEventListener('click',()=>operate(j,j.enabled?'pause':'start'));
    const state=document.createElement('span');state.className='schedule-job-state';state.dataset.status=j.status;
    const status=document.createElement('span');status.textContent=statuses[j.status]||j.status;
    state.title=j.lastAt?`${status.textContent} · 上次 ${time(j.lastAt)}`:status.textContent;
    const next=document.createElement('span');next.className='schedule-next';
    state.append(status);
    if(j.enabled&&j.nextAt){
      next.dataset.nextAt=String(j.nextAt);next.textContent=remaining(j.nextAt);next.title=time(j.nextAt);
    }
    state.append(next);
    editButton.append(title);
    const targetName=j.target?targetLabel(j.target):j.targetLabel;
    if(targetName){
      const info=document.createElement('span');info.className='schedule-job-target';
      info.textContent=info.title=targetName;
      editButton.append(info);
    }
    row.append(handle,toggle,editButton,state);
    if(j.error){const failure=document.createElement('p');failure.className='schedule-error';failure.textContent=j.error;row.append(failure);}parent.append(row);
  }
  function renderGroupHeading(group,members,rows){
    const heading=document.createElement('div');heading.className='schedule-group-heading';
    const fold=document.createElement('button');fold.type='button';fold.className='schedule-group-fold';fold.dataset.focusKey='fold:'+group.id;
    fold.setAttribute('aria-expanded',String(!rows.hidden));fold.setAttribute('aria-controls',rows.id);
    fold.addEventListener('click',()=>{
      if(collapsedGroups.has(group.id))collapsedGroups.delete(group.id);else collapsedGroups.add(group.id);
      rows.hidden=collapsedGroups.has(group.id);
      fold.setAttribute('aria-expanded',String(!rows.hidden));
    });
    const name=document.createElement('span');name.className='schedule-group-name';name.textContent=group.name;name.title=group.name;
    const count=document.createElement('span');count.className='schedule-group-count';count.textContent=String(members.length);
    fold.innerHTML=icon('down');fold.append(name,count);heading.append(fold);
    for(const [action,label] of [['start','全开'],['pause','全停']]){
      const button=document.createElement('button');button.type='button';button.className='schedule-group-toggle';
      button.textContent=label;button.title=action==='start'?'开启本组全部任务':'暂停本组全部任务';
      button.dataset.focusKey=`group-${action}:${group.id}`;
      button.disabled=busy||picking||!members.some(job=>job.enabled!==(action==='start'));
      button.addEventListener('click',()=>groupAction(group,action));
      heading.append(button);
    }
    if(!group.id)return heading;

    const more=document.createElement('button');more.type='button';more.className='schedule-group-more';more.textContent='⋯';
    more.setAttribute('aria-label',`${group.name}：更多操作`);more.title='更多操作';more.disabled=busy||picking;more.dataset.focusKey='group-more:'+group.id;
    const menu=document.createElement('div');menu.className='schedule-group-menu';menu.popover='auto';more.popoverTargetElement=menu;
    const rename=document.createElement('button');rename.type='button';rename.textContent='重命名';
    rename.setAttribute('aria-label',`重命名分组 ${group.name}`);
    rename.addEventListener('click',()=>{menu.hidePopover();editGroup(group);});
    const remove=document.createElement('button');remove.type='button';remove.textContent='删除分组';
    remove.addEventListener('click',()=>{menu.hidePopover();editGroup(group);$('scheduleGroupDelete').focus();});
    menu.append(rename,remove);
    heading.append(more,menu);
    return heading;
  }
  function render(){
    // Keep native drag sources alive while scheduler state events arrive.
    if(dragId)return;
    const list=$('scheduleList'),focusKey=list.contains(document.activeElement)?document.activeElement.dataset.focusKey:null;list.replaceChildren();
    $('scheduleTarget').disabled=!picking&&(busy||!canPick());
    $('scheduleNew').disabled=busy||picking;$('scheduleGroupNew').disabled=busy||picking;for(const node of $('scheduleGroupForm').elements)node.disabled=busy||picking;
    $('scheduleDelete').hidden=!id;$('scheduleDelete').disabled=busy||picking;
    const job=jobs.find(j=>j.id===id),state=$('scheduleState');
    state.hidden=!job;state.textContent=job?(statuses[job.status]||job.status):'';
    state.dataset.status=job?.status||'';
    const count=jobs.filter(j=>j.enabled).length;$('scheduleActiveCount').textContent=String(count);$('scheduleActiveCount').hidden=!count;$('optionsActiveDot').hidden=!count&&$('repeatButton').getAttribute('aria-pressed')!=='true';
    for(const group of [{id:null,name:'未分组'},...groups]){
      const members=jobs.filter(j=>(j.groupId||null)===group.id);
      const section=document.createElement('section');section.className='schedule-group';section.dataset.group=group.id||'';section.setAttribute('aria-label',group.name);
      const rows=document.createElement('div');rows.id='schedule-rows-'+(group.id||'ungrouped');
      rows.hidden=collapsedGroups.has(group.id);section.append(renderGroupHeading(group,members,rows));
      for(const j of members)renderJob(j,rows);
      if(!members.length){const empty=document.createElement('p');empty.className='schedule-group-empty';empty.textContent='暂无任务';rows.append(empty);}
      section.append(rows);list.append(section);
    }
    if(focusKey)[...list.querySelectorAll('[data-focus-key]')].find(node=>node.dataset.focusKey===focusKey)?.focus({preventScroll:true});
  }
  async function edit(job=null){
    if(picking||busy)return false;
    const commands=job?.commands||getSourceCommands();
    busy=true;
    try{await desktop.releaseScheduleDraft?.();}
    catch(e){if(dialog.open)error(e.message);else toast(e.message);return false;}
    finally{busy=false;}
    id=job?.id||null;target=job?.target||null;const s=getSettings();
    groupOptions();$('scheduleGroup').value=job?.groupId||'';
    $('scheduleName').value=job?.name||`定时任务 ${jobs.length+1}`;commandsField.value=commands.join('\n');updateCommandCount();
    setMode(job?.mode==='once'?'once':'countdown');const period=job?.periodMs||5000,unit=period%3600000===0?3600000:period%60000===0?60000:1000;
    $('schedulePeriod').value=String(period/unit);setUnit(unit);setDate(new Date(job?.at||Date.now()+60000));
    $('scheduleEnter').checked=job?.enter??s.enter;$('scheduleCommandInterval').value=job?.commandInterval??s.interval;$('scheduleCharacterInterval').value=job?.characterInterval??s.characterInterval;
    $('scheduleOptions').open=false;
    closeFilePicker();$('scheduleForm').scrollTop=0;error();renderTarget();render();
    return true;
  }
  async function operate(job,action){
    if(busy||picking)return;if(action==='edit'){await edit(job);return;}
    busy=true;render();error();try{jobs=await desktop.scheduleAction(job.id,action);if(action==='delete'&&id===job.id){busy=false;await edit();}}catch(e){error(e.message);}finally{busy=false;render();}
  }
  async function pick(){
    if(picking||busy||!canPick())return;picking='dragging';error();renderTarget();render();
    const scheduleId=id||undefined;
    try{
      const result=await desktop.pickTarget({scope:'schedule',scheduleId,route:$('scheduleForeground').checked?'foreground':'auto'});
      if(result?.cancelled)return;
      if(scheduleId){
        jobs=result.jobs;target=result.target;
      }else target=result;
    }catch(e){error(e.message);}finally{picking=false;renderTarget();render();}
  }
  function cancelPick(){if(!picking)return;void desktop.cancelPick().catch(e=>error(e.message));}
  desktop.onPickReleased?.(scope=>{
    if(scope==='schedule'&&picking==='dragging'){picking='confirming';renderTarget();}
  });
  const drag=bindTargetDrag($('scheduleTarget'),{canStart:()=>!busy&&!picking&&canPick(),onDrag:pick,onCancel:cancelPick,onClick:()=>error('按住目标按钮，拖到目标输入区后释放。')});
  dialog.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing)return;
    const menu=dialog.querySelector('.schedule-group-menu:popover-open');
    if(!menu)return;
    event.preventDefault();
    menu.hidePopover();
    menu.previousElementSibling.focus();
  });
  dialog.addEventListener('cancel',event=>{
    if(dragId){event.preventDefault();endDrag();}
    else if(picking){event.preventDefault();if(!drag.cancel())cancelPick();}
    else if(!filePicker.hidden){event.preventDefault();closeFilePicker(true);}
    else if($('scheduleOptions').open){event.preventDefault();$('scheduleOptions').open=false;$('scheduleOptions').querySelector('summary').focus();}
  });
  dialog.addEventListener('close',()=>{
    if(editorPicking||dialog.open)return;
    stopTicker();endDrag();if(!drag.cancel())cancelPick();
    void desktop.releaseScheduleDraft?.().catch(e=>toast(e.message));
  });
  $('scheduleList').addEventListener('dragover',event=>{
    if(!dragId||busy||picking)return;const section=event.target.closest('.schedule-group');if(!section)return;event.preventDefault();event.dataTransfer.dropEffect='move';clearDrop();
    const groupId=section.dataset.group||null,row=event.target.closest('.schedule-job'),members=jobs.filter(j=>(j.groupId||null)===groupId&&j.id!==dragId);
    let beforeId=null;
    if(row&&row.dataset.job!==dragId){const after=event.clientY>row.getBoundingClientRect().top+row.getBoundingClientRect().height/2;const index=members.findIndex(j=>j.id===row.dataset.job);beforeId=after?members[index+1]?.id||null:row.dataset.job;row.classList.add(after?'drop-after':'drop-before');}
    else if(row){beforeId=dragId;}
    else section.classList.add('drop-group');
    dropPosition={groupId,beforeId};
    const sidebar=$('scheduleList').closest('.schedule-sidebar'),rect=sidebar.getBoundingClientRect();if(event.clientY<rect.top+35)sidebar.scrollTop-=12;else if(event.clientY>rect.bottom-35)sidebar.scrollTop+=12;
  });
  $('scheduleList').addEventListener('drop',event=>{if(!dragId||!dropPosition)return;event.preventDefault();const job=jobs.find(j=>j.id===dragId),position=dropPosition;endDrag();if(job)void moveTask(job,position);});
  $('scheduleGroupNew').addEventListener('click',()=>editGroup());$('scheduleGroupCancel').addEventListener('click',()=>$('scheduleGroupForm').hidden=true);
  $('scheduleGroupDelete').addEventListener('click',()=>{const group=groups.find(g=>g.id===groupEditId);if(group)void groupAction(group,'delete');});
  $('scheduleGroupForm').addEventListener('submit',async event=>{
    event.preventDefault();if(busy||picking)return;busy=true;groupError();render();
    try{const before=new Set(groups.map(g=>g.id));groups=await desktop.saveScheduleGroup({...(groupEditId?{id:groupEditId}:{}),name:$('scheduleGroupName').value});groupOptions();if(!groupEditId)$('scheduleGroup').value=groups.find(g=>!before.has(g.id))?.id||'';$('scheduleGroupForm').hidden=true;groupEditId=null;}
    catch(e){groupError(e.message);}finally{busy=false;render();}
  });
  $('schedulesButton').addEventListener('click',async()=>{
    if(dialog.open||editorPicking||picking||busy)return;
    if(!desktop.saveSchedule){toast('当前环境不支持定时发送');return;}
    if(await edit(jobs.find(j=>j.id===id)||jobs[0]))openDialog();
  });
  $('scheduleNew').addEventListener('click',()=>void edit());
  $('scheduleDelete').addEventListener('click',()=>{const job=jobs.find(j=>j.id===id);if(job)void operate(job,'delete');});
  $('scheduleForm').addEventListener('submit',async event=>{
    event.preventDefault();if(busy||picking)return;error();
    const commands=validLines(commandsField.value).map(line=>line.raw);
    if(!commands.length){error('请选择或输入有效指令');return;}
    const start=event.submitter?.id==='scheduleStart',once=timingMode==='once',at=once?readDate():null;
    const periodMs=Math.round(Number($('schedulePeriod').value)*timingUnit);
    if(once&&(!Number.isSafeInteger(at)||(start&&at<=Date.now()))){error(start?'发送时间需要晚于当前时间':'请选择有效的发送时间');return;}
    if(!once&&(!Number.isSafeInteger(periodMs)||periodMs<1000||periodMs>86400000)){error('倒计时需在 1 秒到 24 小时之间');return;}
    if((!id||start)&&!target){error('请拖动选择发送目标');$('scheduleTarget').focus();return;}
    const value={...(id?{id}:{}),name:$('scheduleName').value,commands,targetId:target?.id,targetAlias:target?.alias,groupId:$('scheduleGroup').value||null,mode:once?'once':'countdown',periodMs:once?5000:periodMs,at,enter:$('scheduleEnter').checked,commandInterval:Number($('scheduleCommandInterval').value),characterInterval:Number($('scheduleCharacterInterval').value),start};
    busy=true;$('scheduleSave').disabled=true;$('scheduleStart').disabled=true;render();
    try{const previous=new Set(jobs.map(j=>j.id));jobs=await desktop.saveSchedule(value);id=id||jobs.find(j=>!previous.has(j.id))?.id;collapsedGroups.delete(value.groupId);}
    catch(e){error(e.message);}finally{busy=false;$('scheduleSave').disabled=false;$('scheduleStart').disabled=false;render();}
  });
  desktop.onSchedules?.(value=>{jobs=value;render();});desktop.onScheduleGroups?.(value=>{if(JSON.stringify(value)===JSON.stringify(groups))return;groups=value;groupOptions();render();});groupOptions();render();
}
