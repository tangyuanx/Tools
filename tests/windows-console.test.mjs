import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);

test('classic conhost receives Unicode and one physical Enter only when enabled, with focus and pointer protection',
  {skip:process.platform!=='win32'||process.env.TOOLS_WINDOWS_DESKTOP_TEST!=='1',timeout:40000},async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cmd-send-conhost-'));
  const readyFile=path.join(dir,'ready'),recordsFile=path.join(dir,'records'),errorFile=path.join(dir,'error');
  const system32=path.join(process.env.SystemRoot,'System32');
  const fixture=fileURLToPath(new URL('fixtures/windows-console.ps1',import.meta.url));
  // The fixture allocates a separate console after detaching from any launcher console.
  const child=spawn(path.join(system32,'WindowsPowerShell/v1.0/powershell.exe'),[
    '-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fixture],{
    windowsHide:false,stdio:['ignore','ignore','pipe'],env:{...process.env,TOOLS_CONSOLE_READY:readyFile,TOOLS_CONSOLE_RECORDS:recordsFile,TOOLS_CONSOLE_ERROR:errorFile},
  });
  let spawnError,backend,stderr='';
  child.once('error',error=>{spawnError=error;});
  child.stderr.on('data',buffer=>stderr+=buffer);
  const read=async file=>fs.readFile(file,'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;});
  async function waitFor(fn,message){
    const deadline=Date.now()+10000;
    do{
      if(spawnError)throw spawnError;
      const error=await read(errorFile);if(error)throw new Error(error);
      const result=await fn();if(result)return result;
      await delay(25);
    }while(child.exitCode===null&&Date.now()<deadline);
    throw new Error(`${message} (exit ${child.exitCode ?? child.signalCode ?? 'pending'})${stderr ? `\n${stderr.trim()}` : ''}`);
  }
  async function records(){
    const lines=(await read(recordsFile)).split('\n');
    lines.pop(); // Ignore an append still in progress.
    return lines.map(line=>JSON.parse(line));
  }
  try{
    const ready=await waitFor(async()=>{const contents=await read(readyFile);return contents&&JSON.parse(contents);},'The classic console fixture did not start');
    assert.equal(ready.pid,child.pid,'Only the newly allocated fixture console may receive input');
    const handle=BigInt(ready.handle);
    const koffi=require('koffi'),user=koffi.load('user32.dll'),hwnd=koffi.as(handle,'void *');
    const point=koffi.struct('ConsoleFixturePoint',{x:'int32_t',y:'int32_t'});
    const clientToScreen=user.func('int __stdcall ClientToScreen(void *window, _Inout_ ConsoleFixturePoint *point)');
    const cursor=user.func('int __stdcall GetCursorPos(_Out_ ConsoleFixturePoint *point)');
    const move=user.func('int __stdcall SetCursorPos(int x, int y)');
    const visible=user.func('int __stdcall IsWindowVisible(void *window)');
    const className=user.func('int __stdcall GetClassNameW(void *window, _Out_ uint16_t *name, int length)');
    const show=user.func('int __stdcall ShowWindow(void *window, int command)');
    const classBuffer=Buffer.alloc(256),classLength=className(hwnd,classBuffer,128);
    const windowClass=classBuffer.subarray(0,classLength*2).toString('utf16le');
    assert.equal(windowClass,'ConsoleWindowClass','Fixture requires a classic console HWND');
    await waitFor(()=>visible(hwnd)===1,'The fixture console window did not become visible');
    const picked={x:48,y:48},parked={x:72,y:64};
    assert.equal(clientToScreen(hwnd,picked),1);assert.equal(clientToScreen(hwnd,parked),1);
    assert.equal(move(picked.x,picked.y),1);
    backend=require('../electron/native/windows.cjs').createBackend();
    assert.equal(backend.pointerHit().handle,String(handle),'Only the verified fixture may be bound');
    const target=await backend.pick();
    assert.ok(target.sessionKey.endsWith(` · 输入区 ${handle}`),'Binding must keep the exact fixture HWND');
    assert.equal(move(parked.x,parked.y),1);
    const {SendQueue}=require('../electron/queue.cjs');const queue=new SendQueue(backend);
    async function send(command,enter){
      const completion=new Promise(resolve=>{
        const listener=state=>{if(state.type==='completed'||state.type==='failed'){queue.off('state',listener);resolve(state);}};
        queue.on('state',listener);
      });
      queue.start({commands:[command],targetId:target.id,enter,characterInterval:0});
      const result=await completion;assert.equal(result.type,'completed',result.error);
      const current={};assert.equal(cursor(current),1);assert.deepEqual(current,parked);
    }
    await send('A中😀',true);
    await waitFor(async()=>(await records()).length>=5,'Console did not receive Unicode followed by Enter');
    await send('B',false);
    await waitFor(async()=>(await records()).length>=6,'Console did not receive the second command');
    const context=await backend.prepare(target.id);
    show(hwnd,6); // SW_MINIMIZE, so only the fixture loses foreground focus.
    await assert.rejects(backend.enter(target.id),/焦点|不可访问|不可输入/);
    backend.finish(target.id,context);
    const received=(await records());
    assert.deepEqual(received.map(([char])=>char),[65,0x4e2d,0xd83d,0xde00,13,66]);
    assert.deepEqual(received.filter(([,vk])=>vk===13),[[13,13,0x1c]]);
  }finally{
    backend?.dispose();
    if(child.pid&&child.exitCode===null&&child.signalCode===null){const exit=once(child,'exit');child.kill();await exit;}
    await fs.rm(dir,{recursive:true,force:true});
  }
});
