
/*
BRAIN_PROFILE_START
{"name":"隨機傳球與持續路徑攔截測試AI"}
BRAIN_PROFILE_END
*/
(function(){
  'use strict';

  const A = self.actions;

  // ==========================================
  // 參數設定
  // ==========================================

  const PASS_TIME = 2;
  const CONTROL = 0.9;
  const HOME_TOL = 0.4;
  const MIN_SPEED = 0.2;
  const HOME_SPEED = 2;
  const RETRY_SECONDS = 0.65;

  const BALL_RADIUS = 0.1575;
  const KICK_HEIGHT = 1.05;

  const dist = (a,b) =>
    Math.hypot(a.x-b.x,a.z-b.z);

  let memory = {};
  let homeFallback = null;
  let pending = null;

  // ==========================================
  // 初始化
  // ==========================================

  function reset(){

    memory = {};
    homeFallback = null;
    pending = null;

  }

  // ==========================================
  // 主要決策函數
  // ==========================================

  function decide(obs,dt){

    const s = obs.self;
    const p = s.position;
    const c = {obs,dt,memory};

    homeFallback ||= {
      x:p.x,
      z:p.z
    };

    const home =
      obs.defensePosition ||
      obs.assignedPosition ||
      homeFallback;

    const ball = obs.visibleObjects.find(
      o => o.type === 'ball'
    );

    const b = ball?.position;

    const mates = obs.visibleObjects.filter(
      o => o.type === 'player' &&
           o.team === s.team
    );

    // ========================================
    // 原地待命
    // 有球時面向足球，無球時轉身搜尋
    // ========================================

    const idle = (status,rest=false) => ({

      move:A.zero(),

      turn:b
        ? A.turn(c,b)
        : A.turn(c,null,{delta:0.12}),

      kick:A.zeroKick(),

      rest,
      status

    });

    // ========================================
    // 朝指定位置移動
    // ========================================

    const go = (
      q,
      status,
      speed,
      arrivalMs=0
    ) => ({

      ...idle(status),

      turn:A.turn(c,q),

      move:A.move(
        c,
        q,
        arrivalMs,
        {speed}
      )

    });

    // ========================================
    // 返回防守位置
    // 移動期間仍然面向足球
    // ========================================

    function goHome(){

      if(dist(p,home)<=HOME_TOL){

        return idle(
          '防守位置喘氣並觀察足球',
          true
        );

      }

      return {

        ...go(
          home,
          '返回防守位置並觀察足球',
          Math.min(HOME_SPEED,s.maxRunSpeed),
          400
        ),

        turn:b
          ? A.turn(c,b)
          : A.turn(c,null,{delta:0.12})

      };

    }

    // ========================================
    // 開球位置限制
    // ========================================

    const m = obs.matchState;

    if(
      m &&
      !m.restarted &&
      !(m.canKickoff && m.possession===s.team)
    ){

      pending = null;

      const q = obs.assignedPosition || home;

      if(s.resting || dist(p,q)<=HOME_TOL){

        return idle('等待開球',true);

      }

      return go(
        q,
        '返回開球位置',
        s.maxRunSpeed,
        300
      );

    }

    // ========================================
    // 強制休息
    // ========================================

    if(s.resting){

      return idle('強制喘氣並觀察足球',true);

    }

    // ========================================
    // 確認上一個傳球動作
    //
    // 不進入不可中斷的返回狀態。
    // 確認傳球後，立即重新判斷球路。
    // ========================================

    if(pending){

      pending.elapsed += dt;

      const ballDeparted =
        b &&
        dist(p,b)>CONTROL &&
        dist(b,pending.ball)>0.35;

      if(ballDeparted){

        pending = null;

      }else if(
        pending.elapsed>=RETRY_SECONDS
      ){

        pending = null;

      }

    }

    // ========================================
    // 看不到足球
    // 返回防守位置，同時轉身搜尋
    // ========================================

    if(!b){

      return goHome();

    }

    // ========================================
    // 判斷足球是否在控制範圍內
    // ========================================

    const ballDistance = dist(p,b);

    const canControl =
      ballDistance<=CONTROL &&
      b.y-BALL_RADIUS<KICK_HEIGHT;

    // ========================================
    // 足球在自己腳下
    // 隨機選擇一名可見隊友傳球
    // ========================================

    if(canControl){

      // 避免短時間內重複發出傳球指令。

      if(pending){

        return idle('等待傳球結果');

      }

      const candidates = mates.filter(
        o => dist(o.position,b)>0.5
      );

      // 沒有可見隊友，轉身尋找。

      if(!candidates.length){

        return {

          ...idle('搜尋可傳球隊友'),

          turn:A.turn(
            c,
            null,
            {delta:0.15}
          )

        };

      }

      // 隨機選擇一名隊友。

      const target = candidates[
        Math.floor(
          Math.random()*candidates.length
        )
      ];

      pending = {

        elapsed:0,

        ball:{
          x:b.x,
          z:b.z
        }

      };

      // 使用新版傳球 API。
      // 指定目標座標與抵達秒數。
      // 不預測隊友未來位置。
      // 不直接計算踢球施力。

      return {

        ...idle('隨機傳球 '+target.id),

        kick:A.pass(
          c,
          {
            x:target.position.x,
            z:target.position.z
          },
          PASS_TIME
        )

      };

    }

    // ========================================
    // 足球不在自己腳下
    // 計算足球預測行進路徑
    // ========================================

    const v = ball.velocity;

    const speed = Math.hypot(
      v.x,
      v.z
    );

    let target = {
      x:b.x,
      z:b.z
    };

    // 足球接近靜止時，
    // 比較各球員與足球的距離。

    let metric = q => dist(q,b);

    // ========================================
    // 足球正在移動
    // 計算前向射線及垂直距離
    // ========================================

    if(speed>=MIN_SPEED){

      const ux = v.x/speed;
      const uz = v.z/speed;

      // 球員在球路上的投影距離。
      // 不考慮足球行進方向後方的延伸線。

      const project = q => Math.max(
        0,
        (q.x-b.x)*ux +
        (q.z-b.z)*uz
      );

      // 球員與預測球路的最短距離。

      metric = q => {

        const t = project(q);

        return Math.hypot(
          q.x-b.x-t*ux,
          q.z-b.z-t*uz
        );

      };

      // 自己在預測球路上的攔截位置。

      const t = project(p);

      target = {

        x:Math.max(
          -52,
          Math.min(52,b.x+t*ux)
        ),

        z:Math.max(
          -33.5,
          Math.min(33.5,b.z+t*uz)
        )

      };

      // 已經位於球路附近時，
      // 改為直接朝足球移動。

      if(dist(p,target)<0.5){

        target = {
          x:b.x,
          z:b.z
        };

      }

    }

    // ========================================
    // 比較自己與其他隊友的接球適合度
    // ========================================

    const own = metric(p);

    const ownBall = dist(p,b);

    const ownId = Number(
      String(s.id).replace('player_','')
    );

    const closer = mates.some(o => {

      const d = metric(o.position);

      const db = dist(o.position,b);

      const otherId = Number(
        String(o.id).replace('player_','')
      );

      // 優先比較與預測球路的距離。

      if(d<own-0.05){

        return true;

      }

      // 球路距離相近時，
      // 比較與足球本身的距離。

      if(Math.abs(d-own)<=0.05){

        if(db<ownBall-0.05){

          return true;

        }

        // 距離均相近時，
        // 由 ID 較小的球員優先。

        if(
          Math.abs(db-ownBall)<=0.05 &&
          otherId<ownId
        ){

          return true;

        }

      }

      return false;

    });

    // ========================================
    // 自己最適合接球
    //
    // 不論原本正在返回防守位置，
    // 或正在原地喘氣，
    // 都立即中斷並全力追球。
    // ========================================

    if(!closer){

      pending = null;

      return {

        ...go(
          target,
          '全力追球／攔截',
          s.maxRunSpeed
        ),

        turn:A.turn(c,b)

      };

    }

    // ========================================
    // 其他隊友更適合接球
    //
    // 慢速返回防守位置，
    // 同時持續面向足球。
    //
    // 抵達後原地喘氣，
    // 下一次決策仍重新判斷球路。
    // ========================================

    return goHome();

  }

  self.brain = {
    decide,
    reset
  };

})();
