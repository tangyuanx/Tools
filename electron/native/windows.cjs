'use strict';
const {AutomationWorker}=require('./windows-uia.cjs');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay,setImmediate:yieldNow}=require('node:timers/promises');
const {protocolError}=require('./terminal-pipe.cjs');
function createBackend({koffi=require('koffi'),worker=new AutomationWorker(),sleep=delay,sessionAddress=null,clock=()=>performance.now(),record=()=>{},terminalClient,passiveForeground=false}={}){
  const user=koffi.load('user32.dll'),kernel=koffi.load('kernel32.dll');
  const POINT=koffi.struct('CmdWinPoint',{x:'int32_t',y:'int32_t'});
  const RECT=koffi.struct('CmdWinRect',{left:'int32_t',top:'int32_t',right:'int32_t',bottom:'int32_t'});
  const GUI=koffi.struct('CmdWinGui',{cbSize:'uint32_t',flags:'uint32_t',active:'void *',focus:'void *',capture:'void *',menuOwner:'void *',moveSize:'void *',caret:'void *',caretRect:RECT});
  const ENUM=koffi.proto('int __stdcall CmdWinChildEnum(void *window, intptr_t param)');
  const api={
    cursor:user.func('int __stdcall GetCursorPos(_Out_ CmdWinPoint *point)'),fromPoint:user.func('void * __stdcall WindowFromPoint(CmdWinPoint point)'),ancestor:user.func('void * __stdcall GetAncestor(void *window, uint32_t flags)'),
    physicalCursor:user.func('int __stdcall GetPhysicalCursorPos(_Out_ CmdWinPoint *point)'),physicalWindow:user.func('void * __stdcall WindowFromPhysicalPoint(CmdWinPoint point)'),
    toClient:user.func('int __stdcall ScreenToClient(void *window, _Inout_ CmdWinPoint *point)'),toScreen:user.func('int __stdcall ClientToScreen(void *window, _Inout_ CmdWinPoint *point)'),clientRect:user.func('int __stdcall GetClientRect(void *window, _Out_ CmdWinRect *rect)'),iconic:user.func('int __stdcall IsIconic(void *window)'),metrics:user.func('int __stdcall GetSystemMetrics(int index)'),
    pid:user.func('uint32_t __stdcall GetWindowThreadProcessId(void *window, _Out_ uint32_t *pid)'),valid:user.func('int __stdcall IsWindow(void *window)'),enabled:user.func('int __stdcall IsWindowEnabled(void *window)'),visible:user.func('int __stdcall IsWindowVisible(void *window)'),
    className:user.func('int __stdcall GetClassNameW(void *window, _Out_ uint16_t *text, int length)'),title:user.func('int __stdcall GetWindowTextW(void *window, _Out_ uint16_t *text, int length)'),
    style:user.func('intptr_t __stdcall GetWindowLongPtrW(void *window, int index)'),
    parent:user.func('void * __stdcall GetParent(void *window)'),rect:user.func('int __stdcall GetWindowRect(void *window, _Out_ CmdWinRect *rect)'),
    childAt:user.func('void * __stdcall ChildWindowFromPointEx(void *window, CmdWinPoint point, uint32_t flags)'),children:user.func('int __stdcall EnumChildWindows(void *parent, CmdWinChildEnum *callback, intptr_t param)'),
    gui:user.func('int __stdcall GetGUIThreadInfo(uint32_t thread, _Inout_ CmdWinGui *info)'),foreground:user.func('void * __stdcall GetForegroundWindow()'),activate:user.func('int __stdcall SetForegroundWindow(void *window)'),focus:user.func('void * __stdcall SetFocus(void *window)'),
    attach:user.func('int __stdcall AttachThreadInput(uint32_t from, uint32_t to, int attach)'),child:user.func('int __stdcall IsChild(void *parent, void *child)'),show:user.func('int __stdcall ShowWindow(void *window, int command)'),
    key:user.func('int16_t __stdcall GetAsyncKeyState(int key)'),post:user.func('intptr_t __stdcall SendMessageTimeoutW(void *window, uint32_t msg, uintptr_t wp, intptr_t lp, uint32_t flags, uint32_t timeout, _Out_ uintptr_t *result)'),
    input:user.func('uint32_t __stdcall SendInput(uint32_t count, const void *inputs, int size)'),
    layout:user.func('void * __stdcall GetKeyboardLayout(uint32_t thread)'),mapKey:user.func('uint32_t __stdcall MapVirtualKeyExW(uint32_t code, uint32_t mode, void *layout)'),
    open:kernel.func('void * __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)'),times:kernel.func('int __stdcall GetProcessTimes(void *process, _Out_ uint64_t *created, _Out_ uint64_t *exit, _Out_ uint64_t *kernel, _Out_ uint64_t *user)'),
    path:kernel.func('int __stdcall QueryFullProcessImageNameW(void *process, uint32_t flags, _Out_ uint16_t *name, _Inout_ uint32_t *size)'),close:kernel.func('int __stdcall CloseHandle(void *handle)'),thread:kernel.func('uint32_t __stdcall GetCurrentThreadId()'),error:kernel.func('uint32_t __stdcall GetLastError()'),
  };
  const targets=new Map();let excluded=new Set([process.pid]);
  const pointer=p=>p==null?'0':String(koffi.address(p));
  function pointerHit(){
    const point={};
    if(!api.cursor(point))throw new Error('无法读取指针位置，请重新选择。');
    return {...point,handle:pointer(api.fromPoint(point))};
  }
  function pidOf(window){const out=[0],thread=api.pid(window,out);return {pid:out[0],thread};}
  function text(window,fn){const buf=Buffer.alloc(2048);const length=fn(window,buf,1024);return buf.subarray(0,Math.max(0,length)*2).toString('utf16le');}
  function identity(pid){const h=api.open(0x1000,0,pid);if(!h)throw new Error('无法读取目标进程，可能需要同等权限启动');try{const created=[0n],exit=[0n],kernelTime=[0n],userTime=[0n];if(!api.times(h,created,exit,kernelTime,userTime))throw new Error('目标进程已失效');const buffer=Buffer.alloc(65536),size=[32768];const hasPath=api.path(h,0,buffer,size);return {image:hasPath?buffer.subarray(0,size[0]*2).toString('utf16le'):null,created:String(created[0]),name:hasPath?buffer.subarray(0,size[0]*2).toString('utf16le').split('\\').pop().replace(/\.exe$/i,''):`进程 ${pid}`};}finally{api.close(h);}}
  function validate(id){
    const t=targets.get(id);if(!t)throw new Error('目标绑定已失效');
    if(t.pipe){
      if(!t.pipe.owner.isCurrent()||t.stale)throw protocolError('stale');
      if(t.review)throw protocolError('review');
      return t;
    }
    const current=pidOf(t.element),host=pidOf(t.window);
    if(!api.valid(t.element)||!api.valid(t.window)||!api.enabled(t.element)||current.pid!==t.pid||current.thread!==t.thread||identity(t.pid).created!==t.created||text(t.element,api.className)!==t.className||!same(api.ancestor(t.element,2),t.window)||host.pid!==t.host.pid||host.thread!==t.host.thread||identity(host.pid).created!==t.host.created||text(t.window,api.className)!==t.host.className)throw new Error('目标窗口已关闭或被替换，请重新绑定');
    // Hidden MobaXterm tabs keep their own MoTTY HWND and message handler.
    // Visibility is not session identity; never redirect to the visible tab.
    if(t.background&&!t.terminal&&(BigInt(api.style(t.element,-16))&0x800n)!==0n)throw new Error('目标输入区为只读');return t;
  }
  function gui(thread){const info={cbSize:koffi.sizeof(GUI)};if(!api.gui(thread,info))throw new Error('目标输入区不可访问');return info;}
  function same(a,b){return pointer(a)===pointer(b);}
  function nativeEdit(className){return /^(?:Edit|RichEdit\w*|WindowsForms\d+\.(?:EDIT|RichEdit\w*)\.app\..*)$/i.test(className);}
  // PuTTY's WM_CHAR handler explicitly supports macro input, including UTF-16
  // surrogate pairs. MobaXterm's CMoTTY surface forwards these independently
  // of its separate host focus control; SendInput/focus matching is unsuitable.
  function nativeTerminal(className,name){return /^CMoTTY$/i.test(className)&&/^MoTTY$/i.test(name)||/^PuTTY$/i.test(className)&&/^(?:putty|puttytel|MoTTY)$/i.test(name);}
  function displayName(name){return /^MobaXterm(?:_|$)/i.test(name)?'MobaXterm':name;}
  function within(parent,child){return !!child&&(same(parent,child)||api.child(parent,child)!==0);}
  function ancestors(element,host){const path=[],seen=new Set();for(let h=element;h&&!seen.has(pointer(h))&&path.length<64;h=api.parent(h)){path.push(h);seen.add(pointer(h));if(same(h,host))break;}return path;}
  function contains(rect,point){return rect&&rect.left<=point.x&&point.x<rect.right&&rect.top<=point.y&&point.y<rect.bottom;}
  function screenClient(element){const r={};if(!api.clientRect(element,r))return null;const a={x:r.left,y:r.top},b={x:r.right,y:r.bottom};if(!api.toScreen(element,a)||!api.toScreen(element,b))return null;return {left:a.x,top:a.y,right:b.x,bottom:b.y};}
  function visibleBounds(element,host){
    const r={};if(!api.visible(element)||!api.rect(element,r))return null;
    for(const parent of ancestors(api.parent(element),host)){const clip=screenClient(parent);if(!clip)return null;r.left=Math.max(r.left,clip.left);r.top=Math.max(r.top,clip.top);r.right=Math.min(r.right,clip.right);r.bottom=Math.min(r.bottom,clip.bottom);}
    return r.left<r.right&&r.top<r.bottom?r:null;
  }
  function mobaTerminal(element,window,point){
    const isTerminal=h=>{const cls=text(h,api.className);return /^(CMoTTY|PuTTY)$/i.test(cls)&&nativeTerminal(cls,identity(pidOf(h).pid).name);};
    const select=h=>{if(!isTerminal(h))throw new Error('未识别到此页面的 MobaXterm 终端，请重新选择会话页面');return h;};
    // A terminal's descendants (including its scroll/input controls) belong
    // to that exact terminal regardless of current host keyboard focus.
    for(const h of ancestors(element,window))if(isTerminal(h))return h;
    const cls=text(element,api.className);
    if(/^(Button|SysListView32|SysTreeView32|SysTabControl32|ToolbarWindow32)$/i.test(cls))return null;
    if(nativeEdit(cls)&&(BigInt(api.style(element,-16))&0x800n)===0n)return null;
    if(!contains(screenClient(window),point))return null;
    // WindowFromPoint skips some read-only/disabled display controls. Follow
    // the visible page under the same screen point, without moving focus.
    const path=[window],seen=new Set([pointer(window)]);
    for(let i=0;i<64;i++){const local={...point};if(!api.toClient(path.at(-1),local))break;const h=api.childAt(path.at(-1),local,1|4);if(!h||seen.has(pointer(h)))break;path.push(h);seen.add(pointer(h));}
    for(const h of path.toReversed())if(isTerminal(h))return h;
    const handles=[],callback=koffi.register(h=>{handles.push(h);return 1;},koffi.pointer(ENUM));
    try{api.children(window,callback,0);}finally{koffi.unregister(callback);}
    // Process lookups and errors stay outside the native callback.
    const terminals=handles.filter(h=>/^(CMoTTY|PuTTY)$/i.test(text(h,api.className))).map(h=>({h,rect:visibleBounds(h,window)})).filter(t=>t.rect);
    for(const page of path.slice(1).toReversed()){
      const candidates=terminals.filter(t=>within(page,t.h));if(!candidates.length)continue;
      const exact=candidates.filter(t=>contains(t.rect,point));if(exact.length===1)return select(exact[0].h);
      // Serial output and the input can be sibling controls in one page.
      // Limit expansion to the terminal's horizontal band, keeping shared
      // navigation/side panels from selecting a different session.
      if(candidates.length===1&&!exact.length){const t=candidates[0];if(contains(screenClient(page),point)&&t.rect.left<=point.x&&point.x<t.rect.right)return select(t.h);return null;}
      throw new Error('此区域包含多个会话，请拖到要绑定的具体会话页面内');
    }
    return null;
  }
  function clientPoint(t){const rect={};if(!api.clientRect(t.element,rect)||t.point.x<rect.left||t.point.y<rect.top||t.point.x>=rect.right||t.point.y>=rect.bottom)throw new Error('所选输入位置已不可用，请重新绑定');const point={...t.point};if(!api.toScreen(t.element,point))throw new Error('无法定位所选输入区');return point;}
  function checkNativeFocus(t){const focus=gui(t.focusThread).focus;if(!t.inputFocus||!api.valid(t.inputFocus)||!same(focus,t.inputFocus)||!within(t.window,focus))throw new Error('目标输入区的焦点已改变，已停止投递');}
  function clickAt(point){
    const desktop={x:api.metrics(76),y:api.metrics(77),width:api.metrics(78),height:api.metrics(79)};
    function absolute(value,origin,extent){
      const offset=value-origin;
      if(extent<1||extent>65536||offset<0||offset>=extent)throw new Error('无法定位桌面输入区域');
      // Pick the center of the pixel in SendInput's 16-bit coordinate space.
      return Math.floor((offset+0.5)*65536/extent);
    }
    const bytes=Buffer.alloc(160);
    function move(index,p){
      bytes.writeInt32LE(absolute(p.x,desktop.x,desktop.width),index*40+8);
      bytes.writeInt32LE(absolute(p.y,desktop.y,desktop.height),index*40+12);
      bytes.writeUInt32LE(0x8000|0x4000|1,index*40+20);
    }
    move(0,point);
    bytes.writeUInt32LE(2,40+20);
    bytes.writeUInt32LE(4,80+20);
    const previous={};if(!api.cursor(previous))throw new Error('无法读取指针位置');
    move(3,previous);
    // Win32 serializes a batch with respect to physical input. Including the
    // restore here leaves later pointer movement alone, even during focus settling.
    const sent=api.input(4,bytes,40);
    if(sent===4)return;
    if(sent>0){
      const cursor={},atClick=api.cursor(cursor)&&cursor.x===point.x&&cursor.y===point.y;
      // Best-effort cleanup of a short insertion. Never repeat the button down.
      if(sent===2||atClick){
        const start=sent===2?2:3,end=atClick?4:3;
        api.input(end-start,bytes.subarray(start*40,end*40),40);
      }
    }
    throw new Error('无法聚焦所选输入区，可能存在权限限制；未发送文字');
  }
  async function activate(t,epoch){
    if(api.iconic(t.window))api.show(t.window,9);
    api.activate(t.window);
    if(!same(api.foreground(),t.window)){
      const current=api.thread(),foregroundThread=pidOf(api.foreground()).thread;
      const attached=foregroundThread&&foregroundThread!==current&&api.attach(current,foregroundThread,1);
      try{api.activate(t.window);}finally{if(attached)api.attach(current,foregroundThread,0);}
    }
    await sleep(70);
    if(t.epoch!==epoch)throw new Error('发送已取消');
    if(!same(api.foreground(),t.window))throw new Error('无法激活目标窗口，未发送任何内容；请检查目标权限');
  }
  async function focusNative(t,epoch){
    if(t.epoch!==epoch)throw new Error('发送已取消');
    validate(t.id);
    const point=clientPoint(t);
    // Re-hit-test after activation: never click through a covering window.
    if(!same(api.fromPoint(point),t.element))throw new Error('所选输入区已被遮挡或改变，请重新绑定');
    if(modifiers()||(api.key(1)&0x8000)!==0)throw new Error('请先松开鼠标和修饰键，再重新发送');
    if(!same(api.foreground(),t.window))throw new Error('目标输入区已改变，未发送任何内容');
    // A classic console has one input surface. A shared terminal HWND cannot
    // establish which pane is focused, so it still needs the bound point.
    // Win32 can report the console client as the window owner. Query the
    // foreground input queue for a classic console's actual keyboard focus.
    if(!t.consoleWindow||!same(gui(0).focus,t.element)){
      clickAt(point);
      await sleep(70);
    }
    if(t.epoch!==epoch)throw new Error('发送已取消');
    const info=gui(t.consoleWindow?0:t.thread),focus=info.focus;
    if(!api.valid(focus)||!(within(t.element,focus)||within(focus,t.element))||!within(t.window,focus)||!api.enabled(focus))throw new Error('所选区域未取得输入焦点，请选择实际文本框或终端输入区');
    const focusedClass=text(focus,api.className);
    if(nativeEdit(focusedClass)&&(BigInt(api.style(focus,-16))&0x800n)!==0n)throw new Error('目标输入区为只读');
    t.inputFocus=focus;t.focusThread=t.consoleWindow?0:pidOf(focus).thread;checkNativeFocus(t);
  }
  function drop(id){
    const t=targets.get(id);targets.delete(id);
    if(t?.automation)void worker.call('drop',{targetId:t.automation.targetId}).catch(()=>{});
    if(t?.pipe)void terminalClient.revoke(t.pipe).catch(()=>{});
  }
  async function pick({route,signal}={}){
    const point={};if(!api.physicalCursor(point))throw new Error('无法读取指针位置');let element=api.physicalWindow(point);if(!element)throw new Error('未找到目标窗口');
    const window=api.ancestor(element,2),hostId=pidOf(window),hit=pidOf(element);if(!window||!hit.pid||!hostId.pid||excluded.has(hit.pid)||excluded.has(hostId.pid))throw new Error('不能将工具自身绑定为目标');
    const hostInfo=identity(hostId.pid);
    if(/^MobaXterm(?:_|$)/i.test(hostInfo.name))element=mobaTerminal(element,window,point)||element;
    const {pid,thread}=pidOf(element);if(!pid||excluded.has(pid))throw new Error('不能将工具自身绑定为目标');
    const className=text(element,api.className),processInfo=hostId.pid===pid?hostInfo:identity(pid),id=randomUUID();
    const terminalWebView=/^terminal$/i.test(hostInfo.name)&&text(window,api.className)==='Tauri Window';
    if(terminalWebView&&className!=='Chrome_RenderWidgetHostHWND')throw new Error('请拖到 Terminal 的终端正文区域');
    if(terminalWebView&&terminalClient&&route!=='foreground'){
      const owner={pid:hostId.pid,isCurrent:()=>{
        try{const current=identity(hostId.pid);return !!hostInfo.image&&current.created===hostInfo.created&&current.image===hostInfo.image;}
        catch{return false;}
      }};
      const pipe=await terminalClient.bind(owner,{...point,window:pointer(window)},{signal});
      if(signal?.aborted||!owner.isCurrent()){
        void terminalClient.revoke(pipe).catch(()=>{});
        throw protocolError(signal?.aborted?'cancelled':'stale');
      }
      targets.set(id,{id,pipe,background:true,kind:'terminal-pipe',epoch:0});
      for(const [key,target] of targets)if(key!==id&&!target.refs)drop(key);
      return {id,name:'Terminal',title:pipe.label,sessionName:pipe.label,detail:'已授权的连接实例',strategy:'Terminal 后台投递'};
    }
    const terminal=nativeTerminal(className,processInfo.name),background=nativeEdit(className)||terminal;
    const consoleWindow=same(element,window)&&/^ConsoleWindowClass$/i.test(className);
    if(/^(Button|Static|ScrollBar|SysListView32|SysTreeView32|SysTabControl32|ToolbarWindow32)$/i.test(className))throw new Error('此区域不是文本输入区，请选择实际文本框或终端输入区');
    let automation=null;
    if(!background){
      try{const result=await worker.call('pick',{x:point.x,y:point.y,processId:pid,hostProcessId:hostId.pid,window:pointer(window),terminalWebView});if(result?.targetId)automation=result;}
      catch(error){if(terminalWebView||error.code==='UIA_REJECTED')throw error; /* UIA is optional for self-drawn controls. */}
      if(terminalWebView&&!automation?.sessionBound)throw new Error('无法确认 Terminal 的输入区和页签，请重新绑定');
    }
    if(!background&&/^(?:WindowsTerminal|Xshell\w*|SecureCRT|MobaXterm(?:_.*)?)$/i.test(hostInfo.name)&&!automation?.sessionBound)throw new Error('此终端未提供可区分的会话身份，请将会话拆为独立窗口后重新绑定');
    if(passiveForeground&&automation?.requiresNativeFocus&&!consoleWindow)throw new Error('已识别页签，但无法确认具体输入区。请拖到终端正文内重新绑定。');
    const local={...point};if(!api.toClient(element,local))throw new Error('无法定位所选输入区');
    // A page drop may be outside the terminal's own input rectangle. This
    // metadata is never used to click/focus a background terminal.
    if(terminal){const r={};if(!api.clientRect(element,r)||r.right<=r.left||r.bottom<=r.top)throw new Error('目标会话输入区已不可用');if(!contains(r,local)){local.x=Math.floor((r.left+r.right)/2);local.y=Math.floor((r.top+r.bottom)/2);}}
    const kind=terminal?(/^MobaXterm(?:_|$)/i.test(hostInfo.name)||/^CMoTTY$/i.test(className)?'moba':'putty')
      :background?'edit':consoleWindow?'classic-console':/^WindowsTerminal$/i.test(hostInfo.name)?'windows-terminal':automation?'uia':'foreground';
    const t={id,element,window,pid,thread,className,created:processInfo.created,host:{...hostId,created:hostInfo.created,className:text(window,api.className)},terminal,terminalWebView,consoleWindow,background,automation,kind,point:local,epoch:0,inputFocus:null};
    if(!background&&!automation)clientPoint(t);
    targets.set(id,t);
    try{validate(id);if(automation)await worker.call('commit',{targetId:automation.targetId});}catch(error){drop(id);throw error;}
    for(const [key,target] of targets)if(key!==id&&!target.refs)drop(key);
    const title=text(window,api.title),sessionName=automation?.sessionName||text(element,api.title)||title||'未命名输入区',sessionKey=`PID ${pid} · 输入区 ${pointer(element)}`;
    let endpoint=null;
    if(terminal&&/^MobaXterm(?:_|$)/i.test(hostInfo.name)){
      try{sessionAddress??=require('./windows-session-address.cjs').createSessionAddressResolver({koffi});endpoint=await sessionAddress({pid,created:processInfo.created,image:processInfo.image});}catch{ /* Optional display metadata. */ }
      validate(id);
    }
    return {id,name:displayName(hostInfo.name),title,sessionName,sessionKey,...(endpoint?{sessionAddress:endpoint.address,sessionPort:endpoint.port}:{}),detail:terminal?`${className} · ${processInfo.name}`:automation?.detail||className,strategy:terminal?'后台终端输入':background?'后台文本输入':automation?.sessionBound?'固定页签聚焦输入':automation?'具体控件聚焦输入':'所选区域聚焦输入',verified:false};
  }
  function keyPair(scan,flags,delivery){
    const bytes=Buffer.alloc(80);
    for(let i=0;i<2;i++){
      const offset=i*40;
      bytes.writeUInt32LE(1,offset);
      bytes.writeUInt16LE(scan,offset+10);
      bytes.writeUInt32LE(flags|(i===1?2:0),offset+12);
    }
    const enter=flags===8,previousBody=delivery?.body;
    if(delivery){
      if(enter){
        delivery.enterStatus='uncertain';delivery.enterExpected=2;
        if(delivery.lastCharacterAt!==undefined)delivery.lastCharToEnterMs=clock()-delivery.lastCharacterAt;
      }else{
        delivery.body='uncertain';delivery.bodyExpected=(delivery.bodyExpected||0)+2;
      }
      delivery.reason='input-incomplete';
    }
    const inserted=api.input(2,bytes,40);
    if(delivery){
      if(enter)delivery.enterInserted=inserted;
      else delivery.bodyInserted=(delivery.bodyInserted||0)+inserted;
      if(inserted===0){
        if(enter)delivery.enterStatus='rejected';else delivery.body=previousBody;
        delivery.reason='input-rejected';
      }
    }
    if(inserted!==2)throw new Error('投递未完成，可能存在权限限制；已停止且不会自动重试');
    if(delivery){
      if(enter)delivery.enterStatus='windows-input';else delivery.body='possible';
      delivery.reason='none';
    }
  }
  // Bit order is part of the diagnostic format: Ctrl, Alt, Shift, Win.
  function modifiers(){
    const down=key=>(api.key(key)&0x8000)!==0;
    return Number(down(17))|Number(down(18))<<1|Number(down(16))<<2|Number(down(91)||down(92))<<3;
  }
  function validateDelivery(id,delivery){
    try{return validate(id);}catch(error){if(delivery)delivery.reason='target';throw error;}
  }
  function recordCheck(delivery,kind,status,started){
    if(!delivery)return;
    const elapsed=clock()-started;
    delivery[kind+'Check']=status;
    delivery[kind+'Ms']=(delivery[kind+'Ms']||0)+elapsed;
    delivery[kind+'Checks']=(delivery[kind+'Checks']||0)+1;
    if(delivery.phase==='enter'){
      const prefix=kind==='uia'?'enterUia':'enterFocus';
      delivery[prefix+'Check']=status;delivery[prefix+'Ms']=elapsed;
    }
  }
  async function verifyAutomation(t,delivery){
    const started=clock();
    try{await worker.call('verify',{targetId:t.automation.targetId});}
    catch(error){if(delivery)delivery.reason='uia';recordCheck(delivery,'uia','failed',started);throw error;}
    recordCheck(delivery,'uia','passed',started);
  }
  function focusWait(message='等待切回已绑定的终端输入区'){
    return Object.assign(new Error(message),{code:'FOCUS_WAIT'});
  }
  async function checkPassiveFocus(t){
    if(!same(api.foreground(),t.window)||modifiers()||(api.key(1)&0x8000)!==0)throw focusWait();
    if(t.automation){
      try{await worker.call('verify',{targetId:t.automation.targetId});}
      catch(error){if(error.code==='UIA_WAIT')throw focusWait(error.message);throw error;}
    }
    validate(t.id);
    if(!same(api.foreground(),t.window)||modifiers()||(api.key(1)&0x8000)!==0)throw focusWait();
    if(!t.automation||t.automation.requiresNativeFocus){
      const focus=gui(t.consoleWindow?0:t.thread).focus;
      if(!api.valid(focus)||!api.enabled(focus)||!same(t.element,focus)||!same(api.fromPoint(clientPoint(t)),t.element))throw focusWait();
      t.inputFocus=focus;t.focusThread=t.consoleWindow?0:pidOf(focus).thread;
    }
  }
  function verifyFocus(t,delivery){
    const started=clock();
    try{
      if(!t.automation||t.automation.requiresNativeFocus)checkNativeFocus(t);
      if(!same(api.foreground(),t.window))throw new Error('目标窗口已失去焦点，已停止投递');
    }catch(error){if(delivery)delivery.reason='focus';recordCheck(delivery,'focus','failed',started);throw error;}
    recordCheck(delivery,'focus','passed',started);
  }
  function sendBackground(t,char,delivery){
    for(let i=0;i<(char?.length||1);i++){
      if(delivery){
        if(char)delivery.body='uncertain';else delivery.enterStatus='uncertain';
        delivery.reason='background-message';
      }
      const result=[0];
      if(!api.post(t.element,0x0102,char?char.charCodeAt(i):13,1,0x0002|0x0020,300,result)){
        const error=api.error();
        if(delivery&&error===5)delivery.reason='background-permission';
        throw new Error(error===5?'后台投递被目标权限阻止，请以与目标相同的权限运行；已停止且不会重试':`后台投递失败（系统错误 ${error}），已停止且不会重试`);
      }
      if(delivery){
        if(char)delivery.body='possible';else delivery.enterStatus='background-message';
        delivery.reason='none';
      }
    }
  }
  async function send(id,char,delivery,last){
    if(delivery)delivery.phase=char?'body':'enter';
    const t=validateDelivery(id,delivery),epoch=t.epoch;
    if(t.background){
      if(!char&&delivery?.lastCharacterAt!==undefined)delivery.lastCharToEnterMs=clock()-delivery.lastCharacterAt;
      sendBackground(t,char,delivery);
    }else{
      if(passiveForeground&&(!same(api.foreground(),t.window)||(api.key(1)&0x8000)!==0)){
        if(delivery)delivery.reason='focus';throw focusWait();
      }
      if(t.automation){
        try{await verifyAutomation(t,delivery);}
        catch(error){if(passiveForeground&&error.code==='UIA_WAIT')throw focusWait(error.message);throw error;}
      }
      if(t.epoch!==epoch)throw new Error('发送已取消');
      validateDelivery(id,delivery);
      try{verifyFocus(t,delivery);}catch(error){if(passiveForeground)throw focusWait(error.message);throw error;}
      if(passiveForeground&&(api.key(1)&0x8000)!==0){if(delivery)delivery.reason='focus';throw focusWait();}
      // Map VK_RETURN to the main Enter key (MAPVK_VK_TO_VSC). A zero
      // scan code can be filtered by terminals.
      const layout=char?null:api.layout(t.focusThread||t.thread);
      const scan=layout?api.mapKey(0x0d,0,layout):0;
      if(delivery&&!char){
        // HKL's low word is the language ID. Keep the device handle out.
        try{delivery.layoutLanguageId=Number(BigInt(pointer(layout))&0xffffn);}catch{}
        delivery.enterScan=scan;
      }
      const held=modifiers();
      if(delivery)delivery.modifiers=held;
      if(held){if(delivery)delivery.reason='modifiers';const message='检测到修饰键按下，已停止投递';throw passiveForeground?focusWait(message):new Error(message);}
      if(char){for(let i=0;i<char.length;i++)keyPair(char.charCodeAt(i),4,delivery);}
      else{
        if(!scan){if(delivery)delivery.reason='layout';throw new Error('无法识别目标键盘的回车键，已停止投递');}
        // SendInput can return before the terminal consumes Enter. Keep
        // finish() from moving focus away while that key is still pending.
        if(t.foregroundContext)t.foregroundContext.previous=null;
        keyPair(scan,8,delivery);
      }
    }
    if(last&&delivery)delivery.lastCharacterAt=clock();
  }
  return {
    retain(id){const t=validate(id);t.refs=(t.refs||0)+1;},release(id){const t=targets.get(id);if(t&&--t.refs<=0)drop(id);},
    createDelivery(id,length,enter){return {kind:targets.get(id)?.kind||'unknown',length,enter,phase:'prepare',body:'none',enterStatus:enter?'pending':'disabled',reason:'none'};},
    recordDelivery(delivery,outcome){
      if(delivery.phase==='enter'&&delivery.enterStatus==='pending'&&delivery.lastCharacterAt!==undefined){
        delivery.lastCharToEnterStopMs=clock()-delivery.lastCharacterAt;
      }
      record({...delivery,outcome});
    },
    deliveryInfo(id,delivery){
      const t=validateDelivery(id,delivery);
      const key=t.pipe?`terminal:${t.pipe.owner.pid}:${t.pipe.instance}`:`${t.pid}:${t.created}:${pointer(t.element)}:${t.className}`;
      return {key,background:t.background};
    },
    async warmupPicker(){await worker.launch().promise;},
    hasTarget:id=>targets.has(id),setExcludedPids:pids=>{excluded=new Set([process.pid,...pids]);},permission:()=>true,mouseDown:()=>(api.key(1)&0x8000)!==0,escapeDown:()=>(api.key(27)&0x8000)!==0,pick,pointerHit,
    async waitForTarget(id,delivery,{signal,expiresAt=Date.now()+60000,onWait}){
      if(!passiveForeground)return;
      for(;;){
        signal.throwIfAborted();
        if(Date.now()>expiresAt)throw protocolError('expired');
        const t=validateDelivery(id,delivery);
        if(t.background)return;
        try{await checkPassiveFocus(t);return;}
        catch(error){if(error.code!=='FOCUS_WAIT')throw error;}
        onWait('focus');
        await delay(100,undefined,{signal});
      }
    },
    async prepare(id,delivery,{signal,expiresAt}={}){
      const t=validateDelivery(id,delivery);
      if(t.pipe)return {lineDelivery:'pipe'};
      if(t.background)return {background:true,lineDelivery:t.terminal?'native':undefined};
      if(passiveForeground){
        await checkPassiveFocus(t);
        signal?.throwIfAborted();
        if(expiresAt!==undefined&&Date.now()>expiresAt)throw protocolError('expired');
        return {inlineEnter:true};
      }
      const previous=api.foreground(),epoch=t.epoch;
      try{
        const deadline=Date.now()+2000;
        for(let held;(held=modifiers());){
          if(delivery)delivery.modifiers=held;
          if(t.epoch!==epoch)throw new Error('发送已取消');
          validateDelivery(id,delivery);
          if(Date.now()>deadline){if(delivery)delivery.reason='modifiers';throw new Error('请先松开修饰键，再重新发送');}
          await sleep(20);
        }
        if(delivery)delivery.modifiers=0;
        if(t.epoch!==epoch)throw new Error('发送已取消');
        validateDelivery(id,delivery);
        await activate(t,epoch);validateDelivery(id,delivery);
        if(t.automation){
          const args={targetId:t.automation.targetId};
          if(t.terminalWebView){
            const point=clientPoint(t);
            if(!same(api.fromPoint(point),t.element)||!same(api.foreground(),t.window))throw new Error('所选输入区已被遮挡或改变，请重新绑定');
            if(modifiers()||(api.key(1)&0x8000)!==0)throw new Error('请先松开鼠标和修饰键，再重新发送');
            Object.assign(args,point);
          }
          await worker.call('focus',args);await sleep(70);
          await verifyAutomation(t,delivery);
        }
        if(!t.automation||t.automation.requiresNativeFocus){
          await focusNative(t,epoch);
          if(t.automation)await verifyAutomation(t,delivery);
        }
        if(t.epoch!==epoch||!same(api.foreground(),t.window))throw new Error('无法聚焦指定输入区，未发送任何内容');
        validateDelivery(id,delivery);
        t.foregroundContext={previous,inlineEnter:true};
        return t.foregroundContext;
      }catch(error){
        if(delivery?.reason==='none')delivery.reason='prepare';
        if(api.valid(previous)&&pointer(api.foreground())===pointer(t.window))api.activate(previous);
        throw error;
      }
    },
    async line(id,text,delivery,options){
      const t=validateDelivery(id,delivery);
      if(!t.pipe){
        const units=Array.from(text);
        let slice=clock();
        for(let i=0;i<units.length;i++){
          options.signal.throwIfAborted();
          await send(id,units[i],delivery,i===units.length-1);
          if(i%16===15||clock()-slice>8){await yieldNow();slice=clock();}
        }
        options.signal.throwIfAborted();
        if(options.enter)await send(id,null,delivery);
        return;
      }
      delivery.phase='body';
      const outcome=await terminalClient.sendLine(t.pipe,text,options);
      delivery.bodyBytes=outcome.bodyBytes;
      if(outcome.status==='partial'||outcome.status==='unknown'){
        for(const candidate of targets.values()){
          if(candidate.pipe?.owner.pid===t.pipe.owner.pid&&candidate.pipe.instance===t.pipe.instance)candidate.review=true;
        }
      }
      if(outcome.status==='written'){
        delivery.body='written';delivery.enterStatus=outcome.cr?'pipe-written':'disabled';
        return;
      }
      if(outcome.status==='partial'){
        delivery.body='partial';delivery.reason='pipe-partial';
        throw new Error(`Terminal 已写入 ${outcome.bodyBytes} 字节正文，未写入 CR，已停止余下命令`);
      }
      if(outcome.status==='unknown'){
        delivery.body='uncertain';if(options.enter)delivery.enterStatus='uncertain';delivery.reason='pipe-unknown';
        throw protocolError('unknown');
      }
      if(outcome.code==='stale')t.stale=true;
      delivery.reason=outcome.code==='stale'?'target':outcome.code==='cancelled'?'cancelled':'pipe-rejected';
      throw protocolError(outcome.code);
    },
    character(id,char,delivery,last){return send(id,char,delivery,last);},enter(id,delivery){return send(id,null,delivery);},
    finish(id,context,{failed=false}={}){
      const t=targets.get(id);
      if(t){t.epoch++;t.inputFocus=null;t.foregroundContext=null;}
      if(!failed&&t&&context?.previous&&api.valid(context.previous)&&same(api.foreground(),t.window))api.activate(context.previous);
    },dispose(){for(const [id,t] of targets)if(t.pipe)drop(id);targets.clear();worker.dispose();},
  };
}
module.exports={createBackend};


