function installBrainAPI() {
// Shared action API, one instance per player worker. No tactical decisions.
(function(){
'use strict';
const zero=()=>({x:0,z:0}), zeroKick=()=>({x:0,y:0,z:0});
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const pos=t=>t.position||t;
function resolve(c,t){if(typeof t==='string'||typeof t==='number')return c.obs.visibleObjects.find(o=>o.id===t||o.id==='player_'+t)||c.memory.objects?.[t]||(t==='ball'?c.memory.ball:null);return t;}
function ball(c){return c.obs.visibleObjects.find(o=>o.type==='ball')||c.memory.ball;}
function directionLimit(c,x,z){const s=c.obs.self,f=c.obs.physics.directionalSpeedFactors;const i=Math.acos(clamp(x*Math.sin(s.facing)+z*Math.cos(s.facing),-1,1))/(Math.PI/4),j=Math.min(3,Math.floor(i));return s.maxRunSpeed*(f[j]+(f[j+1]-f[j])*(i-j));}
self.actions={
 zero,zeroKick,resolve,ball,
 turn(c,target,options={}){if(options.delta!==undefined)return wrap(options.delta);if(options.angle!==undefined)return wrap(options.angle-c.obs.self.facing);target=resolve(c,target);if(!target)return 0;const p=pos(target),s=c.obs.self;return wrap(Math.atan2(p.x-s.position.x,p.z-s.position.z)-s.facing);},
 move(c,target,arrivalMs=0,options={}){target=resolve(c,target);if(!target)return zero();const s=c.obs.self,p=pos(target),dx=p.x-s.position.x,dz=p.z-s.position.z,d=Math.hypot(dx,dz);if(d<1e-9)return zero();const x=dx/d,z=dz/d,limit=directionLimit(c,x,z);const speed=Math.min(limit,arrivalMs>0?d/(arrivalMs/1000):Infinity,options.speed??Infinity,limit*(options.effort??1));if(options.coast&&Math.hypot(s.velocity.x,s.velocity.z)>speed)return zero();return {x:x*speed/limit,z:z*speed/limit};},
 shoot(c,t,arrivalSeconds){t=resolve(c,t);const p=t?.position||t;return {type:'shoot',target:p&&{x:p.x,y:p.y,z:p.z},arrivalSeconds};},
 pass(c,t,arrivalSeconds){
   // Legacy teammate calls remain valid when no time is supplied.
   if(arrivalSeconds===undefined && (typeof t==='string'||t?.id))return {type:'pass',targetId:typeof t==='object'?t.id:t};
   t=resolve(c,t);return {type:'pass',target:t?.position||t,arrivalSeconds};
 },
 stopBall(){return {type:'stopBall'};},
 dribble(c,t,ms){t=resolve(c,t);return {move:this.move(c,t,ms),turn:this.turn(c,t),kick:{type:'dribble',target:t?.position||t,arrivalMs:ms}};}
}; Object.freeze(self.actions);
})();

}
