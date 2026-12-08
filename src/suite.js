import {bindTargetDrag} from './target-drag.js';
import {initTimestamp} from './tools/timestamp.js';
import {initRadix} from './tools/radix.js';
import {initChecksum} from './tools/checksum.js';

const tools=[
  {id:'command',name:'命令定向',english:'Cmd Send',group:'设备调试',description:'向绑定终端单次、循环或定时发送命令',icon:'commandTool'},
  {id:'collector',name:'日志采集',english:'Log Collector',group:'日志处理',description:'按起止边界增量采集 MobaXterm 会话日志',icon:'logTool'},
  {id:'timestamp',name:'时间换算',english:'Timestamp',group:'常用效率',aliases:'实用工具',description:'Unix 时间戳与本地 / UTC 日期双向换算',icon:'timestampTool'},
  {id:'radix',name:'进制转换',english:'Radix & ASCII',group:'常用效率',aliases:'开发换算',description:'十进制 / 十六进制 / 二进制 / 八进制 / ASCII 互转与位翻转',icon:'radixTool'},
  {id:'checksum',name:'校验与编码',english:'Checksum & Codec',group:'常用效率',aliases:'开发换算',description:'SHA-256 / SHA-1 / Base64 / Hex 实时计算',icon:'checksumTool'},
];
const MAX_PINNED=6;
const PINNED_KEY='tools-suite-pinned';
const PINNED_MIGRATION_KEY='tools-suite-pinned-offline-tools';
const DRAWER_KEY='tools-suite-drawer';
const $=id=>document.getElementById(id);

function readPreference(key,fallback){
  try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}
}
function savePreference(key,value){
  try{localStorage.setItem(key,JSON.stringify(value));}catch{}
}

export function initSuite({desktop,icon,toast,hideCommand,showCommand,showLogHelp,showSettings,platform,toolActivity}){
  const shell=document.querySelector('.suite-shell');
  const sheetWrap=document.querySelector('.sheet-wrap');
  const rail=$('navRail');
  const drawerToggle=$('drawerToggle');
  const scrim=$('drawerScrim');
  const wide=matchMedia('(min-width: 980px)');
  const shortcuts=$('toolShortcuts');
  const catalog=$('toolCatalog');
  const search=$('toolSearch');
  const listing=$('toolCatalogList');
  const empty=$('toolCatalogEmpty');
  const catalogTriggers=[$('titleSwitcher'),$('toolCatalogButton')];
  const shortcut=platform==='darwin'?'⌘K':'Ctrl+K';
  const toolIds=tools.map(tool=>tool.id);
  const savedPins=readPreference(PINNED_KEY,toolIds);
  let pinnedIds=Array.isArray(savedPins)?[...new Set(savedPins)].filter(id=>toolIds.includes(id)).slice(0,MAX_PINNED):toolIds;
  if(!pinnedIds.length)pinnedIds=toolIds;
  if(!readPreference(PINNED_MIGRATION_KEY,false)){
    // Append the new defaults once, preserving the existing rail order and any legacy unpins.
    const offlineIds=['timestamp','radix','checksum'];
    if(!pinnedIds.some(id=>offlineIds.includes(id))){
      pinnedIds=[...pinnedIds,...offlineIds].slice(0,MAX_PINNED);
      savePreference(PINNED_KEY,pinnedIds);
    }
    savePreference(PINNED_MIGRATION_KEY,true);
  }
  let drawerOpen=readPreference(DRAWER_KEY,false)===true;
  let active=tools[0];
  const running={command:Boolean(toolActivity?.command),collector:false};
  let backgroundTool;
  let visiblePicks=[];
  let catalogIndex=0;

  function createEntry(tool){
    const tab=document.createElement('button');
    tab.type='button';
    tab.className='suite-tool-button';
    tab.id=tool.id+'Tab';
    tab.dataset.toolId=tool.id;
    tab.setAttribute('aria-label',tool.name);
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',tool.id+'View');
    tab.innerHTML=icon(tool.icon)+'<span class="rail-label"></span><span class="suite-dot rail-dot" aria-hidden="true" hidden></span><span class="rail-tip" aria-hidden="true"></span>';
    tab.querySelector('.rail-label').textContent=tool.name;
    tab.addEventListener('click',()=>activateFromRail(tool));
    tab.addEventListener('pointerleave',()=>tab.classList.remove('tip-suppressed'));

    const row=document.createElement('div');
    row.className='suite-catalog-row';
    row.innerHTML='<button class="suite-catalog-item" type="button"><span class="catalog-text"><span class="catalog-name"><span></span><span class="catalog-live" hidden>运行中</span></span><span class="catalog-desc"></span></span></button><button class="catalog-pin" type="button"></button>';
    const pick=row.querySelector('.suite-catalog-item');
    pick.insertAdjacentHTML('afterbegin',icon(tool.icon));
    pick.querySelector('.catalog-name > span').textContent=tool.name;
    pick.querySelector('.catalog-desc').textContent=tool.description;
    pick.addEventListener('click',()=>{
      activate(tool);
      catalog.close();
      tab.focus({preventScroll:true});
    });
    const pin=row.querySelector('.catalog-pin');
    pin.innerHTML=icon('pin');
    pin.addEventListener('click',()=>togglePin(tool));
    return {tool,tab,row,pick,pin};
  }

  function syncDrawer(){
    shell.classList.toggle('drawer-open',drawerOpen);
    scrim.hidden=!drawerOpen||wide.matches;
    sheetWrap.inert=!scrim.hidden;
    const label=drawerOpen?'收起侧栏':'展开侧栏';
    drawerToggle.title=label;
    drawerToggle.setAttribute('aria-label',label);
    drawerToggle.setAttribute('aria-expanded',String(drawerOpen));
  }

  function setDrawer(open){
    drawerOpen=open;
    savePreference(DRAWER_KEY,open);
    syncDrawer();
  }

  const entries=new Map(tools.map(tool=>[tool.id,createEntry(tool)]));

  function renderRail(){
    shortcuts.replaceChildren(...pinnedIds.map(id=>entries.get(id).tab));
    const focusId=pinnedIds.includes(active.id)?active.id:pinnedIds[0];
    for(const {tool,tab} of entries.values()){
      tab.tabIndex=tool.id===focusId?0:-1;
      tab.setAttribute('aria-selected',String(tool===active));
      const panel=$(tool.id+'View');
      if(pinnedIds.includes(tool.id)){
        panel.setAttribute('aria-labelledby',tab.id);
        panel.removeAttribute('aria-label');
      }else{
        panel.removeAttribute('aria-labelledby');
        panel.setAttribute('aria-label',tool.name);
      }
    }
  }

  function renderActivity(){
    for(const {tool,tab,row} of entries.values()){
      tab.querySelector('.rail-dot').hidden=!running[tool.id];
      tab.querySelector('.rail-tip').textContent=tool.name+(running[tool.id]?' · 运行中':'');
      if(running[tool.id])tab.setAttribute('aria-description','任务正在运行');
      else tab.removeAttribute('aria-description');
      row.querySelector('.catalog-live').hidden=!running[tool.id];
    }
    $('catalogRailDot').hidden=!tools.some(tool=>running[tool.id]&&!pinnedIds.includes(tool.id));
    backgroundTool=tools.find(tool=>tool!==active&&running[tool.id]);
    $('bgChip').hidden=!backgroundTool;
    $('bgChipText').textContent=backgroundTool?.id==='collector'?'后台 · 日志采集中':
      backgroundTool?`后台 · ${backgroundTool.name}运行中`:'';
  }

  function activate(tool){
    shortcuts.querySelector('.suite-tool-button:hover')?.classList.add('tip-suppressed');
    if(active!==tool){
      if(active.id==='command')hideCommand();
      else if(active.id==='collector')collector.leave();
    }
    active=tool;
    document.body.dataset.tool=tool.id;
    $('activeToolName').textContent=tool.name;
    for(const entry of entries.values()){
      const selected=entry.tool===tool;
      $(entry.tool.id+'View').hidden=!selected;
      entry.row.classList.toggle('active',selected);
    }
    renderRail();
    renderActivity();
    timestamp.setActive(tool.id==='timestamp');
    if(tool.id==='command')showCommand();
  }

  function activateFromRail(tool){
    activate(tool);
    if(drawerOpen&&!wide.matches)setDrawer(false);
    entries.get(tool.id).tab.focus({preventScroll:true});
  }

  function togglePin(tool){
    const pinned=pinnedIds.includes(tool.id);
    if(pinned&&pinnedIds.length===1)return toast('左侧栏至少保留 1 个工具');
    if(!pinned&&pinnedIds.length>=MAX_PINNED)return toast(`最多固定 ${MAX_PINNED} 个常用工具`);
    pinnedIds=pinned?pinnedIds.filter(id=>id!==tool.id):[...pinnedIds,tool.id];
    savePreference(PINNED_KEY,pinnedIds);
    renderRail();
    renderActivity();
    renderCatalogPins();
  }

  function renderCatalogPins(){
    for(const {tool,pin} of entries.values()){
      const pinned=pinnedIds.includes(tool.id);
      const action=pinned?'取消固定':'固定到左侧栏';
      pin.setAttribute('aria-pressed',String(pinned));
      pin.setAttribute('aria-label',`${action} · ${tool.name}`);
      pin.title=action;
    }
    $('toolCatalogStats').textContent=`共 ${tools.length} 个工具 · 已固定 ${pinnedIds.length}/${MAX_PINNED}`;
  }

  function highlightCatalog(index,scroll=false){
    catalogIndex=index;
    visiblePicks.forEach((pick,i)=>pick.closest('.suite-catalog-row').classList.toggle('focused',i===index));
    if(scroll){
      const pick=visiblePicks[index];
      pick.scrollIntoView({block:'nearest'});
      if(document.activeElement===search)$('toolCatalogSelection').textContent=pick.querySelector('.catalog-name > span').textContent;
    }
  }

  function renderCatalog(reset=false){
    const focus=document.activeElement;
    const previous=reset?null:visiblePicks[catalogIndex];
    const words=search.value.trim().toLowerCase().split(/\s+/);
    const matches=tools.filter(tool=>words.every(word=>
      [tool.name,tool.english,tool.group,tool.aliases,tool.description].join(' ').toLowerCase().includes(word)));
    const groups=new Map();
    if(matches.some(tool=>running[tool.id]))groups.set('正在运行',[]);
    for(const tool of matches){
      const group=running[tool.id]?'正在运行':tool.group;
      if(!groups.has(group))groups.set(group,[]);
      groups.get(group).push(entries.get(tool.id));
    }
    listing.replaceChildren(empty);
    empty.hidden=matches.length>0;
    visiblePicks=[];
    for(const [label,members] of groups){
      const section=document.createElement('section');
      const heading=document.createElement('h3');
      heading.className='catalog-group';
      heading.append(label);
      const count=document.createElement('span');
      count.textContent=members.length;
      heading.append(count);
      section.append(heading,...members.map(({row})=>row));
      listing.append(section);
      visiblePicks.push(...members.map(({pick})=>pick));
    }
    renderCatalogPins();
    highlightCatalog(Math.max(0,visiblePicks.indexOf(previous)));
    if(listing.contains(focus))focus.focus({preventScroll:true});
  }

  function openCatalog(){
    search.value='';
    $('toolCatalogSelection').textContent='';
    renderCatalog(true);
    catalog.showModal();
    search.focus();
  }

  function setRunning(id,value){
    const busy=Boolean(value);
    if(running[id]===busy)return;
    running[id]=busy;
    renderActivity();
    if(catalog.open)renderCatalog();
  }

  async function copyText(text,message='已复制'){
    try{
      if(typeof desktop?.copyText==='function'){
        try{await desktop.copyText(text);}
        catch(error){
          if(!navigator.clipboard?.writeText)throw error;
          await navigator.clipboard.writeText(text);
        }
      }else{
        if(!navigator.clipboard?.writeText)throw new Error('剪贴板不可用');
        await navigator.clipboard.writeText(text);
      }
      toast(message);
    }catch(error){toast(error.message||'复制失败');}
  }

  const collector=initCollector({desktop,icon,toast,copyText,showLogHelp,setRunning:value=>setRunning('collector',value)});
  const utilityActions={copy:copyText,toast};
  const timestamp=initTimestamp($('timestampView'),utilityActions);
  initRadix($('radixView'),utilityActions);
  initChecksum($('checksumView'),utilityActions);
  desktop.onToolActivity?.(value=>setRunning('command',value.command));

  catalogTriggers.forEach(button=>{
    button.setAttribute('aria-keyshortcuts','Control+K Meta+K');
    if(button.title)button.title+=` · ${shortcut}`;
    button.addEventListener('click',openCatalog);
  });
  document.querySelector('.catalog-shortcut').textContent=shortcut;
  search.addEventListener('input',()=>{
    $('toolCatalogSelection').textContent='';
    renderCatalog(true);
  });
  catalog.addEventListener('click',event=>{if(event.target===catalog)catalog.close();});
  catalog.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){
      event.preventDefault();
      catalog.close();
      return;
    }
    if(!visiblePicks.length)return;
    const pick=event.target.closest('.suite-catalog-row')?.querySelector('.suite-catalog-item');
    if(event.target!==search&&!pick)return;
    if(event.key==='Enter'&&event.target===search){
      event.preventDefault();
      visiblePicks[catalogIndex].click();
    }else if(['ArrowUp','ArrowDown'].includes(event.key)){
      event.preventDefault();
      const index=pick?visiblePicks.indexOf(pick):catalogIndex;
      highlightCatalog((index+(event.key==='ArrowDown'?1:-1)+visiblePicks.length)%visiblePicks.length,true);
      if(pick)visiblePicks[catalogIndex].focus();
    }
  });
  catalog.addEventListener('focusin',event=>{
    const pick=event.target.closest('.suite-catalog-row')?.querySelector('.suite-catalog-item');
    if(pick)highlightCatalog(visiblePicks.indexOf(pick));
  });
  shortcuts.addEventListener('keydown',event=>{
    const tabs=[...shortcuts.children];
    const index=tabs.indexOf(event.target);
    const choices={ArrowUp:index-1,ArrowDown:index+1,Home:0,End:tabs.length-1};
    if(index<0||!Object.hasOwn(choices,event.key))return;
    event.preventDefault();
    tabs[(choices[event.key]+tabs.length)%tabs.length].click();
  });

  drawerToggle.addEventListener('click',()=>setDrawer(!drawerOpen));
  scrim.addEventListener('click',()=>{setDrawer(false);drawerToggle.focus();});
  wide.addEventListener('change',syncDrawer);
  $('railSettingsButton').addEventListener('click',showSettings);
  $('bgChip').addEventListener('click',()=>{if(backgroundTool)activate(backgroundTool);});
  document.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
      if(document.querySelector('dialog[open]:not(#toolCatalog)')||event.repeat)return;
      event.preventDefault();
      if(catalog.open)catalog.close();
      else openCatalog();
    }else if(event.key==='Escape'&&drawerOpen&&!wide.matches&&!document.querySelector('dialog[open], :popover-open')){
      event.preventDefault();
      event.stopImmediatePropagation();
      setDrawer(false);
      drawerToggle.focus();
    }
  },true);

  bindRailReorder(rail,shortcuts,()=>pinnedIds,(fromId,toId,after)=>{
    const reordered=pinnedIds.filter(id=>id!==fromId);
    reordered.splice(reordered.indexOf(toId)+(after?1:0),0,fromId);
    pinnedIds=reordered;
    savePreference(PINNED_KEY,pinnedIds);
    renderRail();
    entries.get(fromId).tab.focus({preventScroll:true});
  });
  syncDrawer();
  activate(active);
}

function bindRailReorder(rail,shortcuts,getPinned,onReorder){
  let drag;
  let suppressClick;
  shortcuts.addEventListener('pointerdown',event=>{
    suppressClick=null;
    const source=event.target.closest('[data-tool-id]');
    if(drag||event.button!==0||!event.isPrimary||!source||!getPinned().includes(source.dataset.toolId))return;
    drag={source,id:event.pointerId,x:event.clientX,y:event.clientY};
  });
  shortcuts.addEventListener('click',event=>{
    if(event.detail&&suppressClick?.contains(event.target)){
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressClick=null;
    }
  },true);

  function clearDrop(){
    drag.target?.classList.remove('drop-before','drop-after');
    drag.target=null;
  }

  function finish(){
    const ended=drag;
    clearDrop();
    drag=null;
    if(!ended.ghost)return;
    ended.ghost.remove();
    ended.source.classList.remove('dragging');
    rail.classList.remove('is-reordering');
    if(ended.source.hasPointerCapture(ended.id))ended.source.releasePointerCapture(ended.id);
  }

  window.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId)return;
    if(!drag.ghost){
      if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<=5)return;
      const rect=drag.source.getBoundingClientRect();
      drag.offsetX=drag.x-rect.left;
      drag.offsetY=drag.y-rect.top;
      drag.ghost=document.createElement('div');
      drag.ghost.className='suite-tool-button rail-ghost';
      drag.ghost.setAttribute('aria-hidden','true');
      drag.ghost.innerHTML=drag.source.innerHTML;
      drag.ghost.style.width=rect.width+'px';
      rail.append(drag.ghost);
      drag.source.setPointerCapture(drag.id);
      drag.source.classList.add('dragging');
      rail.classList.add('is-reordering');
      suppressClick=drag.source;
    }
    drag.ghost.style.left=event.clientX-drag.offsetX+'px';
    drag.ghost.style.top=event.clientY-drag.offsetY+'px';
    clearDrop();
    const bounds=rail.getBoundingClientRect();
    if(event.clientX<bounds.left-8||event.clientX>bounds.right+8)return;
    for(const tab of shortcuts.children){
      if(tab===drag.source||!getPinned().includes(tab.dataset.toolId))continue;
      const rect=tab.getBoundingClientRect();
      if(event.clientY<rect.top-4||event.clientY>rect.bottom+4)continue;
      drag.target=tab;
      drag.after=event.clientY>rect.top+rect.height/2;
      tab.classList.add(drag.after?'drop-after':'drop-before');
      break;
    }
  });
  window.addEventListener('pointerup',event=>{
    if(drag?.id!==event.pointerId)return;
    const {source,target,after}=drag;
    finish();
    if(target)onReorder(source.dataset.toolId,target.dataset.toolId,after);
  });
  window.addEventListener('pointercancel',event=>{if(drag?.id===event.pointerId)finish();});
  window.addEventListener('blur',()=>{if(drag)finish();});
  window.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&drag?.ghost){
      event.preventDefault();
      event.stopImmediatePropagation();
      finish();
    }
  },true);
}

function formatBytes(value){
  if(value>=1048576)return (value/1048576).toFixed(1)+' MB';
  if(value>=1024)return (value/1024).toFixed(1)+' KB';
  return value.toLocaleString()+' B';
}

const stages={
  connecting:'正在连接采集引擎',unsupported:'窗口采集仅支持 Windows',unavailable:'采集引擎未连接',
  unbound:'等待选择会话',waiting:'等待会话日志',ready:'准备就绪',running:'采集中',
  saved:'采集已保存',stopped:'采集已停止','start-error':'采集未开始',
};

function initCollector({desktop,icon,toast,copyText,showLogHelp,setRunning}){
  let state={stage:desktop.logState?'connecting':'unsupported'};
  let activity='';
  let picking=false;
  let busy=false;
  let fileMenu;
  let editing;
  let renameQueue=Promise.resolve();
  const copyMenu=$('logCopyMenu');
  const savedName=$('logSavedName');
  const renameForm=$('logRenameForm');
  const renameInput=$('logRenameName');
  const recent=new Map();
  const renames=new Map();
  const saveTime=new Intl.DateTimeFormat('zh-CN',{timeStyle:'medium',hourCycle:'h23'});
  const filename=file=>file.split(/[\\/]/).at(-1);

  function showFilename(button,file){
    if(button.dataset.path===file)return;
    button.dataset.path=file;
    button.textContent=filename(file);
    button.title=file?'单击复制文件名，双击重命名，右键更多 · '+file:'';
  }

  function render(){
    const running=state.active===true;
    const stage=running?stages.running:stages[state.stage]||stages.unbound;
    const offline=['connecting','unavailable','unsupported'].includes(state.stage);
    const locked=offline||busy||picking||state.busy||running;
    const saved=running?'':state.lastFile||'';
    $('logTarget').disabled=!!locked&&!picking;
    $('logTargetAnchor').classList.toggle('locked',!!locked&&!picking);
    $('logTargetAnchor').classList.toggle('unbound',!state.session);
    $('logTargetAnchor').classList.toggle('picking',picking);
    $('logTargetTitle').textContent=picking?'松开绑定 · Esc 取消':state.session||'按住拖到日志会话';
    $('logTargetTitle').title=state.session||'';
    $('logTarget').setAttribute('aria-label',`采集目标：${$('logTargetTitle').textContent}`);
    $('logOutputText').textContent=state.output||'—';
    $('logOutputPath').title=state.output?'复制保存目录 · '+state.output:'保存目录';
    $('logOutputPath').disabled=!state.output;
    $('logOutputChange').disabled=!!locked;
    $('logAction').disabled=!!(offline||busy||picking||state.busy||(!state.canStart&&!running));
    $('logActionText').textContent=running?'停止并保存':'开始采集';
    $('logActionIcon').innerHTML=icon(running?'stop':'play');
    $('logStage').textContent=stage;
    $('logIndicator').dataset.active=String(running);
    $('logIndicator').dataset.ready=String(state.stage==='ready');
    const message=state.detail||{
      unbound:'按住左下目标按钮，拖到已开启日志的 MobaXterm 会话。',
      ready:'已关联日志文件，点击右上角开始采集。',
      saved:'已锁定起止边界并保存。',
    }[state.stage]||'';
    const detail=message===activity?'':message;
    if($('logMessage').textContent!==detail)$('logMessage').textContent=detail;
    $('logMessage').hidden=!detail;
    $('logActivity').textContent=running?activity:activity.split(' · ',1)[0];
    $('logActivity').hidden=!activity;
    $('logRetry').hidden=!state.retryable;
    $('logRetry').disabled=!!locked;
    $('logConnect').hidden=state.stage!=='unavailable';
    $('logConnect').disabled=busy;
    $('logLineCount').textContent=(state.lineCount||0).toLocaleString();
    $('logByteCount').textContent=formatBytes(state.byteCount||0);
    $('logByteCount').title=(state.byteCount||0).toLocaleString()+' 字节';
    const seconds=state.elapsedSeconds||0;
    $('logElapsed').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    $('logSaved').hidden=!saved;
    showFilename(savedName,saved);
    setRunning(running);
  }

  function recordSavedFile(file,bytes){
    let entry=recent.get(file);
    if(!entry){
      const row=document.createElement('li');
      const button=document.createElement('button');
      button.type='button';
      button.className='collector-filename';
      button.setAttribute('aria-controls','logCopyMenu');
      showFilename(button,file);
      const actions=bindFileMenu(button);
      const time=document.createElement('time');
      const copyPath=document.createElement('button');
      copyPath.type='button';
      copyPath.className='command-button collector-file-action';
      copyPath.textContent='复制路径';
      copyPath.addEventListener('click',actions.path);
      const open=document.createElement('button');
      open.type='button';
      open.className=copyPath.className;
      open.textContent='打开日志';
      open.addEventListener('click',actions.open);
      row.append(button,time,copyPath,open);
      entry={row,button,time};
      recent.set(file,entry);
    }
    const now=new Date();
    entry.time.dateTime=now.toISOString();
    entry.time.textContent=formatBytes(bytes)+' · '+saveTime.format(now);
    $('logRecentList').prepend(entry.row);
    $('logRecent').hidden=false;
  }

  function closeFileMenu(restoreFocus=false){
    if(copyMenu.matches(':popover-open'))copyMenu.hidePopover();
    if(restoreFocus)fileMenu?.button.focus({preventScroll:true});
    fileMenu=undefined;
  }

  function apply(value){
    if(!value||value.cancelled)return;
    if(value.lastFile!==state.lastFile||value.active!==state.active)closeFileMenu();
    if(editing?.button===savedName&&(value.active||value.lastFile!==editing.file)
      &&value.rename?.file!==editing.file)closeRename();
    if(value.active){
      if(!state.active)activity='';
      if(value.detail?.startsWith('最近写入 '))activity=value.detail;
    }
    if(value.rename){
      const {file,destination}=value.rename;
      const entry=recent.get(file);
      if(entry){
        recent.get(destination)?.row.remove();
        recent.delete(file);
        recent.set(destination,entry);
        showFilename(entry.button,destination);
      }
    }
    if(!value.active&&value.lastFile&&['saved','stopped'].includes(value.stage)
      &&value.lastFile!==state.lastFile&&value.lastFile!==value.rename?.destination){
      recordSavedFile(value.lastFile,value.byteCount||0);
    }
    state=value;
    render();
  }

  async function act(work){
    if(busy)return;
    busy=true;
    render();
    try{
      if(!picking)await renameQueue;
      apply(await work());
    }catch(error){toast(error.message);}
    finally{busy=false;render();}
  }

  async function openSavedFile(open,file){
    if(!file)return;
    try{await open(file);}
    catch(error){toast(error.message);}
  }

  function closeRename(restoreFocus=false){
    if(!editing)return;
    const {button}=editing;
    editing=undefined;
    renameForm.hidden=true;
    button.hidden=false;
    if(restoreFocus)button.focus({preventScroll:true});
  }

  function beginRename(button){
    const file=button.dataset.path;
    if(!file||editing?.file===file||renames.get(file)?.saving)return;
    if(editing){
      void commitRename(true);
      closeRename();
    }
    const original=filename(file).slice(0,-4);
    editing=renames.get(file)||{file,original,draft:original};
    editing.button=button;
    renameInput.value=editing.draft;
    renderRename();
    button.after(renameForm);
    button.hidden=true;
    renameForm.hidden=false;
    renameInput.focus();
    renameInput.select();
  }

  function bindFileMenu(button){
    const actions={
      name:()=>copyText(filename(button.dataset.path),'已复制文件名'),
      path:()=>copyText(button.dataset.path,'已复制绝对路径'),
      open:()=>openSavedFile(desktop.openLog,button.dataset.path),
      directory:()=>openSavedFile(desktop.openLogDirectory,button.dataset.path),
      rename:()=>beginRename(button),
    };
    let copyTimer;
    button.addEventListener('click',event=>{
      clearTimeout(copyTimer);
      if(event.detail===0)void actions.name();
      if(event.detail===1){
        const file=button.dataset.path;
        copyTimer=setTimeout(()=>{
          if(button.isConnected&&file===button.dataset.path)void actions.name();
        },500);
      }
    });
    button.addEventListener('dblclick',()=>{clearTimeout(copyTimer);actions.rename();});
    button.addEventListener('keydown',event=>{
      if(event.key!=='F2')return;
      event.preventDefault();
      clearTimeout(copyTimer);
      actions.rename();
    });
    button.addEventListener('contextmenu',event=>{
      event.preventDefault();
      clearTimeout(copyTimer);
      fileMenu={button,actions};
      const anchor=button.getBoundingClientRect();
      const point=event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:{x:anchor.left,y:anchor.bottom};
      copyMenu.showPopover();
      copyMenu.style.left=Math.max(4,Math.min(point.x,innerWidth-copyMenu.offsetWidth-4))+'px';
      copyMenu.style.top=Math.max(4,Math.min(point.y,innerHeight-copyMenu.offsetHeight-4))+'px';
      $('logCopyFilename').focus();
    });
    return actions;
  }

  async function cancelPick(){
    drag.cancel();
    if(!picking)return;
    picking=false;
    render();
    try{await desktop.cancelLogPick();}catch(error){toast(error.message);}
  }

  const drag=bindTargetDrag($('logTarget'),{
    canStart:()=>!!desktop.pickLog&&!$('logTarget').disabled&&!picking,
    onClick:showLogHelp,
    onDrag:()=>{
      picking=true;
      void act(async()=>{
        try{return await desktop.pickLog();}
        finally{picking=false;}
      });
    },
    onCancel:()=>void cancelPick(),
  });
  $('logAction').addEventListener('click',()=>void act(desktop.toggleLog));
  $('logRetry').addEventListener('click',()=>void act(desktop.retryLog));
  $('logConnect').addEventListener('click',()=>void act(desktop.connectLog));
  $('logOutputChange').addEventListener('click',()=>void act(desktop.chooseLogOutput));
  $('logOutputPath').addEventListener('click',()=>void copyText(state.output,'已复制保存目录'));
  const latestActions=bindFileMenu(savedName);
  $('logCopyPath').addEventListener('click',latestActions.path);
  $('logOpen').addEventListener('click',latestActions.open);
  for(const [id,action] of [['logCopyFilename','name'],['logCopyAbsolute','path'],['logOpenFromMenu','open'],
    ['logOpenDirectory','directory'],['logRenameFromMenu','rename']]){
    $(id).addEventListener('click',()=>{
      const work=fileMenu?.actions[action];
      closeFileMenu(true);
      work?.();
    });
  }
  const renameSave=$('logRenameSave');
  const renameCancel=$('logRenameCancel');
  function renderRename(){
    const saving=!!editing?.saving;
    renameInput.readOnly=saving;
    if(editing?.failed)renameInput.setAttribute('aria-invalid','true');
    else renameInput.removeAttribute('aria-invalid');
    for(const button of [renameSave,renameCancel])button.setAttribute('aria-disabled',String(saving));
  }
  function cancelRename(){
    if(!editing||editing.saving)return;
    renames.delete(editing.file);
    closeRename(true);
  }
  async function commitRename(automatic=false){
    const edit=editing;
    if(!edit||edit.saving||(automatic&&edit.failed))return;
    const {file,original}=edit;
    const name=edit.draft.trim();
    if(!name||name===original){
      renames.delete(file);
      closeRename(!automatic&&renameForm.contains(document.activeElement));
      return;
    }
    // The form can move to another row while this file's request is pending.
    edit.saving=true;
    edit.failed=false;
    renames.set(file,edit);
    renderRename();
    // The collector worker processes one operation at a time.
    const request=renameQueue.then(()=>desktop.renameLog(file,name));
    renameQueue=request.catch(()=>{});
    try{
      const renamed=await request;
      renames.delete(file);
      if(editing===edit)closeRename(!automatic&&renameForm.contains(document.activeElement));
      if(renamed&&!editing)toast('日志已重命名');
    }catch(error){
      edit.saving=false;
      edit.failed=true;
      if(editing===edit)renderRename();
      toast(editing&&editing!==edit?`${filename(file)} · ${error.message}`:error.message);
    }
  }
  renameCancel.addEventListener('click',cancelRename);
  renameInput.addEventListener('input',()=>{
    if(!editing||editing.saving)return;
    editing.draft=renameInput.value;
    editing.failed=false;
    renderRename();
  });
  renameForm.addEventListener('submit',event=>{
    event.preventDefault();
    void commitRename();
  });
  renameForm.addEventListener('pointerdown',event=>{
    // Keep focus inside until an in-form pointer action has run. Keyboard
    // navigation still moves freely between the input and both buttons.
    if(event.button===0&&event.target!==renameInput)event.preventDefault();
  });
  renameForm.addEventListener('focusout',event=>{
    if(!renameForm.contains(event.relatedTarget))void commitRename(true);
  });
  document.addEventListener('pointerdown',event=>{
    if(fileMenu&&!copyMenu.contains(event.target))closeFileMenu();
    if(editing&&!renameForm.contains(event.target))void commitRename(true);
  },true);
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||document.body.dataset.tool!=='collector')return;
    if(fileMenu){
      event.preventDefault();
      closeFileMenu(true);
    }else if(editing&&renameForm.contains(event.target)){
      event.preventDefault();
      cancelRename();
    }else if(picking){
      event.preventDefault();
      void cancelPick();
    }
  });
  desktop.onLogState?.(apply);
  desktop.logState?.().then(apply).catch(error=>toast(error.message));
  render();
  return {leave(){closeFileMenu();void commitRename(true);closeRename();void cancelPick();}};
}
