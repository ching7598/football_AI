/*
BRAIN_PROFILE_START
{
  "name": "節能側移過人AI"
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
  // 側移過人戰術
  // =========================================

  let dodgeSide = 0;

  function resetTactic() {
    dodgeSide = 0;
  }

  function attackTactic(
    c, wish,
    {
      seenBall,
      ballPosition,
      mustRest,
      mayChaseBall
    }
  ) {
    const obs = c.obs;

    if (!mayChaseBall) {
      dodgeSide = 0;
      return;
    }

    if (
      !seenBall ||
      !ballPosition ||
      mustRest ||
      wish.rest
    ) return;

    const self = obs.self;

    const bx = ballPosition.x;
    const bz = ballPosition.z;

    const dx = bx-self.position.x;
    const dz = bz-self.position.z;

    const dist = Math.hypot(dx, dz);

    let {move, kick, turn, status} = wish;

    if (seenBall && !mustRest) {

      // 取得敵方球門位置

      const goal = obs.visibleObjects.find(
        o => o.type === 'goal' &&
             o.team !== self.team
      );

      const target = goal
        ? goal.position
        : {
            x: self.team === 'blue'
              ? -52.5
              : 52.5,
            z: 0
          };

      // 自己與敵方球門之間的方向向量

      const forward = norm(
        target.x-self.position.x,
        target.z-self.position.z
      );

      // 自己與敵方球門之間的距離

      const length = Math.hypot(
        target.x-self.position.x,
        target.z-self.position.z
      );

      // 只取得視野內的敵方球員

      const enemies = obs.visibleObjects.filter(
        o => o.type === 'player' &&
             o.team !== self.team
      );

      // =====================================
      // 計算敵人與指定路線的最小垂直距離
      // =====================================

      const gap = (origin, v, range) => {
        let g = Infinity;

        for (const e of enemies) {
          const x = e.position.x-origin.x;
          const z = e.position.z-origin.z;

          // 敵人在路線方向上的投影距離

          const along = x*v.x+z*v.z;

          // 只考慮位於連線範圍內的敵人

          if (along > 0 && along < range) {

            // 計算敵人與路線的垂直距離

            g = Math.min(
              g,
              Math.abs(x*v.z-z*v.x)
            );
          }
        }

        return g;
      };

      // =====================================
      // 判斷自己與球門的連線是否被阻擋
      // =====================================

      const blocked =
        gap(
          self.position,
          forward,
          length
        ) < 0.95;

      // 路線暢通，解除閃躲方向記憶

      if (!blocked) {
        dodgeSide = 0;
      }

      // =====================================
      // 敵人阻擋路線且接近足球時，
      // 開始執行側移過人
      // =====================================

      if (blocked && dist <= 2.5) {

        // 計算左右兩種側移方向

        const options = [-1, 1].map(side => {

          // 約 57 度的斜向側移

          const v = norm(
            forward.x*0.65-forward.z*side,
            forward.z*0.65+forward.x*side
          );

          // 預估側移後的足球位置

          const end = {
            x: bx+v.x*2,
            z: bz+v.z*2
          };

          return {
            side,
            v,

            // 評估側移路線的空曠程度

            score: gap(
              {x: bx, z: bz},
              v,
              3
            ),

            // 避免將球撥出場地

            safe:
              Math.abs(end.x) < 52 &&
              Math.abs(end.z) < 33.5
          };

        }).filter(o => o.safe);

        // 優先選擇較空曠的方向

        options.sort(
          (a, b) => b.score-a.score
        );

        // 原本的閃躲方向仍安全時，
        // 繼續使用原方向，
        // 避免反覆左右切換。

        const choice =
          options.find(
            o => o.side === dodgeSide &&
                 o.score > 0.65
          ) || options[0];

        // 被敵人阻擋時取消直接射門

        kick = {
          x: 0,
          y: 0,
          z: 0
        };

        if (choice) {
          dodgeSide = choice.side;

          const v = choice.v;

          // =================================
          // 判斷足球是否位於側移方向前方
          // =================================

          const alignment = dist > 1e-8
            ? (dx*v.x+dz*v.z)/dist
            : 0;

          // 側移撥球前的理想站位：
          // 足球後方 0.55 公尺

          const behind = {
            x: bx-v.x*0.55,
            z: bz-v.z*0.55
          };

          const sx =
            behind.x-self.position.x;

          const sz =
            behind.z-self.position.z;

          const sd = Math.hypot(sx, sz);

          // 判斷身體是否朝向側移方向

          const facingDot =
            Math.sin(self.facing)*v.x +
            Math.cos(self.facing)*v.z;

          // =================================
          // 已具備側移撥球條件
          // =================================

          if (
            dist < 0.9 &&
            alignment > 0.25 &&
            facingDot > 0.2
          ) {

            // 希望足球側移後的水平速率
            // 為 4 m/s。
            //
            // 根據足球原本的速度，
            // 計算需要施加的力量。
            //
            // 標準足球質量：0.5 kg
            // 踢球衝量時間：0.15 秒
            //
            // F = m * deltaV / impulseTime
            //
            // 0.15 / 0.5 = 0.3

            const action = A.dribble(
              c,
              {
                x: self.position.x+v.x*2,
                z: self.position.z+v.z*2
              },
              500,
              {
                ballVelocity: {
                  x: v.x*4,
                  z: v.z*4
                }
              }
            );

            kick = action.kick;

            move = A.move(c, {
              x: self.position.x+v.x,
              z: self.position.z+v.z
            });

            status = '側移撥球';

          } else {

            // ===============================
            // 尚未具備側移撥球條件
            // 先移動至足球後方的適當位置
            // ===============================

            move = A.move(
              c,
              behind,
              0,
              {
                effort: Math.min(1, sd*1.5)
              }
            );

            status = '側移準備';
          }

          // =================================
          // 調整身體面向
          // 同時兼顧足球與預定側移方向
          // =================================

          const b = norm(dx, dz);

          const angle = Math.atan2(
            b.x+v.x,
            b.z+v.z
          );

          turn = A.turn(c, null, {angle});

        } else {
          status = '閃躲路線受場地限制';
        }
      }
    }

    return {
      ...wish,
      move,
      kick,
      turn,
      status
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

    // 尚未允許開球

    if (!mayChaseBall) {
      resetTactic();

      return mustRest
        ? wish
        : {...wish, move: coast()};
    }

    // 必須休息

    if (mustRest || wish.rest) {
      resetTactic();
      return wish;
    }

    // 找不到足球

    if (!ball || !ballPosition) {
      resetTactic();
      return {...wish, move: coast()};
    }

    const controlled =
      seenBall &&
      distance(s.position, seenBall.position) < 0.9 &&
      seenBall.position.y-0.1575 < 1.05;

    const plan = tactics(
      c.obs,
      ball,
      ballPosition
    );

    // 足球已進入可控範圍，優先處理足球。

    if (controlled) {
      const move =
        distance(s.position, ballPosition) > 0.48
          ? A.move(
              c,
              ballPosition,
              0,
              {
                speed:
                  s.stamina < s.maxStamina*0.10
                    ? 2 : Infinity,
                coast: true
              }
            )
          : A.zero();

      const base = {...wish, move};

      const attack =
        attackTactic(c, base, ctx) || base;

      // 低體力時限制側移速度

      if (s.stamina < s.maxStamina*0.10) {
        const m = attack.move;

        attack.move = A.move(
          c,
          {
            x: s.position.x+m.x,
            z: s.position.z+m.z
          },
          0,
          {
            speed: 2,
            effort: Math.hypot(m.x, m.z),
            coast: true
          }
        );
      }

      return attack;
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
        ? A.move(
            c,
            plan.point,
            0,
            {
              speed: plan.speed,
              coast: true
            }
          )
        : A.zero(),

      kick: A.zeroKick(),

      turn: far
        ? A.turn(c, plan.point)
        : wish.turn,

      rest: false,
      status: plan.status
    };

    // 補防或高速攔截時，
    // 不執行側移過人戰術。

    if (!plan.chase || plan.intercept) {
      resetTactic();
      return base;
    }

    const attack =
      attackTactic(c, base, ctx) || base;

    // 低體力時限制側移速度

    if (
      s.stamina < s.maxStamina*0.10 &&
      attack.move
    ) {
      const m = attack.move;

      attack.move = A.move(
        c,
        {
          x: s.position.x+m.x,
          z: s.position.z+m.z
        },
        0,
        {
          speed: 2,
          effort: Math.hypot(m.x, m.z),
          coast: true
        }
      );
    }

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

  // Zone14 預設位置：
  // 靠近己方球門的中央區域；
  // 載入時由 HTML 指派位置覆蓋。

  const defaultAssignedPosition = team => ({
    x: team === 'blue' ? 45 : -45,
    z: 0
  });

  function decide(obs, dt) {
    memory.time += dt;

    const self = obs.self;
    const c = {obs, dt, memory};

    // 遲滯控制：
    // 強制休息 self.resting
    // 仍由 human_law.js 控制。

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

      // 最多記憶 3 秒鐘；
      // 超過時間則丟棄舊的足球位置。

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

          // 只根據視野內資訊判斷球門；
          // 看不到球門時，朝預設進攻方向射門。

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

      // 找不到足球時，回到防守位置附近。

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
