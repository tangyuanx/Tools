import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {once} from 'node:events';
const require=createRequire(import.meta.url);
const {createBackend}=require('../electron/native/windows.cjs');
const {SendQueue}=require('../electron/queue.cjs');
const {DeliveryBroker}=require('../electron/delivery.cjs');

function setup({className='CustomTerminal',hostClass='CustomTerminal',automation=null,pickError=null,processName='Fixture',hostName=processName,hostPid=123,sessionAddress=()=>null,sleep=async()=>{},record,clock,terminalClient,passiveForeground}={}){
  const state={foreground:99,cursor:{x:-500,y:260},origin:{x:-540,y:200},focus:10,alive:true,enabled:true,readonly:false,covered:false,clicks:0,warps:0,mouse:[],keys:[],keyboard:[],shortInput:false,calls:[],verify:null,onFocus:null,activate:true,failClick:false,partialClick:null,messages:[],postSuccess:true,visible:true,parent:1,hostPid,hostReplaced:false,element:10,elementTitle:'会话一',hostTitle:'终端窗口'};
  Object.assign(state,{held:new Set(),layout:1,enterScan:0x1c,activations:[]});
  const metrics={76:-1920,77:-200,78:3840,79:1280};
  const functions={
    GetCursorPos:p=>{Object.assign(p,state.cursor);return 1;},SetCursorPos:(x,y)=>{state.warps++;state.cursor={x,y};return 1;},
    GetPhysicalCursorPos:p=>{Object.assign(p,state.cursor);return 1;},WindowFromPhysicalPoint:()=>state.covered?88:state.element,
    WindowFromPoint:()=>state.covered?88:state.element,GetAncestor:()=>state.parent,GetWindowThreadProcessId:(hwnd,pid)=>{pid[0]=hwnd===99?999:hwnd===1?state.hostPid:123;return hwnd===1&&hostPid!==123?8:7;},
    IsWindow:h=>h&&state.alive?1:0,IsWindowEnabled:()=>+state.enabled,IsWindowVisible:()=>+state.visible,
    GetClassNameW:(h,b)=>{const text=h===state.element||h===10||h===20?className:hostClass;b.write(text,'utf16le');return text.length;},
    GetWindowTextW:(h,b)=>{const value=h===1?state.hostTitle:state.elementTitle;b.write(value,'utf16le');return value.length;},GetWindowLongPtrW:()=>state.readonly?0x800:0,
    GetParent:()=>1,GetWindowRect:(_h,r)=>{Object.assign(r,{left:100,top:200,right:500,bottom:500});return 1;},ChildWindowFromPointEx:h=>h,EnumChildWindows:()=>1,
    GetGUIThreadInfo:(_thread,info)=>{info.focus=state.focus;return 1;},
    GetForegroundWindow:()=>state.foreground,SetForegroundWindow:h=>{state.activations.push(h);if(state.activate)state.foreground=h;return +state.activate;},
    SetFocus:()=>10,AttachThreadInput:()=>1,IsChild:(parent,child)=>+(parent===1&&child===10),ShowWindow:()=>1,IsIconic:()=>0,
    ScreenToClient:(_h,p)=>{p.x-=state.origin.x;p.y-=state.origin.y;return 1;},ClientToScreen:(_h,p)=>{p.x+=state.origin.x;p.y+=state.origin.y;return 1;},
    GetClientRect:(_h,r)=>{Object.assign(r,{left:0,top:0,right:400,bottom:300});return 1;},GetAsyncKeyState:key=>state.held.has(key)?0x8000:0,GetSystemMetrics:index=>metrics[index],
    GetKeyboardLayout:()=>state.layout,MapVirtualKeyExW:(vk,mode,layout)=>{assert.deepEqual([vk,mode,layout],[13,0,state.layout]);return state.enterScan;},
    SendMessageTimeoutW:(h,msg,wp)=>{state.messages.push({h,msg,wp});return +state.postSuccess;},
    SendInput:(n,b)=>{
      if(b.readUInt32LE(0)===0){
        if(state.failClick)return 0;
        const sent=state.partialClick??n;state.partialClick=null;
        for(let i=0;i<sent;i++){
          const offset=i*40,flags=b.readUInt32LE(offset+20);
          if(flags&1)state.cursor={x:metrics[76]+Math.floor(b.readInt32LE(offset+8)*metrics[78]/65536),y:metrics[77]+Math.floor(b.readInt32LE(offset+12)*metrics[79]/65536)};
          if(flags&2){state.clicks++;state.focus=state.element;}
          assert.equal(b.readUInt32LE(offset+24),0,'MOUSEINPUT time must not contain flags');
          state.mouse.push({flags,point:{...state.cursor}});
        }
        return sent;
      }
      const vk=b.readUInt16LE(8),scan=b.readUInt16LE(10),flags=b.readUInt32LE(12);
      assert.equal(n,2);assert.deepEqual([b.readUInt16LE(48),b.readUInt16LE(50),b.readUInt32LE(52)],[vk,scan,flags|2]);
      state.keyboard.push({vk,scan,flags});state.keys.push(flags===8&&scan===0x1c?13:scan||vk);
      return state.onKeyboard?.({vk,scan,flags})??(state.shortInput?1:n);
    },
    OpenProcess:(_a,_i,pid)=>pid,GetProcessTimes:(h,created)=>{created[0]=h===hostPid&&state.hostReplaced?43n:42n;return 1;},
    QueryFullProcessImageNameW:(h,_flags,b,size)=>{const value=`C:\\${h===hostPid?hostName:processName}.exe`;b.write(value,'utf16le');size[0]=value.length;return 1;},
    CloseHandle:()=>1,GetCurrentThreadId:()=>6,GetLastError:()=>5,
  };
  const koffi={struct:()=>({}),proto:()=>({}),pointer:p=>p,register:fn=>fn,unregister:()=>{},sizeof:()=>72,address:p=>p,load:()=>({func:signature=>{
    const name=signature.match(/__stdcall (\w+)\(/)[1];assert.ok(functions[name],name);return functions[name];
  }})};
  const worker={async call(method,args){state.calls.push(method);if(method==='pick'){if(pickError)throw pickError;return automation||{supported:false};}if(method==='focus'&&state.onFocus)return state.onFocus(args);if(method==='verify'&&state.verify)return state.verify();return true;},dispose(){}};
  const backend=createBackend({koffi,worker,sleep,sessionAddress,record,clock,terminalClient,passiveForeground});
  return {state,backend};
}

test('authorized Terminal lines follow the connection instance without Win32 or UIA input after binding',async()=>{
  const routed=[];
  const terminalClient={
    async bind(owner,hit){assert.deepEqual([owner.pid,owner.isCurrent(),hit],[456,true,{x:-500,y:260,window:'1'}]);return {owner,instance:'original-instance',label:'原会话'};},
    async sendLine(grant,text,options){routed.push([grant.instance,text,options.enter,options.characterInterval]);return {status:'written',bodyBytes:Buffer.byteLength(text),cr:options.enter};},
    async revoke(){},
  };
  const {state,backend}=setup({terminalClient,passiveForeground:true,hostName:'terminal',hostClass:'Tauri Window',className:'Chrome_RenderWidgetHostHWND',processName:'msedgewebview2',hostPid:456});
  const target=await backend.pick();assert.equal(target.strategy,'Terminal 后台投递');
  assert.equal(backend.deliveryInfo(target.id).background,true);
  state.visible=false;state.covered=true;state.element=20;state.held.add(17);
  const queue=new SendQueue(new DeliveryBroker(backend).channel());
  const done=new Promise(resolve=>queue.on('state',event=>{if(['completed','failed'].includes(event.type))resolve(event);}));
  queue.start({targetId:target.id,commands:['中😀','第二行'],characterInterval:0,interval:50,enter:true});
  assert.equal((await done).type,'completed');
  assert.deepEqual(routed,[['original-instance','中😀',true,0],['original-instance','第二行',true,0]]);
  assert.deepEqual([state.calls,state.keys,state.messages,state.activations],[[],[],[],[]]);
  state.hostReplaced=true;assert.throws(()=>backend.deliveryInfo(target.id),{code:'stale'});
});

test('production foreground waits for the user and sends only after the same target is focused',async()=>{
  const {state,backend}=setup({passiveForeground:true});
  const target=await backend.pick();
  const queue=new SendQueue(new DeliveryBroker(backend).channel());
  const done=new Promise(resolve=>queue.on('state',event=>{
    if(event.waiting==='focus'){assert.deepEqual(state.keys,[]);state.foreground=1;}
    if(['completed','failed'].includes(event.type))resolve(event);
  }));
  queue.start({targetId:target.id,commands:['A'],characterInterval:0,enter:false});
  assert.equal((await done).type,'completed');
  assert.deepEqual(state.keys,[65]);assert.deepEqual(state.activations,[]);assert.equal(state.clicks,0);
});

test('passive foreground rejects a shared tab without a distinct input element',async()=>{
  const {backend,state}=setup({passiveForeground:true,hostName:'WindowsTerminal',automation:{targetId:'tab',sessionBound:true,requiresNativeFocus:true}});
  await assert.rejects(backend.pick(),/无法确认具体输入区/);
  assert.deepEqual(state.activations,[]);
  assert.deepEqual(state.keys,[]);
});

test('Stop preserves a known Terminal prefix and never starts another line',async()=>{
  const requests=[];
  let startLine;
  const started=new Promise(resolve=>startLine=resolve);
  const terminalClient={
    async bind(owner){return {owner,instance:'original-instance',label:'原会话'};},
    async sendLine(_grant,text,{signal}){
      requests.push(text);startLine();
      await once(signal,'abort');
      return {status:'partial',bodyBytes:2,cr:false};
    },
    async revoke(){},
  };
  const {backend}=setup({terminalClient,passiveForeground:true,hostName:'terminal',hostClass:'Tauri Window',className:'Chrome_RenderWidgetHostHWND',processName:'msedgewebview2',hostPid:456});
  const target=await backend.pick();
  const queue=new SendQueue(new DeliveryBroker(backend).channel());
  queue.start({targetId:target.id,commands:['abc','never'],characterInterval:25,enter:true});
  await started;
  const result=await queue.stop();
  assert.equal(result.type,'stopped');
  assert.equal(result.total,0);
  assert.deepEqual([result.delivery.body,result.delivery.bodyBytes,result.delivery.enterStatus],['partial',2,'pending']);
  assert.deepEqual(requests,['abc']);
  assert.throws(()=>backend.deliveryInfo(target.id),{code:'review'});
});

test('missing Terminal capability requires a new, explicit foreground pick',async()=>{
  const unsupported=Object.assign(new Error('Terminal 不支持后台'),{code:'unsupported'});
  const terminalClient={async bind(){throw unsupported;}};
  const {state,backend}=setup({terminalClient,passiveForeground:true,hostName:'terminal',hostClass:'Tauri Window',className:'Chrome_RenderWidgetHostHWND',processName:'msedgewebview2',hostPid:456,automation:{targetId:'textarea',sessionBound:true}});
  await assert.rejects(backend.pick(),{code:'unsupported'});
  assert.deepEqual(state.calls,[]);
  const target=await backend.pick({route:'foreground'});
  assert.equal(backend.deliveryInfo(target.id).background,false);
  assert.deepEqual(state.calls,['pick','commit']);
});

test('terminal without UIA text patterns binds the selected HWND and client position',async()=>{
  const {backend,state}=setup();const t=await backend.pick();assert.equal(t.strategy,'所选区域聚焦输入');state.cursor={x:1919,y:-200};
  assert.deepEqual(state.calls,['pick']);const context=await backend.prepare(t.id);
  assert.equal(state.clicks,1);assert.equal(state.warps,0);assert.deepEqual(state.cursor,{x:1919,y:-200});
  assert.deepEqual(state.mouse.map(({flags,point})=>[flags,point.x,point.y]),[[0xc001,-500,260],[2,-500,260],[4,-500,260],[0xc001,1919,-200]]);
  await backend.character(t.id,'中');await backend.character(t.id,'😀');await backend.enter(t.id);
  assert.deepEqual(state.keyboard,[{vk:0,scan:0x4e2d,flags:4},{vk:0,scan:0xd83d,flags:4},{vk:0,scan:0xde00,flags:4},{vk:0,scan:0x1c,flags:8}]);
  backend.finish(t.id,context);assert.equal(state.foreground,1);
});
test('UIA provider failure uses native fallback, explicit non-input/readonly rejection is preserved',async()=>{
  const fallback=setup({pickError:new Error('provider unavailable')});assert.equal((await fallback.backend.pick()).strategy,'所选区域聚焦输入');
  const rejected=setup({pickError:Object.assign(new Error('此输入区为只读'),{code:'UIA_REJECTED'})});await assert.rejects(rejected.backend.pick(),/只读/);
});
test('Terminal WebView requires its bound tab and rechecks the original point before focusing without a click',async()=>{
  const client={hostName:'terminal',hostClass:'Tauri Window',className:'Chrome_RenderWidgetHostHWND',processName:'msedgewebview2',hostPid:456};
  await assert.rejects(setup({...client,className:'WRY_WEBVIEW'}).backend.pick(),/终端正文区域/);
  for(const unavailable of [{},{automation:{targetId:'document',sessionBound:false}},{pickError:new Error('provider unavailable')}]){
    const {backend}=setup({...client,...unavailable});await assert.rejects(backend.pick(),/无法确认|unavailable/);
  }
  const {backend,state}=setup({...client,automation:{targetId:'textarea',sessionBound:true,requiresNativeFocus:false}});
  const target=await backend.pick();
  state.onFocus=args=>assert.deepEqual(args,{targetId:'textarea',x:-500,y:260});
  state.covered=true;await assert.rejects(backend.prepare(target.id),/遮挡/);
  assert.ok(!state.calls.includes('focus'));
  state.covered=false;await backend.prepare(target.id);
  state.verify=()=>{throw new Error('会话已切换');};
  await assert.rejects(backend.character(target.id,'A'),/会话已切换/);
  assert.equal(state.clicks,0);assert.deepEqual(state.keys,[]);
});
test('native standard Edit remains a background target and readonly binding is refused',async()=>{
  const {backend,state}=setup({className:'Edit'});const t=await backend.pick();assert.equal(t.strategy,'后台文本输入');
  await backend.prepare(t.id);await backend.character(t.id,'A');assert.equal(state.clicks,0);assert.deepEqual(state.calls,[]);
  const readonly=setup({className:'Edit'});readonly.state.readonly=true;await assert.rejects(readonly.backend.pick(),/只读/);
});
test('buttons and tools own processes cannot become fallback targets',async()=>{
  const button=setup({className:'Button'});await assert.rejects(button.backend.pick(),/不是文本输入区/);
  const own=setup();own.backend.setExcludedPids([123]);await assert.rejects(own.backend.pick(),/自身/);
});
test('a covering window prevents the focus click and text delivery',async()=>{
  const {backend,state}=setup();const t=await backend.pick();state.covered=true;
  await assert.rejects(backend.prepare(t.id),/遮挡/);assert.equal(state.clicks,0);assert.equal(state.keys.length,0);assert.equal(state.foreground,99);
});
test('foreground activation and native click failures do not send text',async()=>{
  for(const flag of ['activate','failClick']){const {backend,state}=setup();const t=await backend.pick();state[flag]=flag==='failClick';
    await assert.rejects(backend.prepare(t.id),/无法/);assert.equal(state.keys.length,0);}
});
test('a short click insertion releases the button and restores the pointer before failing',async()=>{
  const {backend,state}=setup();const t=await backend.pick();state.cursor={x:0,y:0};state.partialClick=2;
  await assert.rejects(backend.prepare(t.id),/无法聚焦/);
  assert.deepEqual(state.mouse.map(m=>m.flags),[0xc001,2,4,0xc001]);
  assert.deepEqual(state.cursor,{x:0,y:0});assert.deepEqual(state.keyboard,[]);
});
test('the fallback click hits an exact pixel next to the negative virtual desktop edges',async()=>{
  const {backend,state}=setup();state.origin={x:-1920,y:-200};state.cursor={x:-1919,y:-199};
  const t=await backend.pick();state.cursor={x:1919,y:1079};const context=await backend.prepare(t.id);
  assert.deepEqual(state.mouse.find(m=>m.flags===2).point,{x:-1919,y:-199});
  assert.deepEqual(state.cursor,{x:1919,y:1079});backend.finish(t.id,context);
});
test('cancel during click settling preserves subsequent user movement even back to the clicked pixel',async()=>{
  let settling;
  const {backend,state}=setup({sleep:async()=>{if(settling)settling();}});
  const t=await backend.pick();state.cursor={x:0,y:0};
  let pending;const clicked=new Promise(resolve=>{settling=()=>{if(state.clicks)resolve();};pending=backend.prepare(t.id);});
  await clicked;
  assert.deepEqual(state.cursor,{x:0,y:0});
  state.cursor={x:-500,y:260};backend.finish(t.id);
  await assert.rejects(pending,/取消/);assert.deepEqual(state.cursor,{x:-500,y:260});
});
test('a focused classic console uses its exact HWND without a click',async()=>{
  const {backend,state}=setup({className:'ConsoleWindowClass',processName:'powershell'});
  state.element=state.focus=1;
  const t=await backend.pick();const context=await backend.prepare(t.id);await backend.enter(t.id);
  assert.deepEqual(state.mouse,[]);assert.deepEqual(state.keys,[13]);backend.finish(t.id,context);
});
test('focus changes or target closure stop native fallback before the next character',async()=>{
  const {backend,state}=setup();const t=await backend.pick();await backend.prepare(t.id);await backend.character(t.id,'A');
  state.focus=88;await assert.rejects(backend.character(t.id,'B'),/焦点/);assert.deepEqual(state.keys,[65]);
  state.alive=false;await assert.rejects(backend.enter(t.id),/关闭|替换/);assert.deepEqual(state.keys,[65]);
});
test('UIA character and Enter calls return promises and propagate verification failures',async()=>{
  const {backend,state}=setup({automation:{targetId:'uia',detail:'输入区'}});const t=await backend.pick();await backend.prepare(t.id);
  let complete;state.verify=()=>new Promise(resolve=>complete=resolve);const pending=backend.character(t.id,'A');assert.equal(typeof pending.then,'function');
  assert.deepEqual(state.keys,[]);complete(true);await pending;assert.deepEqual(state.keys,[65]);
  state.verify=async()=>{throw new Error('焦点已改变');};await assert.rejects(backend.enter(t.id),/焦点/);assert.deepEqual(state.keys,[65]);
});
test('Windows Terminal UIA sends a main Enter key with a scan code, without moving the pointer',async()=>{
  const {backend,state}=setup({processName:'WindowsTerminal',automation:{targetId:'terminal',sessionBound:true}});
  const t=await backend.pick();const context=await backend.prepare(t.id);
  await backend.character(t.id,'中');await backend.enter(t.id);backend.finish(t.id,context);
  assert.deepEqual(state.keyboard,[{vk:0,scan:0x4e2d,flags:4},{vk:0,scan:0x1c,flags:8}]);
  assert.deepEqual(state.mouse,[]);assert.equal(state.warps,0);
});
test('the queue sends one scanned Enter after each complete line only when enabled',async()=>{
  const {backend,state}=setup({processName:'WindowsTerminal',automation:{targetId:'terminal',sessionBound:true}});
  const target=await backend.pick(),queue=new SendQueue(backend);
  for(const enter of [false,true]){
    state.keys.length=0;
    const finished=once(queue,'state');
    queue.start({commands:['中😀'],targetId:target.id,enter});await finished;
    for(let result;;){
      [result]=await once(queue,'state');
      if(result.type==='progress')continue;
      assert.equal(result.type,'completed');break;
    }
    assert.deepEqual(state.keys,enter?[0x4e2d,0xd83d,0xde00,13]:[0x4e2d,0xd83d,0xde00]);
  }
});
test('stop while UIA verification is pending cancels delivery without a late character',async()=>{
  const {backend,state}=setup({automation:{targetId:'uia'}});const t=await backend.pick();const context=await backend.prepare(t.id);
  let complete;state.verify=()=>new Promise(resolve=>complete=resolve);const pending=backend.character(t.id,'A');backend.finish(t.id,context);complete(true);
  await assert.rejects(pending,/取消/);assert.deepEqual(state.keys,[]);
});
test('a partial SendInput result rejects the awaited character instead of reporting success',async()=>{
  const {backend,state}=setup();const t=await backend.pick();await backend.prepare(t.id);state.shortInput=true;
  await assert.rejects(backend.character(t.id,'A'),/投递未完成/);assert.equal(state.keys.length,1);
});
test('MobaXterm embedded CMoTTY sends to the exact terminal in the background despite unrelated host focus',async()=>{
  const {backend,state}=setup({className:'CMoTTY',processName:'MoTTY',hostName:'MobaXterm_Personal_26.5',hostPid:456});
  state.focus=88;state.activate=false;state.readonly=true;const target=await backend.pick();
  assert.equal(target.name,'MobaXterm');assert.equal(target.strategy,'后台终端输入');assert.deepEqual(state.calls,[]);
  const context=await backend.prepare(target.id);for(const c of 'A中😀')await backend.character(target.id,c);await backend.enter(target.id);backend.finish(target.id,context);
  assert.deepEqual(state.messages.map(m=>[m.h,m.msg,m.wp]),[[10,0x102,65],[10,0x102,0x4e2d],[10,0x102,0xd83d],[10,0x102,0xde00],[10,0x102,13]]);
  assert.equal(state.foreground,99);assert.equal(state.clicks,0);assert.deepEqual(state.keys,[]);
});
test('CMoTTY class alone cannot opt an unrelated process into terminal background delivery',async()=>{
  const {backend}=setup({className:'CMoTTY',processName:'Unrelated'});assert.equal((await backend.pick()).strategy,'所选区域聚焦输入');
});
test('background terminal refuses host replacement and reparenting before any text',async()=>{
  for(const mutation of [s=>s.hostReplaced=true,s=>s.hostPid=457,s=>s.parent=2]){
    const {backend,state}=setup({className:'CMoTTY',processName:'MoTTY',hostName:'MobaXterm',hostPid:456});const target=await backend.pick();mutation(state);
    await assert.rejects(backend.character(target.id,'X'),/隐藏|关闭|替换/);assert.equal(state.messages.length,0);
  }
});
test('hidden MobaXterm session remains bound while another session is visible; labels stay distinct and immutable',async()=>{
  const {backend,state}=setup({className:'CMoTTY',processName:'MoTTY',hostName:'MobaXterm',hostPid:456});
  const first=await backend.pick();assert.equal(first.sessionName,'会话一');state.visible=false;state.element=20;state.elementTitle='会话二';state.hostTitle='会话二窗口';state.focus=20;
  const context=await backend.prepare(first.id);await backend.character(first.id,'A');await backend.enter(first.id);backend.finish(first.id,context);
  assert.deepEqual(state.messages.map(m=>m.h),[10,10]);assert.equal(state.foreground,99);assert.equal(state.clicks,0);assert.equal(first.sessionName,'会话一');
  const second=await backend.pick();assert.notEqual(second.sessionKey,first.sessionKey);assert.equal(second.sessionName,'会话二');
  assert.equal(backend.hasTarget(first.id),false);assert.equal(backend.hasTarget(second.id),true);
});
test('MobaXterm address metadata uses only the bound terminal identity and stays fixed on tab switches',async()=>{
  const lookups=[];
  const {backend,state}=setup({className:'CMoTTY',processName:'MoTTY',hostName:'MobaXterm_Personal_26.5',hostPid:456,sessionAddress:root=>{lookups.push(root);return {address:'192.168.1.10',port:2222};}});
  const t=await backend.pick();assert.deepEqual(lookups,[{pid:123,created:'42',image:'C:\\MoTTY.exe'}]);assert.equal(t.sessionAddress,'192.168.1.10');assert.equal(t.sessionPort,2222);
  state.visible=false;state.element=20;state.elementTitle='192.168.1.20';await backend.prepare(t.id);await backend.character(t.id,'A');
  assert.equal(t.sessionAddress,'192.168.1.10');assert.equal(lookups.length,1);assert.equal(state.messages[0].h,10);
});
test('address lookup failures preserve native session binding and its original label',async()=>{
  const {backend}=setup({className:'CMoTTY',processName:'MoTTY',hostName:'MobaXterm',hostPid:456,sessionAddress:()=>{throw new Error('Access denied');}});
  const t=await backend.pick();assert.equal(t.sessionAddress,undefined);assert.equal(t.sessionName,'会话一');await backend.prepare(t.id);await backend.character(t.id,'A');
});
test('multi-tab shared input restores the bound session and verifies it before each character',async()=>{
  const {backend,state}=setup({processName:'WindowsTerminal',automation:{targetId:'tab-one',sessionBound:true,sessionName:'会话一',requiresNativeFocus:true}});
  const t=await backend.pick();state.calls=[];let selected='two';state.onFocus=()=>{selected='one';return true;};state.verify=()=>{if(selected!=='one')throw new Error('会话已切换');return true;};
  await backend.prepare(t.id);assert.equal(selected,'one');assert.equal(state.clicks,1);await backend.character(t.id,'A');
  selected='two';await assert.rejects(backend.enter(t.id),/会话已切换/);assert.deepEqual(state.keys,[65]);assert.equal(t.sessionName,'会话一');
  state.onFocus=()=>true;await assert.rejects(backend.prepare(t.id),/会话已切换/);assert.equal(state.clicks,1);
});
test('shared terminal without stable tab identity refuses binding rather than sending to the active session',async()=>{
  for(const processName of ['WindowsTerminal','Xshell','SecureCRT','MobaXterm_Personal_26.5']){
    const {backend,state}=setup({processName});await assert.rejects(backend.pick(),/会话身份.*独立窗口/);assert.deepEqual(state.keys,[]);
  }
});
test('cross-process terminals embedded in the tool itself are excluded by their host PID',async()=>{
  const {backend}=setup({className:'CMoTTY',processName:'MoTTY',hostPid:456});backend.setExcludedPids([456]);await assert.rejects(backend.pick(),/自身/);
});
test('background terminal permission failures propagate without foreground fallback or retry',async()=>{
  const {backend,state}=setup({className:'CMoTTY',processName:'MoTTY'});const target=await backend.pick();state.postSuccess=false;
  await assert.rejects(backend.character(target.id,'X'),/权限.*停止.*不会重试/);assert.equal(state.messages.length,1);assert.equal(state.clicks,0);assert.deepEqual(state.keys,[]);
});


test('retained targets survive independent picks; aliases share a delivery resource and release separately',async()=>{
  const {backend,state}=setup({className:'Edit'});const a=await backend.pick();backend.retain(a.id);state.element=20;const b=await backend.pick();backend.retain(b.id);
  assert.equal(backend.hasTarget(a.id),true);assert.equal(backend.hasTarget(b.id),true);assert.notEqual(backend.deliveryInfo(a.id).key,backend.deliveryInfo(b.id).key);
  const alias=await backend.pick();backend.retain(alias.id);assert.equal(backend.deliveryInfo(alias.id).key,backend.deliveryInfo(b.id).key);backend.release(b.id);assert.equal(backend.hasTarget(b.id),false);assert.equal(backend.hasTarget(a.id),true);assert.equal(backend.hasTarget(alias.id),true);backend.release(a.id);backend.release(alias.id);
});

function terminalFixture(options={}){
  return setup({processName:'WindowsTerminal',automation:{targetId:'terminal',sessionBound:true,requiresNativeFocus:true},...options});
}

function enqueue(backend,targetId,options={},timers={}){
  const queue=new SendQueue(new DeliveryBroker(backend).channel(),timers);
  const done=new Promise(resolve=>queue.on('state',event=>{
    if(['completed','stopped','failed'].includes(event.type))resolve(event);
  }));
  queue.start({commands:['A'],targetId,enter:true,...options});
  return {queue,done};
}

test('a queued Enter can be consumed by the bound foreground terminal after delivery completes',async()=>{
  const {backend,state}=terminalFixture();
  const target=await backend.pick();
  let consumeEnter;
  state.onKeyboard=key=>{
    // SendInput accepts the pair before the terminal processes it.
    if(key.flags===8)consumeEnter=()=>state.foreground;
  };
  const result=await enqueue(backend,target.id).done;
  assert.equal(result.delivery.enterStatus,'windows-input');
  assert.equal(consumeEnter(),1,'the original sender regained focus before Enter was consumed');
  assert.deepEqual(state.keys,[65,13]);
});

test('text-only sends still return focus, including a new send after an automatic Enter',async()=>{
  const {backend,state}=terminalFixture();
  const target=await backend.pick();
  await enqueue(backend,target.id).done;
  state.foreground=99;
  const result=await enqueue(backend,target.id,{enter:false}).done;
  assert.equal(result.delivery.enterStatus,'disabled');
  assert.equal(state.foreground,99);
  assert.deepEqual(state.keys,[65,13,65]);
});

test('foreground last character and Enter share a queue step, with independent timed verifications',async()=>{
  let now=0,step=0;
  const records=[],pending=[],submitted=[],waits=[];
  const {backend,state}=terminalFixture({clock:()=>now,record:event=>records.push(event)});
  const target=await backend.pick();
  state.layout=0x12340409;
  state.verify=()=>{now+=4;return true;};
  state.onKeyboard=key=>{submitted.push([step,key.flags]);};
  const {done}=enqueue(backend,target.id,{commands:['AB','CD'],characterInterval:17,interval:71},{
    setTimer(fn,ms){pending.push({fn,ms});waits.push(ms);return pending.length;},
  });
  while(pending.length){
    const {fn,ms}=pending.shift();step++;now+=ms;fn();
    await new Promise(resolve=>setImmediate(resolve));
  }
  const event=await done;
  assert.equal(event.type,'completed');assert.equal(event.delivery.enterStatus,'windows-input');
  assert.deepEqual(submitted,[[2,4],[3,4],[3,8],[6,4],[7,4],[7,8]]);
  assert.deepEqual(waits,[0,0,17,71,0,0,17]);
  for(const record of records){
    assert.equal(record.kind,'windows-terminal');assert.equal(record.length,2);
    assert.equal(record.lastCharToEnterMs,4);assert.equal(record.enterUiaMs,4);
    assert.equal(record.enterUiaCheck,'passed');assert.equal(record.enterFocusCheck,'passed');
    assert.equal(record.layoutLanguageId,0x0409);assert.equal(record.enterScan,0x1c);
    assert.deepEqual([record.bodyExpected,record.bodyInserted,record.enterExpected,record.enterInserted],[4,4,2,2]);
  }
  assert.equal(records.length,2);
});

test('physical Ctrl, Alt, Shift and either Win key held after the body prevent Enter',async()=>{
  for(const [key,mask] of [[17,1],[18,2],[16,4],[91,8],[92,8]]){
    const records=[];
    const {backend,state}=terminalFixture({record:event=>records.push(event)});
    const target=await backend.pick();
    state.onKeyboard=()=>{state.held.add(key);};
    const result=await enqueue(backend,target.id).done;
    assert.equal(result.type,'failed');
    assert.deepEqual(result.delivery,{phase:'enter',body:'possible',enterStatus:'pending',reason:'modifiers',modifiers:mask});
    assert.deepEqual(state.keys,[65]);assert.deepEqual(state.activations,[1]);
    assert.equal(records[0].enterExpected,undefined);
    assert.ok(records[0].lastCharToEnterStopMs>=0);
  }
});

test('inline Enter stops after any target, UIA, foreground, native focus or layout check fails',async()=>{
  for(const [mutate,reason] of [
    [s=>{s.alive=false;},'target'],
    [()=>{throw new Error('固定会话切换');},'uia'],
    [s=>{s.foreground=99;},'focus'],
    [s=>{s.focus=88;},'focus'],
    [s=>{s.layout=0;},'layout'],
    [s=>{s.enterScan=0;},'layout'],
  ]){
    const {backend,state}=terminalFixture();const target=await backend.pick();
    state.verify=()=>{if(state.keys.length===1)mutate(state);return true;};
    const result=await enqueue(backend,target.id).done;
    assert.equal(result.type,'failed');assert.equal(result.delivery.reason,reason);
    assert.equal(result.delivery.enterStatus,'pending');
    assert.deepEqual(state.keys,[65]);assert.deepEqual(state.activations,[1]);
  }
});

test('stop during the inline Enter UIA check cancels the attempt before SendInput',async()=>{
  const records=[];
  const {backend,state}=terminalFixture({record:event=>records.push(event)});
  const target=await backend.pick();
  let finishVerify,enterChecking;
  const checking=new Promise(resolve=>{enterChecking=resolve;});
  state.verify=()=>state.keys.length?new Promise(resolve=>{finishVerify=resolve;enterChecking();}):true;
  const {queue,done}=enqueue(backend,target.id);
  await checking;
  const stopped=queue.stop();finishVerify(true);await stopped;
  const result=await done;
  assert.equal(result.type,'stopped');assert.equal(result.delivery.enterStatus,'pending');
  assert.deepEqual(state.keys,[65]);assert.equal(records[0].outcome,'cancelled');
});

test('short body or Enter batches record uncertainty and are never repeated or repaired',async()=>{
  for(const [flags,returned] of [[4,1],[8,1],[8,0]]){
    const records=[];
    const {backend,state}=terminalFixture({record:event=>records.push(event)});
    const target=await backend.pick();
    state.onKeyboard=key=>key.flags===flags?returned:2;
    const result=await enqueue(backend,target.id,{commands:['AB','EF'],rounds:2}).done;
    assert.equal(result.type,'failed');assert.equal(result.total,0);
    assert.equal(result.delivery.reason,returned===0?'input-rejected':'input-incomplete');
    assert.deepEqual(state.activations,[1]);assert.equal(records.length,1);
    if(flags===4){
      assert.equal(result.delivery.body,'uncertain');assert.equal(result.delivery.enterStatus,'pending');
      assert.deepEqual(state.keys,[65]);assert.equal(records[0].bodyInserted,returned);
    }else{
      assert.equal(result.delivery.enterStatus,returned===0?'rejected':'uncertain');assert.equal(result.delivery.body,'possible');
      assert.deepEqual(state.keys,[65,66,13]);assert.equal(records[0].enterInserted,returned);
    }
  }
});

test('MobaXterm, PuTTY and Edit keep the separate WM_CHAR Enter step in the broker',async()=>{
  for(const settings of [{className:'CMoTTY',processName:'MoTTY'},{className:'PuTTY',processName:'putty'},{className:'Edit'}]){
    const {backend,state}=setup(settings);const target=await backend.pick();
    const tasks=[];
    const {done}=enqueue(backend,target.id,{}, {setTimer(fn){return tasks.push(fn);}});
    const messages=[];
    while(tasks.length){tasks.shift()();await new Promise(resolve=>setImmediate(resolve));messages.push(state.messages.length);}
    assert.deepEqual(messages,[0,1,2]);assert.deepEqual(state.keys,[]);assert.deepEqual(state.activations,[]);
    assert.deepEqual(state.messages.map(({h,msg,wp})=>[h,msg,wp]),[[10,0x102,65],[10,0x102,13]]);
    assert.equal((await done).delivery.enterStatus,'background-message');
  }
});

test('diagnostic sink failures do not change foreground delivery',async()=>{
  const {backend,state}=terminalFixture({record(){throw new Error('log unavailable');}});
  const target=await backend.pick();const result=await enqueue(backend,target.id).done;
  assert.equal(result.type,'completed');assert.deepEqual(state.keys,[65,13]);assert.deepEqual(state.activations,[1]);
});
