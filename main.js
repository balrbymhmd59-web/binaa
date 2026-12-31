// main.js — بِنّاء: game loop, player, input, UI
import { World, buildAtlas, BLOCKS, HOTBAR, WX, WY, WZ, CS, CX, CZ, AIR, GRID } from './world.js?v=20261231233532';
import { meshChunk } from './mesh.js?v=20261231233532';
import { Renderer } from './gl.js?v=20261231233532';
import { Net, SERVER_URL, ROOM, WORLD_SEED } from './net.js?v=20261231233532';

const SAVE_KEY = 'binaa.save.v1';

const $ = (id) => document.getElementById(id);
const canvas = $('view');

let renderer, world, atlas;
let player = { x: WX / 2, y: 30, z: WZ / 2, vx: 0, vy: 0, vz: 0, yaw: 0.6, pitch: -0.1, onGround: false, fly: false };
let sel = HOTBAR[0];
let playing = false;
let dirtyTimer = 0;
let lastSave = 0;

/* ---------------- save / load ---------------- */
function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) { return null; }
}

function saveNow() {
  if (!world) return;
  try {
    let parts = [];
    for (const [i, id] of world.edits) parts.push(i + ',' + id);
    const obj = {
      v: 1, seed: world.seed, edits: parts.join(';'),
      p: [player.x, player.y, player.z],
      yaw: player.yaw, pitch: player.pitch, sel, fly: player.fly,
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(obj));
    lastSave = performance.now();
  } catch (e) { /* storage full or blocked */ }
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 700);
}
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });

function updateTags() {
  const wrap = $('tags');
  if (!wrap) return;
  while (wrap.children.length < netPeers.length) wrap.appendChild(document.createElement('div'));
  while (wrap.children.length > netPeers.length) wrap.lastChild.remove();
  const vp = renderer.vp, W = window.innerWidth, H = window.innerHeight;
  netPeers.forEach((p, i) => {
    const el = wrap.children[i];
    if (p.y < -900) { el.style.display = 'none'; return; }
    const x = p.x, y = p.y + 2.15, z = p.z;
    const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
    const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (cw <= 0.05) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.textContent = p.name;
    el.style.transform = 'translate(' + ((cx / cw * 0.5 + 0.5) * W).toFixed(1) + 'px,' + ((1 - (cy / cw * 0.5 + 0.5)) * H).toFixed(1) + 'px) translate(-50%,-50%)';
  });
}

/* ---------------- boot ---------------- */
function buildWorld(seed, saved) {
  world = new World(seed);
  world.generate();
  if (saved && saved.edits) {
    const list = [];
    for (const pair of saved.edits.split(';')) {
      if (!pair) continue;
      const [i, id] = pair.split(',');
      list.push([parseInt(i, 10), parseInt(id, 10)]);
    }
    world.applyEdits(list);
  }
  player.fly = false;
  if (saved && saved.p) {
    player.x = saved.p[0]; player.y = saved.p[1]; player.z = saved.p[2];
    player.yaw = saved.yaw ?? player.yaw; player.pitch = saved.pitch ?? player.pitch;
    sel = saved.sel ?? sel; player.fly = !!saved.fly;
  } else {
    const top = world.topSolid(Math.floor(WX / 2), Math.floor(WZ / 2));
    player.x = WX / 2 + 0.5; player.z = WZ / 2 + 0.5; player.y = top + 1.05;
  }
  // mesh everything
  renderer.chunks.clear();
  for (let cx = 0; cx < CX; cx++) {
    for (let cz = 0; cz < CZ; cz++) {
      renderer.uploadChunk(cx + ',' + cz, meshChunk(world, cx, cz));
    }
  }
  world.dirty.clear();
}

function newWorld() {
  try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
  const seed = SERVER_URL ? WORLD_SEED : (Math.random() * 1e9) | 0;
  const t = $('loading'); t.classList.remove('hidden');
  setTimeout(() => {
    buildWorld(seed, null);
    t.classList.add('hidden');
    buildHotbar();
    toast('عالم جديد جاهز');
    saveNow();
  }, 30);
}

/* ---------------- physics ---------------- */
const PW = 0.3, PH = 1.78, EYE = 1.62;

function solidAt(x, y, z) {
  const id = world.get(Math.floor(x), Math.floor(y), Math.floor(z));
  return id !== AIR;
}

function collides(px, py, pz) {
  const x0 = Math.floor(px - PW), x1 = Math.floor(px + PW);
  const y0 = Math.floor(py), y1 = Math.floor(py + PH);
  const z0 = Math.floor(pz - PW), z1 = Math.floor(pz + PW);
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      for (let z = z0; z <= z1; z++)
        if (solidAt(x + 0.5, y + 0.5, z + 0.5)) return true;
  return false;
}

function moveWithCollision(dx, dy, dz) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.18));
  const sx = dx / steps, sy = dy / steps, sz = dz / steps;
  for (let i = 0; i < steps; i++) {
    if (sx) {
      player.x += sx;
      if (collides(player.x, player.y, player.z)) { player.x -= sx; player.vx = 0; }
    }
    if (sz) {
      player.z += sz;
      if (collides(player.x, player.y, player.z)) { player.z -= sz; player.vz = 0; }
    }
    if (sy) {
      player.y += sy;
      if (collides(player.x, player.y, player.z)) {
        player.y -= sy;
        if (sy < 0) player.onGround = true;
        player.vy = 0;
      }
    }
  }
}

/* ---------------- raycast ---------------- */
function raycast(maxDist = 7) {
  const cy = Math.cos(player.pitch), sy = Math.sin(player.pitch);
  const dx = Math.sin(player.yaw) * cy, dy = sy, dz = Math.cos(player.yaw) * cy;
  let x = player.x, y = player.y + EYE, z = player.z;

  let ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
  const tDeltaX = Math.abs(1 / (dx || 1e-9)), tDeltaY = Math.abs(1 / (dy || 1e-9)), tDeltaZ = Math.abs(1 / (dz || 1e-9));
  let tMaxX = ((dx > 0 ? ix + 1 - x : x - ix) || 1e-9) * tDeltaX;
  let tMaxY = ((dy > 0 ? iy + 1 - y : y - iy) || 1e-9) * tDeltaY;
  let tMaxZ = ((dz > 0 ? iz + 1 - z : z - iz) || 1e-9) * tDeltaZ;
  let nx = 0, ny = 0, nz = 0, t = 0;

  for (let i = 0; i < 220; i++) {
    if (world.get(ix, iy, iz) !== AIR) return { x: ix, y: iy, z: iz, nx, ny, nz, t };
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      ix += stepX; t = tMaxX; tMaxX += tDeltaX; nx = -stepX; ny = 0; nz = 0;
    } else if (tMaxY < tMaxZ) {
      iy += stepY; t = tMaxY; tMaxY += tDeltaY; nx = 0; ny = -stepY; nz = 0;
    } else {
      iz += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; nx = 0; ny = 0; nz = -stepZ;
    }
    if (t > maxDist) return null;
  }
  return null;
}

/* ---------------- actions ---------------- */
let audioCtx = null;
function blip(freq, dur, type, vol) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || 'square'; o.frequency.value = freq;
    g.gain.value = vol ?? 0.04;
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) {}
}

function doBreak() {
  const hit = raycast();
  if (!hit) return;
  if (hit.y <= 0) { toast('مش هينفع تكسر أرضية العالم'); return; }
  const id = world.get(hit.x, hit.y, hit.z);
  if (id === AIR) return;
  world.set(hit.x, hit.y, hit.z, AIR);
  if (net && net.ready) net.sendEdit(world.idx(hit.x, hit.y, hit.z), AIR);
  blip(190, 0.09, 'square', 0.035);
  scheduleSave();
}

function doPlace() {
  const hit = raycast();
  if (!hit) return;
  const x = hit.x + hit.nx, y = hit.y + hit.ny, z = hit.z + hit.nz;
  if (x < 0 || y < 0 || z < 0 || x >= WX || y >= WY || z >= WZ) return;
  if (world.get(x, y, z) !== AIR) return;
  // don't trap the player inside a block
  const px0 = player.x - PW, px1 = player.x + PW;
  const py0 = player.y, py1 = player.y + PH;
  const pz0 = player.z - PW, pz1 = player.z + PW;
  if (x + 1 > px0 && x < px1 && y + 1 > py0 && y < py1 && z + 1 > pz0 && z < pz1) return;
  world.set(x, y, z, sel);
  if (net && net.ready) net.sendEdit(world.idx(x, y, z), sel);
  blip(520, 0.07, 'triangle', 0.05);
  scheduleSave();
}

/* ---------------- input ---------------- */
const keys = {};
const joy = { active: false, id: null, ox: 0, oy: 0, x: 0, y: 0 };
let lookId = null, lookX = 0, lookY = 0;

function onTouchStart(e) {
  if (!playing) return;
  const w = window.innerWidth, h = window.innerHeight;
  for (const t of e.changedTouches) {
    if (t.clientX < w * 0.5 && t.clientY > h * 0.28 && !joy.active) {
      joy.active = true; joy.id = t.identifier;
      joy.ox = t.clientX; joy.oy = t.clientY; joy.x = 0; joy.y = 0;
      showStick(t.clientX, t.clientY);
    } else if (lookId === null) {
      lookId = t.identifier; lookX = t.clientX; lookY = t.clientY;
    }
  }
  e.preventDefault();
}

function onTouchMove(e) {
  if (!playing) return;
  for (const t of e.changedTouches) {
    if (t.identifier === joy.id) {
      const dx = t.clientX - joy.ox, dy = t.clientY - joy.oy;
      const max = 52;
      const len = Math.hypot(dx, dy);
      const k = len > max ? max / len : 1;
      joy.x = (dx * k) / max; joy.y = (dy * k) / max;
      moveStick(joy.ox + dx * k, joy.oy + dy * k);
    } else if (t.identifier === lookId) {
      const dx = t.clientX - lookX, dy = t.clientY - lookY;
      lookX = t.clientX; lookY = t.clientY;
      player.yaw -= dx * 0.0042;
      player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch - dy * 0.0042));
    }
  }
  e.preventDefault();
}

function onTouchEnd(e) {
  for (const t of e.changedTouches) {
    if (t.identifier === joy.id) { joy.active = false; joy.id = null; joy.x = joy.y = 0; hideStick(); }
    if (t.identifier === lookId) lookId = null;
  }
}

canvas.addEventListener('touchstart', onTouchStart, { passive: false });
canvas.addEventListener('touchmove', onTouchMove, { passive: false });
canvas.addEventListener('touchend', onTouchEnd);
canvas.addEventListener('touchcancel', onTouchEnd);

function showStick(x, y) {
  const s = $('stick');
  s.style.display = 'block';
  s.style.left = x + 'px'; s.style.top = y + 'px';
}
function moveStick(x, y) {
  const s = $('stick');
  s.style.left = x + 'px'; s.style.top = y + 'px';
}
function hideStick() { $('stick').style.display = 'none'; }

// desktop
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (!playing) return;
  if (e.code === 'Space') e.preventDefault();
  if (e.code === 'KeyF') toggleFly();
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= 9) selectSlot(n - 1);
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

canvas.addEventListener('click', () => {
  if (!playing) return;
  if (document.pointerLockElement !== canvas && canvas.requestPointerLock) canvas.requestPointerLock();
});
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  player.yaw -= e.movementX * 0.0026;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch - e.movementY * 0.0026));
});
canvas.addEventListener('mousedown', (e) => {
  if (!playing || document.pointerLockElement !== canvas) return;
  if (e.button === 0) doBreak();
  if (e.button === 2) doPlace();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

/* ---------------- HUD ---------------- */
function buildHotbar() {
  const bar = $('hotbar');
  bar.innerHTML = '';
  HOTBAR.forEach((id, i) => {
    const b = BLOCKS[id];
    const el = document.createElement('div');
    el.className = 'slot' + (id === sel ? ' active' : '');
    const tile = b.top;
    const gx = tile % GRID, gy = Math.floor(tile / GRID);
    el.style.backgroundImage = 'url(' + atlas.dataURL + ')';
    el.style.backgroundSize = (GRID * 100) + '% ' + (GRID * 100) + '%';
    el.style.backgroundPosition = (gx / (GRID - 1) * 100) + '% ' + (gy / (GRID - 1) * 100) + '%';
    el.title = b.name;
    el.addEventListener('touchstart', (e) => { e.preventDefault(); selectSlot(i); }, { passive: false });
    el.addEventListener('click', () => selectSlot(i));
    bar.appendChild(el);
  });
}

function selectSlot(i) {
  if (i < 0 || i >= HOTBAR.length) return;
  sel = HOTBAR[i];
  [...$('hotbar').children].forEach((c, j) => c.classList.toggle('active', j === i));
  $('statusText').textContent = BLOCKS[sel].name;
  blip(660, 0.04, 'sine', 0.03);
}

function bindHold(el, action) {
  let t1 = null, t2 = null;
  const start = (e) => {
    if (e) e.preventDefault();
    if (!playing) return;
    action();
    t1 = setTimeout(() => { t2 = setInterval(action, 170); }, 300);
  };
  const end = () => { clearTimeout(t1); clearInterval(t2); t1 = t2 = null; };
  el.addEventListener('touchstart', start, { passive: false });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  el.addEventListener('mousedown', start);
  el.addEventListener('mouseup', end);
  el.addEventListener('mouseleave', end);
}

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
}

function toggleFly() {
  player.fly = !player.fly;
  player.vy = 0;
  $('flyBtn').classList.toggle('on', player.fly);
  $('menuFlyBtn').textContent = 'الطيران: ' + (player.fly ? 'شغال' : 'مقفول');
  toast(player.fly ? 'الطيران شغال' : 'الطيران مقفول');
  scheduleSave();
}

/* ---------------- loop ---------------- */
let last = 0, acc = 0, frames = 0, fpsTime = 0, fps = 0;
let net = null, netPeers = [], posTimer = 0;

const PEER_COLORS = [[0.85,0.35,0.30],[0.30,0.55,0.85],[0.90,0.70,0.25],[0.45,0.75,0.45],[0.65,0.45,0.80]];

function idxToXYZ(i) {
  const x = i % WX;
  const z = Math.floor(i / WX) % WZ;
  const y = Math.floor(i / (WX * WZ));
  return [x, y, z];
}

function playerName() {
  let n = '';
  try { n = localStorage.getItem('binaa.name') || ''; } catch (e) {}
  return (n || 'لاعب').slice(0, 12);
}

function setupNet() {
  net = new Net({
    url: SERVER_URL, room: ROOM,
    onEdit: (i, b) => {
      const [x, y, z] = idxToXYZ(i);
      world.set(x, y, z, b, true);
    },
    onPeers: (peers) => {
      netPeers = [];
      let k = 0;
      const now = Date.now();
      for (const [, p] of peers) {
        if (!p.seen || now - p.seen > 15000) continue;   // ignore stale connections
        netPeers.push({ x: p.x, y: p.y, z: p.z, name: p.name || 'لاعب', c: PEER_COLORS[k++ % PEER_COLORS.length] });
      }
      const st = $('statusText');
      let live = 0;
      const t = Date.now();
      for (const [, p] of peers) if (p.seen && t - p.seen <= 15000) live++;
      if (st) st.textContent = BLOCKS[sel].name + (live > 0 ? ' · ' + (live + 1) + ' لاعبين' : '');
    },
    onStatus: (s) => {
      const chip = $('status');
      if (!chip) return;
      chip.classList.toggle('on', s === 'online');
      if (s === 'offline') $('statusText').textContent = 'لوحدك';
    },
  });
  net.connect(playerName());
  setInterval(() => { if (net && net.ready) net.sendPos(player.x, player.y, player.z, player.yaw); }, 400);
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!playing) return;
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
  last = now;

  // movement input
  let fwd = 0, strafe = 0;
  if (joy.active) { fwd = -joy.y; strafe = joy.x; }
  if (keys['KeyW'] || keys['ArrowUp']) fwd += 1;
  if (keys['KeyS'] || keys['ArrowDown']) fwd -= 1;
  if (keys['KeyD'] || keys['ArrowRight']) strafe += 1;
  if (keys['KeyA'] || keys['ArrowLeft']) strafe -= 1;
  const len = Math.hypot(fwd, strafe);
  if (len > 1) { fwd /= len; strafe /= len; }

  const jumpHeld = keys['Space'] || (joy.active && joy.y < -0.86);
  const speed = player.fly ? 9 : 4.9;
  const sy = Math.cos(player.yaw), cyaw = Math.sin(player.yaw);
  // forward = (sin yaw, 0, cos yaw), right = (cos yaw, 0, -sin yaw)
  let mx = 0, mz = 0, my = 0;
  if (player.fly) {
    const cp = Math.cos(player.pitch), sp = Math.sin(player.pitch);
    mx = (cyaw * cp) * fwd + (sy) * strafe;
    mz = (sy * cp) * fwd + (-cyaw) * strafe;
    my = sp * fwd;
    if (jumpHeld) my += 1;
  } else {
    mx = cyaw * fwd + sy * strafe;
    mz = sy * fwd + (-cyaw) * strafe;
  }
  const mlen = Math.hypot(mx, my, mz);
  if (mlen > 0) { mx /= mlen; my /= mlen; mz /= mlen; }

  if (player.fly) {
    moveWithCollision(mx * speed * dt, my * speed * dt, mz * speed * dt);
    player.onGround = false;
  } else {
    player.vy -= 27 * dt;
    if (player.vy < -42) player.vy = -42;
    player.onGround = false;
    if (jumpHeld && player.onGround) { player.vy = 8.3; player.onGround = false; }
    moveWithCollision(mx * speed * dt, player.vy * dt, mz * speed * dt);
    // ground check just below
    if (!player.onGround) {
      const below = collides(player.x, player.y - 0.08, player.z);
      if (below && player.vy <= 0) player.onGround = true;
    }
  }
  if (jumpHeld && player.onGround && !player.fly) { /* handled above */ }

  // remesh dirty chunks (budgeted)
  if (world.dirty.size) {
    let budget = 3;
    for (const key of world.dirty) {
      const [cx, cz] = key.split(',').map(Number);
      renderer.uploadChunk(key, meshChunk(world, cx, cz));
      world.dirty.delete(key);
      if (--budget <= 0) break;
    }
  }

  if (!joy.active) { const st = $('stick'); if (st.style.display !== 'none') st.style.display = 'none'; }

  const hit = raycast();
  const highlight = hit ? [hit.x, hit.y, hit.z] : null;
  if (net && net.ready) {
    posTimer += dt;
    if (posTimer > 0.12) { posTimer = 0; net.sendPos(player.x, player.y, player.z, player.yaw); }
  }

  renderer.render({
    x: player.x, y: player.y + EYE, z: player.z,
    yaw: player.yaw, pitch: player.pitch, fov: 72,
  }, highlight, netPeers);
  updateTags();

  frames++;
  fpsTime += dt;
  if (fpsTime > 1) { fps = Math.round(frames / fpsTime); frames = 0; fpsTime = 0; }
}

/* ---------------- boot ---------------- */
function startPlaying() {
  const inp = $('nameInput');
  if (inp) {
    const n = (inp.value || '').trim().slice(0, 12);
    if (n) { try { localStorage.setItem('binaa.name', n); } catch (e) {} }
    if (net) net.setName(n || playerName());
  }
  playing = true;
  $('start').classList.add('hidden');
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('joystick').style.display = 'block';
  last = performance.now();
  if (document.pointerLockElement !== canvas && window.matchMedia('(pointer:fine)').matches) {
    // desktop: hint, but don't force lock
  }
  toast('اسحب على الشمال تمشي، وعلى اليمين تبص');
}

function init() {
  atlas = buildAtlas();
  try {
    renderer = new Renderer(canvas);
  } catch (e) {
    $('loading').innerHTML = '<div class="card"><p class="lead">متصفحك مش بيدعم WebGL2، جرّب تحديثه أو افتحه من كروم.</p></div>';
    return;
  }
  renderer.setAtlas(atlas.canvas);

  let saved = loadSave();
  let seed = saved && saved.seed ? saved.seed : (Math.random() * 1e9) | 0;
  if (SERVER_URL) {
    seed = WORLD_SEED;
    if (saved && saved.seed !== WORLD_SEED) { saved = null; try { localStorage.removeItem(SAVE_KEY); } catch (e) {} }
  }
  buildWorld(seed, saved);
  buildHotbar();
  $('statusText').textContent = BLOCKS[sel].name;
  const nameInp = $('nameInput');
  if (nameInp) {
    try { nameInp.value = localStorage.getItem('binaa.name') || ''; } catch (e) {}
  }

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.resize(window.innerWidth, window.innerHeight, dpr);
  };
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 200));
  resize();

  $('loading').classList.add('hidden');
  $('playBtn').addEventListener('click', startPlaying);
  $('resetBtn').addEventListener('click', () => {
    if (confirm('هتبدأ عالم جديد وتمسح اللي بنيته. متأكد؟')) newWorld();
  });
  $('menuBtn').addEventListener('click', () => {
    playing = false;
    $('menu').classList.remove('hidden');
    $('menuMeta').textContent = 'عدد التعديلات في العالم: ' + world.edits.size;
    if (document.exitPointerLock) document.exitPointerLock();
    saveNow();
  });
  $('resumeBtn').addEventListener('click', startPlaying);
  $('closeMenuBtn').addEventListener('click', startPlaying);
  $('menuFlyBtn').addEventListener('click', toggleFly);
  $('flyBtn').addEventListener('click', toggleFly);
  $('menuResetBtn').addEventListener('click', () => {
    if (confirm('هتبدأ عالم جديد وتمسح اللي بنيته. متأكد؟')) { $('menu').classList.add('hidden'); newWorld(); }
  });
  $('jumpBtn').addEventListener('touchstart', (e) => { e.preventDefault(); keys['Space'] = true; }, { passive: false });
  $('jumpBtn').addEventListener('touchend', () => { keys['Space'] = false; });
  $('jumpBtn').addEventListener('touchcancel', () => { keys['Space'] = false; });
  $('jumpBtn').addEventListener('mousedown', () => { keys['Space'] = true; });
  $('jumpBtn').addEventListener('mouseup', () => { keys['Space'] = false; });
  bindHold($('breakBtn'), doBreak);
  bindHold($('placeBtn'), doPlace);

  requestAnimationFrame(frame);
}

init();
try { setupNet(); } catch (e) { /* offline is fine */ }

// expose for testing
window.__binaa = {
  get player() { return player; },
  get world() { return world; },
  doBreak, doPlace, selectSlot, startPlaying,
  get sel() { return sel; },
  get fps() { return fps; },
  get renderer() { return renderer; },
  get net() { return net; },
  get peers() { return netPeers; },
  stats() {
    let tris = 0, glass = 0, chunks = 0;
    for (const [, c] of renderer.chunks) { if (c.count) { chunks++; tris += c.count / 3; } if (c.count2) glass += c.count2 / 3; }
    return { chunks, tris, glass, glError: renderer.gl.getError(), aspect: renderer.aspect,
             canvas: [canvas.width, canvas.height], vp: Array.from(renderer.vp).map(n => +n.toFixed(3)) };
  },
  setLook(yaw, pitch) { player.yaw = yaw; player.pitch = pitch; },
  teleport(x, y, z) { player.x = x; player.y = y; player.z = z; },
};
