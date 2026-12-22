'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');

const FILE_NAME='command-delivery.jsonl';
const MAX_BYTES=256*1024;
const MAX_PENDING=128;
const checks=['passed','failed'];
const enums={
  kind:['terminal-pipe','windows-terminal','classic-console','moba','putty','edit','uia','foreground','unknown'],
  phase:['prepare','body','enter','finish'],
  body:['none','possible','uncertain','partial','written'],
  enterStatus:['disabled','pending','rejected','uncertain','windows-input','background-message','pipe-written'],
  reason:['none','cancelled','target','prepare','uia','focus','modifiers','layout','input-incomplete','input-rejected','background-message','background-permission','pipe-rejected','pipe-partial','pipe-unknown','unexpected'],
  outcome:['completed','failed','cancelled'],
  uiaCheck:checks,focusCheck:checks,enterUiaCheck:checks,enterFocusCheck:checks,
};
const integers={
  length:100000,bodyBytes:16*1024,modifiers:15,layoutLanguageId:0xffff,enterScan:0xffff,
  bodyExpected:200000,bodyInserted:200000,enterExpected:2,enterInserted:2,
  uiaChecks:100003,focusChecks:100003,
};
const durations=['lastCharToEnterMs','lastCharToEnterStopMs','uiaMs','focusMs','enterUiaMs','enterFocusMs'];

function encode(event){
  const entry={v:1,at:Date.now()};
  if(typeof event.enter==='boolean')entry.enter=event.enter;
  for(const [name,allowed] of Object.entries(enums)){
    if(allowed.includes(event[name]))entry[name]=event[name];
  }
  for(const [name,max] of Object.entries(integers)){
    const value=event[name];
    if(Number.isInteger(value)&&value>=0&&value<=max)entry[name]=value;
  }
  for(const name of durations){
    const value=event[name];
    if(Number.isFinite(value)&&value>=0&&value<Number.MAX_SAFE_INTEGER/1000)entry[name]=Math.round(value*1000)/1000;
  }
  return Buffer.from(JSON.stringify(entry)+'\n');
}

function createDeliveryLog(directory,{maxBytes=MAX_BYTES}={}){
  const file=path.join(directory,FILE_NAME),previous=file+'.1';
  const pending=[];
  let writing=null;
  async function fileSize(name){
    try{return (await fs.stat(name)).size;}catch(error){if(error.code!=='ENOENT')throw error;return 0;}
  }
  async function drain(){
    try{
      let size=await fileSize(file);
      if(size>maxBytes){await fs.rm(file);size=0;}
      if(await fileSize(previous)>maxBytes)await fs.rm(previous);
      while(pending.length){
        const line=pending.shift();
        if(size+line.length>maxBytes){
          await fs.rm(previous,{force:true});
          await fs.rename(file,previous);
          size=0;
        }
        await fs.appendFile(file,line,{mode:0o600});
        size+=line.length;
      }
    }catch{pending.length=0;}
    finally{writing=null;}
  }
  return {
    record(event){
      try{
        if(pending.length>=MAX_PENDING)return;
        const line=encode(event);
        if(line.length>maxBytes)return;
        pending.push(line);
        writing??=drain();
      }catch{}
    },
    async flush(){await writing;},
  };
}
module.exports={createDeliveryLog};
