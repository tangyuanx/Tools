'use strict';
// Independent background targets run concurrently. A complete command owns
// its input area and, when needed, the single system foreground input stream.
class DeliveryBroker {
  constructor(backend){this.backend=backend;this.held=new Set();this.waiters=[];}
  acquire(keys,signal,onWait){
    return new Promise((resolve,reject)=>{
      const item={keys,resolve,reject,signal};
      item.abort=()=>{const i=this.waiters.indexOf(item);if(i>=0)this.waiters.splice(i,1);reject(new Error('发送已取消'));this.pump();};
      if(signal.aborted){item.abort();return;}
      signal.addEventListener('abort',item.abort,{once:true});this.waiters.push(item);this.pump();
      if(this.waiters.includes(item))onWait?.();
    });
  }
  pump(){
    const blocked=new Set();
    for(const item of [...this.waiters]){
      if(item.keys.some(k=>this.held.has(k)||blocked.has(k))){item.keys.forEach(k=>blocked.add(k));continue;}
      this.waiters.splice(this.waiters.indexOf(item),1);item.signal.removeEventListener('abort',item.abort);item.keys.forEach(k=>this.held.add(k));
      let released=false;item.resolve(()=>{if(released)return;released=true;item.keys.forEach(k=>this.held.delete(k));this.pump();});
    }
  }
  channel({onWait,onActive}={}){
    const backend=this.backend,broker=this;let current=null;
    const calls=new Set();
    const track=fn=>{
      const ticket=current;
      const promise=Promise.resolve().then(()=>{
        if(ticket?.closed)throw new Error('发送已取消');
        return fn();
      });
      calls.add(promise);promise.finally(()=>calls.delete(promise)).catch(()=>{});return promise;
    };
    return {
      hasTarget:id=>backend.hasTarget(id),
      createDelivery:(...args)=>backend.createDelivery?.(...args),
      recordDelivery:(...args)=>backend.recordDelivery?.(...args),
      async prepare(id,delivery,{expiresAt,onWaiting,now=Date.now}={}){
        if(current)throw new Error('此发送通道尚未结束');
        const info=backend.deliveryInfo(id,delivery),controller=new AbortController();
        let settle;const t={id,controller,closed:false,native:false,context:null,release:null,ready:new Promise(r=>settle=r),done:null};current=t;
        const waiting=reason=>{onWaiting?.(reason);onWait?.();};
        const options={signal:controller.signal,expiresAt,onWait:waiting};
        try{
          for(;;){
            await backend.waitForTarget?.(id,delivery,options);
            const expired=()=>new Error('已超过本次定时发送的等待期限，未投递');
            const remaining=expiresAt===undefined?undefined:expiresAt-now();
            if(remaining!==undefined&&remaining<=0)throw expired();
            const expiry=remaining===undefined?null:new AbortController();
            const timer=expiry?setTimeout(()=>expiry.abort(),remaining):null;
            try{
              const signal=expiry?AbortSignal.any([controller.signal,expiry.signal]):controller.signal;
              t.release=await broker.acquire(['target:'+info.key,...(info.background?[]:['foreground'])],signal,()=>waiting('resource'));
            }catch(error){if(expiry?.signal.aborted)throw expired();throw error;}
            finally{if(timer!==null)clearTimeout(timer);}
            if(t.closed)throw new Error('发送已取消');
            if(expiresAt!==undefined&&now()>expiresAt)throw expired();
            t.native=true;
            try{t.context=await backend.prepare(id,delivery,options);}
            catch(error){
              if(error.code!=='FOCUS_WAIT'||t.closed)throw error;
              t.native=false;t.release();t.release=null;waiting('focus');continue;
            }
            if(t.closed)throw new Error('发送已取消');
            onWaiting?.(null);onActive?.();
            return {ticket:t,inlineEnter:t.context?.inlineEnter,lineDelivery:t.context?.lineDelivery};
          }
        }finally{settle();}
      },
      line(id,text,delivery,options){
        const signal=current.controller.signal;
        return track(()=>backend.line(id,text,delivery,{...options,signal,
          onWait:()=>{options.onWaiting?.('terminal');onWait?.();},
          onActive:()=>{options.onWaiting?.(null);onActive?.();}}));
      },
      character:(...args)=>track(()=>backend.character(...args)),enter:(...args)=>track(()=>backend.enter(...args)),
      finish(id,context,options){
        const t=context?.ticket||current;if(!t)return Promise.resolve();if(t.done)return t.done;
        t.closed=true;t.controller.abort();
        t.done=(async()=>{
          let finishedContext,error;
          try{
            // Invalidate an in-flight native prepare/verify before waiting for
            // it. Never touch the native target if this channel only queued.
            if(t.native){finishedContext=t.context;try{await backend.finish(id,t.context,options);}catch(e){error=e;}}
            await t.ready;await Promise.allSettled([...calls]);
            if(t.native&&t.context&&t.context!==finishedContext)try{await backend.finish(id,t.context,options);}catch(e){error||=e;}
            if(error)throw error;
          }finally{t.release?.();if(current===t)current=null;}
        })();return t.done;
      }
    };
  }
}
module.exports={DeliveryBroker};
