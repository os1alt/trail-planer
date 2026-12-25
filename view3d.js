// Kleiner WebGL-Renderer für Gelände, Trail und Flugbahnen. Keine Bibliothek nötig.
(function (root) {
  'use strict';
  const VS = 'attribute vec3 p;attribute vec4 c;uniform mat4 m;uniform vec4 q;varying vec4 k;varying vec2 t;varying float d;uniform float z;void main(){t=(p.xy+q.xy)*q.zw;gl_Position=m*vec4(p,1.);gl_PointSize=z;k=c;d=gl_Position.w;}';
  const FS = `#extension GL_OES_standard_derivatives : enable
precision highp float;
varying vec4 k; varying vec2 t; varying float d;
uniform sampler2D s, s2; uniform vec2 f; uniform vec4 r; uniform vec3 g; uniform float o;
// s: Kartenbild, s2: scharfes Nahbild im Ausschnitt r, g: Farbausgleich, o: 1 = Luftbild aufbereiten
vec3 look(vec2 u) {
  vec3 c = texture2D(s, u).rgb;
  vec2 v = (u - r.xy) * r.zw;
  if (r.z > 0. && v.x > 0. && v.y > 0. && v.x < 1. && v.y < 1.) {
    vec2 e = smoothstep(0., .12, min(v, 1. - v));
    c = mix(c, texture2D(s2, v).rgb, e.x * e.y);
  }
  return c;
}
void main() {
  if (k.a < -.5) { float q = length(gl_PointCoord - .5); if (q > .5) discard; gl_FragColor = vec4(q > .34 ? 1. - k.rgb : k.rgb, 1.); return; }
  vec3 c = k.rgb;
  if (k.a > 0.) {
    vec2 u = vec2(t.x, 1. - t.y); vec3 m = look(u);
    if (o > 0.) {
      // Kanten nachschärfen (Baumkronen, Wege) und Schatten aufhellen
      vec2 p = max(fwidth(u), vec2(1. / 8192.));
      vec3 a = (look(u + vec2(p.x, 0.)) + look(u - vec2(p.x, 0.)) + look(u + vec2(0., p.y)) + look(u - vec2(0., p.y))) * .25;
      m = clamp(m + (m - a) * .7, 0., 1.);
      m = pow(m, vec3(o));
    }
    c *= mix(vec3(1.), m * g, k.a);
  }
  gl_FragColor = vec4(mix(c, vec3(.80, .87, .91), smoothstep(f.x, f.y, d)), 1.);
}`;
  const mul = (a, b) => { const o = new Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; };
  const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const SUN = norm([-0.6, 0.45, 0.75]);

  function create(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true });
    if (!gl || !gl.getExtension('OES_element_index_uint') || !gl.getExtension('OES_standard_derivatives')) return null;
    const prog = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); }
    gl.linkProgram(prog); gl.useProgram(prog); gl.enable(gl.DEPTH_TEST);
    const P = gl.getAttribLocation(prog, 'p'), C = gl.getAttribLocation(prog, 'c'), M = gl.getUniformLocation(prog, 'm'), Q = gl.getUniformLocation(prog, 'q'), Z = gl.getUniformLocation(prog, 'z'), F = gl.getUniformLocation(prog, 'f'), R = gl.getUniformLocation(prog, 'r'), GA = gl.getUniformLocation(prog, 'g'), O = gl.getUniformLocation(prog, 'o');
    gl.uniform1i(gl.getUniformLocation(prog, 's2'), 1);
    const tex = gl.createTexture(), texBack = gl.createTexture(), texNear = gl.createTexture(), aniso = gl.getExtension('EXT_texture_filter_anisotropic'); let img = null, uv = [0, 0, 1, 1];
    const EARTH = [0.56, 0.4, 0.28, 0], PHOTO = [1.05, 1.05, 1.05, 1], PLAIN = [0.5, 0.56, 0.36, 0], ground = () => img ? PHOTO : PLAIN;
    // c.a = Anteil der Kartentextur
    function setMap(c) { img = c; fillTex(tex, c); }
    let near = [0, 0, 0, 0], photo = 0, photoBack = 0, gain = [1, 1, 1];
    // Nahbild: Lage als Anteil des Geländes (x, y von oben, Breite, Höhe)
    function setDetail(c, x, y, w, h) { near = c ? [x, y, 1 / w, 1 / h] : [0, 0, 0, 0]; gl.activeTexture(gl.TEXTURE1); fillTex(texNear, c); gl.activeTexture(gl.TEXTURE0); }
    const setLook = (p, q, g) => { photo = p; photoBack = q; gain = g || [1, 1, 1]; };
    function fillTex(target, c) {
      gl.bindTexture(gl.TEXTURE_2D, target);
      if (!c) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255])); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); return; }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    }
    setMap(null); setDetail(null);
    gl.enableVertexAttribArray(P); gl.enableVertexAttribArray(C);
    const cam = { yaw: -2.2, pitch: 0.5, dist: 60, t: [0, 0, 0] };
    let meshes = [], outer = null, scene2 = null, size = 1000, over = false, origin = [0, 0, 0], mat = null, dyn = null;

    const upload = (mode, pos, col, idx) => {
      const buf = (t, d) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, gl.STATIC_DRAW); return b; };
      return { mode, p: buf(gl.ARRAY_BUFFER, pos instanceof Float32Array ? pos : new Float32Array(pos)), c: buf(gl.ARRAY_BUFFER, col instanceof Float32Array ? col : new Float32Array(col)), i: idx && buf(gl.ELEMENT_ARRAY_BUFFER, idx instanceof Uint32Array ? idx : new Uint32Array(idx)), n: idx ? idx.length : pos.length / 3 };
    };
    const free = m => { gl.deleteBuffer(m.p); gl.deleteBuffer(m.c); m.i && gl.deleteBuffer(m.i); };

    // Netz aus Zeilen/Spalten; h(i,j) liefert [x,y,z], tint(...) die Grundfarbe
    function grid(nu, nv, at, tint, skip) {
      const N = nu * nv, X = new Float64Array(N), Y = new Float64Array(N), Z = new Float64Array(N), pos = new Float32Array(N * 3), col = new Float32Array(N * 4), idx = new Uint32Array((nu - 1) * (nv - 1) * 6);
      for (let j = 0, k = 0; j < nv; j++) for (let i = 0; i < nu; i++, k++) { const v = at(i, j); X[k] = v[0]; Y[k] = v[1]; Z[k] = v[2]; }
      let n = 0;
      for (let j = 0, k = 0; j < nv; j++) for (let i = 0; i < nu; i++, k++) {
        const a = i ? k - 1 : k, b = i < nu - 1 ? k + 1 : k, c = j ? k - nu : k, d = j < nv - 1 ? k + nu : k;
        const ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[d] - X[c], vy = Y[d] - Y[c], vz = Z[d] - Z[c];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1) * (nz < 0 ? -1 : 1);
        const t = tint(i, j), sun = Math.max(0, (nx * SUN[0] + ny * SUN[1] + nz * SUN[2]) / l), L = t[3] ? 0.62 + 0.5 * sun : 0.45 + 0.65 * sun; // Luftbilder haben schon eigene Schatten
        pos[k * 3] = X[k] - origin[0]; pos[k * 3 + 1] = Y[k] - origin[1]; pos[k * 3 + 2] = Z[k] - origin[2];
        col[k * 4] = t[0] * L; col[k * 4 + 1] = t[1] * L; col[k * 4 + 2] = t[2] * L; col[k * 4 + 3] = t[3] || 0;
        if (i < nu - 1 && j < nv - 1 && !(skip && skip(i, j))) { idx[n++] = k; idx[n++] = k + 1; idx[n++] = k + nu; idx[n++] = k + 1; idx[n++] = k + nu + 1; idx[n++] = k + nu; }
      }
      return upload(gl.TRIANGLES, pos, col, idx.subarray(0, n));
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
      const was = origin; size = Math.max(W, H); over = !!terrain.overview;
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
        const cols = sec.list[0].pts.map((p, i) => i).filter(i => Math.abs(sec.list[0].pts[i].u) <= sec.half + 2.5 + (sec.extra || 0)), n = cols.length;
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
      if (!keepCam) { cam.t = mid.map((v, i) => v - origin[i]); cam.dist = Math.max(x1 - x0, y1 - y0) * (d ? 0.8 : 0.62); cam.pitch = over ? 0.8 : 0.5; if (terrain.overview) cam.yaw = -Math.PI / 2; }
    }
    // Landschaft bis zum Horizont: grobes Gelände mit eigenem Bild, in der Mitte ausgespart. Abstand zum Hauptgelände in Metern.
    function setBackdrop(b, terrain) {
      if (scene2) { free(scene2); scene2 = null; } if (!b) return;
      const T = root.Trail, t = b.terrain, dx = t.x0 % 1e6 - terrain.x0 % 1e6, dy = t.y0 - terrain.y0, W = (terrain.nx - 1) * terrain.cell, H = (terrain.ny - 1) * terrain.cell, c = t.cell, n = 1;
      const keep = origin; origin = [W / 2, H / 2, T.heightAt(terrain, W / 2, H / 2)];
      const X = i => dx + i * c * n, Y = j => dy + j * c * n, deep = (x, y) => x > c && y > c && x < W - c && y < H - c, near2 = (x, y) => x > -c && y > -c && x < W + c && y < H + c;
      // Am Übergang unter dem tiefsten Punkt des feinen Geländes bleiben, damit nichts hineinragt
      const low = (x, y, z) => { for (let b = -1; b <= 1; b += 0.25) for (let a = -1; a <= 1; a += 0.25) { const p = x + a * c, q = y + b * c; if (p >= 0 && q >= 0 && p <= W && q <= H) z = Math.min(z, T.heightAt(terrain, p, q) - 1.5); } return z; };
      scene2 = grid(t.nx, t.ny, (i, j) => { const x = X(i), y = Y(j); return [x, y, near2(x, y) ? low(x, y, t.z[j * t.nx + i]) : t.z[j * t.nx + i]]; }, () => PHOTO, (i, j) => deep(X(i), Y(j)) && deep(X(i + 1), Y(j + 1)));
      scene2.uv = [origin[0] - dx, origin[1] - dy, 1 / ((t.nx - 1) * c), 1 / ((t.ny - 1) * c)]; scene2.size = (t.nx - 1) * c; origin = keep;
      fillTex(texBack, b.canvas);
    }
    const xy = (d, s) => { const f = Math.max(0, Math.min(d.n - 1, s * 10)), i = Math.min(Math.floor(f), d.n - 2), u = f - i; return [d.x[i] + (d.x[i + 1] - d.x[i]) * u, d.y[i] + (d.y[i + 1] - d.y[i]) * u]; };

    let look = null, marks = []; // look: letzte Kamera, für pick()
    function render(rider, pov, extra = {}) { // extra: { line, points } als Vorschau beim Bearbeiten // pov = { eye, target } in Weltkoordinaten: Blick des Fahrers
      const w = canvas.width, h = canvas.height; if (!w || !h) return;
      gl.viewport(0, 0, w, h); gl.clearColor(0.8, 0.88, 0.93, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const cp = Math.cos(cam.pitch), back = pov ? norm(pov.eye.map((v, i) => v - pov.target[i])) : [cp * Math.cos(cam.yaw), cp * Math.sin(cam.yaw), Math.sin(cam.pitch)], eye = pov ? pov.eye.map((v, i) => v - origin[i]) : cam.t.map((v, i) => v + back[i] * cam.dist);
      const rt = norm(cross([0, 0, 1], back)), up = cross(back, rt), n = pov ? 0.15 : Math.max(0.2, cam.dist / 200), f = scene2 ? 30000 : pov ? 2500 : cam.dist * 6 + 400, q = 1 / Math.tan(0.42), as = Math.max(1, h / w);
      const proj = [q * h / w * as, 0, 0, 0, 0, q * as, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0].map((v, i) => i === 5 ? q : i === 0 ? q * h / w : v);
      mat = mul(proj, [rt[0], up[0], back[0], 0, rt[1], up[1], back[1], 0, rt[2], up[2], back[2], 0, -dot(rt, eye), -dot(up, eye), -dot(back, eye), 1]);
      look = { eye, rt, up, back, q, as: h / w };
      gl.uniformMatrix4fv(M, false, new Float32Array(mat)); gl.uniform4fv(Q, uv); gl.uniform1f(Z, 15 * (canvas.width / canvas.clientWidth || 1)); gl.uniform2f(F, ...(over ? [size * 0.9, size * 1.5] : scene2 ? [cam.dist + scene2.size * 0.18, cam.dist + scene2.size * 0.48] : [1e6, 2e6]));
      const all = outer ? [...meshes, outer] : meshes.slice(); if (scene2) all.unshift(scene2);
      if (rider && !pov) { dyn && free(dyn); dyn = upload(gl.POINTS, [rider[0] - origin[0], rider[1] - origin[1], rider[2] + 0.5 - origin[2]], [1, 1, 1, -1]); all.push(dyn); }
      marks.forEach(free); marks = [];
      const loc = p => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]], rep = (n, c) => Array.from({ length: n }, () => c).flat();
      if (extra.line) marks.push(upload(gl.LINE_STRIP, extra.line.flatMap(loc), rep(extra.line.length, [0.83, 0, 0.42, 0])));
      // Strecke als Band, das aus der Ferne breiter wird und sichtbar bleibt
      if (extra.route && cam.dist > 60) {
        const w = Math.max(0.9, cam.dist * 0.0035), pos = [], col = [], r = extra.route;
        r.forEach((p, i) => { const a = r[Math.max(0, i - 1)], b = r[Math.min(r.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * w, ny = (b[0] - a[0]) / l * w; for (const s of [1, -1]) { pos.push(...loc([p[0] + nx * s, p[1] + ny * s, p[2] + w * 0.8])); col.push(...p[3], 0); } });
        const m = upload(gl.TRIANGLE_STRIP, pos, col); m.deep = true; marks.push(m);
      }
      if (extra.points && extra.points.length) marks.push(upload(gl.POINTS, extra.points.flatMap(loc), extra.points.flatMap((_, i) => i ? [1, 1, 1, -1] : [0.83, 0, 0.42, -1])));
      all.push(...marks);
      for (const o of all) {
        gl.uniform4fv(R, o === scene2 ? [0, 0, 0, 0] : near); gl.uniform1f(O, o === scene2 ? photoBack : photo); gl.uniform3fv(GA, o === scene2 ? gain : [1, 1, 1]);
        if (scene2) { gl.bindTexture(gl.TEXTURE_2D, o === scene2 ? texBack : tex); gl.uniform4fv(Q, o === scene2 ? scene2.uv : uv); } else gl.bindTexture(gl.TEXTURE_2D, tex);
        gl[marks.includes(o) && !o.deep ? 'disable' : 'enable'](gl.DEPTH_TEST); // Punkte bleiben auch hinter Kuppen greifbar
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
    const center = () => [cam.t[0] + origin[0], cam.t[1] + origin[1]];
    return { setMap, setDetail, setLook, center, setBackdrop, setScene, render, pick, project, pan, focus, cam };
  }
  root.View3D = { create };
})(window);
