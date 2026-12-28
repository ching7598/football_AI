/*
BRAIN_PROFILE_START
{
  "name": "節能空檔傳球AI"
}
BRAIN_PROFILE_END
*/

/* Brain runs inside a dedicated Web Worker.
   No DOM/Three.js/player mesh access. */
(function () {
  'use strict';

  const A = self.actions;

  function finish(obs, dt, wish, context) {
    const c = {obs, dt, memory};
    return tactic(c, wish, context) || wish;
  }

  const norm = (x, z) => {
    const n = Math.hypot(x, z) || 1;
    return {x: x/n, z: z/n};
  };

  const distance = (a, b) =>
    Math.hypot(a.x-b.x, a.z-b.z);

  const clamp = (v, a, b) =>
    Math.max(a, Math.min(b, v));

  function nearestPoint(p, a, b) {
    const x = b.x-a.x;
    const z = b.z-a.z;

    const t = clamp(
      ((p.x-a.x)*x+(p.z-a.z)*z) /
      (x*x+z*z || 1),
      0, 1
    );

    return {
      x: a.x+t*x,
      z: a.z+t*z
    };
  }

  function goalPosition(obs, team) {
    const goal = obs.visibleObjects.find(
      o => o.type === 'goal' && o.team === team
    );

    return goal ? goal.position : {
      x: team === 'blue' ? 52.5 : -52.5,
      z: 0
    };
  }

  // =========================================
  // 節能戰術
  // =========================================

  function tactics(obs, ball, ballPosition) {
    const self = obs.self;
    const p = self.position;
    const v = ball.velocity;

    const own = goalPosition(obs, self.team);

    const enemy = goalPosition(
      obs,
      self.team === 'blue' ? 'red' : 'blue'
    );

    const toward = g => {
      const d = norm(
        g.x-ballPosition.x,
        g.z-ballPosition.z
      );

      return v.x*d.x+v.z*d.z;
    };

    // 判斷1：任一球門方向速度分量超過 7 m/s。
    if (Math.max(toward(own), toward(enemy)) > 7) {

      // 僅取足球未來直線在場內的部分，
      // 不追逐已經通過的路徑。
      const x = ballPosition.x;
      const z = ballPosition.z;

      const tx = v.x > 0
        ? (52.5-x)/v.x
        : v.x < 0
          ? (-52.5-x)/v.x
          : Infinity;

      const tz = v.z > 0
        ? (34-z)/v.z
        : v.z < 0
          ? (-34-z)/v.z
          : Infinity;

      const endTime = Math.max(
        0, Math.min(tx, tz)
      );

      const end = {
        x: x+v.x*endTime,
        z: z+v.z*endTime
      };

      return {
        point: nearestPoint(p, ballPosition, end),
        speed: Infinity,
        status: '高速球攔截',
        chase: true,
        intercept: true
      };
    }

    // 判斷2、3：只使用合法視野內的球員，
    // 不讀取場外資訊。

    const players = obs.visibleObjects.filter(
      o => o.type === 'player'
    );

    const teammates = players.filter(
      o => o.team === self.team
    );

    const enemies = players.filter(
      o => o.team !== self.team
    );

    const ownDist = distance(p, ballPosition);

    const teammateDist = Math.min(
      Infinity,
      ...teammates.map(
        o => distance(o.position, ballPosition)
      )
    );

    const enemyDist = Math.min(
      Infinity,
      ...enemies.map(
        o => distance(o.position, ballPosition)
      )
    );

    if (ownDist <= teammateDist) {
      const slow =
        self.stamina < self.maxStamina*0.10;

      return {
        point: ballPosition,
        speed: slow ? 2 : Infinity,
        status: slow
          ? '低體力慢速追球'
          : '最近球員全速追球',
        chase: true
      };
    }

    // 未看見敵人不代表沒有敵人；
    // 此時採保守補防。

    if (enemies.length && teammateDist < enemyDist) {
      return {
        rest: true,
        status: '隊友優先追球，停下喘氣'
      };
    }

    return {
      point: nearestPoint(p, ballPosition, own),
      speed: 2,
      status: '低速補防',
      chase: false
    };
  }

  // =========================================
  // 空檔傳球戰術
  // =========================================

  const MAX_DISTANCE = 50;
  const PRESSURE_RADIUS = 10;
  const SCAN_LIMIT = 75 * Math.PI / 180;
  const FREE_RADIUS = 10;
  const BLOCK_RADIUS = 0.95;
  const CONTROL_RANGE = 0.9;
  const BALL_RADIUS = 0.1575;
  const KICK_HEIGHT = 1.05;

  function blocked(a, b, enemies) {
    const dx = b.x-a.x;
    const dz = b.z-a.z;
    const d = Math.hypot(dx, dz);

    if (d < 1e-8) return false;

    return enemies.some(e => {
      const x = e.position.x-a.x;
      const z = e.position.z-a.z;

      const along = (x*dx+z*dz)/d;

      return along > 0 &&
        along < d &&
        Math.abs(x*dz-z*dx)/d < BLOCK_RADIUS;
    });
  }

  const wrap = a =>
    Math.atan2(Math.sin(a), Math.cos(a));

  let scanSide = 1;
  let targetId = null;

  function resetTactic() {
    scanSide = 1;
    targetId = null;
  }

  function attackTactic(
    c, wish,
    {seenBall, mustRest, mayChaseBall}
  ) {
    const obs = c.obs;

    if (!mayChaseBall) {
      resetTactic();
      return;
    }

    if (
      mustRest ||
      wish.rest ||
      obs.self.resting ||
      !seenBall
    ) return;

    const s = obs.self;
    const b = seenBall.position;

    const players = obs.visibleObjects.filter(
      o => o.type === 'player'
    );

    const enemies = players.filter(
      o => o.team !== s.team
    );

    const underPressure = enemies.some(
      e => distance(s.position, e.position)
        <= PRESSURE_RADIUS
    );

    if (!underPressure) {
      resetTactic();
      return;
    }

    // 敵方球門與隊友使用相同的候選條件。

    const goals = obs.visibleObjects.filter(
      o => o.type === 'goal' &&
           o.team !== s.team
    );

    const teammates = players.filter(
      o => o.team === s.team &&
           o.id !== s.id &&
           o.id !== 'player_'+s.id
    );

    const candidates = [...teammates, ...goals]
      .filter(o =>
        distance(b, o.position) <= MAX_DISTANCE &&
        distance(b, o.position) >= 0.1 &&
        enemies.every(
          e => distance(e.position, o.position)
            > FREE_RADIUS
        ) &&
        !blocked(s.position, o.position, enemies) &&
        !blocked(b, o.position, enemies)
      )
      .sort(
        (a, b) =>
          distance(s.position, a.position) -
          distance(s.position, b.position)
      );

    // 保留仍有效的目標，
    // 避免每次觀察都更換對象。

    const target = candidates.find(
      o => o.id === targetId
    ) || candidates[0];

    targetId = target ? target.id : null;

    const controlled =
      distance(s.position, b) < CONTROL_RANGE &&
      b.y-BALL_RADIUS < KICK_HEIGHT;

    if (controlled) {
      if (!target) return;

      return {
        ...wish,
        turn: 0,
        kick: target.type === 'goal'
          ? A.shoot(c, target)
          : A.pass(c, target),
        status: (
          target.type === 'goal'
            ? '空檔射門 → '
            : '空檔傳球 → '
        ) + target.id
      };
    }

    // 追球時掃視；
    // 以當下球的方位限制轉頭角度。

    const ballAngle = Math.atan2(
      b.x-s.position.x,
      b.z-s.position.z
    );

    const offset = wrap(s.facing-ballAngle);

    if (offset >= SCAN_LIMIT-0.08) {
      scanSide = -1;
    } else if (offset <= -SCAN_LIMIT+0.08) {
      scanSide = 1;
    }

    let desired = ballAngle+scanSide*SCAN_LIMIT;

    // 已找到目標時，
    // 盡量讓球與目標同時留在視野內。

    if (target) {
      const a = Math.atan2(
        target.position.x-s.position.x,
        target.position.z-s.position.z
      );

      desired = ballAngle + Math.max(
        -SCAN_LIMIT,
        Math.min(
          SCAN_LIMIT,
          wrap(a-ballAngle)/2
        )
      );
    }

    return {
      ...wish,
      turn: A.turn(c, null, {angle: desired}),
      move: wish.move,
      status: target
        ? '追球並鎖定傳球 → '+target.id
        : '追球並搜尋傳球隊友'
    };
  }

  // =========================================
  // 統一戰術決策
  // 開球/休息 > 控球 > 攔截 > 角色 > 進攻
  // =========================================

  function tactic(c, wish, ctx) {
    const {
      ball,
      ballPosition,
      seenBall,
      mustRest,
      mayChaseBall
    } = ctx;

    const s = c.obs.self;

    const coast = () => {
      const m = wish.move;

      return A.move(
        c,
        {
          x: s.position.x+m.x,
          z: s.position.z+m.z
        },
        0,
        {
          effort: Math.hypot(m.x, m.z),
          coast: true
        }
      );
    };

    if (!mayChaseBall) {
      resetTactic();

      return mustRest
        ? wish
        : {...wish, move: coast()};
    }

    if (mustRest || wish.rest) {
      resetTactic();
      return wish;
    }

    if (!ball || !ballPosition) {
      resetTactic();
      return {...wish, move: coast()};
    }

    const controlled =
      seenBall &&
      distance(s.position, seenBall.position) < 0.9 &&
      seenBall.position.y-0.1575 < 1.05;

    const plan = tactics(
      c.obs, ball, ballPosition
    );

    // 足球已進入可控範圍，優先處理足球。

    if (controlled) {
      const move =
        distance(s.position, ballPosition) > 0.48
          ? A.move(c, ballPosition, 0, {
              speed: s.stamina < s.maxStamina*0.10
                ? 2 : Infinity,
              coast: true
            })
          : A.zero();

      const base = {...wish, move};

      return attackTactic(c, base, ctx) || base;
    }

    // 隊友負責追球，自己休息。

    if (plan.rest) {
      resetTactic();

      return {
        ...wish,
        move: A.zero(),
        kick: A.zeroKick(),
        rest: true,
        status: plan.status
      };
    }

    const far =
      distance(s.position, plan.point) > 0.3;

    const base = {
      ...wish,
      move: far
        ? A.move(c, plan.point, 0, {
            speed: plan.speed,
            coast: true
          })
        : A.zero(),
      kick: A.zeroKick(),
      turn: far
        ? A.turn(c, plan.point)
        : wish.turn,
      rest: false,
      status: plan.status
    };

    // 補防或高速攔截時禁止傳球掃視。

    if (!plan.chase || plan.intercept) {
      resetTactic();
      return base;
    }

    const attack =
      attackTactic(c, base, ctx) || base;

    return attack;
  }

  // =========================================
  // 基礎記憶與體力狀態
  // =========================================

  let memory = {
    ball: null,
    time: 0
  };

  // 喘氣狀態：
  // 體力低於 1% 開始喘氣，
  // 恢復至 100% 才結束喘氣。

  let isRecovering = false;

  const defaultAssignedPosition = team => ({
    x: team === 'blue' ? 45 : -45,
    z: 0
  });

  function decide(obs, dt) {
    memory.time += dt;

    const self = obs.self;
    const c = {obs, dt, memory};

    if (self.stamina < self.maxStamina*0.01) {
      isRecovering = true;
    } else if (
      self.stamina >= self.maxStamina*0.99
    ) {
      isRecovering = false;
    }

    const mustRest =
      isRecovering || self.resting;

    const assignedPosition =
      obs.assignedPosition ||
      defaultAssignedPosition(self.team);

    const match = obs.matchState || {
      canKickoff: false,
      restarted: true,
      possession: 'blue'
    };

    // 尚未重新開球：
    // 只有持球隊且全員已回到己方半場時，
    // 才能追球。

    const mayChaseBall =
      match.restarted ||
      (
        match.possession === self.team &&
        match.canKickoff
      );

    if (!mayChaseBall) {
      const dx =
        assignedPosition.x-self.position.x;

      const dz =
        assignedPosition.z-self.position.z;

      const dist = Math.hypot(dx, dz);

      let turn = 0;

      if (dist > 0.2) {
        turn = A.turn(c, assignedPosition);
      }

      const rest = mustRest;

      return finish(obs, dt, {
        turn,

        move: dist > 0.3 && !rest
          ? A.move(c, assignedPosition)
          : {x: 0, z: 0},

        kick: {x: 0, y: 0, z: 0},

        rest,

        status: rest
          ? '回防途中喘氣'
          : dist > 0.3
            ? '返回上場分配位置'
            : '等待重新開球'

      }, {mustRest, mayChaseBall});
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
    let move = {x: 0, z: 0};
    let kick = {x: 0, y: 0, z: 0};

    let status = '尋找足球';

    if (remembered) {
      const age =
        memory.time-remembered.seenAt;

      // 最多記憶 3 秒鐘。

      if (age > 3) {
        memory.ball = null;
      } else {
        const bx =
          remembered.position.x +
          remembered.velocity.x*Math.min(age, 1);

        const bz =
          remembered.position.z +
          remembered.velocity.z*Math.min(age, 1);

        const dx = bx-self.position.x;
        const dz = bz-self.position.z;

        const dist = Math.hypot(dx, dz);

        turn = A.turn(c, {x: bx, z: bz});

        if (dist > 0.48 && !self.resting) {
          move = A.move(c, {x: bx, z: bz});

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
            o => o.type === 'goal' &&
                 o.team !== self.team
          );

          // 看不到球門時，
          // 朝預設進攻方向射門。

          const gx = goal
            ? goal.position.x-bx
            : self.team === 'blue'
              ? -1 : 1;

          const gz = goal
            ? goal.position.z-bz
            : 0;

          kick = A.shoot(c, {
            x: bx+gx,
            z: bz+gz
          });

          status = '射門';
        }
      }
    } else {
      turn = A.turn(c, null, {delta: -0.07});
    }

    // 統一使用遲滯控制的喘氣狀態。

    if (mustRest) {
      move = {x: 0, z: 0};
      kick = {x: 0, y: 0, z: 0};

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
      const dx =
        obs.defensePosition.x-self.position.x;

      const dz =
        obs.defensePosition.z-self.position.z;

      if (Math.hypot(dx, dz) > 3) {
        move = A.move(c, obs.defensePosition);
      }
    }

    const ball = memory.ball;

    const age = ball
      ? memory.time-ball.seenAt
      : 0;

    const ballPosition = ball ? {
      x: ball.position.x +
         ball.velocity.x*Math.min(age, 1),
      z: ball.position.z +
         ball.velocity.z*Math.min(age, 1)
    } : null;

    return finish(
      obs, dt,
      {turn, move, kick, rest: false, status},
      {
        mustRest,
        mayChaseBall,
        seenBall,
        ball,
        ballPosition
      }
    );
  }

  // =========================================
  // Web Worker 訊息介面
  // =========================================

  self.onmessage = event => {
    const msg = event.data;

    if (msg.type === 'reset') {
      memory = {ball: null, time: 0};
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
