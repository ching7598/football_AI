/*
SKILL_PROFILE_START
{"name": "節能"}
SKILL_PROFILE_END
*/
(function(){
'use strict';
const norm=(x,z)=>{const n=Math.hypot(x,z)||1;return {x:x/n,z:z/n};};
  // 與目前 human_law.js 的方向速度倍率一致。
  const SPEED_FACTORS = [1, 0.85, 4/7, 10/21, 0.4];
  const MAX_SPEED = 7; // observe 未提供個別 maxRunSpeed，採標準身形。
  const ZERO = () => ({ x: 0, z: 0 });
  const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
  const clamp = (v,a,b) => Math.max(a,Math.min(b,v));

  function directionLimit(self, direction) {
    const dot = direction.x*Math.sin(self.facing) +
                direction.z*Math.cos(self.facing);
    const index = Math.acos(clamp(dot,-1,1))/(Math.PI/4);
    const i = Math.min(3,Math.floor(index));
    return (self.maxRunSpeed || MAX_SPEED)*(SPEED_FACTORS[i]+(SPEED_FACTORS[i+1]-SPEED_FACTORS[i])*(index-i));
  }

  // 降速時先完全停止出力；不改變人體慣性規則。
  function controlMovement(self, move, targetSpeed = Infinity) {
    const length = Math.hypot(move.x,move.z);
    if (length < 1e-9) return ZERO();
    const direction = norm(move.x,move.z);
    const limit = directionLimit(self,direction);
    const target = Math.min(targetSpeed,limit*Math.min(1,length));
    if (Math.hypot(self.velocity.x,self.velocity.z) > target) return ZERO();
    const effort = target/limit;
    return {x:direction.x*effort,z:direction.z*effort};
  }

  function nearestPoint(p,a,b) {
    const x=b.x-a.x, z=b.z-a.z;
    const t=clamp(((p.x-a.x)*x+(p.z-a.z)*z)/(x*x+z*z || 1),0,1);
    return {x:a.x+t*x,z:a.z+t*z};
  }

  function goalPosition(obs,team) {
    const goal=obs.visibleObjects.find(o=>o.type==='goal' && o.team===team);
    return goal ? goal.position : {x:team==='blue'?52.5:-52.5,z:0};
  }

  function tactics(obs,ball,ballPosition) {
    const self=obs.self, p=self.position;
    const v=ball.velocity;
    const own=goalPosition(obs,self.team);
    const enemy=goalPosition(obs,self.team==='blue'?'red':'blue');
    const toward=g=>{
      const d=norm(g.x-ballPosition.x,g.z-ballPosition.z);
      return v.x*d.x+v.z*d.z;
    };
    // 判斷1：任一球門方向速度分量超過 7 m/s。
    if (Math.max(toward(own),toward(enemy))>7) {
      // 僅取足球未來直線在場內的部分，不追逐已經通過的路徑。
      const x=ballPosition.x,z=ballPosition.z;
      const tx=v.x>0?(52.5-x)/v.x:v.x<0?(-52.5-x)/v.x:Infinity;
      const tz=v.z>0?(34-z)/v.z:v.z<0?(-34-z)/v.z:Infinity;
      const endTime=Math.max(0,Math.min(tx,tz));
      const end={x:x+v.x*endTime,z:z+v.z*endTime};
      return {point:nearestPoint(p,ballPosition,end),speed:Infinity,status:'高速球攔截',chase:true};
    }
    // 判斷2、3：只使用合法視野內的球員，不讀取場外資訊。
    const players=obs.visibleObjects.filter(o=>o.type==='player');
    const teammates=players.filter(o=>o.team===self.team);
    const enemies=players.filter(o=>o.team!==self.team);
    const ownDist=distance(p,ballPosition);
    const teammateDist=Math.min(Infinity,...teammates.map(o=>distance(o.position,ballPosition)));
    const enemyDist=Math.min(Infinity,...enemies.map(o=>distance(o.position,ballPosition)));
    if (ownDist<=teammateDist) {
      const slow=self.stamina<self.maxStamina*0.10;
      return {point:ballPosition,speed:slow?2:Infinity,status:slow?'低體力慢速追球':'最近球員全速追球',chase:true};
    }
    // 未看見敵人不代表沒有敵人；此時採保守補防。
    if (enemies.length && teammateDist<enemyDist) return {rest:true,status:'隊友優先追球，停下喘氣'};
    return {point:nearestPoint(p,ballPosition,own),speed:2,status:'低速補防',chase:false};
  }

(self.footballSkills ||= []).push({priority:10,apply({obs,wish,ball,ballPosition,seenBall,mustRest,mayChaseBall}){
const self=obs.self;
if(mustRest)return;
if(!mayChaseBall||!ball)return {move:controlMovement(self,wish.move)};
const plan=tactics(obs,ball,ballPosition);
if(plan.chase&&seenBall&&distance(self.position,ballPosition)<0.9)return {move:controlMovement(self,wish.move)};
if(plan.rest)return {move:ZERO(),kick:{x:0,y:0,z:0},rest:true,status:plan.status};
const dx=plan.point.x-self.position.x,dz=plan.point.z-self.position.z;
const angle=Math.atan2(dx,dz)-self.facing;
return {move:controlMovement(self,Math.hypot(dx,dz)>0.3?norm(dx,dz):ZERO(),plan.speed),kick:{x:0,y:0,z:0},turn:Math.hypot(dx,dz)>0.3?Math.atan2(Math.sin(angle),Math.cos(angle)):wish.turn,rest:false,status:plan.status};
}});
})();
