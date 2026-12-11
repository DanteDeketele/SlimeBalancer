// Input: the dock shows up as one HID gamepad. Each puck's tilt is mapped to a
// stick (full deflection at 15 degrees). We read every connected gamepad and use
// whichever stick or D-pad is pushed furthest, so any paired puck can play.
// Keyboard (arrows / WASD) is the fallback, like the Unity build's Input System.
//
// Convention (same as the Unity InputManager): vector.x > 0 is right,
// vector.y > 0 is "up" (tilt away from you). "Down" (tilt towards you) is OK/confirm.

const DEADZONE = 0.12;
const PRESS = 0.85; // Unity: sensitivity for a direction "press"
const RELEASE = 0.5; // Unity: back to neutral below this magnitude

const keys = new Set();
const listeners = { up: [], down: [], left: [], right: [], any: [] };

export const input = {
  vector: { x: 0, y: 0 },
  // Per player, for the 2-player games. Player 1: the first puck (left stick or
  // D-pad) and WASD. Player 2: the second puck (right stick or face buttons, or a
  // second gamepad) and the arrow keys. The dock's "Auto" mapping puts player slot 1
  // on the left stick and the others on the right stick.
  players: [{ x: 0, y: 0 }, { x: 0, y: 0 }],
  source: "keyboard",
  gamepadName: "",
  lastActivity: performance.now(),
  invertY: false,
  on(dir, fn) {
    listeners[dir].push(fn);
    return () => {
      const list = listeners[dir];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
  },
  clear() {
    for (const k of Object.keys(listeners)) listeners[k].length = 0;
  },
};

let pressedIn = false;
let last = { x: 0, y: 0 };

function emit(dir) {
  input.lastActivity = performance.now();
  for (const fn of [...listeners[dir]]) fn();
  for (const fn of [...listeners.any]) fn(dir);
}

addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k);
  input.lastActivity = performance.now();
  // Enter / Space confirm, Escape / Backspace go back.
  if (k === "enter" || k === " ") emit("down");
  if (k === "escape" || k === "backspace") emit("up");
});
addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
addEventListener("blur", () => keys.clear());

function keyboardVector() {
  let x = 0;
  let y = 0;
  if (keys.has("arrowleft") || keys.has("a") || keys.has("q")) x -= 1;
  if (keys.has("arrowright") || keys.has("d")) x += 1;
  if (keys.has("arrowup") || keys.has("w") || keys.has("z")) y += 1;
  if (keys.has("arrowdown") || keys.has("s")) y -= 1;
  return { x, y };
}

function shape(v) {
  const m = Math.abs(v);
  if (m < DEADZONE) return 0;
  return Math.sign(v) * Math.min(1, (m - DEADZONE) / (1 - DEADZONE));
}

// The dock is a generic HID gamepad (mapping ""), not a "standard" one, so the
// browser does not line its controls up like an Xbox pad:
// - right stick: the dock sends Z and Rz. Chromium lists generic axes by HID
//   usage (X 0, Y 1, Z 2, Rx 3, Ry 4, Rz 5, hat 9), so Rz is axis 5 there;
//   other browsers list them in report order (Rz is axis 3).
// - D-pad: Chromium puts the hat switch on axis 9 (-1 is up, steps of 2/7
//   clockwise, outside -1..1 is centered); there are no D-pad buttons.
// - face buttons: the dock's numbers are A 0, B 1, X 3, Y 4.
const DOCK_PAD = /2886|slimebalancer/i;
const HAT = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];
const chromium =
  Boolean(navigator.userAgentData?.brands?.some((brand) => /chrom/i.test(brand.brand))) || /Chrome\//.test(navigator.userAgent);

function padControls(pad) {
  const b = (i) => (pad.buttons[i] ? pad.buttons[i].value : 0);
  const standard = pad.mapping === "standard";
  const left = pad.axes.length >= 2 ? { x: pad.axes[0], y: -pad.axes[1] } : null;
  const ry = !standard && chromium && pad.axes.length >= 6 ? 5 : 3;
  const right = pad.axes.length > ry ? { x: pad.axes[2], y: -pad.axes[ry] } : null;
  let dpad = null;
  if (pad.buttons.length >= 16 && standard) {
    dpad = { x: b(15) - b(14), y: b(12) - b(13) };
  } else if (!standard && Number.isFinite(pad.axes[9])) {
    const hat = pad.axes[9];
    const [x, y] = Math.abs(hat) <= 1.01 ? HAT[Math.round((hat + 1) * 3.5) % 8] : [0, 0];
    dpad = { x, y };
  } else if (pad.buttons.length >= 16) {
    dpad = { x: b(15) - b(14), y: b(12) - b(13) };
  }
  // Face buttons (the dock can map a puck to them): A = down, Y = up, X = left, B = right.
  let face = null;
  if (DOCK_PAD.test(pad.id) && !standard) face = { x: b(1) - b(3), y: b(4) - b(0) };
  else if (pad.buttons.length >= 4) face = { x: b(1) - b(2), y: b(3) - b(0) };
  return { left, right, dpad, face };
}

function gamepadVector() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  let best = null;
  let bestMag = 0;
  for (const pad of pads) {
    if (!pad || !pad.connected) continue;
    const { left, right, dpad, face } = padControls(pad);
    const candidates = [left, right, dpad, face].filter(Boolean);
    for (const c of candidates) {
      const v = { x: shape(c.x), y: shape(c.y) };
      const mag = Math.hypot(v.x, v.y);
      if (!best || mag > bestMag) {
        best = v;
        bestMag = mag;
        input.gamepadName = pad.id;
      }
    }
  }
  return best;
}

function pick(list) {
  let best = { x: 0, y: 0 };
  let bestMag = 0;
  for (const c of list) {
    const v = { x: shape(c.x), y: shape(c.y) };
    const mag = Math.hypot(v.x, v.y);
    if (mag > bestMag) {
      best = v;
      bestMag = mag;
    }
  }
  return best;
}

function playerVectors() {
  const pads = connectedGamepads();
  const p1 = [];
  const p2 = [];
  pads.forEach((pad, i) => {
    const { left, right, dpad, face } = padControls(pad);
    if (i === 0) {
      p1.push(left, dpad);
      p2.push(right, face);
    } else if (i === 1) {
      p2.push(left, dpad);
    }
  });
  const k = (a, b2, c, d) => ({ x: (keys.has(d) ? 1 : 0) - (keys.has(c) ? 1 : 0), y: (keys.has(a) ? 1 : 0) - (keys.has(b2) ? 1 : 0) });
  p1.push(k("w", "s", "a", "d"), k("z", "s", "q", "d"));
  p2.push(k("arrowup", "arrowdown", "arrowleft", "arrowright"));
  return [p1, p2].map((list) => {
    const v = pick(list.filter(Boolean));
    if (input.invertY) v.y = -v.y;
    return { x: Math.max(-1, Math.min(1, v.x)), y: Math.max(-1, Math.min(1, v.y)) };
  });
}

export function connectedGamepads() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  return [...pads].filter((p) => p && p.connected);
}

export function updateInput() {
  const kb = keyboardVector();
  const gp = gamepadVector();
  let v = kb;
  input.source = "keyboard";
  if (gp && Math.hypot(gp.x, gp.y) > Math.hypot(kb.x, kb.y)) {
    v = gp;
    input.source = "gamepad";
  } else if (gp && kb.x === 0 && kb.y === 0) {
    input.source = "gamepad";
  }
  let x = Math.max(-1, Math.min(1, v.x));
  let y = Math.max(-1, Math.min(1, v.y));
  if (input.invertY) y = -y;
  input.vector.x = x;
  input.vector.y = y;
  const [a, b] = playerVectors();
  Object.assign(input.players[0], a);
  Object.assign(input.players[1], b);

  if (Math.hypot(x - last.x, y - last.y) > 0.1) input.lastActivity = performance.now();

  // Direction events, same rules as the Unity InputManager.
  if (!pressedIn) {
    let fired = false;
    if (y > PRESS && last.y <= PRESS) { emit("up"); fired = true; }
    else if (y < -PRESS && last.y >= -PRESS) { emit("down"); fired = true; }
    if (x > PRESS && last.x <= PRESS) { emit("right"); fired = true; }
    else if (x < -PRESS && last.x >= -PRESS) { emit("left"); fired = true; }
    if (fired) pressedIn = true;
  } else if (Math.hypot(x, y) < RELEASE) {
    pressedIn = false;
  }
  last = { x, y };
}
