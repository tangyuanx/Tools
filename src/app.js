import {linesOf,sceneName,validCommand,scenesOf,sendPlan} from './core.js';
import {literalMatches} from './search.js';
import {bindTargetDrag} from './target-drag.js';
import {initSchedules} from './schedules.js';
import {initUpdates} from './updates.js';
import {initSuite} from './suite.js';
const $=id=>document.getElementById(id);
const iconPaths={menu:'<path d="M4 7h16M4 12h16M4 17h16"/>',moon:'<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',grid:'<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>',preferences:'<path d="M4 7h3m4 0h9M4 17h9m4 0h3"/><circle cx="9" cy="7" r="2.2"/><circle cx="15" cy="17" r="2.2"/>',commandTool:'<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="m7.5 9.5 3 2.5-3 2.5M13 14.5h3.5"/>',logTool:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',minimize:'<path d="M5 12h14"/>',maximize:'<rect x="5" y="5" width="14" height="14" rx="1"/>',restore:'<path d="M9 5V3h12v12h-2"/><rect x="3" y="9" width="12" height="12" rx="1"/>',repeat:'<path d="m17 2 4 4-4 4M3 11V8a2 2 0 0 1 2-2h16M7 22l-4-4 4-4m14-1v3a2 2 0 0 1-2 2H3"/>',terminal:'<path d="m5 6 5 6-5 6m8 0h6"/>',crosshair:'<circle cx="12" cy="12" r="6"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/>',file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8m-8 4h6"/>',chevron:'<path d="m7 10 5 5 5-5"/>',pin:'<path class="pin-head" d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>',help:'<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4m.1 3h.01"/>',hash:'<path d="M5 9h14M4 15h14M11 3 7 21M17 3l-4 18"/>',send:'<path d="m22 2-7 20-4-9-9-4 20-7zM11 13 22 2"/>',sliders:'<path d="M4 21v-7m0-4V3m8 18V11m0-4V3m8 18v-5m0-4V3M1 14h6m2-7h6m2 9h6"/>',plus:'<path d="M12 5v14M5 12h14"/>',folderPlus:'<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v7m-3.5-3.5h7"/>',trash:'<path d="M4 6h16m-9-3h2m-7 3 1 14h10l1-14M10 10v6m4-6v6"/>',arrowUpRight:'<path d="M6 18 18 6M8 6h10v10"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',pause:'<path d="M8 5v14M16 5v14"/>',play:'<path d="m7 4 13 8-13 8z"/>',stop:'<rect x="5" y="5" width="14" height="14" rx="2"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',up:'<path d="m6 14 6-6 6 6"/>',down:'<path d="m6 10 6 6 6-6"/>',search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',folder:'<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 9h18"/>',check:'<path d="m5 12 4 4L19 6"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',window:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01m3 0h.01"/>'};
Object.assign(iconPaths, {
  backspace: '<path d="M9 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-7-7zM12 9l6 6m0-6-6 6"/>',
  timestampTool: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  radixTool: '<path d="M4 7h4v10H4zM13 7h2v10M18 7h2v10M11 12h10"/>',
  checksumTool: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12 2.3 2.3 4.7-4.7"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
});

Object.assign(iconPaths,{
  document:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5"/>',
  scenePane:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  edit:'<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
});
function icon(name){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]||iconPaths.file}</svg>`;}
function initIcons(root=document){root.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));}
initIcons();
const desktop=window.desktop;
if(!desktop)throw new Error('请通过桌面应用启动此界面');
function buffer(name,text,extras={}){const normalized=text.replace(/\r\n?/g,'\n');return {name,text:normalized,saved:normalized,start:0,end:0,scrollTop:0,scrollLeft:0,encoding:'UTF-8',newline:'LF',bom:false,exhausted:false,...extras};}
let files=[],activeId=null;
let editorPick=null;
let target=null,run=null,toastTimer=null,closingId=null,composing=false,picking=false,findMatches=[],findIndex=-1;
let deliveryStatus=null;
const settings={enter:true,interval:500,characterInterval:2,repeat:'loop',rounds:10,prefixes:['#','//',';'],theme:'system'};
try{const saved=JSON.parse(localStorage.getItem('courier-settings')||'{}');if(typeof saved.enter==='boolean')settings.enter=saved.enter;if(Number.isFinite(saved.interval))settings.interval=Math.max(50,Math.min(600000,saved.interval));if(Number.isFinite(saved.characterInterval))settings.characterInterval=Math.max(0,Math.min(1000,saved.characterInterval));if(['count','loop'].includes(saved.repeat))settings.repeat=saved.repeat;if(Number.isFinite(saved.rounds))settings.rounds=Math.max(1,Math.min(100000,saved.rounds));if(Array.isArray(saved.prefixes)&&saved.prefixes.every(x=>typeof x==='string'))settings.prefixes=saved.prefixes;}catch{}
const narrowScenes=matchMedia('(max-width: 680px)');
let scenesOpen=!narrowScenes.matches;
const systemTheme=matchMedia('(prefers-color-scheme: dark)');
const active=()=>files.find(f=>f.id===activeId);
function escaped(s){return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');}
function changed(f){return f&&f.text!==f.saved;}
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3600);}
function status(message){
  const text=$('statusText'),container=$('commandStatus');
  message=deliveryStatus?.message??message;
  container.toggleAttribute('data-delivery',Boolean(deliveryStatus?.detail));
  container.toggleAttribute('data-failed',Boolean(deliveryStatus?.failed));
  container.hidden=['就绪','待选择目标','未打开文件'].includes(message);
  if(text.textContent!==message)text.textContent=text.title=message;
}

function showDeliveryResult(event,atEnd){
  const {type,total,delivery,error}=event;
  const count=`已投递 ${total} 条`;
  if(type==='completed'){
    const result=delivery?.enterStatus==='windows-input'?`已将 ${total} 条命令的 Enter 提交到 Windows 系统输入流`:count;
    deliveryStatus={message:result+(atEnd?' · 已到末尾':''),detail:Boolean(delivery)};
  }else if(delivery){
    const phase={prepare:'准备目标时停止',body:'输入正文时停止',enter:'输入 Enter 时停止',finish:'结束投递时停止'}[delivery.phase];
    const body={none:'正文尚未投递',possible:'正文可能已进入目标',uncertain:'正文插入结果不确定'}[delivery.body];
    const enter={pending:'Enter 尚未尝试',rejected:'Enter 已尝试',uncertain:'Enter 插入结果不确定','windows-input':'Enter 已提交到 Windows 系统输入流','background-message':'Enter 已投递到后台输入区'}[delivery.enterStatus];
    const held=['Ctrl','Alt','Shift','Win'].filter((_,i)=>delivery.modifiers&(1<<i)).join('、');
    const reason={
      target:'目标已关闭、替换或不可输入',prepare:'无法准备目标输入区',uia:'页签、窗格或输入区焦点校验失败',
      focus:'目标已失去前台或输入区焦点',modifiers:held?`${held} 仍按下`:'修饰键仍按下',layout:'无法识别目标键盘的 Enter 扫描码',
      'input-incomplete':'Windows 接收的按键不完整','input-rejected':'Windows 未接收本次按键','background-permission':'目标权限阻止后台投递',
      'background-message':'后台投递失败',unexpected:'投递遇到系统错误',
    }[delivery.reason];
    deliveryStatus={message:[phase,reason,body,enter,count].filter(Boolean).join(' · '),detail:true,failed:type==='failed'};
  }else{
    deliveryStatus={message:[type==='failed'?'投递停止':'已停止',error,count].filter(Boolean).join(' · '),detail:Boolean(error),failed:type==='failed'};
  }
  status(deliveryStatus.message);
}

function renderTarget(){
  const session=/^(?:MoTTY|PuTTY)$/i.test(target?.sessionName||'')?'终端会话':target?.sessionName;
  const address=target?.sessionAddress;
  const endpoint=address
    ? `${address.includes(':')?'['+address+']':address}${target.sessionPort?':'+target.sessionPort:''}`
    : '';
  const name=picking?'松开绑定 · Esc 取消':target
    ?target.alias||[target.name,endpoint,session||target.title].filter((part,index,all)=>part&&all.indexOf(part)===index).join(' · ')
    :'按住拖到目标输入区';
  $('targetAnchor').classList.toggle('unbound',!target);
  $('targetLabel').textContent=name;
  $('targetButton').title=picking?name:target
    ?[name,target.sessionKey,target.detail,target.strategy].filter(Boolean).join(' · ')
    :'按住并拖到目标输入区释放绑定';
  $('targetButton').setAttribute('aria-label',`发送目标：${name}`);
}

try{
  const savedTheme=localStorage.getItem('courier-theme');
  if(['light','dark','system'].includes(savedTheme))settings.theme=savedTheme;
}catch{}

function applyTheme(){
  const theme=settings.theme==='system'?(systemTheme.matches?'dark':'light'):settings.theme;
  document.documentElement.dataset.theme=theme;
  const toggle=$('themeButton');
  const label=theme==='dark'?'切换浅色主题':'切换深色主题';
  toggle.innerHTML=icon(theme==='dark'?'sun':'moon');
  toggle.title=label;
  toggle.setAttribute('aria-label',label);
  document.querySelectorAll('button[data-theme]').forEach(button=>{
    const selected=button.dataset.theme===settings.theme;
    button.classList.toggle('active',selected);
    button.setAttribute('aria-pressed',String(selected));
  });
}

function setTheme(theme){
  settings.theme=theme;
  applyTheme();
  try{localStorage.setItem('courier-theme',theme);}catch{}
}

systemTheme.addEventListener('change',applyTheme);
$('themeButton').addEventListener('click',()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark'));
applyTheme();
function syncSelection(){const f=active();if(!f)return;f.start=$('editor').selectionStart;f.end=$('editor').selectionEnd;f.scrollTop=$('editorScroller').scrollTop;f.scrollLeft=$('editorScroller').scrollLeft;renderPosition();}
function renderPosition(){
  renderEditorPick();
  const f=active();
  if(!f){
    $('positionText').textContent='行 1，列 1';
    $('selectionText').hidden=true;
    $('currentLine').hidden=true;
    return;
  }
  const line=linesOf(f.text).findLast(l=>l.start<=f.start);
  $('positionText').textContent=`行 ${line.index+1}，列 ${f.start-line.start+1}`;
  $('selectionText').hidden=f.start===f.end;
  $('selectionText').textContent=`已选 ${f.end-f.start} 字`;
  const {paddingTop,lineHeight}=getComputedStyle($('editor'));
  $('currentLine').style.top=`${parseFloat(paddingTop)+line.index*parseFloat(lineHeight)}px`;
  $('currentLine').hidden=f.start!==f.end&&$('findBar').hidden;
  $('lineNumbers').querySelector('.active')?.classList.remove('active');
  $('lineNumbers').children[line.index]?.classList.add('active');
  const buttons=[...$('sceneList').children];
  const current=buttons.findLast(button=>Number(button.dataset.start)<=f.start);
  for(const button of buttons){
    button.classList.toggle('active',button===current);
    if(button===current)button.setAttribute('aria-current','location');
    else button.removeAttribute('aria-current');
  }
}
function scheduleSourceCommands(){
  if(!active())return [];
  const {value,selectionStart,selectionEnd}=$('editor');
  const {prefixes}=settings;
  if(selectionStart===selectionEnd){
    const line=linesOf(value).findLast(l=>l.start<=selectionStart);
    return line&&validCommand(line.raw,prefixes)?[line.raw]:[];
  }
  return sendPlan(value,selectionStart,selectionEnd,prefixes).commands
    .map(command=>command.text).filter(text=>validCommand(text,prefixes));
}
function renderEditorPick(){
  if(!editorPick)return;
  const count=scheduleSourceCommands().length;
  const info=$('editorPickCount'),text=` · 当前已选中 ${count} 条`;
  if(info.textContent!==text)info.textContent=text;
  $('epAppendBtn').disabled=$('epReplaceBtn').disabled=count===0;
}
function beginEditorPick(name,finish){
  editorPick=finish;
  const task=$('editorPickTask');
  task.textContent=task.title=`正在为「${name}」选命令`;
  $('editorPickBanner').hidden=false;
  renderEditorPick();
  $('editor').focus({preventScroll:true});
}
function finishEditorPick(action){
  if(!editorPick)return;
  const commands=action==='return'?[]:scheduleSourceCommands();
  if(action!=='return'&&!commands.length)return;
  const finish=editorPick;
  editorPick=null;
  $('editorPickBanner').hidden=true;
  if(!commandVisible())$('commandTab').click();
  finish(action,commands);
}
$('epAppendBtn').addEventListener('click',()=>finishEditorPick('append'));
$('epReplaceBtn').addEventListener('click',()=>finishEditorPick('replace'));
$('epCancelBtn').addEventListener('click',()=>finishEditorPick('return'));
$('editor').addEventListener('selectionchange',renderEditorPick);
function renderSyntax(){
 const f=active(),matches=$('findBar').hidden?[]:findMatches,lines=f?linesOf(f.text):[];
 if($('lineNumbers').childElementCount!==lines.length){
  $('lineNumbers').innerHTML=lines.map(l=>`<span>${l.index+1}</span>`).join('');
 }
 let first=0;
 $('syntaxText').innerHTML=lines.map(l=>{
  const trimmed=l.raw.trim(),cls=sceneName(l.raw)!==null?'section-line':settings.prefixes.some(p=>p&&trimmed.startsWith(p))?'comment-line':'';
  while(first<matches.length&&matches[first].end<=l.start)first++;
  let cursor=l.start,html='';
  for(let i=first;i<matches.length&&matches[i].start<l.end;i++){
   const start=Math.max(l.start,matches[i].start),end=Math.min(l.end,matches[i].end);if(end<=start)continue;
   html+=escaped(f.text.slice(cursor,start))+`<mark class="find-match${i===findIndex?' find-current':''}" data-find-index="${i}">${escaped(f.text.slice(start,end))}</mark>`;cursor=end;
  }
  return `<span class="${cls}">${html+escaped(f.text.slice(cursor,l.end))}</span>`;
 }).join('\n')+(f?'\n':'');
}

function renderScenePane(){
  $('scenePane').hidden=!scenesOpen||!active();
  $('sceneToggle').disabled=!active();
  $('sceneToggle').setAttribute('aria-expanded',String(scenesOpen));
  $('sceneToggle').title=scenesOpen?'收起场景目录':'展开场景目录';
}

function renderScenes(){
  const f=active(),scenes=f?scenesOf(f.text):[],lines=f?linesOf(f.text):[];
  $('sceneCount').textContent=scenes.length;
  $('sceneList').innerHTML=scenes.map((scene,i)=>{
    const count=lines.slice(scene.index+1,scenes[i+1]?.index).filter(line=>validCommand(line.raw,settings.prefixes)).length;
    return `<button class="scene-button" type="button" data-start="${scene.start}" ${run?'disabled':''} title="${escaped(scene.name)}"><span class="scene-name">${escaped(scene.name)}</span><span class="scene-count">${count}</span></button>`;
  }).join('');
  $('sceneEmpty').hidden=scenes.length>0;
  renderScenePane();
  renderPosition();
}

function renderMenu(){
  const query=$('docSearch').value.trim().toLowerCase();
  const rows=files.map(f=>{
    const directory=f.path?.replace(/[^\\/]+$/u,'').replace(/([^\\/:])[\\/]$/u,'$1')||'';
    if(!`${f.name} ${directory}`.toLowerCase().includes(query))return '';
    const commandCount=linesOf(f.text).filter(line=>validCommand(line.raw,settings.prefixes)).length;
    const selected=f.id===activeId;
    return `<div class="doc-row${selected?' active':''}">
      <button type="button" class="doc-row-main" data-file="${escaped(f.id)}" ${selected?'aria-current="true"':''}>
        <span class="doc-row-ico">${icon('document')}</span>
        <span class="doc-row-info">
          <span class="doc-row-title"><span title="${escaped(f.name)}">${escaped(f.name)}</span>${changed(f)?'<span class="doc-dirty-tag">未保存</span>':''}</span>
          <span class="doc-row-meta">
            ${directory?`<span class="doc-row-dir" title="${escaped(directory)}">${escaped(directory)}</span><span>·</span>`:''}
            <span>${commandCount} 条命令 · ${escaped(f.encoding)} · ${escaped(f.newline)}</span>
          </span>
        </span>
      </button>
      <button type="button" class="doc-row-close" data-remove="${escaped(f.id)}" aria-label="关闭 ${escaped(f.name)}" title="关闭文件">${icon('close')}</button>
    </div>`;
  }).join('');
  $('docList').innerHTML=rows||`<p class="doc-pop-empty">${files.length?'没有匹配的文件':'未打开 TXT 文件'}</p>`;
}

function renderFileLabel(){
  const f=active();
  $('fileName').textContent=f?.name||'未打开文件';
  $('fileName').title=f?.name||'';
  $('dirtyDot').hidden=!changed(f);
  $('openFileCount').textContent=files.length;
  $('openFileCount').hidden=files.length<=1;
  $('saveButton').classList.toggle('is-dirty',Boolean(changed(f)));
  if(!$('fileMenu').hidden)renderMenu();
}

function loadBuffer(){
  const f=active();
  $('editor').value=f?.text||'';
  $('emptyState').hidden=Boolean(f);
  $('encodingText').textContent=f?.encoding||'UTF-8';
  $('newlineText').textContent=f?.newline||'LF';
  if(!f)closeFind(false);
  findMatches=[];
  findIndex=-1;
  renderSyntax();
  renderScenes();
  renderFileLabel();
  $('editor').setSelectionRange(f?.start||0,f?.end||0);
  $('editorScroller').scrollTop=f?.scrollTop||0;
  $('editorScroller').scrollLeft=f?.scrollLeft||0;
  renderControls();
  if(!$('findBar').hidden)refreshFind();
}

const sendTitles={
  sendButton:'发送当前行或所选内容 (Ctrl+Enter)',
  repeatButton:'按设置的轮数或循环重复发送',
};
function sendUnavailable(){
  if(picking)return '请先完成目标绑定';
  if(!target&&!active())return '请先绑定目标并打开 TXT 文件';
  if(!target)return '请先绑定发送目标';
  if(!active())return '请先打开 TXT 文件';
  return '';
}
function renderControls(){
  const locked=Boolean(run),hasFile=Boolean(active());
  $('targetAnchor').classList.toggle('locked',locked);
  $('targetButton').disabled=locked;
  $('targetEdit').disabled=locked||picking;
  $('fileButton').disabled=locked;
  $('settingsButton').disabled=$('railSettingsButton').disabled=locked;
  $('findToggle').disabled=locked||!hasFile;
  $('saveButton').disabled=locked||!hasFile;
  $('editor').readOnly=locked||!hasFile;
  $('idleActions').hidden=locked;
  $('runControls').hidden=!locked;
  $('sendProgress').hidden=!locked;
  $('sendProgress').classList.toggle('is-paused',Boolean(run?.paused));
  const reason=sendUnavailable();
  $('sendUnavailable').textContent=reason;
  for(const [id,title] of Object.entries(sendTitles)){
    const button=$(id);
    button.setAttribute('aria-disabled',String(Boolean(reason)));
    if(reason)button.setAttribute('aria-describedby','sendUnavailable');
    else button.removeAttribute('aria-describedby');
    button.title=reason||title;
  }
  $('repeatLabel').textContent=settings.repeat==='loop'?'循环':'重复';
  $('pauseLabel').textContent=run?.paused?'继续':'暂停';
  $('pauseButton').disabled=locked&&!run.id;
  $('stopButton').disabled=locked&&!run.id;
  $('statusIndicator').classList.toggle('running',Boolean(run?.id)&&!run.paused);
  for(const button of $('sceneList').children)button.disabled=locked;
}
function placeCursor(position,selectEnd=position,focus=true,reveal=true){const f=active();if(!f)return;f.start=position;f.end=selectEnd;$('editor').setSelectionRange(position,selectEnd);if(focus)$('editor').focus({preventScroll:true});renderPosition();if(reveal)revealCursor(position);}
function revealCursor(position){const f=active();if(!f)return;const line=linesOf(f.text).findLast(l=>l.start<=position);const height=parseFloat(getComputedStyle($('editor')).lineHeight),pad=parseFloat(getComputedStyle($('editor')).paddingTop);const y=pad+(line?.index||0)*height;const scroller=$('editorScroller');if(y<scroller.scrollTop+20||y+height>scroller.scrollTop+scroller.clientHeight-30)scroller.scrollTo({top:Math.max(0,y-scroller.clientHeight/3),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}
$('editor').addEventListener('input',()=>{const f=active();if(!f||run)return;f.text=$('editor').value;f.exhausted=false;syncSelection();renderSyntax();renderScenes();renderFileLabel();if(!$('findBar').hidden)refreshFind(false);});
$('editor').addEventListener('select',syncSelection);$('editor').addEventListener('click',syncSelection);$('editor').addEventListener('keyup',syncSelection);$('editor').addEventListener('pointerdown',()=>{if(active()&&!run)active().exhausted=false;});$('editor').addEventListener('keydown',e=>{if(active()&&!run&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))active().exhausted=false;});$('editor').addEventListener('compositionstart',()=>composing=true);$('editor').addEventListener('compositionend',()=>composing=false);$('editorScroller').addEventListener('scroll',()=>{const f=active();if(f){f.scrollTop=$('editorScroller').scrollTop;f.scrollLeft=$('editorScroller').scrollLeft;}});
$('sceneToggle').addEventListener('click',()=>{
  scenesOpen=!scenesOpen;
  renderScenePane();
});
narrowScenes.addEventListener('change',event=>{
  scenesOpen=!event.matches;
  renderScenePane();
});
$('sceneList').addEventListener('click',event=>{
  const button=event.target.closest('[data-start]');
  if(!button||run)return;
  active().exhausted=false;
  placeCursor(Number(button.dataset.start));
  status(target?'就绪':'待选择目标');
});

function hideMenu({focus=false}={}){
  if($('fileMenu').hidden)return;
  $('fileMenu').hidden=true;
  $('fileButton').setAttribute('aria-expanded','false');
  if(focus)$('fileButton').focus();
}
$('fileButton').addEventListener('click',()=>{
  if(!$('fileMenu').hidden){hideMenu({focus:true});return;}
  $('docSearch').value='';
  renderMenu();
  $('fileMenu').hidden=false;
  $('fileButton').setAttribute('aria-expanded','true');
  $('docSearch').focus();
});
document.addEventListener('pointerdown',event=>{
  if(!event.target.closest('.doc-wrap'))hideMenu();
});
$('docSearch').addEventListener('input',renderMenu);
$('docSearch').addEventListener('keydown',event=>{
  if(event.key==='Enter'&&!event.isComposing){
    event.preventDefault();
    $('docList').querySelector('[data-file]')?.click();
  }
});
$('docList').addEventListener('click',event=>{
  const remove=event.target.closest('[data-remove]'),switcher=event.target.closest('[data-file]');
  if(run)return;
  if(remove){
    requestClose(remove.dataset.remove);
  }else if(switcher){
    syncSelection();
    if(activeId!==switcher.dataset.file){
      activeId=switcher.dataset.file;
      loadBuffer();
    }
    hideMenu({focus:true});
    status(target?'就绪':'待选择目标');
  }
});
$('openFilesButton').addEventListener('click',()=>{
  hideMenu({focus:true});
  void openFiles();
});
$('emptyOpenFiles').addEventListener('click',openFiles);
$('saveButton').addEventListener('click',()=>saveFile());

async function openFiles(){
  if(run)return;
  hideMenu();
  syncSelection();
  try{
    const opened=await desktop.openFiles();
    if(!opened.length)return;
    const previousId=activeId;
    for(const file of opened){
      if(!files.some(f=>f.id===file.id))files.push(buffer(file.name,file.text,file));
      activeId=file.id;
    }
    if(activeId!==previousId)loadBuffer();
    else renderFileLabel();
    status(target?'就绪':'待选择目标');
  }catch(error){toast(error.message);}
}
async function saveFile(f=active(),{closing=false}={}){
  if(!f||run&&!closing)return false;
  const snapshot=f.text;
  try{
    const result=await desktop.saveFile(f.id,snapshot);
    if(result.cancelled)return false;
    f.saved=snapshot;
    renderFileLabel();
    status('已保存到原文件');
    return true;
  }catch(error){
    toast(`保存失败，修改已保留：${error.message}`);
    return false;
  }
}

async function removeFile(id){
  try{
    const menuOpen=!$('fileMenu').hidden;
    await desktop.closeFile(id);
    const index=files.findIndex(f=>f.id===id);
    if(index<0)return false;
    files.splice(index,1);
    if(activeId===id){
      activeId=files[Math.min(index,files.length-1)]?.id??null;
      loadBuffer();
    }else renderFileLabel();
    if(menuOpen&&!$('fileMenu').hidden)$('docSearch').focus();
    status(!files.length?'未打开文件':target?'就绪':'待选择目标');
    return true;
  }catch(error){toast(error.message);return false;}
}
function requestClose(id){
  const f=files.find(f=>f.id===id);
  if(!f)return;
  if(changed(f)){
    closingId=id;
    $('closeDescription').textContent=`「${f.name}」有未保存的修改。`;
    hideMenu({focus:true});
    showDialog('closeDialog');
  }else void removeFile(id);
}
const closeDialog=$('closeDialog');
async function confirmFileClose(save){
  const buttons=closeDialog.querySelectorAll('button');
  for(const button of buttons)button.disabled=true;
  try{
    const id=closingId,file=files.find(f=>f.id===id);
    if(file&&(!save||await saveFile(file))&&await removeFile(id))closeDialog.close();
  }finally{
    for(const button of buttons)button.disabled=false;
  }
}
closeDialog.addEventListener('cancel',event=>{
  if($('cancelClose').disabled)event.preventDefault();
});
closeDialog.addEventListener('close',()=>{if(!closeDialog.open)closingId=null;});
$('cancelClose').addEventListener('click',()=>closeDialog.close());
$('discardClose').addEventListener('click',()=>confirmFileClose(false));
$('saveClose').addEventListener('click',()=>confirmFileClose(true));
function showDialog(id){hideMenu();$(id).showModal();}
document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>$(b.dataset.close).close()));
const utilityHelpTitles={timestamp:'时间换算使用说明',radix:'进制与 ASCII 转换说明',checksum:'校验与编码使用说明'};
$('helpButton').addEventListener('click',()=>{
  const tool=document.body.dataset.tool;
  if(!Object.hasOwn(utilityHelpTitles,tool)){
    showDialog(tool==='collector'?'logHelpDialog':'helpDialog');
    return;
  }
  $('utilityHelpTitle').textContent=utilityHelpTitles[tool];
  $('utilityHelpBody').replaceChildren($(tool+'Help').content.cloneNode(true));
  showDialog('utilityHelpDialog');
});
$('pinButton').addEventListener('click',async()=>{try{const pinned=await desktop.togglePin();toast(pinned?'窗口已置顶':'已取消置顶');}catch(error){toast(error.message);}});
function showTarget(){
  $('targetNoteRow').hidden=!target;
  $('targetAlias').value=target?.alias||'';
  showDialog('targetDialog');
}
function setPicking(value){
  picking=value;
  $('targetAnchor').classList.toggle('picking',value);
  renderTarget();
  renderControls();
}

async function beginTargetPick(){
  let rebound=false;
  setPicking(true);
  status('拖到目标输入区后释放 · Esc 取消');
  try{
    const picked=await desktop.pickTarget();
    if(!picked.cancelled){
      target=picked;
      rebound=true;
    }
  }catch(error){
    toast(error.message);
    if(error.message.includes('辅助功能'))showTarget();
  }finally{
    setPicking(false);
    if(rebound)toast(`已绑定 ${$('targetLabel').textContent}`);
    status(target?'就绪':'待选择目标');
  }
}
const targetDrag=bindTargetDrag($('targetButton'),{
  canStart:()=>!run&&!picking&&!$('targetDialog').open,
  onDrag:()=>void beginTargetPick(),
  onCancel:()=>void cancelPicking(),
  onClick:showTarget,
});
$('targetEdit').addEventListener('click',showTarget);
$('targetAlias').addEventListener('input',()=>{
  if(target&&!run){
    target.alias=$('targetAlias').value.trim().slice(0,80);
    renderTarget();
  }
});
async function cancelPicking(){
  try{await desktop.cancelPick();}
  catch(error){toast(error.message);}
}
$('accessibilityButton').addEventListener('click',async()=>{try{await desktop.openAccessibility();}catch(error){toast(error.message);}});
function showSettings(){
  if(run)return;
  $('enterToggle').checked=settings.enter;
  $('characterIntervalInput').value=settings.characterInterval;
  $('intervalInput').value=settings.interval;
  $('repeatSelect').value=settings.repeat;
  $('roundsInput').value=settings.rounds;
  $('roundsRow').hidden=settings.repeat!=='count';
  $('prefixInput').value=settings.prefixes.join(', ');
  showDialog('settingsDialog');
}
$('settingsButton').addEventListener('click',()=>{if(!run)showSettings();});
$('repeatSelect').addEventListener('change',()=>$('roundsRow').hidden=$('repeatSelect').value!=='count');
document.querySelectorAll('button[data-theme]').forEach(button=>
  button.addEventListener('click',()=>setTheme(button.dataset.theme)));
$('settingsForm').addEventListener('submit',e=>{e.preventDefault();settings.enter=$('enterToggle').checked;settings.characterInterval=Math.max(0,Math.min(1000,Number($('characterIntervalInput').value)));settings.interval=Math.max(50,Math.min(600000,Number($('intervalInput').value)));settings.repeat=$('repeatSelect').value;settings.rounds=Math.max(1,Math.min(100000,Number($('roundsInput').value)));settings.prefixes=$('prefixInput').value.split(',').map(s=>s.trim()).filter(Boolean);try{localStorage.setItem('courier-settings',JSON.stringify(settings));}catch{}renderSyntax();renderScenes();renderControls();$('settingsDialog').close();toast('发送设置已更新');});
async function startSending(repeating=false){if(run||picking||document.querySelector('dialog[open]')||composing)return;const reason=sendUnavailable();if(reason){toast(reason);return;}const f=active();syncSelection();const plan=sendPlan(f.text,f.start,f.end,settings.prefixes,repeating?false:f.exhausted);if(!plan.commands.length){toast(plan.atEnd?'已到文件末尾；移动光标后可重新发送':'选区中没有有效命令');status(plan.atEnd?'已到文件末尾':'没有有效命令');return;}const repeat=repeating?settings.repeat:'once';
 if(repeating)f.exhausted=false;
 const current={id:null,repeating,fileId:f.id,plan,paused:false,total:0,start:f.start,end:f.end};run=current;hideMenu();closeFind(false);status('正在准备发送');renderControls();
 try{const result=await desktop.start({commands:plan.commands.map(c=>c.text),targetId:target.id,interval:Math.round(settings.interval),characterInterval:Math.round(settings.characterInterval),rounds:repeat==='loop'?'loop':repeat==='count'?Math.round(settings.rounds):1,enter:settings.enter});if(run===current){current.id=result.id;renderControls();}}catch(error){if(run===current){run=null;renderControls();status('发送未开始');}toast(error.message);}
}
desktop.onQueue(event=>{const r=run;if(!r||(r.id&&r.id!==event.id))return;r.id=event.id;r.total=event.total;r.paused=event.paused;
 if(event.type==='started')deliveryStatus=null;
 if(['completed','stopped','failed'].includes(event.type)){run=null;const f=files.find(f=>f.id===r.fileId);
  if(f&&event.type==='completed'&&!r.repeating&&!r.plan.selected){if(r.plan.next!==null){f.exhausted=false;placeCursor(r.plan.next);}else{f.exhausted=true;placeCursor(r.plan.commands[0].start);}}else if(f)placeCursor(r.start,r.end);
  renderControls();showDeliveryResult(event,f?.exhausted);return;
 }
 status(`${event.paused?'已暂停':'正在投递'} · ${event.index+1}/${event.commandCount} 条 · 第 ${event.round}${event.rounds?'/'+event.rounds:''} 轮`);renderControls();
});
async function stopSending(){try{await desktop.stop();}catch(error){toast(error.message);}}
$('sendButton').addEventListener('pointerdown',e=>e.preventDefault());$('sendButton').addEventListener('click',()=>startSending());$('repeatButton').addEventListener('pointerdown',e=>e.preventDefault());$('repeatButton').addEventListener('click',()=>startSending(true));
$('pauseButton').addEventListener('click',async()=>{if(!run)return;try{if(run.paused)await desktop.resume();else await desktop.pause();}catch(error){toast(error.message);}});$('stopButton').addEventListener('click',stopSending);
function openFind(){
  if(!active()||run)return;
  hideMenu();
  const wasHidden=$('findBar').hidden;
  $('findBar').hidden=false;
  $('findToggle').setAttribute('aria-expanded','true');
  $('findInput').focus();
  $('findInput').select();
  if(wasHidden)refreshFind();
}
function closeFind(focus=true){
  if($('findBar').hidden)return;
  $('findBar').hidden=true;
  $('findToggle').setAttribute('aria-expanded','false');
  renderSyntax();
  renderPosition();
  if(focus&&active())$('editor').focus({preventScroll:true});
}
$('findToggle').addEventListener('click',()=>{
  if($('findBar').hidden)openFind();
  else closeFind(false);
});
function refreshFind(select=true){
  const f=active();
  findMatches=f?literalMatches(f.text,$('findInput').value):[];
  findIndex=f?findMatches.findIndex(match=>match.start>=f.start):-1;
  if(findIndex<0&&findMatches.length)findIndex=0;
  updateFind(select);
}
function updateFind(select=true){
 const count=findMatches.length,noMatch=!!$('findInput').value&&!count;
 $('findCount').textContent=noMatch?'无匹配':`${findIndex+1} / ${count}`;$('findInput').setAttribute('aria-invalid',String(noMatch));
 $('findPrevious').disabled=!count;$('findNext').disabled=!count;renderSyntax();
 if(select&&findIndex>=0){const match=findMatches[findIndex];active().exhausted=false;placeCursor(match.start,match.end,false,false);revealFind();}
}
function revealFind(){
 const mark=$('syntaxText').querySelector('.find-current');if(!mark)return;
 const scroller=$('editorScroller'),viewport=scroller.getBoundingClientRect(),rect=mark.getBoundingClientRect();
 const x=rect.left-viewport.left+scroller.scrollLeft,y=rect.top-viewport.top+scroller.scrollTop;
 const top=Math.max(0,y-(scroller.clientHeight-rect.height)/2);
 const gutter=$('lineNumbers').offsetWidth,contentWidth=scroller.clientWidth-gutter;
 let left=scroller.scrollLeft;
 if(rect.left<viewport.left+gutter||rect.right>viewport.left+scroller.clientWidth){
   left=Math.max(0,x-gutter-(contentWidth-Math.min(rect.width,contentWidth))/2);
 }
 // The outer scroller owns both axes. Native textarea scrolling would offset
 // its selection/caret from the painted syntax and search marks underneath.
 $('editor').scrollTop=0;$('editor').scrollLeft=0;scroller.scrollTo({top,left,behavior:'instant'});
}
function navigateFind(direction=1){if(!findMatches.length)return;$('findInput').focus({preventScroll:true});findIndex=(findIndex+direction+findMatches.length)%findMatches.length;updateFind();}
$('findInput').addEventListener('input',()=>refreshFind());$('findInput').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();navigateFind(e.shiftKey?-1:1);}});$('findPrevious').addEventListener('click',()=>navigateFind(-1));$('findNext').addEventListener('click',()=>navigateFind());$('findClose').addEventListener('click',()=>closeFind());
const commandVisible=()=>document.body.dataset.tool==='command';
document.addEventListener('keydown',e=>{
  if(e.isComposing||composing||document.querySelector('dialog[open], :popover-open'))return;
  const mod=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();
  if(mod&&key==='w'){e.preventDefault();desktop.closeWindow().catch(error=>toast(error.message));return;}
  if(e.key==='Escape'&&editorPick){e.preventDefault();finishEditorPick('return');return;}
  if(!commandVisible())return;
  if(e.key==='Escape'){
    e.preventDefault();
    if(targetDrag.cancel())return;
    if(picking){cancelPicking();return;}
    if(!$('fileMenu').hidden){hideMenu({focus:true});return;}
    if(!$('findBar').hidden){closeFind();return;}
    if(run)stopSending();
    return;
  }
  if(mod&&key==='o'){e.preventDefault();openFiles();}
  else if(mod&&key==='s'){e.preventDefault();saveFile();}
  else if(mod&&e.key==='Enter'){e.preventDefault();startSending();}
  else if(mod&&key==='f'){e.preventDefault();openFind();}
});
desktop.onOpen(()=>{if(commandVisible()&&!document.querySelector('dialog[open], :popover-open'))openFiles();});
desktop.onSave(()=>{if(commandVisible()&&!document.querySelector('dialog[open], :popover-open'))saveFile();});
const quitDialog=$('quitDialog');
let upgradingOnClose=false;
let respondingToClose=false;

async function finishClose(save=false){
  if(respondingToClose)return;
  respondingToClose=true;
  try{
    if(save){
      if(upgradingOnClose&&!await desktop.closePrepare()){quitDialog.close();return;}
      for(const file of files.filter(changed)){
        if(!await saveFile(file,{closing:upgradingOnClose}))return;
      }
    }
    await desktop.closeResponse(true,activeId);
    if(upgradingOnClose&&quitDialog.open)quitDialog.close();
  }catch(error){toast(error.message);}
  finally{respondingToClose=false;}
}

desktop.onClose(event=>{
  upgradingOnClose=event?.reason==='update';
  document.querySelectorAll('dialog[open]').forEach(dialog=>{
    if(!upgradingOnClose||dialog.id!=='updateDialog')dialog.close();
  });
  hideMenu();
  const unsaved=files.filter(changed).length;
  const work=event?.work||[];
  $('quitTitle').textContent=upgradingOnClose
    ?(unsaved?'保存修改后升级并重启？':'重启并安装更新？')
    :'保存修改后退出？';
  $('cancelQuit').textContent=upgradingOnClose?'暂不升级':'取消退出';
  $('discardQuit').textContent=upgradingOnClose?(unsaved?'不保存并升级':'重启安装'):'不保存退出';
  $('saveQuit').textContent=upgradingOnClose?'保存并升级':'保存并退出';
  $('saveQuit').hidden=!unsaved;
  $('discardQuit').className=upgradingOnClose&&!unsaved?'primary-button':'secondary-button';
  if(unsaved||work.length){
    const description=unsaved?`${unsaved} 个文件有未保存的修改。`:'';
    $('quitDescription').textContent=description+(upgradingOnClose
      ?(work.length?`继续将${work.join('、')}。`:'')
      :'发送任务已停止。');
    showDialog('quitDialog');
  }else void finishClose();
});

async function cancelCloseRequest(){
  if(respondingToClose)return;
  respondingToClose=true;
  try{
    await desktop.closeResponse(false);
    quitDialog.close();
  }catch(error){toast(error.message);}
  finally{respondingToClose=false;}
}
$('cancelQuit').addEventListener('click',cancelCloseRequest);
quitDialog.addEventListener('cancel',event=>{event.preventDefault();void cancelCloseRequest();});
$('discardQuit').addEventListener('click',()=>void finishClose());
$('saveQuit').addEventListener('click',()=>void finishClose(true));
function renderWindowState(state){
  const expanded=state.maximized||state.fullscreen;
  const maximize=$('maximizeWindow');
  maximize.innerHTML=icon(expanded?'restore':'maximize');
  maximize.title=expanded?'还原':'最大化';
  maximize.setAttribute('aria-label',expanded?'还原窗口':'最大化窗口');
  const pin=$('pinButton');
  pin.setAttribute('aria-pressed',String(state.pinned));
  pin.title=state.pinned?'取消窗口置顶':'窗口置顶';
  pin.setAttribute('aria-label',pin.title);
}
$('minimizeWindow').addEventListener('click',()=>desktop.minimize().catch(error=>toast(error.message)));
$('maximizeWindow').addEventListener('click',()=>desktop.toggleMaximize().catch(error=>toast(error.message)));
$('closeWindow').addEventListener('click',()=>desktop.closeWindow().catch(error=>toast(error.message)));
desktop.onWindowState(renderWindowState);
const receiveUpdate=initUpdates({desktop,showDialog,toast});
const config=await desktop.config();
renderWindowState(config.window);
document.body.dataset.platform=config.platform;
$('accessibilityButton').hidden=config.platform!=='darwin';
receiveUpdate(config.update);
files=(config.session?.files||[]).map(file=>buffer(file.name,file.text,file));activeId=config.session?.activeId||files[0]?.id||null;
if(config.platform==='darwin')document.querySelectorAll('kbd').forEach(el=>el.innerHTML=el.innerHTML.replaceAll('Ctrl','⌘'));
loadBuffer();
initSchedules({
 desktop,initial:config.schedules||[],initialGroups:config.scheduleGroups||[],icon,
 getSourceCommands:scheduleSourceCommands,
 getFiles:()=>files.map(({id,name,text,path})=>({id,name,text,path,active:id===activeId})),
 beginEditorPick,getSettings:()=>settings,canPick:()=>!run&&!picking,toast,
});
if(config.session?.failed)toast(`${config.session.failed} 个文件未能重新打开，请检查文件是否已移动或删除`);
initSuite({
 desktop,icon,toast,showSettings,platform:config.platform,toolActivity:config.toolActivity,showLogHelp:()=>showDialog('logHelpDialog'),
 hideCommand:()=>{
   syncSelection();
   hideMenu();
   if(!targetDrag.cancel()&&picking)void cancelPicking();
 },
 showCommand:()=>{
   const file=active();
   if(!file)return;
   $('editorScroller').scrollTo({top:file.scrollTop,left:file.scrollLeft,behavior:'instant'});
   renderPosition();
 },
});


