// Goo Marble Run: tilt the maze so the slime blob rolls to the drain before the
// timer runs out. Every level is a bigger maze. From level 3 there are goo pits next
// to the path (fall in and you go back a cell and lose 3 seconds), and dead ends hold
// golden drops for bonus points.
//
// 1 player: the puck tilts the whole maze.
// 2 players (together): player 1 tilts left/right, player 2 forward/back.
//
// The mazes are generated from the level number, so level 4 is always the same maze.
import * as THREE from "three";
import { makeSlime, Splashes } from "../slime.js";

const S = 1.3; // distance between cell centres
const T = 0.24; // wall thickness
const WALL_H = 0.5;
const R = 0.3; // blob radius
const MAX_TILT = THREE.MathUtils.degToRad(11);
const G = 9.81 * (5 / 7); // rolling ball on a slope
const PIT_R = 0.23; // fall in when the blob's centre is this close to a pit
const PIT_PENALTY = 3; // seconds
// ?demo: the blob drives itself through the maze (used to record the info video)
const DEMO = new URLSearchParams(location.search).has("demo");

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A maze of cols x rows cells. right[i]: wall between cell i and the one to its
// right; down[i]: wall between cell i and the one below (towards the player).
// On a phone held upright the maze is generated tall instead of wide.
export function makeMaze(level, portrait = false) {
  const wide = Math.min(5 + level, 12);
  const deep = Math.min(3 + level, 8);
  const cols = portrait ? deep : wide;
  const rows = portrait ? wide : deep;
  const rand = rng(level * 7919 + 17);
  const n = cols * rows;
  const id = (c, r) => r * cols + c;
  const right = new Array(n).fill(true);
  const down = new Array(n).fill(true);
  const seen = new Uint8Array(n);
  const stack = [id(0, rows - 1)];
  seen[stack[0]] = 1;
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const c = cur % cols;
    const r = (cur / cols) | 0;
    const options = [];
    if (c > 0 && !seen[id(c - 1, r)]) options.push([c - 1, r]);
    if (c < cols - 1 && !seen[id(c + 1, r)]) options.push([c + 1, r]);
    if (r > 0 && !seen[id(c, r - 1)]) options.push([c, r - 1]);
    if (r < rows - 1 && !seen[id(c, r + 1)]) options.push([c, r + 1]);
    if (!options.length) {
      stack.pop();
      continue;
    }
    const [nc, nr] = options[Math.floor(rand() * options.length)];
    if (nc !== c) right[id(Math.min(c, nc), r)] = false;
    else down[id(c, Math.min(r, nr))] = false;
    seen[id(nc, nr)] = 1;
    stack.push(id(nc, nr));
  }
  // a few extra openings, so a wrong turn isn't always a long way back
  const extra = Math.floor(n * 0.07);
  for (let k = 0; k < extra; k++) {
    const c = Math.floor(rand() * cols);
    const r = Math.floor(rand() * rows);
    if (rand() < 0.5 && c < cols - 1) right[id(c, r)] = false;
    else if (r < rows - 1) down[id(c, r)] = false;
  }
  const neighbours = (i) => {
    const c = i % cols;
    const r = (i / cols) | 0;
    const out = [];
    if (c < cols - 1 && !right[i]) out.push(id(c + 1, r));
    if (c > 0 && !right[id(c - 1, r)]) out.push(id(c - 1, r));
    if (r < rows - 1 && !down[i]) out.push(id(c, r + 1));
    if (r > 0 && !down[id(c, r - 1)]) out.push(id(c, r - 1));
    return out;
  };
  // start near the player (bottom left), exit = the cell furthest away
  const start = id(0, rows - 1);
  const dist = new Int32Array(n).fill(-1);
  const parent = new Int32Array(n).fill(-1);
  dist[start] = 0;
  const queue = [start];
  for (let q = 0; q < queue.length; q++) {
    for (const nb of neighbours(queue[q])) {
      if (dist[nb] >= 0) continue;
      dist[nb] = dist[queue[q]] + 1;
      parent[nb] = queue[q];
      queue.push(nb);
    }
  }
  let exit = start;
  for (let i = 0; i < n; i++) if (dist[i] > dist[exit]) exit = i;
  const path = [];
  for (let i = exit; i >= 0; i = parent[i]) path.unshift(i);
  const onPath = new Set(path);

  // goo pits beside the path on straight stretches, from level 3
  const pits = [];
  const pitCount = Math.max(0, Math.min(level - 2, 6));
  const straight = [];
  for (let k = 2; k < path.length - 2; k++) {
    const a = path[k - 1];
    const b = path[k + 1];
    const sameRow = ((a / cols) | 0) === ((b / cols) | 0);
    const sameCol = a % cols === b % cols;
    if (sameRow || sameCol) straight.push({ k, horizontal: sameRow });
  }
  for (let t = 0; t < pitCount && straight.length; t++) {
    const pick = straight.splice(Math.floor(rand() * straight.length), 1)[0];
    if (pits.some((p) => Math.abs(p.k - pick.k) < 2)) continue;
    pits.push({ k: pick.k, cell: path[pick.k], horizontal: pick.horizontal, side: rand() < 0.5 ? -1 : 1 });
  }
  // golden drops in dead ends off the path
  const drops = [];
  for (let i = 0; i < n && drops.length < 3; i++) {
    if (onPath.has(i) || neighbours(i).length !== 1 || dist[i] < 0) continue;
    if (rand() < 0.6) drops.push(i);
  }
  return { level, cols, rows, right, down, start, exit, path, pits, drops, id, neighbours };
}

export class MarbleGame {
  constructor(ctx) {
    this.ctx = ctx;
    this.music = "balance";
    this.background = "marble";
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 200);
    this.perCell = { easy: 3.2, medium: 2.5, hard: 1.9 }[ctx.difficulty];
    this.level = Math.max(1, Number(new URLSearchParams(location.search).get("level")) || 1);
    this.tilt = { x: 0, y: 0 };
    this.aspect = innerWidth / innerHeight;
  }

  resize(aspect) {
    this.aspect = aspect;
    if (!this.maze) return;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const needH = this.maze.rows * S + T + 2.2;
    const needW = this.maze.cols * S + T + 1.2;
    const d = Math.max(needH / 2 / Math.tan(fov / 2), needW / 2 / (Math.tan(fov / 2) * aspect));
    this.camera.position.set(0, d * 0.93, d * 0.36);
    this.camera.lookAt(0, 0, 0.25);
  }

  async load() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0xffffff, 0x5c4a7a, 1.25));
    this.sun = new THREE.DirectionalLight(0xffffff, 1.7);
    this.sun.position.set(-6, 20, 9);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    s.add(this.sun);
    this.board = new THREE.Group();
    s.add(this.board);
    this.blob = makeSlime(new THREE.Color(this.ctx.playerColor(0)), { eyes: true });
    this.blob.scale.setScalar(R * 2.1);
    this.splashes = new Splashes(s);
    this.makeHud();
    this.buildLevel();
  }

  start() {
    this.running = true;
  }

  // ---------- level ----------
  buildLevel() {
    if (this.mazeGroup) {
      this.board.remove(this.mazeGroup);
      this.mazeGroup.traverse((o) => {
        o.geometry?.dispose?.();
        o.material?.map?.dispose?.();
      });
    }
    const m = (this.maze = makeMaze(this.level, this.aspect < 0.85));
    const g = (this.mazeGroup = new THREE.Group());
    this.board.add(g);
    this.board.rotation.set(0, 0, 0);
    this.tilt = { x: 0, y: 0 };
    const width = m.cols * S + T;
    const depth = m.rows * S + T;
    this.cellPos = (i) => ({ x: ((i % m.cols) - (m.cols - 1) / 2) * S, z: (((i / m.cols) | 0) - (m.rows - 1) / 2) * S });

    // floor
    const floor = new THREE.Mesh(new THREE.BoxGeometry(width, 0.4, depth), [
      ...Array(2).fill(new THREE.MeshStandardMaterial({ color: 0x3b2f66, roughness: 0.7 })),
      new THREE.MeshStandardMaterial({ map: this.floorTexture(m), roughness: 0.6 }),
      ...Array(3).fill(new THREE.MeshStandardMaterial({ color: 0x3b2f66, roughness: 0.7 })),
    ]);
    floor.position.y = -0.2;
    floor.receiveShadow = true;
    g.add(floor);

    // walls: jelly blocks, one instanced mesh
    this.rects = [];
    const add = (x, z, hx, hz) => this.rects.push({ x, z, hx, hz });
    for (let i = 0; i < m.cols * m.rows; i++) {
      const p = this.cellPos(i);
      const c = i % m.cols;
      const r = (i / m.cols) | 0;
      if (c < m.cols - 1 && m.right[i]) add(p.x + S / 2, p.z, T / 2, S / 2 + T / 2);
      if (r < m.rows - 1 && m.down[i]) add(p.x, p.z + S / 2, S / 2 + T / 2, T / 2);
    }
    add(0, -depth / 2 + T / 2, width / 2, T / 2);
    add(0, depth / 2 - T / 2, width / 2, T / 2);
    add(-width / 2 + T / 2, 0, T / 2, depth / 2);
    add(width / 2 - T / 2, 0, T / 2, depth / 2);
    const wallMat = new THREE.MeshPhysicalMaterial({ color: 0x7be0c3, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15, sheen: 0.5, sheenColor: new THREE.Color(0xc8fff0) });
    const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), wallMat, this.rects.length);
    const mtx = new THREE.Matrix4();
    this.rects.forEach((w, k) => {
      mtx.compose(new THREE.Vector3(w.x, WALL_H / 2, w.z), new THREE.Quaternion(), new THREE.Vector3(w.hx * 2, WALL_H, w.hz * 2));
      walls.setMatrixAt(k, mtx);
    });
    walls.castShadow = true;
    walls.receiveShadow = true;
    g.add(walls);
    this.addCoopStrips(g, width, depth);

    // drain at the exit: a glowing ring with a swirl
    const e = this.cellPos(m.exit);
    this.exitPos = e;
    const drain = new THREE.Group();
    drain.position.set(e.x, 0.01, e.z);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.42, 40), new THREE.MeshBasicMaterial({ color: 0x0b2a1f }));
    hole.rotation.x = -Math.PI / 2;
    drain.add(hole);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.07, 12, 40), new THREE.MeshStandardMaterial({ color: 0x7dff9b, emissive: 0x3dff7a, emissiveIntensity: 0.9 }));
    ring.rotation.x = -Math.PI / 2;
    drain.add(ring);
    this.swirl = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.34, 32, 1, 0, Math.PI * 1.2), new THREE.MeshBasicMaterial({ color: 0x3dff7a, transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
    this.swirl.rotation.x = -Math.PI / 2;
    this.swirl.position.y = 0.01;
    drain.add(this.swirl);
    g.add(drain);

    // start pad
    const st = this.cellPos(m.start);
    const pad = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshStandardMaterial({ color: new THREE.Color(this.ctx.playerColor(0)), transparent: true, opacity: 0.35 }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(st.x, 0.005, st.z);
    g.add(pad);

    // goo pits
    this.pits = m.pits.map((p) => {
      const c = this.cellPos(p.cell);
      const off = 0.3 * p.side;
      const pos = p.horizontal ? { x: c.x, z: c.z + off } : { x: c.x + off, z: c.z };
      const pit = new THREE.Mesh(new THREE.CircleGeometry(0.3, 28), new THREE.MeshBasicMaterial({ color: 0x14081f }));
      pit.rotation.x = -Math.PI / 2;
      pit.position.set(pos.x, 0.006, pos.z);
      g.add(pit);
      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.05, 8, 28), new THREE.MeshStandardMaterial({ color: 0x9b4dff, emissive: 0x5a1fb0, emissiveIntensity: 0.5 }));
      lip.rotation.x = -Math.PI / 2;
      lip.position.set(pos.x, 0.01, pos.z);
      g.add(lip);
      return { ...pos, cell: p.cell };
    });

    // golden drops
    this.drops = m.drops.map((cell) => {
      const p = this.cellPos(cell);
      const d = makeSlime(new THREE.Color(0xffc93c));
      d.scale.setScalar(0.34);
      d.position.set(p.x, 0.2, p.z);
      g.add(d);
      return { ...p, mesh: d, taken: false };
    });

    // blob
    g.add(this.blob);
    this.ball = { x: st.x, z: st.z, vx: 0, vz: 0 };
    this.cell = m.start;
    this.prevCell = m.start;
    this.state = "play";
    this.blob.visible = true;
    this.blob.scale.setScalar(R * 2.1);
    this.time = Math.round(m.path.length * this.perCell + 8);
    this.pathIndex = new Map(m.path.map((c, k) => [c, k]));

    Object.assign(this.sun.shadow.camera, { left: -width / 2 - 1, right: width / 2 + 1, top: depth / 2 + 1, bottom: -depth / 2 - 1, near: 1, far: 60 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.resize(this.aspect);
    this.levelEl.textContent = `Level ${this.level}`;
  }

  floorTexture(m) {
    const P = 64;
    const cv = document.createElement("canvas");
    cv.width = m.cols * P;
    cv.height = m.rows * P;
    const g = cv.getContext("2d");
    for (let r = 0; r < m.rows; r++) {
      for (let c = 0; c < m.cols; c++) {
        g.fillStyle = (c + r) % 2 ? "#e9e2ff" : "#f3eeff";
        g.fillRect(c * P, r * P, P, P);
      }
    }
    // little goo speckles
    const rand = rng(m.level * 31 + 5);
    for (let k = 0; k < m.cols * m.rows * 2; k++) {
      g.fillStyle = `rgba(150, 110, 230, ${0.1 + rand() * 0.12})`;
      g.beginPath();
      g.arc(rand() * cv.width, rand() * cv.height, 2 + rand() * 5, 0, Math.PI * 2);
      g.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  // Together: player 1's colour on the left/right edges, player 2's on the near/far edges.
  addCoopStrips(g, width, depth) {
    if (this.ctx.mode !== "coop") return;
    const mat = (i) => new THREE.MeshStandardMaterial({ color: this.ctx.playerColor(i), emissive: this.ctx.playerColor(i), emissiveIntensity: 0.4 });
    for (const side of [-1, 1]) {
      const lr = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.4, depth - 0.4), mat(0));
      lr.position.set(side * (width / 2 + 0.09), 0, 0);
      g.add(lr);
      const fb = new THREE.Mesh(new THREE.BoxGeometry(width - 0.4, 0.4, 0.18), mat(1));
      fb.position.set(0, 0, side * (depth / 2 + 0.09));
      g.add(fb);
    }
  }

  // ---------- frame ----------
  update(dt, active) {
    this.splashes.update(dt);
    const t = performance.now() / 1000;
    if (this.swirl) this.swirl.rotation.z = -t * 3;
    for (const d of this.drops || []) if (!d.taken) d.mesh.position.y = 0.2 + Math.sin(t * 3 + d.x) * 0.05;

    let want = { x: 0, y: 0 };
    if (active && this.state === "play") want = DEMO ? this.autopilot() : this.ctx.boardInput();
    const k = Math.min(1, dt * 9);
    this.tilt.x += (want.x * MAX_TILT - this.tilt.x) * k;
    this.tilt.y += (want.y * MAX_TILT - this.tilt.y) * k;
    this.board.rotation.set(-this.tilt.y, 0, -this.tilt.x);

    if (active && !this.finished) {
      if (this.state === "play") {
        this.time = Math.max(0, this.time - dt);
        this.physics(dt);
        this.checks();
        if (this.time <= 0) this.timeUp();
      } else if (this.state === "fall" || this.state === "drain") {
        this.anim -= dt;
        const f = Math.max(0, this.anim / 0.6);
        this.blob.scale.setScalar(R * 2.1 * f);
        this.blob.position.y = R * 0.9 * f - (1 - f) * 0.15;
        if (this.state === "drain") {
          this.ball.x += (this.exitPos.x - this.ball.x) * Math.min(1, dt * 8);
          this.ball.z += (this.exitPos.z - this.ball.z) * Math.min(1, dt * 8);
        }
        if (this.anim <= 0) this.state === "fall" ? this.respawn() : this.levelDone();
      } else if (this.state === "clear") {
        this.anim -= dt;
        if (this.anim <= 0) {
          this.level++;
          this.bannerEl.classList.remove("is-on");
          this.buildLevel();
        }
      }
    }
    this.pose(dt);
    this.renderHud();
  }

  physics(dt) {
    const b = this.ball;
    const ax = G * Math.sin(this.tilt.x);
    const az = -G * Math.sin(this.tilt.y);
    const steps = 4;
    const h = dt / steps;
    let hit = 0;
    for (let s = 0; s < steps; s++) {
      b.vx += ax * h;
      b.vz += az * h;
      const damp = 1 - Math.min(1, 0.7 * h);
      b.vx *= damp;
      b.vz *= damp;
      const sp = Math.hypot(b.vx, b.vz);
      if (sp > 6) {
        b.vx *= 6 / sp;
        b.vz *= 6 / sp;
      }
      b.x += b.vx * h;
      b.z += b.vz * h;
      for (let pass = 0; pass < 2; pass++) {
        for (const w of this.rects) {
          const qx = Math.max(w.x - w.hx, Math.min(w.x + w.hx, b.x));
          const qz = Math.max(w.z - w.hz, Math.min(w.z + w.hz, b.z));
          let dx = b.x - qx;
          let dz = b.z - qz;
          const d2 = dx * dx + dz * dz;
          if (d2 >= R * R) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-6) {
            // centre inside a wall (shouldn't happen): push out the short way
            const px = w.hx - Math.abs(b.x - w.x);
            const pz = w.hz - Math.abs(b.z - w.z);
            if (px < pz) [dx, dz, d] = [Math.sign(b.x - w.x) || 1, 0, -px];
            else [dx, dz, d] = [0, Math.sign(b.z - w.z) || 1, -pz];
          } else {
            dx /= d;
            dz /= d;
          }
          b.x += dx * (R - d);
          b.z += dz * (R - d);
          const vn = b.vx * dx + b.vz * dz;
          if (vn < 0) {
            b.vx -= 1.35 * vn * dx;
            b.vz -= 1.35 * vn * dz;
            hit = Math.max(hit, -vn);
          }
        }
      }
    }
    if (hit > 2.2 && performance.now() - (this.lastBump || 0) > 150) {
      this.lastBump = performance.now();
      this.ctx.audio.play("splat");
      this.squash = Math.min(0.35, hit * 0.06);
    }
  }

  cellAt(x, z) {
    const m = this.maze;
    const c = Math.round(x / S + (m.cols - 1) / 2);
    const r = Math.round(z / S + (m.rows - 1) / 2);
    return m.id(Math.max(0, Math.min(m.cols - 1, c)), Math.max(0, Math.min(m.rows - 1, r)));
  }

  checks() {
    const b = this.ball;
    const cell = this.cellAt(b.x, b.z);
    if (cell !== this.cell) {
      this.prevCell = this.cell;
      this.cell = cell;
    }
    for (const d of this.drops) {
      if (d.taken || Math.hypot(d.x - b.x, d.z - b.z) > 0.45) continue;
      d.taken = true;
      d.mesh.visible = false;
      this.ctx.addScore(10);
      this.ctx.audio.play("grow");
      this.splashes.burst(this.worldPos(d.x, 0.3, d.z), 0xffc93c, 12, 2);
    }
    for (const p of this.pits) {
      if (Math.hypot(p.x - b.x, p.z - b.z) > PIT_R) continue;
      this.state = "fall";
      this.anim = 0.6;
      this.fallAt = p;
      this.ctx.audio.play("crash");
      this.ctx.flash(0x9b4dff);
      return;
    }
    if (Math.hypot(this.exitPos.x - b.x, this.exitPos.z - b.z) < 0.4) {
      this.state = "drain";
      this.anim = 0.6;
      this.ctx.audio.play("score");
    }
  }

  respawn() {
    // back to the cell you came from, so the pit is ahead of you again
    let back = this.prevCell;
    if (back === this.fallAt.cell) back = this.maze.start;
    const p = this.cellPos(back);
    Object.assign(this.ball, { x: p.x, z: p.z, vx: 0, vz: 0 });
    this.cell = back;
    this.time = Math.max(0.5, this.time - PIT_PENALTY);
    this.showBanner(`-${PIT_PENALTY} s`, true);
    this.blob.scale.setScalar(R * 2.1);
    this.state = "play";
  }

  levelDone() {
    const left = Math.ceil(this.time);
    this.ctx.addScore(50 + left * 2);
    this.ctx.flash(0x3dff7a);
    this.splashes.burst(this.worldPos(this.exitPos.x, 0.3, this.exitPos.z), new THREE.Color(this.ctx.playerColor(0)), 30, 3.5);
    this.blob.visible = false;
    this.showBanner(`Level ${this.level} gehaald! +${50 + left * 2}`);
    this.state = "clear";
    this.anim = 2;
  }

  timeUp() {
    if (this.finished) return;
    this.finished = true;
    this.state = "over";
    this.ctx.audio.play("crash");
    this.splashes.burst(this.worldPos(this.ball.x, 0.3, this.ball.z), new THREE.Color(this.ctx.playerColor(0)), 30, 4);
    this.blob.visible = false;
    this.showBanner("Tijd op!");
    setTimeout(() => this.ctx.gameOver(), 1300);
  }

  worldPos(x, y, z) {
    return this.board.localToWorld(new THREE.Vector3(x, y, z));
  }

  // ?demo autopilot: aim for a cell a bit further along the solution path and tilt
  // so the blob's velocity points there.
  autopilot() {
    const m = this.maze;
    const k = this.pathIndex.get(this.cell);
    const i = k === undefined ? this.prevCell : m.path[Math.min(m.path.length - 1, k + 1)];
    const target = this.cellPos(i);
    const pit = this.pits.find((p) => p.cell === i || p.cell === this.cell);
    if (pit) {
      // keep to the other side of the corridor
      target.x += Math.sign(target.x - pit.x) * 0.15;
      target.z += Math.sign(target.z - pit.z) * 0.15;
    }
    const dx = target.x - this.ball.x;
    const dz = target.z - this.ball.z;
    const wantVx = Math.max(-1.6, Math.min(1.6, dx * 3));
    const wantVz = Math.max(-1.6, Math.min(1.6, dz * 3));
    const x = Math.max(-1, Math.min(1, (wantVx - this.ball.vx) * 0.9));
    const y = Math.max(-1, Math.min(1, -(wantVz - this.ball.vz) * 0.9));
    return { x, y };
  }

  pose(dt) {
    if (!this.ball || this.state === "fall" || this.state === "drain") {
      if (this.ball) this.blob.position.set(this.ball.x, this.blob.position.y, this.ball.z);
      return;
    }
    const b = this.ball;
    const sp = Math.hypot(b.vx, b.vz);
    this.squash = (this.squash || 0) * Math.max(0, 1 - dt * 6);
    const stretch = Math.min(0.18, sp * 0.03) + 0;
    const base = R * 2.1;
    this.blob.scale.set(base * (1 + stretch * 0.4 + this.squash), base * (1 - stretch * 0.5 - this.squash), base * (1 + stretch + this.squash * 0.5));
    this.blob.position.set(b.x, R * 0.86 * (1 - this.squash), b.z);
    if (sp > 0.3) {
      const want = Math.atan2(b.vx, b.vz);
      const cur = this.blob.rotation.y;
      this.blob.rotation.y = cur + Math.atan2(Math.sin(want - cur), Math.cos(want - cur)) * Math.min(1, dt * 8);
    }
  }

  // ---------- HUD ----------
  makeHud() {
    document.querySelectorAll(".round-timer, .round-level, .round-banner").forEach((el) => el.remove());
    this.timerEl = Object.assign(document.createElement("div"), { className: "round-timer" });
    this.levelEl = Object.assign(document.createElement("div"), { className: "round-level" });
    this.bannerEl = Object.assign(document.createElement("div"), { className: "round-banner" });
    document.body.append(this.timerEl, this.levelEl, this.bannerEl);
  }

  showBanner(text, small = false) {
    const el = this.bannerEl;
    el.textContent = text;
    el.classList.toggle("is-small", small);
    el.classList.remove("is-on");
    void el.offsetWidth;
    el.classList.add("is-on");
    clearTimeout(this.bannerT);
    if (small) this.bannerT = setTimeout(() => el.classList.remove("is-on"), 900);
  }

  renderHud() {
    if (!this.timerEl || this.time === undefined) return;
    const s = Math.ceil(this.time);
    const text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    if (this.timerEl.textContent !== text) this.timerEl.textContent = text;
    this.timerEl.classList.toggle("is-low", s <= 10 && this.state === "play");
  }

  dispose() {
    clearTimeout(this.bannerT);
    for (const el of [this.timerEl, this.levelEl, this.bannerEl]) el?.remove();
    this.mazeGroup?.traverse((o) => o.material?.map?.dispose?.());
  }
}
