// world.js — blocks, texture atlas, terrain, edits

export const CS = 16;            // chunk size (columns)
export const WX = 128, WY = 48, WZ = 128;
export const CX = WX / CS, CZ = WZ / CS;

export const AIR = 0;

// id: {name, top, side, bottom, alpha}
export const BLOCKS = {
  1:  { name: 'عشب',       top: 0,  side: 1,  bottom: 2 },
  2:  { name: 'تراب',      top: 2,  side: 2,  bottom: 2 },
  3:  { name: 'حجر',       top: 3,  side: 3,  bottom: 3 },
  4:  { name: 'رمل',       top: 4,  side: 4,  bottom: 4 },
  5:  { name: 'خشب',       top: 6,  side: 5,  bottom: 6 },
  6:  { name: 'ورق شجر',   top: 7,  side: 7,  bottom: 7 },
  7:  { name: 'ألواح',     top: 8,  side: 8,  bottom: 8 },
  8:  { name: 'طوب',       top: 9,  side: 9,  bottom: 9 },
  9:  { name: 'زجاج',      top: 10, side: 10, bottom: 10, alpha: 0.55, seeThrough: true },
  10: { name: 'صوف أحمر',  top: 11, side: 11, bottom: 11 },
  11: { name: 'صوف أزرق',  top: 12, side: 12, bottom: 12 },
  12: { name: 'ذهب',       top: 13, side: 13, bottom: 13 },
  13: { name: 'أبيض',      top: 14, side: 14, bottom: 14 },
  14: { name: 'حجر أسود',  top: 15, side: 15, bottom: 15 },
};

export const HOTBAR = [1, 3, 7, 5, 8, 9, 4, 10, 11, 12];

export function isSolid(id) { return id !== AIR; }
export function isSeeThrough(id) { return id === AIR || (BLOCKS[id] && BLOCKS[id].seeThrough === true); }

/* ---------------- atlas ---------------- */
export const GRID = 4, TS = 32, ATLAS_PX = GRID * TS;

function rnd(seed) { // deterministic 0..1
  let s = seed | 0;
  return function () {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 8) & 0xffff) / 65536;
  };
}

function tile(ctx, gx, gy, base, opts = {}) {
  const x0 = gx * TS, y0 = gy * TS;
  ctx.fillStyle = base;
  ctx.fillRect(x0, y0, TS, TS);
  const r = rnd((gx + 1) * 7919 + (gy + 1) * 104729 + 13);
  const dots = opts.dots ?? 150;
  for (let i = 0; i < dots; i++) {
    const x = x0 + Math.floor(r() * TS), y = y0 + Math.floor(r() * TS);
    const v = r();
    ctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,' + (0.05 + r() * 0.13).toFixed(3) + ')'
                            : 'rgba(0,0,0,' + (0.05 + r() * 0.16).toFixed(3) + ')';
    const s = 1 + Math.floor(r() * 2);
    ctx.fillRect(x, y, s, s);
  }
}

export function buildAtlas() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = ATLAS_PX;
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  // 0 grass top
  tile(ctx, 0, 0, '#4f9b3f', { dots: 220 });
  // 1 grass side: dirt with grass lip
  tile(ctx, 1, 0, '#8a6440', { dots: 190 });
  ctx.fillStyle = '#4f9b3f'; ctx.fillRect(TS, 0, TS, 8);
  ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fillRect(TS, 6, TS, 3);
  // 2 dirt
  tile(ctx, 2, 0, '#8a6440', { dots: 200 });
  // 3 stone
  tile(ctx, 3, 0, '#8d8f94', { dots: 230 });
  // 4 sand
  tile(ctx, 0, 1, '#e0d3a1', { dots: 170 });
  // 5 log side
  tile(ctx, 1, 1, '#6d4d2e', { dots: 90 });
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    ctx.fillRect(TS + 2 + i * 6, 32, 2, TS);
  }
  // 6 log top
  tile(ctx, 2, 1, '#a8834f', { dots: 80 });
  ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 2;
  for (let i = 1; i <= 3; i++) {
    ctx.beginPath();
    ctx.arc(TS * 2 + 16, TS + 16, i * 4.2, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 7 leaves
  tile(ctx, 3, 1, '#357a33', { dots: 300 });
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  for (let i = 0; i < 26; i++) {
    const r2 = rnd(i * 31 + 7);
    ctx.fillRect(TS * 3 + Math.floor(r2() * 30), TS + Math.floor(r2() * 30), 3, 3);
  }
  // 8 planks
  tile(ctx, 0, 2, '#b98b52', { dots: 120 });
  ctx.fillStyle = 'rgba(0,0,0,.22)';
  for (let i = 0; i < 4; i++) ctx.fillRect(0, 64 + i * 8, TS, 1.5);
  ctx.fillRect(10, 64, 1.5, 8); ctx.fillRect(22, 72, 1.5, 8);
  // 9 brick
  tile(ctx, 1, 2, '#a8442f', { dots: 110 });
  ctx.strokeStyle = 'rgba(255,240,230,.55)'; ctx.lineWidth = 2;
  for (let row = 0; row < 4; row++) {
    const y = 64 + row * 8;
    ctx.beginPath(); ctx.moveTo(TS, y); ctx.lineTo(TS * 2, y); ctx.stroke();
    const off = row % 2 ? 0 : 8;
    ctx.beginPath(); ctx.moveTo(TS + off, y); ctx.lineTo(TS + off, y + 8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(TS + off + 16, y); ctx.lineTo(TS + off + 16, y + 8); ctx.stroke();
  }
  // 10 glass
  ctx.clearRect(TS * 2, 64, TS, TS);
  ctx.fillStyle = 'rgba(210,240,255,.20)'; ctx.fillRect(TS * 2, 64, TS, TS);
  ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 3;
  ctx.strokeRect(TS * 2 + 1.5, 65.5, TS - 3, TS - 3);
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.beginPath(); ctx.moveTo(TS * 2 + 6, 90); ctx.lineTo(TS * 2 + 14, 70); ctx.lineTo(TS * 2 + 19, 70);
  ctx.lineTo(TS * 2 + 9, 90); ctx.closePath(); ctx.fill();
  // 11 wool red
  tile(ctx, 3, 2, '#c0392b', { dots: 260 });
  // 12 wool blue
  tile(ctx, 0, 3, '#2f6fb5', { dots: 260 });
  // 13 gold
  tile(ctx, 1, 3, '#e8b923', { dots: 120 });
  ctx.fillStyle = 'rgba(255,255,255,.35)';
  ctx.fillRect(TS + 4, 100, 8, 3); ctx.fillRect(TS + 18, 112, 7, 3);
  // 14 white
  tile(ctx, 2, 3, '#f2efe6', { dots: 150 });
  // 15 dark stone
  tile(ctx, 3, 3, '#4a4d55', { dots: 240 });

  return { canvas: cv, dataURL: cv.toDataURL() };
}

/* ---------------- terrain ---------------- */
function hash2(x, y, seed) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (seed | 0) * 144665;
  h = (h ^ (h >> 13)) * 1274126177;
  h = h ^ (h >> 16);
  return ((h >>> 0) % 100000) / 100000;
}
function smooth(t) { return t * t * (3 - 2 * t); }
function noise2(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = smooth(x - xi), yf = smooth(y - yi);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  return (a * (1 - xf) + b * xf) * (1 - yf) + (c * (1 - xf) + d * xf) * yf;
}

export function heightAt(x, z, seed) {
  const n = noise2(x / 34, z / 34, seed) * 9
          + noise2(x / 13, z / 13, seed + 7) * 4
          + noise2(x / 6, z / 6, seed + 19) * 1.6;
  return Math.max(4, Math.min(WY - 12, Math.floor(10 + n)));
}

export class World {
  constructor(seed) {
    this.seed = seed | 0;
    this.data = new Uint8Array(WX * WY * WZ);
    this.edits = new Map();     // index -> block id (diff from generated terrain)
    this.dirty = new Set();     // chunk keys needing remesh
  }

  idx(x, y, z) { return (y * WZ + z) * WX + x; }

  inBounds(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < WX && y < WY && z < WZ; }

  get(x, y, z) {
    if (y < 0) return 3;                     // solid floor under the world
    if (x < 0 || z < 0 || x >= WX || z >= WZ || y >= WY) return AIR;
    return this.data[(y * WZ + z) * WX + x];
  }

  set(x, y, z, id, record = true) {
    if (!this.inBounds(x, y, z)) return false;
    const i = this.idx(x, y, z);
    if (this.data[i] === id) return false;
    this.data[i] = id;
    if (record) this.edits.set(i, id);
    this.markDirty(x, y, z);
    return true;
  }

  markDirty(x, y, z) {
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    this.dirty.add(cx + ',' + cz);
    // neighbour chunks when on a border
    const lx = x % CS, lz = z % CS;
    if (lx === 0 && cx > 0) this.dirty.add((cx - 1) + ',' + cz);
    if (lx === CS - 1 && cx < CX - 1) this.dirty.add((cx + 1) + ',' + cz);
    if (lz === 0 && cz > 0) this.dirty.add(cx + ',' + (cz - 1));
    if (lz === CS - 1 && cz < CZ - 1) this.dirty.add(cx + ',' + (cz + 1));
  }

  generate() {
    const s = this.seed;
    for (let x = 0; x < WX; x++) {
      for (let z = 0; z < WZ; z++) {
        const h = heightAt(x, z, s);
        const sandy = h <= 12;
        for (let y = 0; y <= h; y++) {
          let id = 3;                                  // stone
          if (y === h) id = sandy ? 4 : 1;             // sand / grass
          else if (y > h - 4) id = sandy ? 4 : 2;      // sand / dirt
          this.data[this.idx(x, y, z)] = id;
        }
      }
    }
    // trees
    for (let x = 3; x < WX - 3; x++) {
      for (let z = 3; z < WZ - 3; z++) {
        if (hash2(x, z, s + 991) < 0.985) continue;
        const h = heightAt(x, z, s);
        if (h <= 12) continue;
        const trunk = 4 + Math.floor(hash2(x, z, s + 55) * 3);
        const top = h + trunk;
        if (top + 2 >= WY) continue;
        for (let y = h + 1; y <= top; y++) this.data[this.idx(x, y, z)] = 5;
        for (let dy = -2; dy <= 1; dy++) {
          const r = dy <= -1 ? 2 : 1;
          for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
              if (dx === 0 && dz === 0 && dy <= 0) continue;
              if (Math.abs(dx) === r && Math.abs(dz) === r && r > 1) continue;
              const px = x + dx, pz = z + dz, py = top + dy;
              if (!this.inBounds(px, py, pz)) continue;
              const i = this.idx(px, py, pz);
              if (this.data[i] === AIR) this.data[i] = 6;
            }
          }
        }
      }
    }
  }

  applyEdits(list) {
    for (const [i, id] of list) {
      if (i < 0 || i >= this.data.length) continue;
      this.data[i] = id;
      this.edits.set(i, id);
    }
  }

  topSolid(x, z) {
    for (let y = WY - 1; y >= 0; y--) {
      const b = this.get(x, y, z);
      if (b !== AIR && b !== 6) return y;
    }
    return 0;
  }
}
