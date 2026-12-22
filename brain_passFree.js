
/*
BRAIN_PROFILE_START
{
  "name": "空檔傳球AI"
}
BRAIN_PROFILE_END
*/

/* Brain runs inside a dedicated Web Worker.
   No DOM/Three.js/player mesh access. */
(function () {
  'use strict';

  const A = self.actions;
  function finish(obs,dt,wish,context) {
    const c={obs,dt,memory};
    return tactic(c,wish,context) || wish;
  }
  const MAX_DISTANCE = 50;
  const PRESSURE_RADIUS = 10;
  const SCAN_LIMIT = 75 * Math.PI / 180;
  const FREE_RADIUS = 10;
  const BLOCK_RADIUS = 0.95;
  const CONTROL_RANGE = 0.9;
  const BALL_RADIUS = 0.1575;
  const KICK_HEIGHT = 1.05;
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

  function resetTactic() {
    scanSide = 1; targetId = null;
  }

function tactic(c,wish,{seenBall,mustRest,mayChaseBall}){const obs=c.obs;
      if (!mayChaseBall) { resetTactic(); return; }
      if (mustRest || wish.rest || obs.self.resting || !seenBall) return;
      const s=obs.self,b=seenBall.position;
      const players=obs.visibleObjects.filter(o=>o.type==='player');
      const enemies=players.filter(o=>o.team!==s.team);
      const underPressure=enemies.some(e=>distance(s.position,e.position)<=PRESSURE_RADIUS);
      if (!underPressure) { resetTactic(); return; }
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
        return {...wish,turn:0,kick:target.type==='goal'?A.shoot(c,target):A.pass(c,target),status:(target.type==='goal'?'空檔射門 → ':'空檔傳球 → ')+target.id};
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
      return {...wish,turn:A.turn(c,null,{angle:desired}),move:wish.move,
        status:target?'追球並鎖定傳球 → '+target.id:'追球並搜尋傳球隊友'};
}

  let memory = { ball: null, time: 0 };

  // 喘氣狀態：
  // 體力低於 1% 開始喘氣，
  // 恢復至 100% 才結束喘氣。
  let isRecovering = false;

  // Zone14 預設位置：靠近己方球門的中央區域；
  // 載入時由 HTML 指派位置覆蓋。
  const defaultAssignedPosition = team => ({
    x: team === 'blue' ? 45 : -45,
    z: 0
  });



  function decide(obs, dt) {
    memory.time += dt;

    const self = obs.self;
    const c = {obs,dt,memory};

    // 遲滯控制：
    // 避免體力在 8% 附近反覆切換「追球／喘氣」。
    // 強制休息 self.resting 仍由 human_law.js 控制。
    if (self.stamina < self.maxStamina * 0.01) {
      isRecovering = true;
    } else if (self.stamina >= self.maxStamina * 0.99) {
      isRecovering = false;
    }

    const mustRest = isRecovering || self.resting;

    const assignedPosition =
      obs.assignedPosition ||
      defaultAssignedPosition(self.team);

    const match = obs.matchState || {
      canKickoff: false,
      restarted: true,
      possession: 'blue'
    };

    // 尚未重新開球：
    // 只有持球隊且全員已回到己方半場時，才能追球。
    const mayChaseBall =
      match.restarted ||
      (
        match.possession === self.team &&
        match.canKickoff
      );

    if (!mayChaseBall) {
      const dx =
        assignedPosition.x - self.position.x;

      const dz =
        assignedPosition.z - self.position.z;

      const dist = Math.hypot(dx, dz);

      let turn = 0;

      if (dist > 0.2) {
        turn = A.turn(c,assignedPosition);
      }

      const rest = mustRest;

      return finish(obs, dt, {
        turn,

        move: dist > 0.3 && !rest
          ? A.move(c,assignedPosition)
          : { x: 0, z: 0 },

        kick: { x: 0, y: 0, z: 0 },

        rest,

        status: rest
          ? '回防途中喘氣'
          : dist > 0.3
            ? '返回上場分配位置'
            : '等待重新開球'
      }, {mustRest,mayChaseBall});
    }

    const seenBall = obs.visibleObjects.find(
      o => o.type === 'ball'
    );

    if (seenBall) {
      memory.ball = {
        ...seenBall,
        seenAt: memory.time
      };
    }

    const remembered = memory.ball;

    let turn = 0;
    let move = { x: 0, z: 0 };
    let kick = { x: 0, y: 0, z: 0 };

    let status = '尋找足球';

    if (remembered) {
      const age = memory.time - remembered.seenAt;

      // 最多記憶 3 秒鐘；
      // 超過時間則丟棄舊的足球位置。
      if (age > 3) {
        memory.ball = null;
      } else {
        const bx =
          remembered.position.x +
          remembered.velocity.x * Math.min(age, 1);

        const bz =
          remembered.position.z +
          remembered.velocity.z * Math.min(age, 1);

        const dx = bx - self.position.x;
        const dz = bz - self.position.z;

        const dist = Math.hypot(dx, dz);

        turn = A.turn(c,{x:bx,z:bz});

        if (dist > 0.48 && !self.resting) {
          move = A.move(c,{x:bx,z:bz});

          status = seenBall
            ? '追逐視野內足球'
            : '追逐記憶中的足球';
        }

        if (
          seenBall &&
          dist < 0.9 &&
          !self.resting
        ) {
          const goal = obs.visibleObjects.find(
            o =>
              o.type === 'goal' &&
              o.team !== self.team
          );

          // 只根據視野內資訊判斷球門；
          // 看不到球門時，朝預設進攻方向射門。
          const gx = goal
            ? goal.position.x - bx
            : self.team === 'blue'
              ? -1
              : 1;

          const gz = goal
            ? goal.position.z - bz
            : 0;

          kick = A.shoot(c,{x:bx+gx,z:bz+gz});

          status = '射門';
        }
      }
    } else {
      turn = A.turn(c,null,{delta:-0.07});
    }

    // 統一使用遲滯控制的喘氣狀態。
    if (mustRest) {
      move = { x: 0, z: 0 };
      kick = { x: 0, y: 0, z: 0 };

      status = '停下喘氣';

      return {
        turn,
        move,
        kick,
        rest: true,
        status
      };
    }

    if (!remembered && obs.defensePosition) {
      // 找不到足球時，回到防守位置附近。
      const dx =
        obs.defensePosition.x - self.position.x;

      const dz =
        obs.defensePosition.z - self.position.z;

      if (Math.hypot(dx, dz) > 3) {
        move = A.move(c,obs.defensePosition);
      }
    }

    const ball = memory.ball;
    const age = ball ? memory.time-ball.seenAt : 0;
    const ballPosition = ball ? {x:ball.position.x+ball.velocity.x*Math.min(age,1),z:ball.position.z+ball.velocity.z*Math.min(age,1)} : null;
    return finish(obs,dt,{turn,move,kick,rest:false,status},{mustRest,mayChaseBall,seenBall,ball,ballPosition});
  }

  self.onmessage = (event) => {
    const msg = event.data;

    if (msg.type === 'reset') {
      memory = { ball: null, time: 0 };
      isRecovering = false;
      resetTactic();
      return;
    }

    if (msg.type !== 'decide') return;

    try {
      self.postMessage({
        id: msg.id,
        wish: decide(msg.observation, msg.dt)
      });
    } catch (err) {
      self.postMessage({
        id: msg.id,
        error: String(err)
      });
    }
  };
})();
