function installBasicActions() {
// Shared action API, one instance per player worker. No tactical decisions.
(function(){
'use strict';
const zero=()=>({x:0,z:0}), zeroKick=()=>({x:0,y:0,z:0});
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const pos=t=>t.position||t;
function resolve(c,t){if(typeof t==='string'||typeof t==='number')return c.obs.visibleObjects.find(o=>o.id===t||o.id==='player_'+t)||c.memory.objects?.[t]||(t==='ball'?c.memory.ball:null);return t;}
function ball(c){return c.obs.visibleObjects.find(o=>o.type==='ball')||c.memory.ball;}
function force(c,v){const m=c.obs.ballMass, impulse=c.obs.physics.kickImpulseSeconds;const f={x:v.x*m/impulse,y:(v.y||0)*m/impulse,z:v.z*m/impulse};const n=Math.hypot(f.x,f.y,f.z);const k=n?Math.min(1,c.obs.self.maxKickForce/n):0;return {x:f.x*k,y:f.y*k,z:f.z*k};}
function full(c,t,elevation=0){const b=ball(c);t=resolve(c,t);if(!b||!t)return zeroKick();const q=pos(t),dx=q.x-b.position.x,dz=q.z-b.position.z,d=Math.hypot(dx,dz);if(!d)return zeroKick();const f=c.obs.self.maxKickForce;return {x:dx/d*f*Math.cos(elevation),y:f*Math.sin(elevation),z:dz/d*f*Math.cos(elevation)};}
function directionLimit(c,x,z){const s=c.obs.self,f=c.obs.physics.directionalSpeedFactors;const i=Math.acos(clamp(x*Math.sin(s.facing)+z*Math.cos(s.facing),-1,1))/(Math.PI/4),j=Math.min(3,Math.floor(i));return s.maxRunSpeed*(f[j]+(f[j+1]-f[j])*(i-j));}
self.actions={
 zero,zeroKick,resolve,ball,force,
 turn(c,target,options={}){if(options.delta!==undefined)return wrap(options.delta);if(options.angle!==undefined)return wrap(options.angle-c.obs.self.facing);target=resolve(c,target);if(!target)return 0;const p=pos(target),s=c.obs.self;return wrap(Math.atan2(p.x-s.position.x,p.z-s.position.z)-s.facing);},
 move(c,target,arrivalMs=0,options={}){target=resolve(c,target);if(!target)return zero();const s=c.obs.self,p=pos(target),dx=p.x-s.position.x,dz=p.z-s.position.z,d=Math.hypot(dx,dz);if(d<1e-9)return zero();const x=dx/d,z=dz/d,limit=directionLimit(c,x,z);const speed=Math.min(limit,arrivalMs>0?d/(arrivalMs/1000):Infinity,options.speed??Infinity,limit*(options.effort??1));if(options.coast&&Math.hypot(s.velocity.x,s.velocity.z)>speed)return zero();return {x:x*speed/limit,z:z*speed/limit};},
 shoot(c,target,arrivalSeconds){
   const b=ball(c),q=resolve(c,target);if(!b||!q)return zeroKick();
   const p=pos(q);
   // Basic shooting aims geometrically; no ballistic/time compensation.
   if(!Number.isFinite(p.y))return full(c,p,Math.atan2(12,75));
   const dx=p.x-b.position.x,dy=p.y-b.position.y,dz=p.z-b.position.z;
   const n=Math.hypot(dx,dy,dz);if(n<1e-9)return zeroKick();
   const f=c.obs.self.maxKickForce;
   return {x:f*dx/n,y:f*dy/n,z:f*dz/n};
 },
 pass(c,target,arrivalSeconds){return full(c,target,0);},
 stopBall(c,options={}){const b=ball(c);if(!b)return zeroKick();return force(c,{x:-b.velocity.x,y:-(b.velocity.y||0),z:-b.velocity.z});},
 dribble(c,target,arrivalMs,options={}){const b=ball(c);target=resolve(c,target);if(!b||!target||!(arrivalMs>0))return {move:zero(),kick:zeroKick(),turn:0};const p=pos(target),s=c.obs.self,dx=p.x-s.position.x,dz=p.z-s.position.z,d=Math.hypot(dx,dz),t=arrivalMs/1000;const speed=Math.min(s.maxRunSpeed,d/t),lead=options.lead??0.55;const q={x:p.x+(d?dx/d*lead:0),z:p.z+(d?dz/d*lead:0)};const bx=q.x-b.position.x,bz=q.z-b.position.z;const k=-60*Math.log(c.obs.physics.frictionCoefficient),factor=k/(1-Math.exp(-k*t));const vx=options.ballVelocity?.x??bx*factor,vz=options.ballVelocity?.z??bz*factor;return {move:this.move(c,p,arrivalMs,{speed}),kick:force(c,{x:vx-b.velocity.x,y:-(b.velocity.y||0),z:vz-b.velocity.z}),turn:this.turn(c,p)};}
};
})();

}
