'use strict';
const {EventEmitter}=require('node:events');
const {randomUUID}=require('node:crypto');

// The queue owns the frozen snapshot. The renderer can only pause, resume or stop it.
class SendQueue extends EventEmitter {
  constructor(backend,{clock=()=>Date.now(),setTimer=setTimeout,clearTimer=clearTimeout}={}) {
    super();Object.assign(this,{backend,clock,setTimer,clearTimer});this.run=null;this.activeSteps=new Set();this.stopPromise=null;
  }
  start({commands,targetId,interval=500,characterInterval=2,rounds=1,enter=true,firstDeadline}) {
    if(this.run||this.stopPromise||this.activeSteps.size)throw new Error('当前发送任务尚未结束，请稍后再试');
    if(!Array.isArray(commands)||!commands.length||commands.length>10000||commands.some(c=>typeof c!=='string'||!c.trim()||c.length>100000||/[\r\n\0]/u.test(c)))throw new Error('发送内容无效');
    if(commands.reduce((bytes,c)=>bytes+Buffer.byteLength(c,'utf8'),0)>20*1024*1024)throw new Error('发送内容不能超过 20 MB');
    if(typeof targetId!=='string'||!this.backend.hasTarget(targetId))throw new Error('请选择有效的目标输入区');
    if(!Number.isInteger(interval)||interval<50||interval>600000)throw new Error('发送间隔需在 50–600000 ms 之间');
    if(!Number.isInteger(characterInterval)||characterInterval<0||characterInterval>1000)throw new Error('字符间隔需在 0–1000 ms 之间');
    if(rounds!=='loop'&&(!Number.isInteger(rounds)||rounds<1||rounds>100000))throw new Error('重复次数需在 1–100000 之间');
    const r={id:randomUUID(),commands:Object.freeze([...commands]),targetId,interval,characterInterval,firstDeadline,rounds:rounds==='loop'?Infinity:rounds,enter:!!enter,index:0,round:0,char:0,total:0,phase:'prepare',paused:false,timer:null,remaining:0,deadline:0,busy:false,restore:null};
    this.run=r;this.publish('started');this.schedule(0);return {id:r.id};
  }
  state(type,error,r=this.run){
    if(!r)return null;
    const state={type,id:r.id,index:r.index,commandCount:r.commands.length,round:r.round+1,rounds:Number.isFinite(r.rounds)?r.rounds:null,total:r.total,paused:r.paused,waiting:r.waiting,error};
    const delivery=r.delivery||(type==='completed'?r.lastDelivery:null);
    if(delivery){
      const {phase,body,enterStatus,reason,modifiers,bodyBytes}=delivery;
      state.delivery={phase,body,enterStatus,reason,modifiers};
      if(bodyBytes!==undefined)state.delivery.bodyBytes=bodyBytes;
    }
    return state;
  }
  publish(type,error){const state=this.state(type,error);if(state)this.emit('state',state);}
  schedule(ms){const r=this.run;if(!r||r.paused)return;r.remaining=ms;r.deadline=this.clock()+ms;r.timer=this.setTimer(()=>{r.timer=null;void this.step(r);},ms);}
  async step(r){
    if(this.run!==r||r.paused||r.busy)return;r.busy=true;
    r.busyDone=new Promise(resolve=>r.resolveBusy=resolve);this.activeSteps.add(r);
    const expiresAt=r.total===0?r.firstDeadline:undefined;
    const onWaiting=reason=>{
      if(r.waiting===reason)return;
      r.waiting=reason;
      if(this.run===r)this.publish('progress');
    };
    try {
      if(r.phase==='prepare') {
        if(expiresAt!==undefined&&this.clock()>expiresAt)throw new Error('已超过本次定时发送的等待期限，未投递');
        r.units=Array.from(r.commands[r.index]);
        r.delivery=this.backend.createDelivery?.(r.targetId,r.units.length,r.enter);
        r.restore=await this.backend.prepare(r.targetId,r.delivery,{expiresAt,onWaiting,now:this.clock});
        if(this.run!==r){await this.backend.finish(r.targetId,r.restore);return;}
        r.phase=r.restore?.lineDelivery==='pipe'||(r.restore?.lineDelivery==='native'&&r.characterInterval===0)?'line':'typing';
      } else if(r.phase==='line') {
        if(expiresAt!==undefined&&this.clock()>expiresAt)throw new Error('已超过本次定时发送的等待期限，未投递');
        await this.backend.line(r.targetId,r.commands[r.index],r.delivery,{enter:r.enter,characterInterval:r.characterInterval,expiresAt,onWaiting});
        if(this.run!==r){if(r.delivery)r.delivery.phase='finish';r.total++;r.index++;return;}
        r.phase='finish';
        r.lineComplete=true;
      } else if(r.phase==='typing') {
        if(r.char===0&&expiresAt!==undefined&&this.clock()>expiresAt)throw new Error('已超过本次定时发送的等待期限，未投递');
        const last=r.char===r.units.length-1;
        await this.backend.character(r.targetId,r.units[r.char],r.delivery,last);if(this.run!==r)return;r.char++;
        if(last)r.phase='finish';
        // Windows foreground input can continue in this step while still
        // checking the target again before Enter. A pause keeps the boundary.
        if(!(last&&r.enter&&r.restore?.inlineEnter&&!r.paused))return this.advance(r);
      } else if(r.phase==='wait') {r.phase='prepare';}
      if(r.phase==='finish'&&(!r.paused||r.lineComplete)){
        if(r.enter&&!r.lineComplete)await this.backend.enter(r.targetId,r.delivery);
        if(this.run!==r)return;
        if(r.delivery)r.delivery.phase='finish';
        r.total++;r.index++;r.char=0;r.lineComplete=false;
        await this.backend.finish(r.targetId,r.restore);if(this.run!==r)return;r.restore=null;
        this.recordDelivery(r,'completed');
        if(r.index===r.commands.length){r.index=0;r.round++;}
        if(r.round>=r.rounds){const done=this.state('completed');this.run=null;this.emit('state',done);return;}
        r.phase='wait';
      }
      this.advance(r);
    } catch(error) {
      if(this.run!==r)return;
      if(error.code==='FOCUS_WAIT'&&r.phase==='typing'&&r.char===0&&r.delivery?.body==='none'){
        try{await this.backend.finish(r.targetId,r.restore);}catch{}
        r.restore=null;r.phase='prepare';onWaiting('focus');this.advance(r);return;
      }
      if(r.delivery?.reason==='none')r.delivery.reason='unexpected';
      const failed=this.state('failed',String(error.message||error));this.run=null;
      this.recordDelivery(r,'failed');
      try{await this.backend.finish(r.targetId,r.restore,{failed:true});}catch{}
      this.emit('state',failed); // Never retry a possibly delivered character or Enter.
    } finally {r.busy=false;this.activeSteps.delete(r);r.resolveBusy();}
  }
  advance(r){
    if(this.run!==r)return;
    this.publish('progress');
    if(this.run!==r)return;
    // Only adjacent characters and commands receive their configured delay.
    const delay=r.phase==='wait'?r.interval:r.phase==='typing'&&r.char>0?r.characterInterval:0;
    if(r.paused)r.remaining=delay;else this.schedule(delay);
  }
  recordDelivery(r,outcome){
    if(!r.delivery)return;
    r.lastDelivery=r.delivery;r.delivery=null;
    try{this.backend.recordDelivery?.(r.lastDelivery,outcome);}catch{}
  }
  pause(){const r=this.run;if(!r||r.paused)return;r.remaining=Math.max(0,r.deadline-this.clock());if(r.timer!==null)this.clearTimer(r.timer);r.timer=null;r.paused=true;this.publish('paused');}
  resume(){const r=this.run;if(!r||!r.paused)return;r.paused=false;this.publish('resumed');if(!r.busy)this.schedule(r.remaining);}
  stop(){
    if(this.stopPromise)return this.stopPromise;
    const r=this.run;this.run=null;
    if(r?.timer!==null&&r?.timer!==undefined)this.clearTimer(r.timer);
    const pending=[...this.activeSteps].map(step=>step.busyDone);
    this.stopPromise=(async()=>{
      if(r)try{await this.backend.finish(r.targetId,r.restore);}catch{}
      // Native resources must remain alive until all outstanding calls have settled.
      await Promise.all(pending);
      if(r){
        if(r.delivery?.reason==='none'&&r.delivery.phase!=='finish')r.delivery.reason='cancelled';
        const stopped=this.state('stopped',undefined,r);
        this.recordDelivery(r,'cancelled');
        this.emit('state',stopped);
        return stopped;
      }
    })().finally(()=>{this.stopPromise=null;});
    return this.stopPromise;
  }
}
module.exports={SendQueue};
