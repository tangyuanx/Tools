import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
const {createDeliveryLog}=createRequire(import.meta.url)('../electron/native/windows-delivery-log.cjs');

const name='command-delivery.jsonl';
async function fixture(t){
  const dir=await mkdtemp(path.join(tmpdir(),'delivery-log-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('Windows delivery diagnostics serialize only whitelist fields and values',async t=>{
  const directory=await fixture(t),log=createDeliveryLog(directory);
  const sensitive='private-command C:\\private\\secrets.txt private-tab abc-session-id';
  log.record({
    kind:'windows-terminal',phase:'enter',body:'possible',outcome:'failed',enterStatus:'uncertain',
    reason:'input-incomplete',length:17,enter:true,lastCharToEnterMs:3.63333,uiaCheck:'passed',uiaMs:2,
    focusCheck:'passed',enterFocusMs:0.2,modifiers:0,layoutLanguageId:0x0409,enterScan:28,enterExpected:2,enterInserted:1,
    command:sensitive,title:sensitive,tabName:sensitive,path:sensitive,error:new Error(sensitive),targetId:sensitive,
    sessionKey:sensitive,pid:12345,keyboardLayout:0xdead0409,lastCharacterAt:1234,
  });
  log.record({kind:sensitive,phase:sensitive,reason:sensitive,layoutLanguageId:0xdead0409,enterScan:'28',length:'17',enter:sensitive,focusMs:Infinity});
  await log.flush();
  const data=await readFile(path.join(directory,name),'utf8');
  assert.ok(!data.includes(sensitive));
  const [first,second]=data.trim().split('\n').map(JSON.parse);
  assert.ok(Number.isInteger(first.at));
  delete first.at;delete second.at;
  assert.deepEqual(first,{
    v:1,kind:'windows-terminal',phase:'enter',body:'possible',enterStatus:'uncertain',reason:'input-incomplete',outcome:'failed',
    uiaCheck:'passed',focusCheck:'passed',length:17,enter:true,modifiers:0,layoutLanguageId:0x0409,enterScan:28,
    enterExpected:2,enterInserted:1,lastCharToEnterMs:3.633,uiaMs:2,enterFocusMs:0.2,
  });
  assert.deepEqual(second,{v:1});
});

test('Windows delivery diagnostics rotate at the byte limit and retain only the previous file',async t=>{
  const directory=await fixture(t),maxBytes=380,log=createDeliveryLog(directory,{maxBytes});
  for(let length=1;length<=32;length++)log.record({kind:'windows-terminal',phase:'finish',length,enter:true,outcome:'completed'});
  await log.flush();
  assert.deepEqual((await readdir(directory)).sort(),[name,name+'.1']);
  const lengths=[];
  for(const file of [name+'.1',name]){
    const filename=path.join(directory,file);
    assert.ok((await stat(filename)).size<=maxBytes);
    const entries=(await readFile(filename,'utf8')).trim().split('\n').map(JSON.parse);
    lengths.push(...entries.map(entry=>entry.length));
  }
  assert.deepEqual(lengths,Array.from({length:lengths.length},(_,index)=>33-lengths.length+index));
  assert.ok(lengths[0]>1);
});

test('Windows delivery diagnostics bound the pending buffer and isolate filesystem failures',async t=>{
  const directory=await fixture(t),log=createDeliveryLog(directory);
  const filename=path.join(directory,name);
  await mkdir(filename);
  log.record({length:1});await log.flush();
  await rm(filename,{recursive:true});
  // Oversized files from an interrupted or external write are discarded on next use.
  await writeFile(filename,Buffer.alloc(256*1024+1));
  await writeFile(filename+'.1',Buffer.alloc(256*1024+1));
  for(let length=1;length<=1000;length++)log.record({length});
  await log.flush();
  const lines=(await readFile(filename,'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(lines.length,128);assert.equal(lines.at(-1).length,128);
  assert.deepEqual(await readdir(directory),[name]);
});
