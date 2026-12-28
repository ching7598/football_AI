/*
BRAIN_PROFILE_START
{
  "name": "NEO 戰術AI｜預判攔截・戰術射門 V1"
}
BRAIN_PROFILE_END
*/
/*
 * 足球 Brain Worker：相容原版 soccer_physics_simulation.html。
 * 僅使用 observation、self.actions 與 Worker 私有記憶。
 * 不修改 HumanLaw、球員屬性、球權、物理、對手或比分。
 */
(function () {
  'use strict';
  const A = self.actions;
  const R = .1575, GX = 52.5-R, GZ = 34-R;
  const CONTROL = .85+R, HEIGHT = 1.05+R, SIM = 1/60;
  const clamp = (v,l,h)=>Math.max(l,Math.min(h,v));
  const wrap = a=>Math.atan2(Math.sin(a),Math.cos(a));
  const dist = (a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
  const unit = (x,z)=>{const d=Math.hypot(x,z);return d>1e-8?{x:x/d,z:z/d}:{x:0,z:0};};
  const angle = (x,z)=>Math.atan2(x,z);
  const zero = ()=>({x:0,z:0});
  const noKick = ()=>(A.zeroKick());
  const point = (x,z)=>({x:clamp(x,-52.13,52.13),z:clamp(z,-33.63,33.63)});
  let mem;
  function reset(){
    mem={time:0,ball:null,objects:Object.create(null),rest:false,chasing:false,
      lastShot:null,scan:1,seenTeam:false,lastBall:null};
  }
  reset();

  // 與原版引擎相同的重力、地面阻力、反彈及進球面。
  function advance(b,v,h,friction){
    v.y-=9.8*h;
    if(Math.abs(b.y-R)<.05){const f=friction**(h*60);v.x*=f;v.z*=f;}
    b.x+=v.x*h;b.y+=v.y*h;b.z+=v.z*h;
    if(Math.abs(b.x)>=GX && b.x*v.x>0 && b.y<=2.44 && Math.abs(b.z)<=3.66)
      return Math.sign(b.x);
    if(Math.abs(b.x)>GX||Math.abs(b.z)>GZ){
      if(Math.abs(b.x)>GX){b.x=Math.sign(b.x)*GX;v.x=-Math.sign(b.x)*Math.abs(v.x);}
      if(Math.abs(b.z)>GZ){b.z=Math.sign(b.z)*GZ;v.z=-Math.sign(b.z)*Math.abs(v.z);}
      b.y=R;v.y=0;const d=Math.hypot(v.x,v.z)||1;v.x/=d;v.z/=d;
    }
    if(b.y>50-R){b.y=50-R;v.y=-v.y;}
    else if(b.y<R){b.y=R;v.y=-v.y*.75;if(Math.abs(v.y)<.2)v.y=0;}
    return 0;
  }

  function trajectory(ball,friction,length=6){
    const b={...ball.position},v={...ball.velocity},out=[{...b,t:0,vx:v.x,vz:v.z}];
    let goal=0;
    for(let k=1;k<=Math.ceil(length/SIM);k++){
      goal=advance(b,v,SIM,friction);
      if(k%4===0||goal)out.push({...b,t:k*SIM,vx:v.x,vz:v.z,goal});
      if(goal)break;
      if(k>12&&Math.hypot(v.x,v.z)<.18&&b.y<R+.04&&Math.abs(v.y)<.25)break;
    }
    return out;
  }

  // 用加速度、起始速度及轉向代價估計抵達時間。
  function eta(s,p,speed,reach=.62){
    const dx=p.x-s.position.x,dz=p.z-s.position.z,d=Math.hypot(dx,dz);
    if(d<=reach)return 0;
    const u=unit(dx,dz),v0=(s.velocity.x||0)*u.x+(s.velocity.z||0)*u.z;
    const turn=s.facing===undefined?0:Math.max(0,Math.abs(wrap(angle(dx,dz)-s.facing))-.5)/4.5;
    return Math.max(0,(d-reach)/Math.max(1,speed)+clamp((speed-v0)/Math.max(speed,1),0,2)*.26+turn*.48);
  }

  function remember(obs,dt){
    mem.time+=Math.max(0,Number(dt)||0);
    let seen=null;
    for(const o of obs.visibleObjects){
      if(o.type==='ball'){seen=o;mem.ball={position:{...o.position},velocity:{...o.velocity},at:mem.time};}
      else if(o.type==='player'){mem.objects[o.id]={...o,at:mem.time};if(o.team===obs.self.team)mem.seenTeam=true;}
    }
    for(const id of Object.keys(mem.objects))if(mem.time-mem.objects[id].at>3.8)delete mem.objects[id];
    let ball=seen;
    if(!ball&&mem.ball&&mem.time-mem.ball.at<3){
      const age=mem.time-mem.ball.at,b={...mem.ball.position},v={...mem.ball.velocity};
      for(let t=0;t<age;){const h=Math.min(SIM,age-t);if(advance(b,v,h,obs.physics.frictionCoefficient)){ball=null;break;}t+=h;ball={position:{...b},velocity:{...v}};}
    }
    const players=Object.values(mem.objects).map(o=>{
      const age=mem.time-o.at,t=Math.min(.6,age);
      return {...o,age,position:point(o.position.x+o.velocity.x*t,o.position.z+o.velocity.z*t)};
    });
    return {seen,ball,allies:players.filter(o=>o.team===obs.self.team),enemies:players.filter(o=>o.team!==obs.self.team)};
  }

  // 多時刻搜尋最早可到達且高度允許的足球落點。
  function intercept(s,path,sign,speed){
    let best=null;
    for(const q of path){
      if(q.goal||q.y>HEIGHT-.035)continue;
      const target=point(q.x-sign*.45,q.z);
      const time=eta(s,target,speed,.52);
      const score=Math.max(q.t,time)+Math.max(0,time-q.t)*.4+(.12*Math.abs(q.z-s.position.z)/34);
      if(!best||score<best.score)best={target,q,time,score};
      if(time<=q.t+.055&&q.t>.09)break;
    }
    if(!best){
      const q=path[path.length-1];
      return {q,target:point(q.x-sign*.55,q.z),time:eta(s,q,speed),score:99};
    }
    return best;
  }

  // 依預定移動方向與球位，在不丟失視野的前提下轉身。
  function steering(c,target,ball,effort=1,track=true){
    const s=c.obs.self,d=dist(s.position,target);
    const brake=point(target.x-s.velocity.x*.25,target.z-s.velocity.z*.25);
    let turn=A.turn(c, d>.38?target:ball||target);
    if(track&&ball){
      const bd=dist(s.position,ball);
      const bAngle=angle(ball.x-s.position.x,ball.z-s.position.z);
      const mAngle=angle(brake.x-s.position.x,brake.z-s.position.z);
      const facing=bAngle+clamp(wrap(mAngle-bAngle),-.95,.95);
      turn=A.turn(c,null,{angle:bd<2.1?bAngle:facing});
    }
    let move=zero();
    if(d>.16||Math.hypot(s.velocity.x,s.velocity.z)>.7){
      const dx=brake.x-s.position.x,dz=brake.z-s.position.z;
      const n=Math.hypot(dx,dz);
      if(n>.10 && d>.13)move=A.move(c,brake,0,{effort:clamp(n*1.35,.12,effort)});
    }
    return {turn,move,kick:A.zeroKick(),rest:false};
  }

  function kickDecision(c,seen,enemies,allies,sign){
    const s=c.obs.self,b=seen.position,goal={x:sign*52.5,z:0};
    const clear=(p,q)=>!enemies.some(e=>{const dx=q.x-p.x,dz=q.z-p.z,l=dx*dx+dz*dz;if(!l)return false;const t=((e.position.x-p.x)*dx+(e.position.z-p.z)*dz)/l;return t>=0&&t<=1&&dist(e.position,{x:p.x+t*dx,z:p.z+t*dz})<2;});
    let kick,status;
    if(dist(b,goal)<35){const targets=[0,-2.25,2.25].map(z=>({x:goal.x,z}));const target=targets.find(q=>clear(b,q,enemies))||goal;kick=A.shoot(c,target);status='射門';}
    else {const mate=allies.filter(a=>a.age<.1&&sign*(a.position.x-b.x)>3&&dist(a.position,b)<24&&clear(b,a.position,enemies)).sort((a,b)=>sign*(b.position.x-a.position.x))[0];
      if(mate){kick=A.pass(c,mate);status='傳球';}
      else {const target=point(b.x+sign*3,b.z);kick=A.dribble(c,target,600).kick;status='盤球';}}
    return {turn:A.turn(c,b),move:zero(),kick,rest:false,status:'NEO '+status};
  }

  function decide(obs,dt){
    const s=obs.self,sign=s.team==='red'?1:-1,c={obs,dt,memory:mem};
    const {seen,ball,allies,enemies}=remember(obs,dt);
    const match=obs.matchState||{restarted:true,canKickoff:true,possession:s.team};
    const may=match.restarted||(match.canKickoff&&match.possession===s.team);
    const assigned=obs.assignedPosition||obs.defensePosition||{x:-sign*20,z:0};
    const ratio=s.stamina/s.maxStamina;
    if(ratio<.10)mem.rest=true;
    if(ratio>.58)mem.rest=false;
    if(!may){
      const dest=point(-sign*Math.max(1.4,Math.abs(assigned.x)),assigned.z);
      if(s.resting||ratio<.07)return{turn:A.turn(c,{x:0,z:0}),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 開球前恢復'};
      if(dist(s.position,dest)<.52)return{turn:A.turn(c,{x:0,z:0}),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 等待開球'};
      return {...steering(c,dest,null,1,false),status:'NEO 返回開球站位'};
    }
    if(!ball){
      if(s.resting||mem.rest)return{turn:A.turn(c,null,{delta:1.1}),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 休息並搜尋'};
      return {turn:A.turn(c,null,{delta:1.2}),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 全向掃視尋球'};
    }
    const b=ball.position,d=dist(s.position,b),v=ball.velocity;
    const path=trajectory(ball,obs.physics.frictionCoefficient);
    const end=path[path.length-1];
    const danger=end.goal===-sign||sign*b.x<-30;
    if(s.resting)return{turn:A.turn(c,b),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 強制休息'};
    // 已準確朝敵方球門飛行時不二次碰球，保留體力及陣型。
    if(end.goal===sign&&!enemies.some(e=>path.some(q=>q.y<HEIGHT&&q.t<end.t-.12&&eta(e,q,s.maxRunSpeed)<q.t-.25))){
      return{turn:A.turn(c,b),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 觀察射門進球路線'};
    }
    // Worker 的願望通常下一畫格才生效：高速迎面球需提前送出踢球意圖。
    const frame=clamp(dt||SIM,1/120,.05);
    const ux=b.x-s.position.x,uz=b.z-s.position.z;
    const closing=d>.01?-((v.x-s.velocity.x)*ux+(v.z-s.velocity.z)*uz)/d:0;
    const extra=clamp(closing*frame*1.55,0,1.65);
    if(seen&&d<CONTROL+.12+extra&&b.y<HEIGHT+.20&&ratio>.005){
      let contact=seen;
      if(d>CONTROL+.08&&closing>3){
        const q={...b},w={...v};
        advance(q,w,frame,obs.physics.frictionCoefficient);
        if(q.y<HEIGHT+.07)contact={...seen,position:q,velocity:w};
      }
      const k=kickDecision(c,contact,enemies,allies,sign);
      if(k)return k;
    }

    const speed=s.maxRunSpeed;
    const plan=intercept(s,path,sign,speed);
    const myTime=plan.score;
    let teammate=Infinity;
    for(const a of allies){
      const p=intercept(a,path,sign,speed);
      teammate=Math.min(teammate,p.score+a.age*.33+.11);
    }
    const chase=myTime<teammate+(mem.chasing?.38:0);
    // 以觀察到的隊友判定拖後球員，避免全隊一起壓到對方半場。
    const deepest=allies.length>=2 && !allies.some(a=>sign*a.position.x<sign*s.position.x-1.0);
    if(!match.restarted&&!chase){
      return {turn:A.turn(c,b),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 開球支援待命'};
    }
    mem.chasing=chase;
    if(mem.rest&&!danger&&d>2&&(!chase||ratio<.23||teammate<myTime+1)){
      return{turn:A.turn(c,b),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 主動回復耐力'};
    }
    if(chase||(!match.restarted&&!mem.seenTeam)||d<2.1){
      // 高空攔截：優先跑向落點；近距離預判身後約半公尺的踢球站位。
      let target=plan.target;
      if(Math.hypot(v.x,v.z)<1.2&&b.y<HEIGHT){
        const forward=unit(sign*GX-b.x,-b.z);
        target=point(b.x-forward.x*.56,b.z-forward.z*.56);
        // 球在可控範圍外時，避免繞球造成搶球變慢。
        if(d>2.4)target=point(b.x-forward.x*.28,b.z-forward.z*.28);
      }
      const effort=ratio<.15&&!danger&&d>6?.62:1;
      let wish=steering(c,target,b,effort,true);
      // 球在背後時先轉面；記憶落點可追，但不盲踢。
      if((!seen&&d<2.5)||(closing>3&&d<8))wish.turn=A.turn(c,b);
      return {...wish,status:Math.hypot(v.x,v.z)>3||b.y>HEIGHT?'NEO 預測攔截落點':'NEO 搶先控球'};
    }
    // 非主要搶球者：提供傳球支點或回收中路，避免全隊擠在球旁。
    const opponentClose=enemies.some(e=>dist(e.position,b)<8);
    let target;
    if(deepest){
      const x=sign*clamp(sign*b.x-20,-47,-5);
      target=point(x,b.z*.24+assigned.z*.15);
    }else if(danger||opponentClose){
      target=point(b.x-sign*clamp(7+Math.abs(assigned.x)*.12,7,13),b.z*.45+assigned.z*.30);
    }else{
      target=point(b.x+sign*clamp(6+Math.abs(assigned.x)*.06,6,10),b.z*.4+assigned.z*.65+(assigned.z===0?(s.id%2?4:-4):0));
    }
    if(dist(target,s.position)<(deepest?3.3:2.25)||ratio<.34)
      return{turn:A.turn(c,b),move:zero(),kick:A.zeroKick(),rest:true,status:'NEO 支援站位恢復體力'};
    return {...steering(c,target,b,danger?.85:.58,true),status:danger?'NEO 中路協防':'NEO 分流跑位支援'};
  }

  self.brain = { decide, reset: reset };
})();
