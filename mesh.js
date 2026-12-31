// mesh.js — turn voxels into chunk meshes (face culling + ambient occlusion)
import { AIR, BLOCKS, CS, GRID, WX, WZ, isSolid, isSeeThrough } from './world.js?v=20261231233532';

// vertex order is counter-clockwise seen from outside (outward normal via cross product)
const FACES = [
  { n: [1, 0, 0],  shade: 0.80,
    v: [[1,0,1],[1,0,0],[1,1,0],[1,1,1]], uv: [[0,1],[1,1],[1,0],[0,0]] },
  { n: [-1, 0, 0], shade: 0.74,
    v: [[0,0,0],[0,0,1],[0,1,1],[0,1,0]], uv: [[0,1],[1,1],[1,0],[0,0]] },
  { n: [0, 1, 0],  shade: 1.00,
    v: [[0,1,0],[0,1,1],[1,1,1],[1,1,0]], uv: [[0,0],[0,1],[1,1],[1,0]] },
  { n: [0, -1, 0], shade: 0.52,
    v: [[0,0,0],[1,0,0],[1,0,1],[0,0,1]], uv: [[0,0],[1,0],[1,1],[0,1]] },
  { n: [0, 0, 1],  shade: 0.88,
    v: [[0,0,1],[1,0,1],[1,1,1],[0,1,1]], uv: [[0,1],[1,1],[1,0],[0,0]] },
  { n: [0, 0, -1], shade: 0.68,
    v: [[0,0,0],[0,1,0],[1,1,0],[1,0,0]], uv: [[0,1],[0,0],[1,0],[1,1]] },
];

const AO_LEVELS = [0.55, 0.72, 0.86, 1.0];

function occludes(id) { return id !== AIR && !(BLOCKS[id] && BLOCKS[id].seeThrough); }

function tileFor(id, faceIndex) {
  const b = BLOCKS[id];
  if (!b) return 0;
  if (faceIndex === 2) return b.top;
  if (faceIndex === 3) return b.bottom;
  return b.side;
}

export function meshChunk(world, cx, cz) {
  const out = { opaque: { v: [], i: [] }, glass: { v: [], i: [] } };
  const x0 = cx * CS, z0 = cz * CS;

  for (let lx = 0; lx < CS; lx++) {
    for (let lz = 0; lz < CS; lz++) {
      const x = x0 + lx, z = z0 + lz;
      if (x >= WX || z >= WZ) continue;
      for (let y = 0; y < world.data.length / (WX * WZ); y++) {
        const id = world.get(x, y, z);
        if (id === AIR) continue;
        const bucket = BLOCKS[id] && BLOCKS[id].seeThrough ? out.glass : out.opaque;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nx = x + face.n[0], ny = y + face.n[1], nz = z + face.n[2];
          const nb = world.get(nx, ny, nz);
          if (!isSeeThrough(nb)) continue;
          if (nb === id && BLOCKS[id] && BLOCKS[id].seeThrough) continue; // glass on glass: skip inner faces

          const tileIdx = tileFor(id, f);
          const gx = tileIdx % GRID, gy = Math.floor(tileIdx / GRID);
          const base = bucket.v.length / 6;

          for (let k = 0; k < 4; k++) {
            const vv = face.v[k];
            const uu = face.uv[k];

            // ambient occlusion from the three neighbours around this corner
            let light = face.shade;
            if (BLOCKS[id] && !BLOCKS[id].seeThrough) {
              const axes = f < 2 ? [1, 2] : (f < 4 ? [0, 2] : [0, 1]);
              const sa = vv[axes[0]] === 1 ? 1 : -1;
              const sb = vv[axes[1]] === 1 ? 1 : -1;
              const p = [nx, ny, nz];
              const q1 = p.slice(); q1[axes[0]] += sa;
              const q2 = p.slice(); q2[axes[1]] += sb;
              const q3 = p.slice(); q3[axes[0]] += sa; q3[axes[1]] += sb;
              const s1 = occludes(world.get(q1[0], q1[1], q1[2])) ? 1 : 0;
              const s2 = occludes(world.get(q2[0], q2[1], q2[2])) ? 1 : 0;
              const cc = occludes(world.get(q3[0], q3[1], q3[2])) ? 1 : 0;
              const ao = (s1 && s2) ? 0 : (3 - (s1 + s2 + cc));
              light *= AO_LEVELS[ao];
            }

            bucket.v.push(
              x + vv[0], y + vv[1], z + vv[2],
              (gx + uu[0]) / GRID, (gy + uu[1]) / GRID,
              light
            );
          }
          bucket.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
  }

  const pack = (b) => ({
    v: new Float32Array(b.v),
    i: new Uint32Array(b.i),
    count: b.i.length,
  });
  return { opaque: pack(out.opaque), glass: pack(out.glass) };
}
