function installActionWorker() {
(function(){'use strict';const A=self.actions;
self.onmessage=e=>{const m=e.data;if(m.type!=='execute')return;try{
 const c={obs:m.observation,dt:m.dt,memory:{objects:{},ball:null}};const i=m.intent;let kick=A.zeroKick();
 if(c.obs.visibleObjects.some(o=>o.type==='ball')){
 if(i.type==='shoot')kick=A.shoot(c,i.target,i.arrivalSeconds);
 if(i.type==='pass')kick=A.pass(c,i.target??i.targetId,i.arrivalSeconds);
 if(i.type==='stopBall')kick=A.stopBall(c);
 if(i.type==='dribble')kick=A.dribble(c,i.target,i.arrivalMs).kick;
 }
 if(!kick||![kick.x,kick.y,kick.z].every(Number.isFinite))throw Error('Action 回傳非法向量');
 self.postMessage({id:m.id,kick});
}catch(e){self.postMessage({id:m.id,error:String(e)});}};})();
}
