// Kleiner WebGL-Renderer für Gelände, Trail und Flugbahnen. Keine Bibliothek nötig.
(function (root) {
  'use strict';
  const VS = 'attribute vec3 p;attribute vec4 c;uniform mat4 m;uniform vec4 q;varying vec4 k;varying vec2 t;void main(){t=(p.xy+q.xy)*q.zw;gl_Position=m*vec4(p,1.);gl_PointSize=14.;k=c;}';
  const FS = 'precision mediump float;varying vec4 k;varying vec2 t;uniform sampler2D s;void main(){gl_FragColor=vec4(k.rgb*mix(vec3(1.),texture2D(s,vec2(t.x,1.-t.y)).rgb,k.a),1.);}';
  const mul = (a, b) => { const o = new Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; };
  const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const SUN = norm([-0.6, 0.45, 0.75]);

  function create(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true });
    if (!gl || !gl.getExtension('OES_element_index_uint')) return null;
    const prog = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); }
    gl.linkProgram(prog); gl.useProgram(prog); gl.enable(gl.DEPTH_TEST);
    const P = gl.getAttribLocation(prog, 'p'), C = gl.getAttribLocation(prog, 'c'), M = gl.getUniformLocation(prog, 'm'), Q = gl.getUniformLocation(prog, 'q');
    const tex = gl.createTexture(), aniso = gl.getExtension('EXT_texture_filter_anisotropic'); let img = null, uv = [0, 0, 1, 1];
    const EARTH = [0.56, 0.4, 0.28, 0], ground = () => img ? [1.02, 1.02, 1.02, 1] : [0.5, 0.56, 0.36, 0];
    // c.a = Anteil der Kartentextur
    function setMap(c) {
      img = c; gl.bindTexture(gl.TEXTURE_2D, tex);
      if (!c) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255])); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); return; }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    }
    setMap(null);
    gl.enableVertexAttribArray(P); gl.enableVertexAttribArray(C);
    const cam = { yaw: -2.2, pitch: 0.5, dist: 60, t: [0, 0, 0] };
    let meshes = [], outer = null, origin = [0, 0, 0], mat = null, dyn = null;

    const upload = (mode, pos, col, idx) => {
      const buf = (t, d) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, gl.STATIC_DRAW); return b; };
      return { mode, p: buf(gl.ARRAY_BUFFER, new Float32Array(pos)), c: buf(gl.ARRAY_BUFFER, new Float32Array(col)), i: idx && buf(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx)), n: idx ? idx.length : pos.length / 3 };
    };
    const free = m => { gl.deleteBuffer(m.p); gl.deleteBuffer(m.c); m.i && gl.deleteBuffer(m.i); };

    // Netz aus Zeilen/Spalten; h(i,j) liefert [x,y,z], tint(...) die Grundfarbe
    function grid(nu, nv, at, tint, skip) {
      const pos = [], col = [], idx = [], V = [];
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) V.push(at(i, j));
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const v = V[j * nu + i], a = V[j * nu + Math.max(0, i - 1)], b = V[j * nu + Math.min(nu - 1, i + 1)], c = V[Math.max(0, j - 1) * nu + i], d = V[Math.min(nv - 1, j + 1) * nu + i];
        let n = norm(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - c[0], d[1] - c[1], d[2] - c[2]])); if (n[2] < 0) n = n.map(q => -q);
        const L = 0.45 + 0.65 * Math.max(0, dot(n, SUN)), t = tint(i, j, v);
        pos.push(v[0] - origin[0], v[1] - origin[1], v[2] - origin[2]); col.push(t[0] * L, t[1] * L, t[2] * L, t[3] || 0);
        if (i < nu - 1 && j < nv - 1 && !(skip && skip(i, j))) { const k = j * nu + i; idx.push(k, k + 1, k + nu, k + 1, k + nu + 1, k + nu); }
      }
      return upload(gl.TRIANGLES, pos, col, idx);
    }

    function setScene(terrain, d, sec, jumps, speedColor, sim, keepCam) {
      meshes.forEach(free); meshes = [];
      const T = root.Trail, pad = 25, W = (terrain.nx - 1) * terrain.cell, H = (terrain.ny - 1) * terrain.cell;
      let x0 = 0, x1 = W, y0 = 0, y1 = H;
      if (d) { x0 = Infinity; y0 = Infinity; x1 = y1 = -Infinity; for (let i = 0; i < d.n; i++) { x0 = Math.min(x0, d.x[i]); x1 = Math.max(x1, d.x[i]); y0 = Math.min(y0, d.y[i]); y1 = Math.max(y1, d.y[i]); } x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W, x1 + pad); y1 = Math.min(H, y1 + pad); }
      x1 = Math.max(x1, x0 + 5); y1 = Math.max(y1, y0 + 5);
      const r = Math.max(0.5, Math.sqrt((x1 - x0) * (y1 - y0) / 160000)), nx = Math.ceil((x1 - x0) / r) + 1, ny = Math.ceil((y1 - y0) / r) + 1;
      const z = new Float32Array(nx * ny), dug = new Float32Array(nx * ny).fill(99);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = T.heightAt(terrain, x0 + i * r, y0 + j * r);
      const g0 = z.slice();
      // Trail und Böschungen in das Gelände einprägen, damit Abträge sichtbar werden
      if (sec) for (const q of sec.list) for (const p of q.pts) {
        const i = Math.round((p.x - x0) / r), j = Math.round((p.y - y0) / r), u = Math.abs(p.u), k = j * nx + i;
        if (i < 0 || j < 0 || i >= nx || j >= ny || u >= dug[k] || (u > sec.half + r && Math.abs(p.z - p.g) < 0.06)) continue;
        dug[k] = u; z[k] = u <= sec.half + r ? Math.min(p.z, g0[k] + 9) - 0.25 : p.z - 0.04;
      }
      const was = origin;
      // Nullpunkt bleibt die Geländemitte, damit die Umgebung beim Bearbeiten nicht neu gebaut werden muss
      const mid = [(x0 + x1) / 2, (y0 + y1) / 2, T.heightAt(terrain, (x0 + x1) / 2, (y0 + y1) / 2)];
      origin = [W / 2, H / 2, T.heightAt(terrain, W / 2, H / 2)];
      if (keepCam) cam.t = cam.t.map((v, i) => v + was[i] - origin[i]); // Kamera bleibt am selben Ort
      uv = [origin[0], origin[1], 1 / W, 1 / H];
      meshes.push(grid(nx, ny, (i, j) => [x0 + i * r, y0 + j * r, z[j * nx + i]], (i, j) => Math.abs(z[j * nx + i] - g0[j * nx + i]) > 0.06 && dug[j * nx + i] < 99 ? EARTH : ground()));
      // Restliches Gelände gröber drumherum, innen ausgespart
      if (x0 > 0 || y0 > 0 || x1 < W || y1 < H) {
        const R = Math.max(1, Math.sqrt(W * H / 250000)), mx = Math.ceil(W / R), my = Math.ceil(H / R), X = i => W * i / mx, Y = j => H * j / my;
        const key = [x0, y0, x1, y1, !!img].map(v => typeof v === 'number' ? Math.round(v / 10) : v).join();
        // Leicht eingerückt, damit kleine Änderungen am Trail keine Lücke reißen
        if (!outer || outer.key !== key || outer.terrain !== terrain) { outer && free(outer); outer = grid(mx + 1, my + 1, (i, j) => [X(i), Y(j), T.heightAt(terrain, X(i), Y(j))], ground, (i, j) => X(i) > x0 + 10 && X(i + 1) < x1 - 10 && Y(j) > y0 + 10 && Y(j + 1) < y1 - 10); Object.assign(outer, { key, terrain }); }
      } else if (outer) { free(outer); outer = null; }
      if (sec) {
        const cols = sec.list[0].pts.map((p, i) => i).filter(i => Math.abs(sec.list[0].pts[i].u) <= sec.half + 2.5), n = cols.length;
        meshes.push(grid(n, sec.list.length, (i, j) => { const p = sec.list[j].pts[cols[i]]; return [p.x, p.y, p.z + 0.03]; }, (i, j) => {
          const p = sec.list[j].pts[cols[i]];
          if (Math.abs(p.u) > sec.half) return Math.abs(p.z - p.g) > 0.04 ? EARTH : ground();
          return Math.abs(p.u) < 0.2 ? speedColor(sim.speed[sec.list[j].i]) : [0.74, 0.55, 0.39];
        }));
        for (const jp of jumps) {
          const pos = [], col = [];
          jp.path.forEach((q, i) => { if (i % 4 && i < jp.path.length - 1) return; const a = xy(d, q.s); pos.push(a[0] - origin[0], a[1] - origin[1], q.z + 0.12 - origin[2]); col.push(0.83, 0, 0.42, 0); });
          meshes.push(upload(gl.LINE_STRIP, pos, col), upload(gl.LINE_STRIP, pos.map((v, i) => i % 3 === 2 ? v + 0.06 : v), col));
        }
      }
      if (!keepCam) { cam.t = mid.map((v, i) => v - origin[i]); cam.dist = Math.max(x1 - x0, y1 - y0) * 0.95; cam.pitch = terrain.overview ? 0.95 : 0.6; if (terrain.overview) cam.yaw = -Math.PI / 2; }
    }
    const xy = (d, s) => { const f = Math.max(0, Math.min(d.n - 1, s * 10)), i = Math.min(Math.floor(f), d.n - 2), u = f - i; return [d.x[i] + (d.x[i + 1] - d.x[i]) * u, d.y[i] + (d.y[i + 1] - d.y[i]) * u]; };

    let look = null, marks = []; // look: letzte Kamera, für pick()
    function render(rider, pov, extra = {}) { // extra: { line, points } als Vorschau beim Bearbeiten // pov = { eye, target } in Weltkoordinaten: Blick des Fahrers
      const w = canvas.width, h = canvas.height; if (!w || !h) return;
      gl.viewport(0, 0, w, h); gl.clearColor(0.8, 0.88, 0.93, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const cp = Math.cos(cam.pitch), back = pov ? norm(pov.eye.map((v, i) => v - pov.target[i])) : [cp * Math.cos(cam.yaw), cp * Math.sin(cam.yaw), Math.sin(cam.pitch)], eye = pov ? pov.eye.map((v, i) => v - origin[i]) : cam.t.map((v, i) => v + back[i] * cam.dist);
      const rt = norm(cross([0, 0, 1], back)), up = cross(back, rt), n = pov ? 0.15 : Math.max(0.2, cam.dist / 200), f = pov ? 2500 : cam.dist * 6 + 400, q = 1 / Math.tan(0.42), as = Math.max(1, h / w);
      const proj = [q * h / w * as, 0, 0, 0, 0, q * as, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0].map((v, i) => i === 5 ? q : i === 0 ? q * h / w : v);
      mat = mul(proj, [rt[0], up[0], back[0], 0, rt[1], up[1], back[1], 0, rt[2], up[2], back[2], 0, -dot(rt, eye), -dot(up, eye), -dot(back, eye), 1]);
      look = { eye, rt, up, back, q, as: h / w };
      gl.uniformMatrix4fv(M, false, new Float32Array(mat)); gl.uniform4fv(Q, uv);
      const all = outer ? [...meshes, outer] : meshes.slice();
      if (rider && !pov) { dyn && free(dyn); dyn = upload(gl.POINTS, [rider[0] - origin[0], rider[1] - origin[1], rider[2] + 0.5 - origin[2]], [1, 1, 1, 0]); all.push(dyn); }
      marks.forEach(free); marks = [];
      const loc = p => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]], rep = (n, c) => Array.from({ length: n }, () => c).flat();
      if (extra.line) marks.push(upload(gl.LINE_STRIP, extra.line.flatMap(loc), rep(extra.line.length, [0.83, 0, 0.42, 0])));
      if (extra.points && extra.points.length) marks.push(upload(gl.POINTS, extra.points.flatMap(loc), extra.points.flatMap((_, i) => i ? [1, 1, 1, 0] : [0.1, 0.07, 0.05, 0])));
      all.push(...marks);
      for (const o of all) {
        gl[marks.includes(o) ? 'disable' : 'enable'](gl.DEPTH_TEST); // Punkte bleiben auch hinter Kuppen greifbar
        gl.bindBuffer(gl.ARRAY_BUFFER, o.p); gl.vertexAttribPointer(P, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, o.c); gl.vertexAttribPointer(C, 4, gl.FLOAT, false, 0, 0);
        if (o.i) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, o.i); gl.drawElements(o.mode, o.n, gl.UNSIGNED_INT, 0); } else gl.drawArrays(o.mode, 0, o.n);
      }
    }
    // Bildschirmpunkt (0..1) -> Geländepunkt oder null. Geht den Sehstrahl ab, bis er unter dem Gelände liegt.
    function pick(xn, yn, terrain) {
      if (!look) return null;
      const T = root.Trail, W = (terrain.nx - 1) * terrain.cell, H = (terrain.ny - 1) * terrain.cell, a = (2 * xn - 1) / (look.q * look.as), b = (1 - 2 * yn) / look.q;
      const dir = norm(look.back.map((v, i) => -v + look.rt[i] * a + look.up[i] * b)), at = t => look.eye.map((v, i) => v + dir[i] * t + origin[i]);
      const below = t => { const p = at(t); return p[0] >= 0 && p[1] >= 0 && p[0] <= W && p[1] <= H && p[2] <= T.heightAt(terrain, p[0], p[1]); };
      const far = cam.dist * 4 + W + H, st = Math.max(0.25, far / 3000);
      for (let t = 0; t < far; t += st) if (below(t)) { let lo = Math.max(0, t - st), hi = t; for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; below(m) ? hi = m : lo = m; } const p = at(hi); return [p[0], p[1]]; }
      return null;
    }
    // Weltpunkt -> Bildschirm (0..1) oder null, wenn hinter der Kamera
    function project(x, y, z) {
      if (!mat) return null;
      const v = [x - origin[0], y - origin[1], z - origin[2], 1], o = [0, 1, 2, 3].map(r => mat[r] * v[0] + mat[4 + r] * v[1] + mat[8 + r] * v[2] + mat[12 + r]);
      return o[3] > 0 ? [(o[0] / o[3] + 1) / 2, (1 - o[1] / o[3]) / 2] : null;
    }
    const pan = (dx, dy) => { const k = cam.dist / canvas.clientHeight, c = Math.cos(cam.yaw), s = Math.sin(cam.yaw); cam.t[0] += (s * dx - c * dy) * k; cam.t[1] += (-c * dx - s * dy) * k; };
    const focus = (x, y, z, dist, yaw) => { cam.t = [x - origin[0], y - origin[1], z - origin[2]]; cam.dist = dist; cam.pitch = 0.32; if (yaw != null) cam.yaw = yaw; };
    return { setMap, setScene, render, pick, project, pan, focus, cam };
  }
  root.View3D = { create };
})(window);
