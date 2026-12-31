// gl.js — WebGL2 voxel renderer (chunk meshes, sky gradient, block highlight)

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error('shader: ' + gl.getShaderInfoLog(s) + '\n' + src);
  }
  return s;
}

function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  return p;
}

/* ---------- matrix helpers ---------- */
export function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
  out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
  return out;
}

export function lookAt(out, eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

export function mul(out, a, b) {   // column-major: out = a * b
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1]
                     + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

const VS = `#version 300 es
in vec3 aPos; in vec2 aUV; in float aLight;
uniform mat4 uVP; uniform vec3 uCam; uniform float uNear; uniform float uFar;
uniform vec3 uOff; uniform float uScale;
out vec2 vUV; out float vLight; out float vFog;
void main(){
  vUV = aUV; vLight = aLight;
  vec3 wp = aPos * uScale + uOff;
  float d = distance(wp, uCam);
  vFog = clamp((d - uNear) / (uFar - uNear), 0.0, 1.0);
  gl_Position = uVP * vec4(wp, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 vUV; in float vLight; in float vFog;
uniform sampler2D uTex; uniform float uAlpha; uniform vec3 uFog; uniform vec3 uTint;
out vec4 o;
void main(){
  vec4 t = texture(uTex, vUV);
  if (t.a < 0.04) discard;
  vec3 c = mix(t.rgb * vLight * uTint, uFog, vFog);
  o = vec4(c, t.a * uAlpha);
}`;

const SKY_VS = `#version 300 es
in vec2 aPos; out float vY;
void main(){ vY = aPos.y * 0.5 + 0.5; gl_Position = vec4(aPos, 0.999, 1.0); }`;

const SKY_FS = `#version 300 es
precision mediump float;
in float vY; uniform vec3 uTop; uniform vec3 uBottom;
out vec4 o;
void main(){ o = vec4(mix(uBottom, uTop, pow(vY, 0.85)), 1.0); }`;

const LINE_VS = `#version 300 es
in vec3 aPos; uniform mat4 uVP; uniform vec3 uOff; uniform float uScale;
void main(){ gl_Position = uVP * vec4(uOff + (aPos - 0.5) * uScale + 0.5, 1.0); }`;

const LINE_FS = `#version 300 es
precision mediump float; uniform vec4 uColor; out vec4 o;
void main(){ o = uColor; }`;

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    this.canvas = canvas;
    this.prog = program(gl, VS, FS);
    this.skyProg = program(gl, SKY_VS, SKY_FS);
    this.lineProg = program(gl, LINE_VS, LINE_FS);
    this.chunks = new Map();       // key -> {vbo, ibo, count, vbo2, ibo2, count2}
    this.vp = new Float32Array(16);
    this.proj = new Float32Array(16);
    this.view = new Float32Array(16);
    this.tmp = new Float32Array(16);

    this.aPos = gl.getAttribLocation(this.prog, 'aPos');
    this.aUV = gl.getAttribLocation(this.prog, 'aUV');
    this.aLight = gl.getAttribLocation(this.prog, 'aLight');
    this.uVP = gl.getUniformLocation(this.prog, 'uVP');
    this.uCam = gl.getUniformLocation(this.prog, 'uCam');
    this.uNear = gl.getUniformLocation(this.prog, 'uNear');
    this.uFar = gl.getUniformLocation(this.prog, 'uFar');
    this.uTex = gl.getUniformLocation(this.prog, 'uTex');
    this.uAlpha = gl.getUniformLocation(this.prog, 'uAlpha');
    this.uFog = gl.getUniformLocation(this.prog, 'uFog');
    this.uOff = gl.getUniformLocation(this.prog, 'uOff');
    this.uScale = gl.getUniformLocation(this.prog, 'uScale');
    this.uTint = gl.getUniformLocation(this.prog, 'uTint');

    // sky quad
    this.skyVao = gl.createVertexArray();
    gl.bindVertexArray(this.skyVao);
    const skyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const skyLoc = gl.getAttribLocation(this.skyProg, 'aPos');
    gl.enableVertexAttribArray(skyLoc);
    gl.vertexAttribPointer(skyLoc, 2, gl.FLOAT, false, 0, 0);
    this.skyTop = gl.getUniformLocation(this.skyProg, 'uTop');
    this.skyBottom = gl.getUniformLocation(this.skyProg, 'uBottom');

    // highlight cube edges
    this.lineVao = gl.createVertexArray();
    gl.bindVertexArray(this.lineVao);
    const lb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, lb);
    const e = [];
    const c = [[0,0,0],[1,0,0],[1,0,1],[0,0,1],[0,1,0],[1,1,0],[1,1,1],[0,1,1]];
    const pairs = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
    for (const [a, b] of pairs) { e.push(...c[a], ...c[b]); }
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(e), gl.STATIC_DRAW);
    const lineLoc = gl.getAttribLocation(this.lineProg, 'aPos');
    gl.enableVertexAttribArray(lineLoc);
    gl.vertexAttribPointer(lineLoc, 3, gl.FLOAT, false, 0, 0);
    this.lineVP = gl.getUniformLocation(this.lineProg, 'uVP');
    this.lineOff = gl.getUniformLocation(this.lineProg, 'uOff');
    this.lineScale = gl.getUniformLocation(this.lineProg, 'uScale');
    this.lineColor = gl.getUniformLocation(this.lineProg, 'uColor');
    gl.bindVertexArray(null);

    // unit cube used for drawing other players (tinted white texture)
    this.peerVao = gl.createVertexArray();
    gl.bindVertexArray(this.peerVao);
    const cubeV = [], cubeI = [];
    const FACES_C = [
      { n: [1,0,0],  s: 0.85, v: [[1,0,1],[1,0,0],[1,1,0],[1,1,1]] },
      { n: [-1,0,0], s: 0.75, v: [[0,0,0],[0,0,1],[0,1,1],[0,1,0]] },
      { n: [0,1,0],  s: 1.00, v: [[0,1,0],[0,1,1],[1,1,1],[1,1,0]] },
      { n: [0,-1,0], s: 0.55, v: [[0,0,0],[1,0,0],[1,0,1],[0,0,1]] },
      { n: [0,0,1],  s: 0.90, v: [[0,0,1],[1,0,1],[1,1,1],[0,1,1]] },
      { n: [0,0,-1], s: 0.70, v: [[0,0,0],[0,1,0],[1,1,0],[1,0,0]] },
    ];
    for (const f of FACES_C) {
      const base = cubeV.length / 6;
      for (let k = 0; k < 4; k++) {
        cubeV.push(f.v[k][0], f.v[k][1], f.v[k][2], 0.62, 0.94, f.s);
      }
      cubeI.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const cubeBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cubeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cubeV), gl.STATIC_DRAW);
    const cubeIdx = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, cubeIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(cubeI), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(this.aPos);
    gl.enableVertexAttribArray(this.aUV);
    gl.enableVertexAttribArray(this.aLight);
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, 24, 12);
    gl.vertexAttribPointer(this.aLight, 1, gl.FLOAT, false, 24, 20);
    this.peerCount = cubeI.length;
    gl.bindVertexArray(null);

    this.fogColor = [0.78, 0.89, 0.96];
    this.skyTopColor = [0.42, 0.72, 0.93];
    this.skyBottomColor = [0.90, 0.96, 0.99];
    this.fogNear = 40;
    this.fogFar = 78;

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  setAtlas(canvas) {
    const gl = this.gl;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  resize(cssW, cssH, dpr) {
    const gl = this.gl;
    const w = Math.max(1, Math.floor(cssW * dpr));
    const h = Math.max(1, Math.floor(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    this.aspect = w / h;
  }

  uploadChunk(key, mesh) {
    const gl = this.gl;
    let c = this.chunks.get(key);
    if (!c) { c = {}; this.chunks.set(key, c); }

    const put = (slotV, slotI, slotN, data) => {
      if (c[slotN]) {
        if (!data.count) { gl.deleteBuffer(c[slotV]); gl.deleteBuffer(c[slotI]); c[slotV] = c[slotI] = null; c[slotN] = 0; return; }
        gl.bindBuffer(gl.ARRAY_BUFFER, c[slotV]);
        gl.bufferData(gl.ARRAY_BUFFER, data.v, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c[slotI]);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.i, gl.DYNAMIC_DRAW);
        return;
      }
      if (!data.count) { c[slotN] = 0; return; }
      c[slotV] = gl.createBuffer();
      c[slotI] = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, c[slotV]);
      gl.bufferData(gl.ARRAY_BUFFER, data.v, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c[slotI]);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.i, gl.STATIC_DRAW);
      c[slotN] = data.count;
    };
    put('vbo', 'ibo', 'count', mesh.opaque);
    put('vbo2', 'ibo2', 'count2', mesh.glass);
  }

  drawChunkBuffers(c) {
    const gl = this.gl;
    if (c.count) {
      gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c.ibo);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, 24, 12);
      gl.vertexAttribPointer(this.aLight, 1, gl.FLOAT, false, 24, 20);
      gl.drawElements(gl.TRIANGLES, c.count, gl.UNSIGNED_INT, 0);
    }
  }

  drawGlassBuffers(c) {
    const gl = this.gl;
    if (c.count2) {
      gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo2);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c.ibo2);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, 24, 12);
      gl.vertexAttribPointer(this.aLight, 1, gl.FLOAT, false, 24, 20);
      gl.drawElements(gl.TRIANGLES, c.count2, gl.UNSIGNED_INT, 0);
    }
  }

  render(cam, highlight, peers) {
    const gl = this.gl;
    gl.clearColor(this.fogColor[0], this.fogColor[1], this.fogColor[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // sky
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.skyProg);
    gl.bindVertexArray(this.skyVao);
    gl.uniform3fv(this.skyTop, this.skyTopColor);
    gl.uniform3fv(this.skyBottom, this.skyBottomColor);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.DEPTH_TEST);

    // camera
    perspective(this.proj, (cam.fov || 72) * Math.PI / 180, this.aspect, 0.08, 260);
    const cy = Math.cos(cam.pitch), sy = Math.sin(cam.pitch);
    const fx = Math.sin(cam.yaw) * cy, fy = sy, fz = Math.cos(cam.yaw) * cy;
    const eye = [cam.x, cam.y, cam.z];
    lookAt(this.view, eye, [eye[0] + fx, eye[1] + fy, eye[2] + fz], [0, 1, 0]);
    mul(this.vp, this.proj, this.view);

    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(this.uTex, 0);
    gl.uniformMatrix4fv(this.uVP, false, this.vp);
    gl.uniform3f(this.uCam, eye[0], eye[1], eye[2]);
    gl.uniform1f(this.uNear, this.fogNear);
    gl.uniform1f(this.uFar, this.fogFar);
    gl.uniform3fv(this.uFog, this.fogColor);
    gl.enableVertexAttribArray(this.aPos);
    gl.enableVertexAttribArray(this.aUV);
    gl.enableVertexAttribArray(this.aLight);
    gl.uniform3f(this.uOff, 0, 0, 0);
    gl.uniform1f(this.uScale, 1);
    gl.uniform3f(this.uTint, 1, 1, 1);

    // opaque
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.uniform1f(this.uAlpha, 1.0);
    for (const [, c] of this.chunks) this.drawChunkBuffers(c);

    // glass
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniform1f(this.uAlpha, 0.85);
    for (const [, c] of this.chunks) this.drawGlassBuffers(c);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // other players
    if (peers && peers.length) {
      gl.bindVertexArray(this.peerVao);
      gl.uniform1f(this.uAlpha, 1.0);
      for (const p of peers) {
        if (p.y < -900) continue;
        gl.uniform3f(this.uTint, p.c[0], p.c[1], p.c[2]);
        // legs + torso: two stacked cubes
        gl.uniform1f(this.uScale, 0.62);
        gl.uniform3f(this.uOff, p.x - 0.31, p.y, p.z - 0.31);
        gl.drawElements(gl.TRIANGLES, this.peerCount, gl.UNSIGNED_INT, 0);
        gl.uniform3f(this.uOff, p.x - 0.31, p.y + 0.6, p.z - 0.31);
        gl.drawElements(gl.TRIANGLES, this.peerCount, gl.UNSIGNED_INT, 0);
        // head, slightly lighter
        gl.uniform3f(this.uTint, Math.min(1, p.c[0] + 0.35), Math.min(1, p.c[1] + 0.35), Math.min(1, p.c[2] + 0.35));
        gl.uniform1f(this.uScale, 0.5);
        gl.uniform3f(this.uOff, p.x - 0.25, p.y + 1.24, p.z - 0.25);
        gl.drawElements(gl.TRIANGLES, this.peerCount, gl.UNSIGNED_INT, 0);
      }
      gl.uniform3f(this.uTint, 1, 1, 1);
      gl.bindVertexArray(null);
      gl.uniform3f(this.uOff, 0, 0, 0);
      gl.uniform1f(this.uScale, 1);
    }

    // block highlight
    if (highlight) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.lineProg);
      gl.bindVertexArray(this.lineVao);
      gl.uniformMatrix4fv(this.lineVP, false, this.vp);
      gl.uniform3f(this.lineOff, highlight[0], highlight[1], highlight[2]);
      gl.uniform1f(this.lineScale, 1.006);
      gl.uniform4f(this.lineColor, 0.06, 0.09, 0.1, 0.55);
      gl.drawArrays(gl.LINES, 0, 24);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
  }
}
