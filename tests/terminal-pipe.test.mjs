import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:net';
import {once} from 'node:events';

const require=createRequire(import.meta.url);
const {createTerminalClient}=require('../electron/native/terminal-pipe.cjs');
const instance='a'.repeat(32),capability='b'.repeat(43);
const binding={status:'bound',instance,capability,label:'隔离会话',maxLineBytes:16384};
const zero=code=>({status:'not-written',bodyBytes:0,cr:false,code});
const complete=(text,cr)=>({status:'written',bodyBytes:Buffer.byteLength(text),cr});
const hit={window:'100',x:-12,y:90};

async function pipeFixture(t,respond,pid=process.pid,claim={status:'claimed'}){
  const requests=[],connections=new Set();
  const server=createServer(socket=>{
    connections.add(socket);
    socket.on('error',()=>{});
    socket.on('close',()=>connections.delete(socket));
    let data='';
    socket.setEncoding('utf8');
    socket.on('data',chunk=>{
      data+=chunk;
      if(!data.endsWith('\n'))return;
      const request=JSON.parse(data);data='';requests.push(request);
      const answer=request.op==='claim'?claim:respond(request);
      if(answer===null)socket.destroy();
      else if(answer)socket.write(JSON.stringify({v:1,id:request.id,...answer})+'\n');
    });
  });
  t.after(async()=>{
    for(const socket of connections)socket.destroy();
    await new Promise(resolve=>server.close(resolve));
  });
  server.listen(`\\\\.\\pipe\\orca-terminal-tools-v1-${pid}`);
  await once(server,'listening');
  return {client:createTerminalClient(),owner:{pid,isCurrent:()=>true},requests};
}

test('local pipe binds the hit and sends a single complete frame to that instance for each line',{skip:process.platform!=='win32'},async t=>{
  const f=await pipeFixture(t,r=>r.op==='bind'?binding:complete(r.text,r.cr));
  const grant=await f.client.bind(f.owner,hit);
  assert.equal(grant.label,'隔离会话');
  const send=(text,enter,characterInterval)=>f.client.sendLine(grant,text,{enter,characterInterval,signal:new AbortController().signal});
  assert.deepEqual(await send('a中😀',true,0),complete('a中😀',true));
  assert.deepEqual(await send('第二行',false,12),complete('第二行',false));
  assert.deepEqual(f.requests.map(({op,window,x,y,text,cr,characterInterval,instance:i,capability:c})=>[op,window,x,y,text,cr,characterInterval,i,c]),[
    ['bind','100',-12,90,undefined,undefined,undefined,undefined,undefined],
    ['claim',undefined,undefined,undefined,undefined,undefined,undefined,instance,capability],
    ['write-line',undefined,undefined,undefined,'a中😀',true,0,instance,capability],
    ['write-line',undefined,undefined,undefined,'第二行',false,12,instance,capability],
  ]);
  assert.notEqual(f.requests[2].id,f.requests[3].id);
  assert.deepEqual(await send('a'.repeat(16385),true,0),zero('invalid'));
  assert.equal(f.requests.length,4);
});

test('pipe whose server PID differs from the dragged process is rejected before any request',{skip:process.platform!=='win32'},async t=>{
  const f=await pipeFixture(t,()=>binding,process.pid+1);
  await assert.rejects(f.client.bind(f.owner,hit),{code:'stale'});
  assert.equal(f.requests.length,0);
});

test('only explicit zero-write busy is retried and reuses the same request ID',{skip:process.platform!=='win32'},async t=>{
  let attempts=0;
  const f=await pipeFixture(t,r=>r.op==='bind'?binding:++attempts===1?zero('busy'):complete(r.text,r.cr));
  const grant=await f.client.bind(f.owner,hit);
  let waited=0;
  const result=await f.client.sendLine(grant,'abc',{enter:true,characterInterval:0,signal:new AbortController().signal,onWait:()=>waited++});
  assert.deepEqual(result,complete('abc',true));
  assert.equal(waited,1);
  assert.deepEqual(f.requests[2],f.requests[3]);
});

test('Stop during zero-write busy never sends the line a second time',{skip:process.platform!=='win32'},async t=>{
  const f=await pipeFixture(t,r=>r.op==='bind'?binding:zero('busy'));
  const grant=await f.client.bind(f.owner,hit);
  const controller=new AbortController();
  const outcome=await f.client.sendLine(grant,'abc',{enter:true,characterInterval:0,signal:controller.signal,onWait:()=>controller.abort()});
  assert.deepEqual(outcome,zero('cancelled'));
  assert.deepEqual(f.requests.map(r=>r.op),['bind','claim','write-line']);
});

test('missing local pipe reports unsupported to the binding UI',{skip:process.platform!=='win32'},async()=>{
  const client=createTerminalClient();
  await assert.rejects(client.bind({pid:process.pid,isCurrent:()=>true},hit),{code:'unsupported'});
});

test('Stop settles the current write on a second connection and keeps the known prefix',{skip:process.platform!=='win32'},async t=>{
  const controller=new AbortController();
  const partial={status:'partial',bodyBytes:1,cr:false};
  const f=await pipeFixture(t,r=>{
    if(r.op==='bind')return binding;
    if(r.op==='cancel')return {...partial,requestId:r.requestId};
    controller.abort();
  });
  const grant=await f.client.bind(f.owner,hit);
  const result=await f.client.sendLine(grant,'abc',{enter:true,characterInterval:15,signal:controller.signal});
  assert.deepEqual(result,partial);
  assert.deepEqual(f.requests.map(r=>r.op),['bind','claim','write-line','cancel']);
  assert.equal(f.requests[3].requestId,f.requests[2].id);
});

test('dropped response is uncertain and only cancellation is sent afterwards',{skip:process.platform!=='win32'},async t=>{
  const f=await pipeFixture(t,r=>r.op==='bind'?binding:null);
  const grant=await f.client.bind(f.owner,hit);
  const result=await f.client.sendLine(grant,'abc',{enter:true,characterInterval:0,signal:new AbortController().signal});
  assert.deepEqual(result,{status:'unknown'});
  assert.deepEqual(f.requests.map(r=>r.op),['bind','claim','write-line','cancel']);
});

test('a rejected claim never becomes a Tools binding',{skip:process.platform!=='win32'},async t=>{
  const f=await pipeFixture(t,r=>r.op==='bind'?binding:{status:'revoked'},process.pid,zero('stale'));
  await assert.rejects(f.client.bind(f.owner,hit),{code:'stale'});
  assert.deepEqual(f.requests.slice(0,2).map(r=>r.op),['bind','claim']);
  assert.equal(f.requests.some(r=>r.op==='write-line'),false);
});
