'use strict';
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {performance}=require('node:perf_hooks');

const VERSION=1;
const MAX_LINE_BYTES=16*1024;
const MAX_FRAME_BYTES=128*1024;
const BIND_REPLY_MS=60_000;
const WINDOW_REPLY_MS=8000;
const CANCEL_REPLY_MS=2500;
const unavailable=new Map([
  ['unsupported','此 Terminal 版本未提供后台投递。可明确选择前台模式后重新拖选。'],
  ['denied','Terminal 未授权此会话的后台投递'],
  ['no-pane','拖放位置没有唯一的已连接 Terminal 窗格'],
  ['stale','Terminal 会话已关闭或重新连接，请重新授权并绑定'],
  ['review','原会话有部分写入或未知结果，请先核对，再重新授权并绑定'],
  ['busy','Terminal 写入队列繁忙'],
  ['expired','已超过本次发送的等待期限'],
  ['cancelled','发送已取消'],
  ['invalid','Terminal 拒绝了本次请求'],
]);

function protocolError(code){
  return Object.assign(new Error(unavailable.get(code)||'无法确认 Terminal 的后台投递结果'),{code});
}

function createWindowsExchange(koffi=require('koffi')){
  const kernel=koffi.load('kernel32.dll');
  const open=kernel.func('void * __stdcall CreateFileW(const char16_t *name, uint32_t access, uint32_t share, void *security, uint32_t creation, uint32_t flags, void *templateFile)');
  const serverPid=kernel.func('int __stdcall GetNamedPipeServerProcessId(void *pipe, _Out_ uint32_t *pid)');
  const setMode=kernel.func('int __stdcall SetNamedPipeHandleState(void *pipe, const uint32_t *mode, void *maxCollection, void *timeout)');
  const write=kernel.func('int __stdcall WriteFile(void *pipe, const void *data, uint32_t size, _Out_ uint32_t *count, void *overlapped)');
  const read=kernel.func('int __stdcall ReadFile(void *pipe, _Out_ void *data, uint32_t size, _Out_ uint32_t *count, void *overlapped)');
  const close=kernel.func('int __stdcall CloseHandle(void *pipe)');
  const lastError=kernel.func('uint32_t __stdcall GetLastError()');
  return async (owner,message,{signal,timeout,submitted=()=>{}})=>{
    signal?.throwIfAborted();
    const frame=Buffer.from(JSON.stringify(message)+'\n');
    if(frame.length>MAX_FRAME_BYTES)throw protocolError('invalid');
    if(!owner.isCurrent())throw protocolError('stale');
    // Fixed local namespace. Limit server impersonation to identification.
    const handle=open(`\\\\.\\pipe\\orca-terminal-tools-v1-${owner.pid}`,0xc0000000,0,null,3,0x00110000,null);
    const openError=lastError();
    if(!handle||BigInt(koffi.address(handle))===0xffffffffffffffffn){
      throw protocolError(openError===2||openError===3?'unsupported':openError===5?'denied':openError===231?'busy':'transport');
    }
    try{
      const pid=[0];
      if(!serverPid(handle,pid)||pid[0]!==owner.pid||!owner.isCurrent())throw protocolError('stale');
      if(!setMode(handle,[1],null,null))throw protocolError('transport'); // byte mode, PIPE_NOWAIT
      const deadline=performance.now()+timeout;
      let offset=0;
      while(offset<frame.length){
        signal?.throwIfAborted();
        if(performance.now()>=deadline)throw protocolError('transport');
        const count=[0];
        if(!write(handle,frame.subarray(offset),frame.length-offset,count,null))throw protocolError('transport');
        offset+=count[0];
        if(count[0])submitted();
        if(offset<frame.length)await delay(5,undefined,{signal});
      }
      const buffer=Buffer.alloc(4096);
      const decoder=new TextDecoder('utf-8',{fatal:true});
      let response='',size=0;
      while(performance.now()<deadline){
        signal?.throwIfAborted();
        const count=[0];
        if(!read(handle,buffer,buffer.length,count,null)&&lastError()!==232)throw protocolError('transport');
        if(count[0]){
          size+=count[0];
          if(size>MAX_FRAME_BYTES)throw protocolError('transport');
          response+=decoder.decode(buffer.subarray(0,count[0]),{stream:true});
          if(response.endsWith('\n'))return JSON.parse(response);
        }else await delay(5,undefined,{signal});
      }
      throw protocolError('transport');
    }finally{close(handle);}
  };
}

function createTerminalClient({exchange}={}){
  async function call(owner,request,options){
    exchange??=createWindowsExchange();
    const answer=await exchange(owner,{v:VERSION,...request},options);
    if(answer?.v!==VERSION)throw protocolError('unsupported');
    if(answer.id!==request.id)throw protocolError('transport');
    return answer;
  }

  function readOutcome(answer,bytes,enter){
    const {status,code,bodyBytes,cr}=answer;
    if(status==='not-written'&&unavailable.has(code)&&bodyBytes===0&&cr===false)return {status,code,bodyBytes,cr};
    if(status==='written'&&bodyBytes===bytes&&cr===enter)return {status,bodyBytes,cr};
    if(status==='partial'&&Number.isInteger(bodyBytes)&&bodyBytes>0&&bodyBytes<=bytes&&cr===false)return {status,bodyBytes,cr};
    return {status:'unknown'};
  }

  return {
    async bind(owner,hit,{signal}={}){
      const id=randomUUID();
      const answer=await call(owner,{op:'bind',id,window:hit.window,x:hit.x,y:hit.y},{signal,timeout:BIND_REPLY_MS});
      if(answer.status!=='bound')throw protocolError(answer.code);
      const {instance,capability,label,maxLineBytes}=answer;
      if(typeof instance!=='string'||!/^[A-Za-z0-9_-]{16,96}$/.test(instance)||
        typeof capability!=='string'||!/^[A-Za-z0-9_-]{32,128}$/.test(capability)||
        typeof label!=='string'||!Number.isInteger(maxLineBytes)||maxLineBytes<1||maxLineBytes>MAX_LINE_BYTES)throw protocolError('transport');
      try{
        const claimed=await call(owner,{op:'claim',id:randomUUID(),instance,capability},{signal,timeout:CANCEL_REPLY_MS});
        if(claimed.status!=='claimed')throw protocolError(claimed.code);
      }catch(error){
        void call(owner,{op:'revoke',id:randomUUID(),instance,capability},{timeout:CANCEL_REPLY_MS}).catch(()=>{});
        throw error;
      }
      return {owner,instance,capability,label:label.replace(/[\x00-\x1f\x7f]/g,'').slice(0,120),maxLineBytes};
    },
    revoke({owner,instance,capability}){
      return call(owner,{op:'revoke',id:randomUUID(),instance,capability},{timeout:CANCEL_REPLY_MS});
    },
    async sendLine({owner,instance,capability,maxLineBytes},text,{enter,characterInterval,signal,onWait,onActive,expiresAt}){
      const bytes=Buffer.byteLength(text,'utf8');
      if(bytes>maxLineBytes||/[\r\n\0]/u.test(text)||Buffer.from(text,'utf8').toString('utf8')!==text){
        return {status:'not-written',code:'invalid',bodyBytes:0,cr:false};
      }
      const id=randomUUID();
      const deadline=expiresAt??Date.now()+WINDOW_REPLY_MS;
      const request={op:'write-line',id,instance,capability,text,cr:enter,characterInterval,expiresAt:deadline};
      const notWritten=code=>({status:'not-written',code,bodyBytes:0,cr:false});
      const replyTimeout=WINDOW_REPLY_MS+(characterInterval?Array.from(text).length*characterInterval:0);
      while(!signal.aborted&&Date.now()<deadline){
        const pending=new AbortController();
        let submitted=false,cancel,abort;
        const cancelWrite=()=>call(owner,{op:'cancel',id:randomUUID(),requestId:id,instance,capability},{timeout:CANCEL_REPLY_MS})
          .then(answer=>answer.requestId===id&&answer.code!=='busy'?readOutcome(answer,bytes,enter):{status:'unknown'},()=>({status:'unknown'}));
        const stopped=new Promise(resolve=>{
          abort=()=>{
            if(!submitted){pending.abort();resolve(notWritten('cancelled'));return;}
            cancel=cancelWrite();
            resolve(cancel);
          };
          signal.addEventListener('abort',abort,{once:true});
        });
        const written=call(owner,request,{signal:pending.signal,timeout:replyTimeout,submitted:()=>{submitted=true;}})
          .then(answer=>readOutcome(answer,bytes,enter),error=>submitted?{status:'unknown'}:notWritten(unavailable.has(error.code)?error.code:'invalid'));
        let outcome;
        try{
          outcome=await Promise.race([written,stopped]);
          if(outcome.status==='unknown'&&submitted&&!cancel)cancel=cancelWrite();
          if(cancel){
            const cancelled=await cancel;
            if(outcome.status==='unknown'||outcome.code==='busy')outcome=cancelled;
          }
        }finally{signal.removeEventListener('abort',abort);pending.abort();}
        if(outcome.status!=='not-written'||outcome.code!=='busy'){onActive?.();return outcome;}
        onWait?.();
        try{await delay(125,undefined,{signal});}catch{return notWritten('cancelled');}
      }
      return notWritten(signal.aborted?'cancelled':'expired');
    },
  };
}

module.exports={createTerminalClient,createWindowsExchange,protocolError};
