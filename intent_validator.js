function validateIntent(raw,obs){
 const point=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z)&&Math.abs(p.x)<=52.5&&Math.abs(p.z)<=34?{x:p.x,z:p.z}:null;
 if(raw==null)return null;
 if(typeof raw!=='object')throw Error('非法球動作');
 if(!raw.type){if(raw.x===0&&raw.y===0&&raw.z===0)return null;throw Error('Brain 禁止直接施力');}
 if(raw.type==='pass'||raw.type==='shoot'){
 const seconds=raw.arrivalSeconds;
 if(seconds!==undefined&&(!Number.isFinite(seconds)||seconds<=0))return null;
 if(raw.target!==undefined){const target=point(raw.target);if(!target)return null;
 if(raw.type==='shoot'){
   const y=raw.target.y;
   if(y===undefined&&seconds===undefined)return {type:'shoot',target}; // legacy shot
   if(!Number.isFinite(y)||y<0||y>50)return null;
   target.y=y;
 }
 return {type:raw.type,target,arrivalSeconds:seconds};}
 if(raw.type!=='pass'||seconds!==undefined)return null;
 const id=raw.targetId; if(typeof id!=='string'||!obs.visibleObjects.some(o=>o.id===id&&o.type==='player'&&o.team===obs.self.team))return null;
 return {type:'pass',targetId:id};}
 if(raw.type==='stopBall')return {type:'stopBall'};
 if(raw.type==='dribble'){
 const target=point(raw.target);if(!target)return null;
 if(!Number.isFinite(raw.arrivalMs)||raw.arrivalMs<100||raw.arrivalMs>10000)return null;
 return {type:'dribble',target,arrivalMs:raw.arrivalMs};}
 throw Error('未知球動作');
}
