// Slime Surf: ride an endless goo sea on a surfboard. Lean left and right to steer
// between rocks, buoys and jelly blobs. Lean forward to pump for speed, lean back to
// brake. Golden drops give points (solo) or a speed boost (race).
//
// 1 player: 3 hearts. A hit costs a heart and slows you down; score = distance + drops.
// 2 players (race): split screen on the same sea. A hit is a wipe-out that slows you
// down; the first slime over the finish line wins.
import * as THREE from "three";
import { makeSlime, Splashes } from "../slime.js";

const LANE = 6; // half width of the course
const SLOTS = [-4.8, -2.4, 0, 2.4, 4.8];
const SURFER_R = 0.45;
const LIVES = 3;
const SEA_W = 34;
const SEA_L = 180;
const SEA_SEG_X = 34;
const SEA_SEG_Z = 120;
const STEP_Z = SEA_L / SEA_SEG_Z;
// ?demo: the surfers ride themselves (used to record the info video)
const DEMO = new URLSearchParams(location.search).has("demo");

const waveH = (x, z, t) => 0.45 * Math.sin(z * 0.18 + t * 1.6) + 0.25 * Math.sin(x * 0.5 + z * 0.07 - t * 1.1) + 0.1 * Math.sin((x + z) * 0.9 + t * 2.3);

const TYPES = {
  rock: { r: 0.95 },
  buoy: { r: 0.55 },
  jelly: { r: 0.75 },
};

export class SurfGame {
  constructor(ctx) {
    this.ctx = ctx;
    this.music = "ski";
    this.background = "surf";
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 300);
    this.race = ctx.mode === "versus";
    this.base = { easy: 10, medium: 12, hard: 14 }[ctx.difficulty];
    this.finishAt = { easy: 600, medium: 800, hard: 1000 }[ctx.difficulty];
    this.items = [];
    this.nextRow = -30;
    this.clock = 0;
    this.foam = [];
    const count = this.race ? 2 : 1;
    this.surfers = Array.from({ length: count }, (_, i) => ({
      index: i,
      x: this.race ? (i === 0 ? -2 : 2) : 0,
      z: 0,
      vx: 0,
      speed: 0,
      lives: LIVES,
      hurt: 0, // invulnerable for this long after a hit
      slow: 0, // wipe-out slowdown left
      boost: 0,
      dist: 0,
      scored: 0,
      camera: i === 0 ? this.camera : new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 300),
    }));
  }

  resize(aspect) {
    const a = this.race ? aspect / 2 : aspect;
    // keep the course about as wide on screen on a phone or in half a split screen
    const fov = THREE.MathUtils.clamp(60 * Math.sqrt(1.5 / a), 55, 88);
    for (const s of this.surfers) {
      s.camera.aspect = a;
      s.camera.fov = fov;
      s.camera.updateProjectionMatrix();
    }
  }

  render(renderer) {
    if (!this.race) return renderer.render(this.scene, this.camera);
    const size = renderer.getSize(new THREE.Vector2());
    const half = Math.floor(size.x / 2);
    renderer.setScissorTest(true);
    this.surfers.forEach((s, i) => {
      renderer.setViewport(i * half, 0, half, size.y);
      renderer.setScissor(i * half, 0, half, size.y);
      renderer.render(this.scene, s.camera);
    });
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
  }

  async load() {
    const s = this.scene;
    const sky = new THREE.Color(0xbdf0ff);
    s.background = sky;
    s.fog = new THREE.Fog(sky, 45, 150);
    s.add(new THREE.HemisphereLight(0xffffff, 0x2a8f7a, 1.4));
    const sun = new THREE.DirectionalLight(0xfff4dc, 1.8);
    sun.position.set(-10, 25, 12);
    s.add(sun);

    // the goo sea: one grid that follows the surfers, its waves computed in world space
    const geo = new THREE.PlaneGeometry(SEA_W, SEA_L, SEA_SEG_X, SEA_SEG_Z);
    geo.rotateX(-Math.PI / 2);
    this.seaBase = Float32Array.from(geo.attributes.position.array);
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
    this.sea = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.05 }));
    s.add(this.sea);
    this.seaDeep = new THREE.Color(0x14a58a);
    this.seaFoam = new THREE.Color(0xd9fff3);

    // lane markers: pink goo floats on both sides
    this.markers = new THREE.InstancedMesh(new THREE.SphereGeometry(0.3, 14, 10), new THREE.MeshStandardMaterial({ color: 0xff6fb5, roughness: 0.3, emissive: 0x6a1040, emissiveIntensity: 0.3 }), 80);
    s.add(this.markers);

    // a few far clouds and a sun disc, they ride along with the camera
    this.sky = new THREE.Group();
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    for (let k = 0; k < 7; k++) {
      const cloud = new THREE.Group();
      for (let j = 0; j < 4; j++) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(3 + Math.random() * 3, 12, 8), cloudMat);
        puff.position.set(j * 4 - 6, Math.random() * 2, 0);
        cloud.add(puff);
      }
      cloud.position.set(-90 + k * 30 + Math.random() * 10, 18 + Math.random() * 14, -200);
      cloud.scale.y = 0.6;
      this.sky.add(cloud);
    }
    const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(10, 32), new THREE.MeshBasicMaterial({ color: 0xfff1a8, fog: false }));
    sunDisc.position.set(40, 40, -205);
    this.sky.add(sunDisc);
    s.add(this.sky);

    // finish line (race): a goo arch over the course
    if (this.race) {
      const arch = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0x7a5a00, emissiveIntensity: 0.4, roughness: 0.3 });
      const bar = new THREE.Mesh(new THREE.TorusGeometry(LANE + 1, 0.35, 12, 40, Math.PI), mat);
      arch.add(bar);
      const check = document.createElement("canvas");
      check.width = 256;
      check.height = 16;
      const g = check.getContext("2d");
      for (let k = 0; k < 32; k++) {
        g.fillStyle = k % 2 ? "#ffffff" : "#222222";
        g.fillRect(k * 8, 0, 8, 8);
        g.fillStyle = k % 2 ? "#222222" : "#ffffff";
        g.fillRect(k * 8, 8, 8, 8);
      }
      const line = new THREE.Mesh(new THREE.PlaneGeometry(LANE * 2 + 2, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(check), transparent: true, opacity: 0.85 }));
      line.rotation.x = -Math.PI / 2;
      line.position.y = 0.6;
      arch.add(line);
      arch.position.z = -this.finishAt;
      s.add(arch);
    }

    // shared looks for obstacles
    this.mats = {
      rock: new THREE.MeshStandardMaterial({ color: 0x6d5a8f, roughness: 0.85, flatShading: true }),
      buoyRed: new THREE.MeshStandardMaterial({ color: 0xff4d5e, roughness: 0.4 }),
      buoyWhite: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }),
      drop: new THREE.MeshStandardMaterial({ color: 0xffc93c, emissive: 0x8a5a00, emissiveIntensity: 0.5, roughness: 0.2 }),
    };
    this.geos = {
      rock: new THREE.DodecahedronGeometry(1, 0),
      buoy: new THREE.CylinderGeometry(0.45, 0.55, 0.6, 16),
      buoyTop: new THREE.ConeGeometry(0.45, 0.6, 16),
      drop: new THREE.SphereGeometry(0.35, 16, 12),
    };

    // surfers
    for (const sf of this.surfers) {
      const color = new THREE.Color(this.ctx.playerColor(sf.index));
      const g = new THREE.Group();
      const board = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }));
      board.scale.set(0.55, 0.07, 1.45);
      g.add(board);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 2.2), new THREE.MeshStandardMaterial({ color, roughness: 0.35 }));
      stripe.position.y = 0.065;
      g.add(stripe);
      const slime = makeSlime(color, { eyes: true });
      slime.scale.setScalar(0.85);
      slime.position.y = 0.42;
      slime.rotation.y = Math.PI * 0.62;
      g.add(slime);
      sf.slime = slime;
      sf.group = g;
      s.add(g);
    }
    this.splashes = new Splashes(s);
    this.makeHud();
    this.spawnAhead();
    this.updateSea(0);
    this.place(0);
  }

  start() {}

  // ---------- course ----------
  get leaderZ() {
    return Math.min(...this.surfers.map((s) => s.z));
  }

  spawnAhead() {
    while (this.nextRow > this.leaderZ - 150) {
      const d = -this.nextRow;
      if (!this.race || d < this.finishAt - 15) this.spawnRow(this.nextRow, d);
      const gap = Math.max(6.5, 14 - d / 120) * { easy: 1.25, medium: 1, hard: 0.85 }[this.ctx.difficulty];
      this.nextRow -= gap * (0.8 + Math.random() * 0.4);
    }
  }

  spawnRow(z, d) {
    const slots = [...SLOTS].sort(() => Math.random() - 0.5);
    const count = Math.min(3, 1 + Math.floor(Math.random() * (1 + d / 250)));
    for (let k = 0; k < count; k++) {
      const x = slots[k] + (Math.random() - 0.5) * 0.8;
      const roll = Math.random();
      this.addItem(roll < 0.4 ? "rock" : roll < 0.7 ? "buoy" : "jelly", x, z + (Math.random() - 0.5) * 2);
    }
    if (Math.random() < 0.4) this.addItem("drop", slots[count] + (Math.random() - 0.5) * 0.6, z);
  }

  addItem(type, x, z) {
    let mesh;
    if (type === "rock") {
      mesh = new THREE.Mesh(this.geos.rock, this.mats.rock);
      mesh.scale.set(1, 0.8 + Math.random() * 0.5, 1);
      mesh.rotation.set(Math.random(), Math.random() * 6, Math.random());
    } else if (type === "buoy") {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(this.geos.buoy, this.mats.buoyRed);
      const top = new THREE.Mesh(this.geos.buoyTop, this.mats.buoyWhite);
      top.position.y = 0.6;
      mesh.add(body, top);
    } else if (type === "jelly") {
      mesh = makeSlime(new THREE.Color().setHSL(0.78 + Math.random() * 0.12, 0.75, 0.62), { eyes: true });
      mesh.scale.setScalar(1.5);
      mesh.rotation.y = 0;
    } else {
      mesh = new THREE.Mesh(this.geos.drop, this.mats.drop);
    }
    this.scene.add(mesh);
    this.items.push({ type, x, z, r: TYPES[type]?.r ?? 0.6, mesh, phase: Math.random() * 6, taken: false });
  }

  // ---------- frame ----------
  update(dt, active) {
    this.splashes.update(dt);
    this.clock += dt;
    if (active && !this.finished) {
      this.time = (this.time || 0) + dt;
      for (const sf of this.surfers) this.ride(sf, dt);
      this.spawnAhead();
      this.collide();
      this.cleanup();
      if (this.race) {
        const done = this.surfers.filter((s) => s.dist >= this.finishAt);
        if (done.length) this.finishRace(done.sort((a, b) => a.z - b.z)[0]);
      }
    }
    this.updateSea(dt);
    this.place(dt);
    this.renderHud();
  }

  ride(sf, dt) {
    const v = DEMO ? this.autopilot(sf) : this.race ? this.ctx.input.players[sf.index] : this.ctx.input.vector;
    const lean = v.y > 0.25 ? 1.25 : v.y < -0.25 ? 0.7 : 1;
    const ramp = Math.min(10, this.time * 0.12);
    let target = (this.base + ramp) * lean;
    if (sf.slow > 0) {
      sf.slow -= dt;
      target *= 0.35 + 0.65 * (1 - Math.max(0, sf.slow) / 1.3);
    }
    if (sf.boost > 0) {
      sf.boost -= dt;
      target *= 1.4;
    }
    sf.speed += (target - sf.speed) * Math.min(1, dt * 2.2);
    sf.vx += (v.x * 8 - sf.vx) * Math.min(1, dt * 6);
    sf.x = THREE.MathUtils.clamp(sf.x + sf.vx * dt, -LANE, LANE);
    if (Math.abs(sf.x) >= LANE) sf.vx = 0;
    sf.z -= sf.speed * dt;
    sf.dist = -sf.z;
    sf.hurt = Math.max(0, sf.hurt - dt);
    sf.lean = v.y;
    // points: 1 per 5 m (solo), the distance in 10 m steps (race)
    const step = this.race ? 10 : 5;
    const got = Math.floor(sf.dist / step);
    if (got > sf.scored) {
      const n = got - sf.scored;
      sf.scored = got;
      if (this.race) this.ctx.addScore(n * 10, sf.index);
      else this.ctx.addScore(n);
    }
    // foam wake
    sf.wakeT = (sf.wakeT || 0) - dt;
    if (sf.wakeT <= 0) {
      sf.wakeT = 0.04;
      this.addFoam(sf.x + (Math.random() - 0.5) * 0.4, sf.z + 1.3);
    }
  }

  collide() {
    for (const sf of this.surfers) {
      for (const it of this.items) {
        if (it.taken) continue;
        const dz = it.z - sf.z;
        if (Math.abs(dz) > 2) continue;
        if (Math.hypot(it.x - sf.x, dz * 0.8) > it.r + SURFER_R) continue;
        if (it.type === "drop") {
          it.taken = true;
          it.mesh.visible = false;
          this.ctx.audio.play("grow");
          this.splashes.burst(new THREE.Vector3(it.x, 0.8, it.z), 0xffc93c, 12, 2.5);
          if (this.race) sf.boost = 1.5;
          else this.ctx.addScore(10);
          continue;
        }
        if (sf.hurt > 0) continue;
        this.hit(sf, it);
      }
    }
  }

  hit(sf, it) {
    sf.hurt = 1.6;
    sf.slow = 1.3;
    sf.boost = 0;
    sf.vx = Math.sign(sf.x - it.x || 1) * 6; // bounced aside
    this.ctx.audio.play("crash");
    this.ctx.flash(0xff3b3b);
    this.splashes.burst(new THREE.Vector3(sf.x, 0.6, sf.z), new THREE.Color(this.ctx.playerColor(sf.index)), 18, 3);
    if (this.race) return;
    sf.lives--;
    if (sf.lives <= 0) {
      this.finished = true;
      sf.group.visible = false;
      this.splashes.burst(new THREE.Vector3(sf.x, 0.6, sf.z), new THREE.Color(this.ctx.playerColor(sf.index)), 34, 4);
      setTimeout(() => this.ctx.gameOver(), 1300);
    }
  }

  finishRace(winner) {
    this.finished = true;
    this.ctx.audio.play("score");
    this.ctx.flash(new THREE.Color(this.ctx.playerColor(winner.index)).getHex());
    for (let k = 0; k < 3; k++) this.splashes.burst(new THREE.Vector3(winner.x + (k - 1) * 2, 2, winner.z - 2), [0xffd23f, 0xff6fb5, 0x7dff9b][k], 20, 4);
    const loser = this.surfers.find((s) => s !== winner);
    if (loser) this.ctx.playerOut(loser.index);
    setTimeout(() => this.ctx.gameOver({ winner: winner.index }), 1300);
  }

  cleanup() {
    const back = Math.max(...this.surfers.map((s) => s.z)) + 12;
    this.items = this.items.filter((it) => {
      if (it.z < back) return true;
      this.scene.remove(it.mesh);
      return false;
    });
  }

  // ?demo: ride towards the safest slot a little way ahead, prefer drops
  autopilot(sf) {
    let best = null;
    for (const x of [...SLOTS, sf.x]) {
      let score = -Math.abs(x - sf.x) * 0.15;
      for (const it of this.items) {
        const ahead = sf.z - it.z;
        if (ahead < -1 || ahead > 22 || it.taken) continue;
        const near = Math.abs(it.x - x) < it.r + SURFER_R + 0.5;
        if (near) score += it.type === "drop" ? 2 / (1 + ahead * 0.1) : -10 / (1 + ahead * 0.1);
      }
      if (!best || score > best.score) best = { x, score };
    }
    const dx = best.x - sf.x;
    return { x: THREE.MathUtils.clamp(dx * 1.2, -1, 1), y: 0.5 };
  }

  // ---------- drawing ----------
  updateSea() {
    const centerZ = Math.round((this.leaderZ - SEA_L / 2 + 25) / STEP_Z) * STEP_Z;
    this.sea.position.z = centerZ;
    const pos = this.sea.geometry.attributes.position;
    const col = this.sea.geometry.attributes.color;
    const base = this.seaBase;
    const t = this.clock;
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = base[i * 3];
      const z = base[i * 3 + 2] + centerZ;
      const y = waveH(x, z, t);
      pos.array[i * 3 + 1] = y;
      const k = THREE.MathUtils.clamp((y + 0.2) / 1.0, 0, 1);
      c.copy(this.seaDeep).lerp(this.seaFoam, k * k * 0.8);
      col.array[i * 3] = c.r;
      col.array[i * 3 + 1] = c.g;
      col.array[i * 3 + 2] = c.b;
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    this.sea.geometry.computeVertexNormals();
  }

  addFoam(x, z) {
    let f = this.foam.find((p) => p.life <= 0);
    if (!f) {
      if (this.foam.length > 140) return;
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true }));
      f = { m, life: 0 };
      this.foam.push(f);
      this.scene.add(m);
    }
    f.life = 0.8;
    f.x = x;
    f.z = z;
    f.m.visible = true;
  }

  place(dt) {
    const t = this.clock;
    for (const sf of this.surfers) {
      const y = waveH(sf.x, sf.z, t);
      const slope = (waveH(sf.x, sf.z - 0.8, t) - waveH(sf.x, sf.z + 0.8, t)) / 1.6;
      sf.group.position.set(sf.x, y + 0.12, sf.z);
      sf.group.rotation.set(Math.atan(slope) + (sf.lean || 0) * -0.08, 0, -sf.vx * 0.05, "YXZ");
      sf.slime.rotation.z = -sf.vx * 0.04;
      // blink while invulnerable
      sf.group.visible = this.finished && !this.race && sf.lives <= 0 ? false : sf.hurt <= 0 || Math.floor(sf.hurt * 10) % 2 === 0;
      const cam = sf.camera;
      const back = cam.aspect < 1 ? 1.45 : 1; // further back on a narrow screen
      cam.position.set(sf.x * 0.7, 3.6 * back, sf.z + 7.5 * back);
      cam.lookAt(sf.x * 0.85, 0.6, sf.z - 10);
    }
    const lead = this.leaderZ;
    this.sky.position.z = lead;
    // lane floats
    const m = new THREE.Matrix4();
    const first = Math.floor((lead + 20) / 6) * 6;
    for (let k = 0; k < 40; k++) {
      const z = first - k * 6;
      for (const side of [0, 1]) {
        const x = side ? LANE + 1 : -LANE - 1;
        m.makeTranslation(x, waveH(x, z, t) + 0.1, z);
        this.markers.setMatrixAt(k * 2 + side, m);
      }
    }
    this.markers.instanceMatrix.needsUpdate = true;
    for (const it of this.items) {
      const bob = waveH(it.x, it.z, t);
      if (it.type === "drop") {
        it.mesh.position.set(it.x, bob + 0.8 + Math.sin(t * 4 + it.phase) * 0.15, it.z);
      } else {
        it.mesh.position.set(it.x, bob + (it.type === "rock" ? 0.1 : it.type === "jelly" ? 0.35 : 0.15), it.z);
        if (it.type === "buoy") it.mesh.rotation.z = Math.sin(t * 2 + it.phase) * 0.15;
      }
    }
    for (const f of this.foam) {
      if (f.life <= 0) continue;
      f.life -= dt;
      f.m.position.set(f.x, waveH(f.x, f.z, t) + 0.05, f.z);
      f.m.scale.setScalar(0.6 + (0.8 - f.life) * 1.6);
      f.m.material.opacity = Math.max(0, f.life) * 0.9;
      if (f.life <= 0) f.m.visible = false;
    }
  }

  // ---------- HUD ----------
  makeHud() {
    document.querySelectorAll(".surf-lives, .race-bar, .split-line").forEach((el) => el.remove());
    if (this.race) {
      this.splitEl = Object.assign(document.createElement("div"), { className: "split-line" });
      document.body.append(this.splitEl);
      this.barEl = document.createElement("div");
      this.barEl.className = "race-bar";
      this.barEl.innerHTML = `<div class="race-track"></div>${this.surfers.map((s) => `<i style="background:${this.ctx.playerColor(s.index)}"></i>`).join("")}<span class="race-flag">${this.finishAt} m</span>`;
      document.body.append(this.barEl);
    } else {
      this.livesEl = document.createElement("div");
      this.livesEl.className = "surf-lives";
      document.body.append(this.livesEl);
    }
  }

  renderHud() {
    if (this.race && this.barEl) {
      this.barEl.querySelectorAll("i").forEach((dot, i) => {
        const p = Math.min(1, this.surfers[i].dist / this.finishAt);
        dot.style.left = `${(p * 100).toFixed(2)}%`;
      });
    } else if (this.livesEl) {
      const html = Array.from({ length: LIVES }, (_, k) => `<span class="${k < this.surfers[0].lives ? "" : "is-lost"}">♥</span>`).join("");
      if (this.livesEl.innerHTML !== html) this.livesEl.innerHTML = html;
    }
  }

  dispose() {
    this.barEl?.remove();
    this.livesEl?.remove();
    this.splitEl?.remove();
  }
}
