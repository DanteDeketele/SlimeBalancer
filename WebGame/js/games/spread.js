// Slime Spread: a territory game. Your slime starts on a small puddle of its own
// colour. Leave it and you drag a goo trail behind you; get back to your puddle and
// everything the trail closed in turns into your colour. Touch someone's trail and
// they burst. Run into your own trail and you burst.
//
// 1 player: you against 1 / 2 / 3 rival slimes (by difficulty) for 2 minutes.
// 2 players: a duel on the same field. Burst the other player, or own the most
// ground when the time runs out. Score = % of the field you own.
import * as THREE from "three";
import { makeSlime, Splashes } from "../slime.js";

const COLS = 64;
const ROWS = 36;
const CELL = 0.5; // world units per cell
const W = COLS * CELL;
const H = ROWS * CELL;
const ROUND = 120; // seconds
const TURN = 5.5; // rad/s
const START_R = 3.2; // radius of the starting puddle, in cells
const PX = 16; // texture pixels per cell
const MAX_PTS = 1500; // trail points drawn per slime
const RIVAL_COLORS = ["#b56cff", "#ffd23f", "#ff5c8a"];
// ?demo: the players play themselves and nobody stays dead (used to record the info video)
const DEMO = new URLSearchParams(location.search).has("demo");

const idx = (c, r) => r * COLS + c;
const cellOf = (x, y) => [Math.floor((x + W / 2) / CELL), Math.floor((y + H / 2) / CELL)];
const cellCenter = (c, r) => ({ x: (c + 0.5) * CELL - W / 2, y: (r + 0.5) * CELL - H / 2 });
const inside = (c, r) => c >= 0 && r >= 0 && c < COLS && r < ROWS;
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export class SpreadGame {
  constructor(ctx) {
    this.ctx = ctx;
    this.music = "tilt";
    this.background = "spread";
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 200);
    this.speed = { easy: 3.0, medium: 3.5, hard: 4.0 }[ctx.difficulty];
    this.owner = new Int8Array(COLS * ROWS).fill(-1);
    this.trail = new Int8Array(COLS * ROWS).fill(-1);
    this.slimes = [];
    this.time = ROUND;
    this.dirty = true; // field texture needs a redraw
  }

  resize(aspect) {
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const needH = H + 2.4;
    const needW = W + 1.6;
    const d = Math.max(needH / 2 / Math.tan(fov / 2), needW / 2 / (Math.tan(fov / 2) * aspect));
    this.camera.position.set(0, d * 0.96, d * 0.28);
    this.camera.lookAt(0, 0, 0.35);
  }

  async load() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0xffffff, 0x6a5a8a, 1.3));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-8, 22, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -W / 2 - 2, right: W / 2 + 2, top: H / 2 + 2, bottom: -H / 2 - 2, near: 1, far: 60 });
    s.add(sun);

    // The field: one canvas texture holding the floor, every puddle and every trail.
    this.canvas = document.createElement("canvas");
    this.canvas.width = COLS * PX;
    this.canvas.height = ROWS * PX;
    this.g = this.canvas.getContext("2d");
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.55, metalness: 0 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    s.add(floor);
    // a soft rim around the field
    const rim = new THREE.Mesh(new THREE.BoxGeometry(W + 0.8, 0.3, H + 0.8), new THREE.MeshStandardMaterial({ color: 0x1d1838, roughness: 0.6 }));
    rim.position.y = -0.16;
    rim.receiveShadow = true;
    s.add(rim);

    const players = this.ctx.playerCount === 2 && this.ctx.mode === "versus" ? 2 : 1;
    const rivals = players === 2 ? 0 : { easy: 1, medium: 2, hard: 3 }[this.ctx.difficulty];
    const spawns = [
      { c: 12, r: 18 },
      { c: 51, r: 18 },
      { c: 32, r: 8 },
      { c: 32, r: 28 },
    ];
    if (players === 1) spawns.splice(0, 4, { c: 14, r: 18 }, { c: 50, r: 9 }, { c: 50, r: 27 }, { c: 32, r: 30 });
    for (let i = 0; i < players + rivals; i++) {
      const human = i < players && !DEMO;
      const color = new THREE.Color(i < players ? this.ctx.playerColor(i) : RIVAL_COLORS[i - players]);
      const head = makeSlime(color, { eyes: true });
      head.scale.setScalar(1.05);
      s.add(head);
      const sl = { id: i, player: i < players ? i : null, human, color, css: `#${color.getHexString()}`, head, spawn: spawns[i], cells: 0, path: [], pts: [], respawnIn: 0 };
      sl.ribbons = [
        new Ribbon(color, CELL * 0.62, 0.03),
        new Ribbon(color.clone().offsetHSL(0, -0.1, 0.25), CELL * 0.2, 0.04),
      ];
      for (const r of sl.ribbons) s.add(r.mesh);
      this.slimes.push(sl);
      this.spawn(sl);
    }
    this.splashes = new Splashes(s);
    this.makeTimer();
    this.draw();
  }

  start() {}

  // ---------- life cycle ----------
  spawn(sl) {
    let { c, r } = sl.spawn;
    if (sl.cells === 0 && this.started) {
      // rivals come back on the emptiest spot we can find
      let best = null;
      for (let k = 0; k < 40; k++) {
        const cc = 5 + Math.floor(Math.random() * (COLS - 10));
        const rr = 5 + Math.floor(Math.random() * (ROWS - 10));
        let free = 0;
        for (let dc = -3; dc <= 3; dc++) for (let dr = -3; dr <= 3; dr++) if (this.owner[idx(cc + dc, rr + dr)] === -1 && this.trail[idx(cc + dc, rr + dr)] === -1) free++;
        const far = Math.min(...this.slimes.filter((o) => o.alive && o !== sl).map((o) => Math.hypot(o.x - cellCenter(cc, rr).x, o.y - cellCenter(cc, rr).y)), 99);
        const score = free + Math.min(far, 8);
        if (!best || score > best.score) best = { cc, rr, score };
      }
      c = best.cc;
      r = best.rr;
    }
    for (let dc = -3; dc <= 3; dc++) {
      for (let dr = -3; dr <= 3; dr++) {
        if (Math.hypot(dc, dr) <= START_R && inside(c + dc, r + dr)) this.setOwner(idx(c + dc, r + dr), sl.id);
      }
    }
    const p = cellCenter(c, r);
    sl.x = p.x;
    sl.y = p.y;
    sl.angle = sl.spawn.c > COLS / 2 ? Math.PI : 0;
    sl.alive = true;
    sl.path = [];
    sl.lastCell = idx(c, r);
    sl.head.visible = true;
    sl.plan = null;
    sl.pop = 1;
    sl.trailDirty = true;
  }

  setOwner(i, id) {
    const was = this.owner[i];
    if (was === id) return;
    if (was >= 0) this.slimes[was].cells--;
    if (id >= 0) this.slimes[id].cells++;
    this.owner[i] = id;
    this.dirty = true;
  }

  burst(sl) {
    if (!sl.alive) return;
    sl.alive = false;
    sl.head.visible = false;
    for (const i of sl.path) if (this.trail[i] === sl.id) this.trail[i] = -1;
    sl.path = [];
    this.splashes.burst(new THREE.Vector3(sl.x, 0.4, -sl.y), sl.color, 30, 4);
    this.ctx.audio.play("crash");
    this.ctx.flash(sl.color.getHex());
    if (sl.player !== null && !DEMO) {
      if (this.ctx.playerCount === 2) this.ctx.playerOut(sl.player);
      this.finish();
    } else {
      // a rival's puddle dries up and it comes back a bit later
      for (let i = 0; i < this.owner.length; i++) if (this.owner[i] === sl.id) this.setOwner(i, -1);
      sl.respawnIn = 3;
    }
    sl.trailDirty = true;
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    this.updateScores();
    const players = this.slimes.filter((s) => s.player !== null);
    let winner = null;
    if (players.length === 2) {
      const alive = players.filter((s) => s.alive);
      if (alive.length === 1) winner = alive[0].player;
      else if (alive.length === 2 && players[0].cells !== players[1].cells) winner = players[0].cells > players[1].cells ? 0 : 1;
    }
    setTimeout(() => this.ctx.gameOver({ winner }), 1300);
  }

  // ---------- frame ----------
  update(dt, active) {
    this.splashes.update(dt);
    if (active && !this.finished) {
      this.started = true;
      this.time = Math.max(0, this.time - dt);
      for (const sl of this.slimes) {
        if (!sl.alive) {
          if ((sl.player === null || DEMO) && (sl.respawnIn -= dt) <= 0) this.spawn(sl);
          continue;
        }
        this.steer(sl, dt);
        this.move(sl, dt);
      }
      this.heads();
      this.updateScores();
      if (this.time <= 0) this.finish();
    }
    this.renderTimer();
    this.pose(dt);
    for (const sl of this.slimes) {
      if (!sl.trailDirty) continue;
      sl.trailDirty = false;
      const pts = sl.path.length ? sl.pts : [];
      for (const r of sl.ribbons) r.set(pts);
    }
    if (this.dirty) this.draw();
  }

  steer(sl, dt) {
    let target = null;
    if (sl.human) {
      // Like Slime Ski: alone, any puck, stick or key steers (the dock's pucks can
      // sit on either of its controllers); in a duel each player has their own.
      const v = this.ctx.playerCount === 2 ? this.ctx.input.players[sl.player] : this.ctx.input.vector;
      if (Math.hypot(v.x, v.y) > 0.35) target = Math.atan2(v.y, v.x);
    } else {
      target = this.think(sl, dt);
    }
    if (target === null) return;
    const d = THREE.MathUtils.clamp(angleDiff(target, sl.angle), -TURN * dt, TURN * dt);
    sl.angle += d;
  }

  move(sl, dt) {
    sl.ox = sl.x;
    sl.oy = sl.y;
    const speed = this.speed * (sl.player === null ? 0.88 : 1);
    sl.x += Math.cos(sl.angle) * speed * dt;
    sl.y += Math.sin(sl.angle) * speed * dt;
    // The edge doesn't hurt: you slide along it.
    const mx = W / 2 - CELL * 0.5;
    const my = H / 2 - CELL * 0.5;
    if (Math.abs(sl.x) > mx) {
      sl.x = Math.sign(sl.x) * mx;
      if (Math.cos(sl.angle) * Math.sign(sl.x) > 0) sl.angle = Math.sin(sl.angle) >= 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    if (Math.abs(sl.y) > my) {
      sl.y = Math.sign(sl.y) * my;
      if (Math.sin(sl.angle) * Math.sign(sl.y) > 0) sl.angle = Math.cos(sl.angle) >= 0 ? 0 : Math.PI;
    }
    const [c, r] = cellOf(sl.x, sl.y);
    const i = idx(c, r);
    if (i === sl.lastCell) return;
    sl.lastCell = i;
    this.enterCell(sl, i);
  }

  enterCell(sl, i) {
    const t = this.trail[i];
    if (t >= 0) {
      const other = this.slimes[t];
      if (other === sl) {
        // the last few cells are safe, so a tight turn doesn't count as a crash
        if (sl.path.lastIndexOf(i) < sl.path.length - 4) return this.burst(sl);
        return;
      } else {
        this.cut(sl, other);
        if (!sl.alive) return;
      }
    }
    if (this.owner[i] === sl.id) {
      if (sl.path.length) this.capture(sl);
      return;
    }
    if (!sl.path.length) sl.pts = [{ x: sl.ox, y: sl.oy }]; // where the trail leaves the puddle
    this.trail[i] = sl.id;
    sl.path.push(i);
    if (sl.pts.length < MAX_PTS) sl.pts.push({ x: sl.x, y: sl.y }); // for drawing a smooth line
    sl.trailDirty = true;
  }

  cut(by, victim) {
    this.burst(victim);
  }

  // Trail back home: the trail and everything it closes in becomes yours.
  capture(sl) {
    const id = sl.id;
    for (const i of sl.path) {
      this.trail[i] = -1;
      this.setOwner(i, id);
    }
    const before = sl.cells;
    // Flood the field from the edges over everything that isn't ours; what the
    // flood can't reach is closed in.
    const seen = new Uint8Array(COLS * ROWS);
    const queue = [];
    const push = (c, r) => {
      const i = idx(c, r);
      if (seen[i] || this.owner[i] === id) return;
      seen[i] = 1;
      queue.push(i);
    };
    for (let c = 0; c < COLS; c++) {
      push(c, 0);
      push(c, ROWS - 1);
    }
    for (let r = 0; r < ROWS; r++) {
      push(0, r);
      push(COLS - 1, r);
    }
    while (queue.length) {
      const i = queue.pop();
      const c = i % COLS;
      const r = (i / COLS) | 0;
      if (c > 0) push(c - 1, r);
      if (c < COLS - 1) push(c + 1, r);
      if (r > 0) push(c, r - 1);
      if (r < ROWS - 1) push(c, r + 1);
    }
    const victims = new Set();
    for (let i = 0; i < seen.length; i++) {
      if (seen[i] || this.owner[i] === id) continue;
      this.setOwner(i, id);
      // a slime caught inside the loop bursts
      const t = this.trail[i];
      if (t >= 0 && t !== id) victims.add(this.slimes[t]);
    }
    for (const other of this.slimes) {
      if (other === sl || !other.alive) continue;
      const [oc, or] = cellOf(other.x, other.y);
      if (this.owner[idx(oc, or)] === id && other.path.length) victims.add(other);
      if (other.cells <= 0) victims.add(other);
    }
    sl.path = [];
    const gained = sl.cells - before;
    this.ctx.audio.play(gained > 40 ? "score" : "grow");
    if (gained > 0) {
      this.splashes.burst(new THREE.Vector3(sl.x, 0.3, -sl.y), sl.color, Math.min(40, 8 + gained / 4), 2.6);
      sl.pop = 1.35;
    }
    for (const v of victims) this.cut(sl, v);
    sl.trailDirty = true;
  }

  // Two heads bump: whoever is out on a trail loses. Both out, both burst.
  heads() {
    const live = this.slimes.filter((s) => s.alive);
    for (let a = 0; a < live.length; a++) {
      for (let b = a + 1; b < live.length; b++) {
        const A = live[a];
        const B = live[b];
        if (!A.alive || !B.alive || Math.hypot(A.x - B.x, A.y - B.y) > CELL * 1.6) continue;
        const aOut = A.path.length > 0;
        const bOut = B.path.length > 0;
        if (aOut && !bOut) this.burst(A);
        else if (bOut && !aOut) this.burst(B);
        else if (aOut && bOut) {
          this.burst(A);
          this.burst(B);
        }
      }
    }
  }

  updateScores() {
    for (const sl of this.slimes) {
      if (sl.player === null) continue;
      const pct = Math.round((sl.cells / (COLS * ROWS)) * 100);
      const shown = sl.shown ?? 0;
      if (pct === shown) continue;
      sl.shown = pct;
      if (this.ctx.playerCount === 2) this.ctx.addScore(pct - shown, sl.player);
      else this.ctx.addScore(pct - shown);
    }
  }

  // ---------- rivals ----------
  // A rival plans a short loop out of its puddle (out, sideways, back home) and
  // follows it. It heads home early when someone comes close to its trail, and on
  // medium / hard it goes for a nearby trail of yours.
  think(sl, dt) {
    const home = this.owner[sl.lastCell] === sl.id;
    const aggressive = this.ctx.difficulty !== "easy";
    sl.thinkT = (sl.thinkT || 0) - dt;

    if (aggressive && sl.thinkT <= 0) {
      sl.thinkT = 0.25;
      sl.hunt = null;
      for (const o of this.slimes) {
        if (o === sl || !o.alive || !o.path.length) continue;
        for (let k = o.path.length - 1; k >= 0; k -= 2) {
          const i = o.path[k];
          const p = cellCenter(i % COLS, (i / COLS) | 0);
          const d = Math.hypot(p.x - sl.x, p.y - sl.y);
          if (d < (this.ctx.difficulty === "hard" ? 5 : 3.2) && (!sl.hunt || d < sl.hunt.d)) sl.hunt = { ...p, d };
        }
      }
    }
    if (sl.hunt && sl.path.length < 26) return Math.atan2(sl.hunt.y - sl.y, sl.hunt.x - sl.x);

    // danger: another slime close to us while we're out → go home
    if (!home && sl.path.length) {
      const threat = this.slimes.some((o) => o !== sl && o.alive && Math.hypot(o.x - sl.x, o.y - sl.y) < 3.2);
      if (threat || sl.path.length > 40) sl.plan = [this.nearestHome(sl)];
    }

    if (!sl.plan || !sl.plan.length) {
      if (home) {
        const a = Math.random() * Math.PI * 2;
        const out = 2.2 + Math.random() * 3.5;
        const side = (Math.random() < 0.5 ? -1 : 1) * (1.6 + Math.random() * 3);
        const clampP = (p) => ({ x: THREE.MathUtils.clamp(p.x, -W / 2 + 0.6, W / 2 - 0.6), y: THREE.MathUtils.clamp(p.y, -H / 2 + 0.6, H / 2 - 0.6) });
        const p1 = clampP({ x: sl.x + Math.cos(a) * out, y: sl.y + Math.sin(a) * out });
        const p2 = clampP({ x: p1.x + Math.cos(a + Math.PI / 2) * side, y: p1.y + Math.sin(a + Math.PI / 2) * side });
        sl.plan = [p1, p2, "home"];
      } else sl.plan = ["home"];
    }
    let t = sl.plan[0];
    if (t === "home") t = sl.plan[0] = this.nearestHome(sl);
    if (Math.hypot(t.x - sl.x, t.y - sl.y) < 0.45 || (sl.plan.length === 1 && home && !sl.path.length)) {
      sl.plan.shift();
      if (sl.plan[0] === "home") sl.plan[0] = this.nearestHome(sl);
      t = sl.plan[0];
      if (!t) return null;
    }
    // don't steer through our own trail: if the straight line crosses it, swing wide
    let ang = Math.atan2(t.y - sl.y, t.x - sl.x);
    for (const turn of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
      if (!this.ownTrailAhead(sl, ang + turn)) return ang + turn;
    }
    return ang;
  }

  ownTrailAhead(sl, a) {
    for (let d = CELL; d <= CELL * 3; d += CELL / 2) {
      const [c, r] = cellOf(sl.x + Math.cos(a) * d, sl.y + Math.sin(a) * d);
      if (!inside(c, r)) return false;
      const i = idx(c, r);
      if (this.trail[i] === sl.id && sl.path.lastIndexOf(i) < sl.path.length - 4) return true;
    }
    return false;
  }

  nearestHome(sl) {
    const [hc, hr] = cellOf(sl.x, sl.y);
    let best = null;
    for (let rad = 1; rad < 40 && !best; rad++) {
      for (let dc = -rad; dc <= rad; dc++) {
        for (const dr of [-rad, rad]) {
          for (const [c, r] of [[hc + dc, hr + dr], [hc + dr, hr + dc]]) {
            if (!inside(c, r) || this.owner[idx(c, r)] !== sl.id) continue;
            const p = cellCenter(c, r);
            const d = Math.hypot(p.x - sl.x, p.y - sl.y);
            if (!best || d < best.d) best = { ...p, d };
          }
        }
      }
    }
    return best || { x: sl.x, y: sl.y };
  }

  // ---------- drawing ----------
  pose(dt) {
    const t = performance.now() / 1000;
    for (const sl of this.slimes) {
      if (!sl.alive) continue;
      sl.pop += (1 - sl.pop) * Math.min(1, dt * 6);
      const squish = 1 + Math.sin(t * 9 + sl.id) * 0.06;
      sl.head.scale.set(1.05 * sl.pop, 1.05 * sl.pop / squish, 1.05 * sl.pop * squish);
      sl.head.position.set(sl.x, 0.46, -sl.y);
      sl.head.rotation.y = Math.atan2(Math.cos(sl.angle), Math.sin(sl.angle));
    }
  }

  // The field texture only holds the floor and the puddles, so it is redrawn and
  // sent to the GPU only when a puddle changes (a capture, a spawn, a burst).
  // Trails are ribbon meshes, updated when a slime enters a new cell.
  draw() {
    this.dirty = false;
    const g = this.g;
    const P = PX;
    // floor: dark lab tiles, so the goo glows on top
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        g.fillStyle = (c + r) % 2 ? "#2f2852" : "#352d5b";
        g.fillRect(c * P, (ROWS - 1 - r) * P, P, P);
      }
    }
    // puddles: rounded goo with a darker lip on the near side and a shine on the far side
    for (const sl of this.slimes) {
      const dark = `#${sl.color.clone().offsetHSL(0, 0.05, -0.2).getHexString()}`;
      const light = `#${sl.color.clone().offsetHSL(0, -0.15, 0.25).getHexString()}`;
      const own = (c, r) => inside(c, r) && this.owner[idx(c, r)] === sl.id;
      const shape = (dy, color) => {
        g.fillStyle = color;
        for (let i = 0; i < this.owner.length; i++) {
          if (this.owner[i] !== sl.id) continue;
          const c = i % COLS;
          const r = (i / COLS) | 0;
          const x = c * P;
          const y = (ROWS - 1 - r) * P + dy;
          g.beginPath();
          g.roundRect(x, y, P, P, P * 0.45);
          g.fill();
          if (own(c + 1, r)) g.fillRect(x + P / 2, y, P, P);
          if (own(c, r + 1)) g.fillRect(x, y - P / 2, P, P);
        }
      };
      shape(4, dark);
      shape(-2, light);
      shape(0, sl.css);
    }
    this.tex.needsUpdate = true;
  }

  // ---------- timer ----------
  makeTimer() {
    document.querySelector(".spread-timer")?.remove();
    this.timerEl = document.createElement("div");
    this.timerEl.className = "spread-timer";
    document.body.append(this.timerEl);
  }

  renderTimer() {
    const s = Math.ceil(this.time);
    const text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    if (this.timerEl.textContent !== text) this.timerEl.textContent = text;
    this.timerEl.classList.toggle("is-low", s <= 10);
  }

  dispose() {
    this.timerEl?.remove();
    this.tex?.dispose();
    for (const sl of this.slimes) for (const r of sl.ribbons) r.dispose();
  }
}

// A flat strip lying on the field through a list of points: one slime's trail.
// The buffers are allocated once; set() rewrites them and only draws what's used.
class Ribbon {
  constructor(color, width, y) {
    this.half = width / 2;
    this.y = y;
    this.pos = new Float32Array(MAX_PTS * 2 * 3);
    const index = new Uint16Array((MAX_PTS - 1) * 6);
    for (let k = 0; k < MAX_PTS - 1; k++) index.set([k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2], k * 6);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(new THREE.BufferAttribute(index, 1));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
  }

  set(pts) {
    const n = Math.min(pts.length, MAX_PTS);
    for (let k = 0; k < n; k++) {
      const a = pts[Math.max(0, k - 1)];
      const b = pts[Math.min(n - 1, k + 1)];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const p = pts[k];
      // world: x = x, z = -y; the side offset is the direction turned 90 degrees
      this.pos.set([p.x - dy * this.half, this.y, -(p.y + dx * this.half), p.x + dy * this.half, this.y, -(p.y - dx * this.half)], k * 6);
    }
    this.geo.setDrawRange(0, Math.max(0, n - 1) * 6);
    this.geo.attributes.position.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
