import {bindTargetDrag} from './target-drag.js';
import {initTimestamp} from './tools/timestamp.js';
import {initRadix} from './tools/radix.js';
import {initChecksum} from './tools/checksum.js';
import {initHex} from './tools/hex.js';

const tools=[
  {id:'command',name:'命令定向',english:'Cmd Send',group:'设备调试',description:'向绑定终端单次、循环或定时发送命令',icon:'commandTool'},
  {id:'collector',name:'日志采集',english:'Log Collector',group:'日志处理',description:'按起止边界增量采集 MobaXterm 会话日志',icon:'logTool'},
  {id:'timestamp',name:'时间换算',english:'Timestamp',group:'常用效率',aliases:'实用工具',description:'Unix 时间戳与本地 / UTC 日期双向换算',icon:'timestampTool'},
  {id:'radix',name:'进制转换',english:'Radix & ASCII',group:'常用效率',aliases:'开发换算',description:'十进制 / 十六进制 / 二进制 / 八进制 / ASCII 互转与位翻转',icon:'radixTool'},
  {id:'checksum',name:'校验与编码',english:'Checksum & Codec',group:'常用效率',aliases:'开发换算',description:'SHA-256 / SHA-1 / Base64 / Hex 实时计算',icon:'checksumTool'},
  {id:'hex',name:'二进制查看',english:'Hex Viewer',group:'设备调试',aliases:'十六进制 二进制文件',description:'只读查看本地文件，按偏移定位、查找字节与解读数据',icon:'hexTool'},
];
const ORDER_KEY='tools-suite-pinned';
const $=id=>document.getElementById(id);

function readPreference(key,fallback){
  try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}
}
function savePreference(key,value){
  try{localStorage.setItem(key,JSON.stringify(value));}catch{}
}

export function initSuite({desktop,icon,toast,hideCommand,showCommand,showLogHelp,platform,toolActivity}){
  const shortcuts=$('toolShortcuts');
  const catalog=$('toolCatalog');
  const search=$('toolSearch');
  const listing=$('toolCatalogList');
  const empty=$('toolCatalogEmpty');
  const toolIds=tools.map(tool=>tool.id);
  const savedOrder=readPreference(ORDER_KEY,[]);
  let order=[...new Set([...(Array.isArray(savedOrder)?savedOrder:[]),...toolIds])].filter(id=>toolIds.includes(id));
  let active=tools[0];
  const running={command:Boolean(toolActivity?.command),collector:false};
  const copies=new WeakMap();
  let picks=[];
  let pickIndex=0;

  const tabs=new Map(tools.map(tool=>{
    const tab=document.createElement('button');
    tab.type='button';
    tab.className='suite-tool-button';
    tab.id=tool.id+'Tab';
    tab.dataset.toolId=tool.id;
    tab.title=tool.name;
    tab.setAttribute('aria-label',tool.name);
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',tool.id+'View');
    tab.innerHTML='<span class="rail-label"></span><span class="suite-dot rail-dot" aria-hidden="true" hidden></span>';
    tab.querySelector('.rail-label').textContent=tool.name;
    tab.addEventListener('click',()=>{
      activate(tool);
      tab.focus({preventScroll:true});
    });
    return [tool.id,tab];
  }));

  function renderOrder(){
    shortcuts.replaceChildren(...order.map(id=>tabs.get(id)));
  }

  function setRunning(id,value){
    running[id]=Boolean(value);
    const tab=tabs.get(id);
    tab.querySelector('.rail-dot').hidden=!value;
    tab.title=tab.getAttribute('aria-label')+(value?' · 运行中':'');
    if(value)tab.setAttribute('aria-description','任务正在运行');
    else tab.removeAttribute('aria-description');
  }

  function activate(tool){
    if(active!==tool){
      if(active.id==='command')hideCommand();
      else if(active.id==='collector')collector.leave();
    }
    active=tool;
    document.body.dataset.tool=tool.id;
    for(const [id,tab] of tabs){
      const selected=id===tool.id;
      tab.tabIndex=selected?0:-1;
      tab.setAttribute('aria-selected',String(selected));
      $(id+'View').hidden=!selected;
    }
    timestamp.setActive(tool.id==='timestamp');
    hex.setActive(tool.id==='hex');
    if(tool.id==='command')showCommand();
  }

  function highlightPick(index){
    pickIndex=index;
    picks.forEach((button,i)=>button.classList.toggle('focused',i===index));
    if(picks[index])$('toolCatalogSelection').textContent=picks[index].querySelector('.catalog-name').textContent;
  }

  function renderCatalog(){
    const words=search.value.trim().toLowerCase().split(/\s+/);
    picks=tools.filter(tool=>words.every(word=>
      [tool.name,tool.english,tool.group,tool.aliases,tool.description].join(' ').toLowerCase().includes(word)))
      .map(tool=>{
        const button=document.createElement('button');
        button.type='button';
        button.className='suite-catalog-item';
        button.innerHTML=icon(tool.icon)+'<span class="catalog-text"><span class="catalog-name"></span><span class="catalog-desc"></span></span>';
        button.querySelector('.catalog-name').textContent=tool.name;
        button.querySelector('.catalog-desc').textContent=tool.description+(running[tool.id]?' · 运行中':'');
        button.addEventListener('click',()=>{
          catalog.close();
          tabs.get(tool.id).click();
        });
        return button;
      });
    empty.hidden=Boolean(picks.length);
    listing.replaceChildren(empty,...picks);
    highlightPick(0);
  }

  async function copyText(text,button){
    if(!text||text==='—')return;
    try{
      if(desktop?.copyText){
        try{await desktop.copyText(text);}
        catch(error){
          if(!navigator.clipboard?.writeText)throw error;
          await navigator.clipboard.writeText(text);
        }
      }else await navigator.clipboard.writeText(text);
      if(!button)return;
      const element=button.querySelector('[data-icon="copy"],[data-copy-indicator]')||button;
      const previous=copies.get(element);
      clearTimeout(previous?.timer);
      previous?.check.remove();
      const check=document.createElement('span');
      check.className='copy-check';
      check.setAttribute('aria-hidden','true');
      check.innerHTML=icon('check');
      element.append(check);
      element.classList.add('copy-feedback');
      button.classList.add('copied');
      const timer=setTimeout(()=>{
        check.remove();
        element.classList.remove('copy-feedback');
        button.classList.remove('copied');
        copies.delete(element);
      },950);
      copies.set(element,{check,timer});
      $('copyStatus').textContent='';
      requestAnimationFrame(()=>{$('copyStatus').textContent='已复制';});
    }catch(error){toast(error.message||'复制失败');}
  }

  const collector=initCollector({desktop,icon,toast,copyText,showLogHelp,setRunning:value=>setRunning('collector',value)});
  const utilityActions={copy:copyText,toast};
  const timestamp=initTimestamp($('timestampView'),utilityActions);
  const radix=initRadix($('radixView'),utilityActions);
  initChecksum($('checksumView'),utilityActions);
  const hex=initHex($('hexView'),{desktop,...utilityActions,openRadix(bytes,littleEndian){
    tabs.get('radix').click();
    radix.importBytes(bytes,littleEndian);
  }});
  setRunning('command',toolActivity?.command);
  desktop.onToolActivity?.(value=>setRunning('command',value.command));

  search.addEventListener('input',renderCatalog);
  catalog.addEventListener('click',event=>{if(event.target===catalog)catalog.close();});
  catalog.addEventListener('keydown',event=>{
    if(event.isComposing||!picks.length)return;
    if(event.key==='Enter'&&event.target===search){
      event.preventDefault();
      picks[pickIndex].click();
    }else if(['ArrowUp','ArrowDown'].includes(event.key)){
      event.preventDefault();
      const from=picks.includes(event.target)?picks.indexOf(event.target):pickIndex;
      highlightPick((from+(event.key==='ArrowDown'?1:-1)+picks.length)%picks.length);
      if(event.target!==search)picks[pickIndex].focus();
    }
  });
  shortcuts.addEventListener('keydown',event=>{
    const id=event.target.dataset.toolId,index=order.indexOf(id);
    const choices={ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:order.length-1};
    if(index<0||!Object.hasOwn(choices,event.key))return;
    event.preventDefault();
    tabs.get(order[(choices[event.key]+order.length)%order.length]).click();
  });
  document.addEventListener('keydown',event=>{
    if(event.isComposing||event.repeat||!(event.ctrlKey||event.metaKey)||event.key.toLowerCase()!=='k')return;
    if(document.querySelector('dialog[open]:not(#toolCatalog)'))return;
    event.preventDefault();
    if(catalog.open){catalog.close();return;}
    search.value='';
    renderCatalog();
    catalog.showModal();
    search.focus();
  },true);

  bindRailReorder(shortcuts.parentElement,shortcuts,()=>order,(fromId,toId,after)=>{
    order=order.filter(id=>id!==fromId);
    order.splice(order.indexOf(toId)+(after?1:0),0,fromId);
    savePreference(ORDER_KEY,order);
    renderOrder();
    tabs.get(fromId).focus({preventScroll:true});
  });
  const shortcut=platform==='darwin'?'⌘K':'Ctrl+K';
  shortcuts.setAttribute('aria-keyshortcuts',platform==='darwin'?'Meta+K':'Control+K');
  shortcuts.title=`搜索工具 · ${shortcut}`;
  renderOrder();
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
    if(event.clientY<bounds.top-12||event.clientY>bounds.bottom+12)return;
    for(const tab of shortcuts.children){
      if(tab===drag.source||!getPinned().includes(tab.dataset.toolId))continue;
      const rect=tab.getBoundingClientRect();
      if(event.clientX<rect.left-4||event.clientX>rect.right+4)continue;
      drag.target=tab;
      drag.after=event.clientX>rect.left+rect.width/2;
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
  const renameForm=$('logRenameForm');
  const renameInput=$('logRenameName');
  const recent=new Map();
  const renames=new Map();
  const saveTime=new Intl.DateTimeFormat('zh-CN',{timeStyle:'medium',hourCycle:'h23'});
  const saveDate=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const archive=$('logRecentList');
  let archiveOutput;
  let archiveEpoch=0;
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
      unbound:'按住选择会话，拖到已开启日志的 MobaXterm 会话。',
      ready:'已关联日志文件，点击右上角开始采集。',
      saved:'已锁定起止边界并保存。',
    }[state.stage]||'';
    const detail=message===activity?'':message;
    if($('logMessage').textContent!==detail)$('logMessage').textContent=detail;
    $('logMessage').hidden=!detail||running&&Boolean(activity);
    $('logActivity').textContent=activity;
    $('logActivity').hidden=!running||!activity;
    $('logRetry').hidden=!state.retryable;
    $('logRetry').disabled=!!locked;
    $('logConnect').hidden=state.stage!=='unavailable';
    $('logConnect').disabled=busy;
    $('logLineCount').textContent=(state.lineCount||0).toLocaleString();
    $('logByteCount').textContent=formatBytes(state.byteCount||0);
    $('logByteCount').title=(state.byteCount||0).toLocaleString()+' 字节';
    const seconds=state.elapsedSeconds||0;
    $('logElapsed').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    setRunning(running);
  }

  function archiveAction(label,glyph,action){
    const button=document.createElement('button');
    button.type='button';
    button.className='archive-action';
    button.title=button.ariaLabel=label;
    button.innerHTML=`<span ${glyph==='copy'?'data-icon="copy"':''}>${icon(glyph)}</span>`;
    button.addEventListener('click',()=>action(button));
    return button;
  }

  function renderArchive(){
    const today=new Date();
    today.setHours(0,0,0,0);
    const yesterday=new Date(today);
    yesterday.setDate(yesterday.getDate()-1);
    const groups=[['今天',[]],['昨天',[]],['更早',[]]];
    const sorted=[...recent.values()].sort((a,b)=>b.stamp-a.stamp);
    sorted.forEach((entry,index)=>{
      entry.latest.hidden=index!==0;
      const group=entry.stamp>=today?0:entry.stamp>=yesterday?1:2;
      groups[group][1].push(entry.row);
    });
    const focus=document.activeElement;
    for(const [index,[name,rows]] of groups.entries()){
      let section=archive.querySelector(`[data-group="${index}"]`);
      if(!rows.length){section?.remove();continue;}
      if(!section){
        section=document.createElement('section');
        section.dataset.group=index;
        const title=document.createElement('h3');
        title.textContent=name;
        section.append(title,document.createElement('ul'));
        const next=[...archive.children].find(child=>Number(child.dataset.group)>index);
        archive.insertBefore(section,next??null);
      }
      const list=section.lastElementChild;
      rows.forEach((row,position)=>{
        if(list.children[position]!==row){
          if(list.contains(row)&&typeof list.moveBefore==='function')list.moveBefore(row,list.children[position]??null);
          else list.insertBefore(row,list.children[position]??null);
        }
      });
    }
    if(archive.contains(focus)&&document.activeElement!==focus)focus.focus({preventScroll:true});
    $('logArchiveEmpty').hidden=Boolean(sorted.length);
  }

  function recordSavedFile(file,bytes,stamp){
    let entry=recent.get(file);
    if(!entry){
      const row=document.createElement('li'), button=document.createElement('button');
      const badge=document.createElement('span'), time=document.createElement('time'), controls=document.createElement('div');
      button.type='button';
      button.className='collector-filename';
      button.setAttribute('aria-controls','logCopyMenu');
      showFilename(button,file);
      const actions=bindFileMenu(button);
      badge.className='archive-latest';
      badge.textContent='最新';
      controls.className='archive-actions';
      const copy=archiveAction('复制路径','copy',actions.path);
      button.addEventListener('contextmenu',()=>{if(fileMenu)fileMenu.copy=copy;});
      controls.append(archiveAction('重命名','edit',actions.rename),copy,
        archiveAction('打开目录','folder',actions.directory),archiveAction('打开日志','arrowUpRight',actions.open));
      row.innerHTML=icon('document');
      row.append(button,badge,time,controls);
      entry={row,button,time,latest:badge};
      recent.set(file,entry);
    }
    const date=new Date(stamp);
    entry.stamp=+date;
    entry.time.dateTime=date.toISOString();
    entry.time.textContent=formatBytes(bytes)+' · '+(date.toDateString()===new Date().toDateString()?saveTime:saveDate).format(date);
  }

  async function loadArchive(output){
    if(!desktop.logArchive||!output||archiveOutput===output)return;
    archiveOutput=output;
    const epoch=++archiveEpoch;
    try{
      const items=await desktop.logArchive();
      if(epoch!==archiveEpoch)return;
      for(const item of items){
        if(!recent.has(item.file))recordSavedFile(item.file,item.bytes,item.stamp);
      }
      renderArchive();
    }catch(error){
      toast(error.message);
    }
  }

  function closeFileMenu(restoreFocus=false){
    if(copyMenu.matches(':popover-open'))copyMenu.hidePopover();
    if(restoreFocus)fileMenu?.button.focus({preventScroll:true});
    fileMenu=undefined;
  }

  function apply(value){
    if(!value||value.cancelled)return;
    if(value.lastFile!==state.lastFile||value.active!==state.active)closeFileMenu();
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
      recordSavedFile(value.lastFile,value.byteCount||0,value.savedAt??Date.now());
      renderArchive();
    }
    state=value;
    render();
    if(!value.active)void loadArchive(value.output);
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
      name:()=>copyText(filename(button.dataset.path),button),
      path:source=>copyText(button.dataset.path,source),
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
  $('logOutputPath').addEventListener('click',()=>void copyText(state.output,$('logOutputPath')));
  for(const [id,action] of [['logCopyFilename','name'],['logCopyAbsolute','path'],['logOpenFromMenu','open'],
    ['logOpenDirectory','directory'],['logRenameFromMenu','rename']]){
    $(id).addEventListener('click',()=>{
      const work=fileMenu?.actions[action],source=fileMenu?.copy;
      closeFileMenu(true);
      work?.(source);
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
      await request;
      renames.delete(file);
      if(editing===edit)closeRename(!automatic&&renameForm.contains(document.activeElement));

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
