/*
BRAIN_PROFILE_START
{
  "name": "側移過人AI"
}
BRAIN_PROFILE_END
*/

/* Brain runs inside a dedicated Web Worker.
   No DOM/Three.js/player mesh access. */
(function () {
  'use strict';

  let memory = { ball: null, time: 0 };

  // 喘氣狀態：
  // 體力低於 1% 開始喘氣，
  // 恢復至 99% 才結束喘氣。
  let isRecovering = false;

  // 記憶目前選擇的閃躲方向
  let dodgeSide = 0;

  // Zone14 預設位置
  const defaultAssignedPosition = team => ({
    x: team === 'blue' ? 45 : -45,
    z: 0
  });

  const norm = (x, z) => {
    const d = Math.hypot(x, z) || 1;
    return { x: x / d, z: z / d };
  };

  function decide(obs, dt) {
    memory.time += dt;

    const self = obs.self;

    // =====================================
    // 體力管理
    // =====================================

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

    // =====================================
    // 開球規則
    // =====================================

    const mayChaseBall =
      match.restarted ||
      (
        match.possession === self.team &&
        match.canKickoff
      );

    if (!mayChaseBall) {
      dodgeSide = 0;

      const dx =
        assignedPosition.x - self.position.x;

      const dz =
        assignedPosition.z - self.position.z;

      const dist = Math.hypot(dx, dz);

      let turn = 0;

      if (dist > 0.2) {
        const desired = Math.atan2(dx, dz);

        turn = Math.atan2(
          Math.sin(desired - self.facing),
          Math.cos(desired - self.facing)
        );
      }

      const rest = mustRest;

      return {
        turn,

        move: dist > 0.3 && !rest
          ? norm(dx, dz)
          : { x: 0, z: 0 },

        kick: { x: 0, y: 0, z: 0 },

        rest,

        status: rest
          ? '回防途中喘氣'
          : dist > 0.3
            ? '返回上場分配位置'
            : '等待重新開球'
      };
    }

    // =====================================
    // 取得足球資訊
    // =====================================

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

      // 足球位置最多記憶 3 秒
      if (age > 3) {
        memory.ball = null;
      } else {

        // =====================================
        // 預測足球位置
        // =====================================

        const bx =
          remembered.position.x +
          remembered.velocity.x * Math.min(age, 1);

        const bz =
          remembered.position.z +
          remembered.velocity.z * Math.min(age, 1);

        const dx = bx - self.position.x;
        const dz = bz - self.position.z;

        const dist = Math.hypot(dx, dz);

        // =====================================
        // 原始 brain_0 追球行為
        // =====================================

        const desired = Math.atan2(dx, dz);

        let diff = desired - self.facing;

        diff = Math.atan2(
          Math.sin(diff),
          Math.cos(diff)
        );

        turn = diff;

        if (dist > 0.48 && !self.resting) {
          move = norm(dx, dz);

          status = seenBall
            ? '追逐視野內足球'
            : '追逐記憶中的足球';
        }

        // =====================================
        // 原始 brain_0 射門行為
        // =====================================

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

          // 看不到球門時，
          // 朝預設進攻方向射門。
          const gx = goal
            ? goal.position.x - bx
            : self.team === 'blue'
              ? -1
              : 1;

          const gz = goal
            ? goal.position.z - bz
            : 0;

          const direction = norm(gx, gz);

          kick = {
            x: direction.x * 75,
            y: 12,
            z: direction.z * 75
          };

          status = '射門';
        }

        // =====================================
        // brain_1 唯一新增策略：側移過人
        //
        // 敵人阻擋自己與球門的連線時，
        // 暫停原本射門行為，改為側移帶球。
        //
        // 不考慮隊友。
        // 不限制正常射門距離。
        // =====================================

        if (seenBall && !mustRest) {

          // 取得敵方球門位置
          const goal = obs.visibleObjects.find(
            o =>
              o.type === 'goal' &&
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
            target.x - self.position.x,
            target.z - self.position.z
          );

          // 自己與敵方球門之間的距離
          const length = Math.hypot(
            target.x - self.position.x,
            target.z - self.position.z
          );

          // 只取得視野內的敵方球員
          const enemies = obs.visibleObjects.filter(
            o =>
              o.type === 'player' &&
              o.team !== self.team
          );

          // =====================================
          // 計算敵人與指定路線的最小垂直距離
          // =====================================

          const gap = (origin, v, range) => {
            let g = Infinity;

            for (const e of enemies) {

              const x = e.position.x - origin.x;
              const z = e.position.z - origin.z;

              // 敵人在路線方向上的投影距離
              const along =
                x * v.x +
                z * v.z;

              // 只考慮位於連線範圍內的敵人
              if (along > 0 && along < range) {

                // 計算敵人與路線的垂直距離
                g = Math.min(
                  g,
                  Math.abs(
                    x * v.z -
                    z * v.x
                  )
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
                forward.x * 0.65 -
                  forward.z * side,

                forward.z * 0.65 +
                  forward.x * side
              );

              // 預估側移後的足球位置
              const end = {
                x: bx + v.x * 2,
                z: bz + v.z * 2
              };

              return {
                side,
                v,

                // 評估側移路線的空曠程度
                score: gap(
                  { x: bx, z: bz },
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
              (a, b) => b.score - a.score
            );

            // 原本的閃躲方向仍安全時，
            // 繼續使用原方向，
            // 避免反覆左右切換。
            const choice =
              options.find(
                o =>
                  o.side === dodgeSide &&
                  o.score > 0.65
              ) ||
              options[0];

            // 被敵人阻擋時取消直接射門
            kick = {
              x: 0,
              y: 0,
              z: 0
            };

            if (choice) {

              dodgeSide = choice.side;

              const v = choice.v;

              // =====================================
              // 判斷足球是否位於側移方向前方
              // =====================================

              const alignment = dist > 1e-8
                ? (dx * v.x + dz * v.z) / dist
                : 0;

              // 側移撥球前的理想站位：
              // 足球後方 0.55 公尺
              const behind = {
                x: bx - v.x * 0.55,
                z: bz - v.z * 0.55
              };

              const sx =
                behind.x - self.position.x;

              const sz =
                behind.z - self.position.z;

              const sd = Math.hypot(sx, sz);

              // 判斷身體是否朝向側移方向
              const facingDot =
                Math.sin(self.facing) * v.x +
                Math.cos(self.facing) * v.z;

              // =====================================
              // 已具備側移撥球條件
              // =====================================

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

                const fx =
                  (v.x * 4 - seenBall.velocity.x)
                  / 0.3;

                const fz =
                  (v.z * 4 - seenBall.velocity.z)
                  / 0.3;

                const f = Math.hypot(fx, fz);

                // 最大出力限制 80 N
                const scale = Math.min(
                  1,
                  80 / Math.max(f, 1e-8)
                );

                kick = {
                  x: fx * scale,
                  y: 0,
                  z: fz * scale
                };

                // 關鍵：
                // 撥球的同時，球員也向相同方向跑動。
                move = v;

                status = '側移撥球';

              } else {

                // =====================================
                // 尚未具備側移撥球條件
                // 先移動至足球後方的適當位置
                // =====================================

                const n = norm(sx, sz);

                const speed = Math.min(
                  1,
                  sd * 1.5
                );

                move = {
                  x: n.x * speed,
                  z: n.z * speed
                };

                status = '側移準備';
              }

              // =====================================
              // 調整身體面向
              // 同時兼顧足球與預定側移方向
              // =====================================

              const b = norm(dx, dz);

              const angle = Math.atan2(
                b.x + v.x,
                b.z + v.z
              );

              turn = Math.atan2(
                Math.sin(angle - self.facing),
                Math.cos(angle - self.facing)
              );

            } else {

              status = '閃躲路線受場地限制';

            }
          }
        }

      }
    } else {

      // 沒有足球資訊時，轉身尋找
      turn = -0.07;

    }

    // =====================================
    // 原始 brain_0 喘氣行為
    // =====================================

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

    // =====================================
    // 原始 brain_0 返回防守位置行為
    // =====================================

    if (!remembered && obs.defensePosition) {

      const dx =
        obs.defensePosition.x - self.position.x;

      const dz =
        obs.defensePosition.z - self.position.z;

      if (Math.hypot(dx, dz) > 3) {
        move = norm(dx, dz);
      }
    }

    // =====================================
    // 回傳行動願望
    // =====================================

    return {
      turn,
      move,
      kick,
      rest: false,
      status
    };
  }

  // =====================================
  // Web Worker 訊息處理
  // =====================================

  self.onmessage = (event) => {
    const msg = event.data;

    if (msg.type === 'reset') {

      memory = {
        ball: null,
        time: 0
      };

      isRecovering = false;
      dodgeSide = 0;

      return;
    }

    if (msg.type !== 'decide') return;

    try {

      self.postMessage({
        id: msg.id,
        wish: decide(
          msg.observation,
          msg.dt
        )
      });

    } catch (err) {

      self.postMessage({
        id: msg.id,
        error: String(err)
      });

    }
  };
})();