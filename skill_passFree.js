/*
SKILL_PROFILE_START
{"name":"空檔傳球"}
SKILL_PROFILE_END
*/
(function () {
  'use strict';
  const MAX_DISTANCE = 50;
  const PRESSURE_RADIUS = 10;
  const SCAN_LIMIT = 75 * Math.PI / 180;
  const FREE_RADIUS = 10;
  const BLOCK_RADIUS = 0.95;
  const CONTROL_RANGE = 0.9;
  const BALL_RADIUS = 0.1575;
  const KICK_HEIGHT = 1.05;
  const MASS = 0.5;
  const MAX_FORCE = 80;
  const IMPULSE = 0.15;
  const ARRIVAL_SPEED = 2;
  const DRAG = -60 * Math.log(0.985);
  const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);

  function blocked(a,b,enemies) {
    const dx=b.x-a.x, dz=b.z-a.z;
    const d=Math.hypot(dx,dz);
    if(d<1e-8) return false;
    return enemies.some(e=>{
      const x=e.position.x-a.x,z=e.position.z-a.z;
      const along=(x*dx+z*dz)/d;
      return along>0 && along<d && Math.abs(x*dz-z*dx)/d<BLOCK_RADIUS;
    });
  }

  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  let scanSide = 1, targetId = null;

  function reset() {
    scanSide = 1; targetId = null;
  }

  (self.footballSkills ||= []).push({
    priority:30,
    reset,
    apply({obs,wish,seenBall,mustRest,mayChaseBall}) {
      if (!mayChaseBall) { reset(); return; }
      if (mustRest || wish.rest || obs.self.resting || !seenBall) return;
      const s=obs.self,b=seenBall.position;
      const players=obs.visibleObjects.filter(o=>o.type==='player');
      const enemies=players.filter(o=>o.team!==s.team);
      const underPressure=enemies.some(e=>distance(s.position,e.position)<=PRESSURE_RADIUS);
      if (!underPressure) { reset(); return; }
      // 敵方球門與隊友使用相同的候選條件。
      const goals=obs.visibleObjects.filter(o=>o.type==='goal' && o.team!==s.team);
      const teammates=players.filter(o=>o.team===s.team &&
        o.id!==s.id && o.id!=='player_'+s.id);
      const candidates=[...teammates,...goals].filter(o=>
        distance(b,o.position)<=MAX_DISTANCE &&
        distance(b,o.position)>=0.1 &&
        enemies.every(e=>distance(e.position,o.position)>FREE_RADIUS) &&
        !blocked(s.position,o.position,enemies) &&
        !blocked(b,o.position,enemies))
        .sort((a,b)=>distance(s.position,a.position)-distance(s.position,b.position));
      // 保留仍有效的目標，避免每次觀察都更換對象。
      const target=candidates.find(o=>o.id===targetId)||candidates[0];
      targetId=target ? target.id : null;
      const controlled=distance(s.position,b)<CONTROL_RANGE &&
        b.y-BALL_RADIUS<KICK_HEIGHT;
      if (controlled) {
        if (!target) return;
        const dx=target.position.x-b.x,dz=target.position.z-b.z;
        const d=Math.hypot(dx,dz);
        const speed=ARRIVAL_SPEED+DRAG*d;
        const mass=obs.ballMass || MASS;
        const maxForce=s.maxKickForce || MAX_FORCE;
        const fx=(dx/d*speed-seenBall.velocity.x)*mass/IMPULSE;
        const fz=(dz/d*speed-seenBall.velocity.z)*mass/IMPULSE;
        const force=Math.hypot(fx,fz);
        const scale=force>1e-8 ? Math.min(1,maxForce/force) : 0;
        // 不因力道不足或目標在視野外而改為射門。
        return {turn:0,move:wish.move,kick:{x:fx*scale,y:0,z:fz*scale},
          status:(target.type==='goal'?'空檔射門 → ':'空檔傳球 → ')+target.id};
      }
      // 追球時掃視；以當下球的方位限制轉頭角度。
      const ballAngle=Math.atan2(b.x-s.position.x,b.z-s.position.z);
      const offset=wrap(s.facing-ballAngle);
      if (offset>=SCAN_LIMIT-0.08) scanSide=-1;
      else if (offset<=-SCAN_LIMIT+0.08) scanSide=1;
      let desired=ballAngle+scanSide*SCAN_LIMIT;
      // 已找到目標時，盡量讓球與目標同時留在視野內。
      if (target) {
        const a=Math.atan2(target.position.x-s.position.x,target.position.z-s.position.z);
        desired=ballAngle+Math.max(-SCAN_LIMIT,Math.min(SCAN_LIMIT,wrap(a-ballAngle)/2));
      }
      return {turn:wrap(desired-s.facing),move:wish.move,
        status:target?'追球並鎖定傳球 → '+target.id:'追球並搜尋傳球隊友'};
    }
  });
})();