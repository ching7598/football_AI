/*
SKILL_PROFILE_START
{"name":"精準短傳"}
SKILL_PROFILE_END
*/
(function(){
'use strict';
const A=self.actions;
A.pass=function(c,target,arrivalSeconds){
 const b=A.ball(c),q=A.resolve(c,target);if(!b||!q)return A.zeroKick();
 const p=q.position||q,dx=p.x-b.position.x,dz=p.z-b.position.z,d=Math.hypot(dx,dz);if(d<1e-8)return A.zeroKick();
 const k=-60*Math.log(c.obs.physics.frictionCoefficient);
 // Ground-ball model: requested time is measured from the kick.
 const speed=Number.isFinite(arrivalSeconds)&&arrivalSeconds>0
   ? (Math.abs(k)<1e-9?d/arrivalSeconds:k*d/(-Math.expm1(-k*arrivalSeconds)))
   : 2+k*d;
 // Prefer exact direction; if full desired speed is infeasible, solve for the fastest reachable velocity on the target ray.
 const ux=dx/d,uz=dz/d,v=b.velocity,along=v.x*ux+v.z*uz,perp2=Math.max(0,v.x*v.x+v.z*v.z-along*along);
 const cap=c.obs.self.maxKickForce*c.obs.physics.kickImpulseSeconds/c.obs.ballMass;
 const room=cap*cap-perp2;
 let desired=speed;
 if(room>=0){const r=Math.sqrt(room),lo=along-r,hi=along+r;if(hi>=0)desired=Math.max(0,lo,Math.min(speed,hi));}
 return A.force(c,{x:ux*desired-v.x,y:0,z:uz*desired-v.z});
};
})();
