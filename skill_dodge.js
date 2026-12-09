/*
SKILL_PROFILE_START
{"name": "側移過人"}
SKILL_PROFILE_END
*/
(function(){
'use strict';
let dodgeSide=0;
const norm=(x,z)=>{const n=Math.hypot(x,z)||1;return {x:x/n,z:z/n};};
(self.footballSkills ||= []).push({priority:20,reset(){dodgeSide=0;},apply({obs,wish,seenBall,ballPosition,mustRest,mayChaseBall}){
if(!mayChaseBall){dodgeSide=0;return;}
if(!seenBall||!ballPosition||mustRest||wish.rest)return;
const self=obs.self, bx=ballPosition.x,bz=ballPosition.z,dx=bx-self.position.x,dz=bz-self.position.z,dist=Math.hypot(dx,dz);
let {move,kick,turn,status}=wish;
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
return {move,kick,turn,status};
}});
})();
