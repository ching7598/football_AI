
/* Trusted match rules. Load this script before the match engine. */
(function () {
  'use strict';

  const LIMITS = Object.freeze({
    height: [150, 210],
    weight: [45, 120],
    maxRunSpeed: [3, 9],
    maxKickForce: [30, 200],
    maxStamina: [3000, 15000],
    staminaRecovery: [20, 1000],
    bodyRadius: [0.25, 0.5],
    kickDirectionErrorRate: [0, 1],
    kickDirectionErrorMaxDegrees: [0, 180],
    brainReactionInterval: [0, 120]
  });

  const SETTINGS = Object.freeze({
    maxTurnRate: 4.5,
    kickRange: 0.85,
    kickHeight: 1.05,
    kickCooldown: 0.55,
    restDuration: 4,
    groundFriction: 3.0,
    collisionRestitution: 1.0,
    fovRadians: Math.PI,
    blindKickForceFactor: 0.10,
    bodyBallRestitution: 1.0,
    runDrainPerSecond: 600,
    directionalSpeedFactors: Object.freeze([1, 0.85, 4/7, 10/21, 0.4]),
    fullPowerKicksPerStamina: 15,
    idleRecoveryFactor: 0.22,
    kickImpulseSeconds: 0.15
  });

  function clamp(n, lo, hi, fallback = lo) {
    n = Number(n);
    return Number.isFinite(n)
      ? Math.max(lo, Math.min(hi, n))
      : fallback;
  }

  function physical(raw) {
    const defaults = {
      height: 180,
      weight: 80,
      maxRunSpeed: 7,
      maxKickForce: 120,
      maxStamina: 10000,
      staminaRecovery: 1000,
      bodyRadius: 0.35,
      kickDirectionErrorRate: 0.05,
      kickDirectionErrorMaxDegrees: 30,
      brainReactionInterval: 5
    };

    const out = {};

    for (const [key, range] of Object.entries(LIMITS))
      out[key] = clamp(
        raw && raw[key],
        range[0],
        range[1],
        defaults[key]
      );

    out.brainReactionInterval = Math.floor(out.brainReactionInterval);
    return Object.freeze(out);
  }

  function action(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};

    const mv = raw.move || {};
    const kick = raw.kick || {};

    let x = clamp(mv.x, -1, 1, 0);
    let z = clamp(mv.z, -1, 1, 0);

    const length = Math.hypot(x, z);

    if (length > 1) {
      x /= length;
      z /= length;
    }

    return {
      turn: clamp(
        raw.turn,
        -Math.PI * 2,
        Math.PI * 2,
        0
      ),

      move: { x, z },

      kick: {
        x: clamp(kick.x, -100000, 100000, 0),
        y: clamp(kick.y, -100000, 100000, 0),
        z: clamp(kick.z, -100000, 100000, 0)
      },

      rest: raw.rest === true
    };
  }

  // Reaction scheduling is enforced by the engine, not the worker.
  function acceptBrainWish(player, wish) {
    player.wish = action(wish);
    player.brainSkipRemaining = player.physical.brainReactionInterval;
  }

  function brainReady(player, dt) {
    if (!(dt > 0)) return false;
    if (player.brainSkipRemaining > 0) {
      player.brainSkipRemaining--;
      return false;
    }
    return !player.pending;
  }

  function directionalSpeed(p, facing, x, z) {
    const length = Math.hypot(x, z);
    if (length < 1e-12) return 0;
    const angle = Math.acos(clamp((x * Math.sin(facing) + z * Math.cos(facing)) / length, -1, 1));
    const index = angle / (Math.PI / 4);
    const i = Math.min(3, Math.floor(index));
    const f = SETTINGS.directionalSpeedFactors;
    return p.maxRunSpeed * (f[i] + (f[i+1] - f[i]) * (index-i));
  }

  function boundedVelocity(x, z, max) {
    const speed = Math.hypot(x,z);
    const scale = speed > max ? max/speed : 1;
    return {x:x*scale,z:z*scale};
  }

  // Uniform solid-angle sampling within a 3D cone, preserving force magnitude.
  function kickDirection(x, y, z, p) {
    if (Math.random() >= p.kickDirectionErrorRate) return {x,y,z};
    const c = 1 - Math.random() * (1 - Math.cos(p.kickDirectionErrorMaxDegrees * Math.PI / 180));
    const s = Math.sqrt(Math.max(0,1-c*c));
    const phi = Math.random()*2*Math.PI;
    const ref = Math.abs(y)<0.9 ? {x:0,y:1,z:0} : {x:1,y:0,z:0};
    let ux = ref.y*z-ref.z*y, uy = ref.z*x-ref.x*z, uz = ref.x*y-ref.y*x;
    const len = Math.hypot(ux,uy,uz); ux/=len; uy/=len; uz/=len;
    const vx=y*uz-z*uy, vy=z*ux-x*uz, vz=x*uy-y*ux;
    return {error:true,x:c*x+s*(Math.cos(phi)*ux+Math.sin(phi)*vx),
            y:c*y+s*(Math.cos(phi)*uy+Math.sin(phi)*vy),
            z:c*z+s*(Math.cos(phi)*uz+Math.sin(phi)*vz)};
  }

  function advance(
    player,
    wish,
    dt,
    ball,
    ballVelocity,
    ballMass,
    field
  ) {
    const p = player.physical;
    const state = player.state;
    const a = action(wish);

    const ballStep = clamp(dt, 0, 0.1, 0);
    dt = clamp(dt, 0, 0.05, 0);

    state.kickCooldown = Math.max(
      0,
      state.kickCooldown - dt
    );

    state.restTimer = Math.max(
      0,
      state.restTimer - dt
    );

    state.facing += clamp(
      a.turn,
      -SETTINGS.maxTurnRate * dt,
      SETTINGS.maxTurnRate * dt,
      0
    );

    const running =
      !a.rest &&
      state.restTimer <= 0 &&
      state.stamina > 0 &&
      Math.hypot(a.move.x, a.move.z) > 0.001;

    const directionalMax = directionalSpeed(p, state.facing, a.move.x, a.move.z);
    const targetVX = running ? a.move.x * directionalMax : 0;
    const targetVZ = running ? a.move.z * directionalMax : 0;
    const traction = Math.min(1, SETTINGS.groundFriction * dt);
    const oldX = state.velocity.x, oldZ = state.velocity.z;
    const v0 = boundedVelocity(oldX * (1-traction), oldZ * (1-traction), p.maxRunSpeed);
    const v1 = boundedVelocity(oldX + (targetVX-oldX)*traction,
                               oldZ + (targetVZ-oldZ)*traction, p.maxRunSpeed);
    state.velocity.x = v1.x;
    state.velocity.z = v1.z;
    // Calibrate impulse cost to 600 units/s at 80 kg, 7 m/s, traction rate 3/s.
    // Delta-v already includes dt: do not multiply by dt again.
    const staminaDrain = p.weight * Math.hypot(v1.x-v0.x,v1.z-v0.z) *
      SETTINGS.runDrainPerSecond / (80 * 7 * SETTINGS.groundFriction);

    state.position.x = clamp(
      state.position.x + state.velocity.x * dt,
      -field.width / 2 + p.bodyRadius,
      field.width / 2 - p.bodyRadius,
      state.position.x
    );

    state.position.z = clamp(
      state.position.z + state.velocity.z * dt,
      -field.depth / 2 + p.bodyRadius,
      field.depth / 2 - p.bodyRadius,
      state.position.z
    );

    if (running) {
      state.stamina = Math.max(0, state.stamina - staminaDrain);
    }
    else {
      state.stamina = Math.min(
        p.maxStamina,
        state.stamina +
          p.staminaRecovery *
          dt *
          (
            a.rest || state.restTimer > 0
              ? 1
              : SETTINGS.idleRecoveryFactor
          )
      );
    }

    if (
      state.stamina <= 0 &&
      state.restTimer <= 0
    ) {
      state.restTimer = SETTINGS.restDuration;
    }

    let kicked = false;
    let kickError = null;

    const force = Math.hypot(
      a.kick.x,
      a.kick.y,
      a.kick.z
    );

    const dx = ball.x - state.position.x;
    const dz = ball.z - state.position.z;
    const dist = Math.hypot(dx, dz);
    const fx = Math.sin(state.facing);
    const fz = Math.cos(state.facing);
    const fovLimit = Math.cos(SETTINGS.fovRadians / 2);
    const ballVisible = dist < 1e-8 ||
      (dx * fx + dz * fz) / dist >= fovLimit - 1e-10;
    const horizontalForce = Math.hypot(a.kick.x, a.kick.z);
    const directionVisible = horizontalForce < 1e-8 ||
      (a.kick.x * fx + a.kick.z * fz) / horizontalForce >= fovLimit - 1e-10;

    // Passive rear-side body collision, independent of brain intent.
    // Sweep the upcoming ball segment to avoid missing fast balls.
    if (!ballVisible) {
      const radius = p.bodyRadius + field.ballRadius;
      const vx = ballVelocity.x;
      const vz = ballVelocity.z;
      const vv = vx * vx + vz * vz;
      const dot = dx * vx + dz * vz;
      let t = Infinity;
      if (dot < 0 && vv > 1e-12) {
        const c = dist * dist - radius * radius;
        const disc = dot * dot - vv * c;
        if (c <= 0) t = 0;
        else if (disc >= 0) t = (-dot - Math.sqrt(disc)) / vv;
      }
      if (t >= 0 && t <= ballStep) {
        const cy = ball.y + ballVelocity.y * t - 4.9 * t * t;
        const cx = dx + vx * t;
        const cz = dz + vz * t;
        const d = Math.hypot(cx, cz);
        if (cy + field.ballRadius >= 0 &&
            cy - field.ballRadius <= p.height / 100 && d > 1e-8) {
          const nx = cx / d, nz = cz / d;
          const vn = vx * nx + vz * nz;
          if (vn < 0) {
            const j = (1 + SETTINGS.bodyBallRestitution) * vn;
            ballVelocity.x -= j * nx;
            ballVelocity.z -= j * nz;
            // Separate overlapping objects without adding kinetic energy.
            if (dist < radius) {
              ball.x = state.position.x + nx * (radius + 1e-6);
              ball.z = state.position.z + nz * (radius + 1e-6);
            }
          }
        }
      }
    }

    const allowed = Math.min(force, p.maxKickForce * (directionVisible ? 1 : SETTINGS.blindKickForceFactor));
    const kickCost = p.maxStamina / SETTINGS.fullPowerKicksPerStamina * allowed / p.maxKickForce;

    if (
      force > 0 &&
      ballVisible &&
      state.restTimer <= 0 &&
      state.kickCooldown <= 0 &&
      state.stamina + 1e-9 >= kickCost &&
      dist <= SETTINGS.kickRange + field.ballRadius &&
      ball.y - field.ballRadius < SETTINGS.kickHeight
    ) {
      const direction = kickDirection(a.kick.x/force, a.kick.y/force, a.kick.z/force, p);
      // Keep the existing blind-direction limit even after random deflection.
      const h = Math.hypot(direction.x,direction.z);
      const actualVisible = h < 1e-8 || (direction.x*fx+direction.z*fz)/h >= fovLimit-1e-10;
      const actualForce = Math.min(allowed, p.maxKickForce * (actualVisible ? 1 : SETTINGS.blindKickForceFactor));
      if (direction.error) kickError = {x:direction.x*actualForce,y:direction.y*actualForce,z:direction.z*actualForce};
      const impulse = actualForce / Math.max(ballMass,0.1) * SETTINGS.kickImpulseSeconds;
      ballVelocity.x += direction.x * impulse;
      ballVelocity.y += direction.y * impulse;
      ballVelocity.z += direction.z * impulse;

      state.kickCooldown = SETTINGS.kickCooldown;
      state.stamina = Math.max(0, state.stamina - kickCost);
      if (state.stamina <= 0) state.restTimer = SETTINGS.restDuration;

      kicked = true;
    }

    return {
      running,
      kicked,
      kickError,
      resting: state.restTimer > 0
    };
  }

  function collide(a, b) {
    const A = a.state;
    const B = b.state;

    let dx = B.position.x - A.position.x;
    let dz = B.position.z - A.position.z;

    let d = Math.hypot(dx, dz);

    const minD =
      a.physical.bodyRadius +
      b.physical.bodyRadius;

    if (d >= minD) return;

    if (d < 1e-8) {
      dx = 1;
      dz = 0;
      d = 1;
    }

    const nx = dx / d;
    const nz = dz / d;

    const imA = 1 / a.physical.weight;
    const imB = 1 / b.physical.weight;

    const penetration = minD - d;

    A.position.x -=
      nx * penetration * imA / (imA + imB);

    A.position.z -=
      nz * penetration * imA / (imA + imB);

    B.position.x +=
      nx * penetration * imB / (imA + imB);

    B.position.z +=
      nz * penetration * imB / (imA + imB);

    const rel =
      (B.velocity.x - A.velocity.x) * nx +
      (B.velocity.z - A.velocity.z) * nz;

    if (rel >= 0) return;

    const j =
      -(1 + SETTINGS.collisionRestitution) *
      rel /
      (imA + imB);

    A.velocity.x -= j * imA * nx;
    A.velocity.z -= j * imA * nz;

    B.velocity.x += j * imB * nx;
    B.velocity.z += j * imB * nz;
  }

  // Engine owns the only trusted reference.
  // Brain workers receive serializable snapshots only.
  Object.defineProperty(window, 'HumanLaw', {
    value: Object.freeze({
      LIMITS,
      SETTINGS,
      physical,
      action,
      advance,
      collide,
      acceptBrainWish,
      brainReady,
      directionalSpeed
    }),
    writable: false,
    configurable: false
  });
})();
