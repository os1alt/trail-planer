// Rechenkern des Trail-Planers: Gelände, Linienführung, Bauform, Fahrphysik, Erdmassen.
// Ohne DOM, damit er auch in Node getestet werden kann. Einheiten: Meter, Sekunden, kg.
(function (root) {
  'use strict';
  const G = 9.81, RHO = 1.2, DS = 0.1; // DS = Stationsabstand (horizontal)
  const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ---------- Gelände ----------
  // Raster mit Zeile 0 im Süden; x0/y0 sind die Weltkoordinaten des ersten Punkts.
  // Alle Planungskoordinaten sind lokal (Welt minus x0/y0).
  function heightAt(t, x, y) {
    const fx = clamp(x / t.cell, 0, t.nx - 1), fy = clamp(y / t.cell, 0, t.ny - 1);
    const i = Math.min(Math.floor(fx), t.nx - 2), j = Math.min(Math.floor(fy), t.ny - 2);
    const u = fx - i, v = fy - j, k = j * t.nx + i;
    return (t.z[k] * (1 - u) + t.z[k + 1] * u) * (1 - v) + (t.z[k + t.nx] * (1 - u) + t.z[k + t.nx + 1] * u) * v;
  }

  function fillGaps(t) {
    let missing = 0;
    for (const v of t.z) if (Number.isNaN(v)) missing++;
    if (missing === t.z.length) throw new Error('Die Datei enthält keine Höhenwerte.');
    t.filled = missing;
    // Lücken schrittweise aus gültigen Nachbarn füllen: erst in Zeilen, dann in Spalten.
    const run = (start, step, n) => {
      let last = NaN;
      for (let i = 0, k = start; i < n; i++, k += step) Number.isNaN(t.z[k]) ? (t.z[k] = last) : (last = t.z[k]);
    };
    if (missing) {
      for (let j = 0; j < t.ny; j++) { run(j * t.nx, 1, t.nx); run(j * t.nx + t.nx - 1, -1, t.nx); }
      for (let i = 0; i < t.nx; i++) { run(i, t.nx, t.ny); run((t.ny - 1) * t.nx + i, -t.nx, t.ny); }
    }
    return t;
  }

  function makeGrid(nx, ny, cell, x0, y0) {
    if (!(nx >= 2 && ny >= 2 && cell > 0)) throw new Error('Kein gültiges Raster erkannt.');
    if (nx * ny > 16e6) throw new Error('Das Raster ist zu groß (max. 16 Mio. Punkte). Bitte vorher zuschneiden.');
    return { nx, ny, cell, x0, y0, z: new Float32Array(nx * ny).fill(NaN) };
  }

  function parseAsc(text) {
    const h = {};
    const re = /^\s*([a-z_]+)[ \t]+(\S+)[^\n]*\n/i;
    let pos = 0, m;
    while ((m = re.exec(text.slice(pos, pos + 200)))) { h[m[1].toLowerCase()] = Number(m[2].replace(',', '.')); pos += m[0].length; }
    const nx = h.ncols, ny = h.nrows, c = h.cellsize;
    if (!nx || !ny || !c) throw new Error('Im Kopf der ASC-Datei fehlen ncols, nrows oder cellsize.');
    const t = makeGrid(nx, ny, c, h.xllcenter ?? h.xllcorner + c / 2, h.yllcenter ?? h.yllcorner + c / 2);
    const nod = h.nodata_value ?? -9999, num = /[^\s]+/g;
    num.lastIndex = pos;
    let n = 0;
    while (n < nx * ny && (m = num.exec(text))) {
      const v = Number(m[0].replace(',', '.'));
      if (v !== nod && Number.isFinite(v)) t.z[(ny - 1 - Math.floor(n / nx)) * nx + n % nx] = v;
      n++;
    }
    if (n < nx * ny) throw new Error(`Die ASC-Datei ist unvollständig (${n} von ${nx * ny} Werten).`);
    return fillGaps(t);
  }

  function parseXyz(text) {
    const X = [], Y = [], Z = [];
    let a = 0;
    while (a < text.length) {
      let e = text.indexOf('\n', a); if (e < 0) e = text.length;
      const p = text.slice(a, e).trim().split(/[\s;,]+/);
      a = e + 1;
      if (p.length < 3) continue;
      const x = +p[0], y = +p[1], z = +p[2];
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) { X.push(x); Y.push(y); Z.push(z); }
    }
    if (X.length < 4) throw new Error('Keine Punkte im Format „X Y Z“ gefunden.');
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < X.length; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
    const gap = arr => { // Häufigster Abstand zwischen aufeinanderfolgenden Punkten = Rasterweite
      const c = new Map();
      for (let i = 1; i < Math.min(arr.length, 50000); i++) {
        const d = Math.round(Math.abs(arr[i] - arr[i - 1]) * 1000) / 1000;
        if (d > 0) c.set(d, (c.get(d) || 0) + 1);
      }
      return [...c].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0] || [Infinity, 0];
    };
    const gx = gap(X), gy = gap(Y), cell = gx[1] >= gy[1] ? gx[0] : gy[0];
    const t = makeGrid(Math.round((x1 - x0) / cell) + 1, Math.round((y1 - y0) / cell) + 1, cell, x0, y0);
    let off = 0;
    for (let i = 0; i < X.length; i++) {
      const fx = (X[i] - x0) / cell, fy = (Y[i] - y0) / cell;
      if (Math.abs(fx - Math.round(fx)) > 0.05 || Math.abs(fy - Math.round(fy)) > 0.05) off++;
      t.z[Math.round(fy) * t.nx + Math.round(fx)] = Z[i];
    }
    if (off > X.length * 0.01) throw new Error('Die Punkte liegen nicht auf einem regelmäßigen Raster. Bitte ein DGM-Raster verwenden, keine rohe Punktwolke.');
    return fillGaps(t);
  }

  const parseTerrain = text => /^\s*ncols/i.test(text) ? parseAsc(text) : parseXyz(text);

  // Mehrere Kacheln mit gleicher Rasterweite zu einem Raster zusammensetzen
  function mergeGrids(gs) {
    if (gs.length === 1) return gs[0];
    const c = gs[0].cell;
    if (gs.some(g => Math.abs(g.cell - c) > 1e-6)) throw new Error('Die Kacheln haben unterschiedliche Rasterweiten.');
    const x0 = Math.min(...gs.map(g => g.x0)), y0 = Math.min(...gs.map(g => g.y0));
    const nx = Math.round((Math.max(...gs.map(g => g.x0 + (g.nx - 1) * c)) - x0) / c) + 1, ny = Math.round((Math.max(...gs.map(g => g.y0 + (g.ny - 1) * c)) - y0) / c) + 1;
    const t = makeGrid(nx, ny, c, x0, y0);
    for (const g of gs) { const ox = Math.round((g.x0 - x0) / c), oy = Math.round((g.y0 - y0) / c); for (let j = 0; j < g.ny; j++) t.z.set(g.z.subarray(j * g.nx, (j + 1) * g.nx), (j + oy) * nx + ox); }
    return fillGaps(t);
  }

  function demoTerrain() {
    const t = makeGrid(121, 221, 1, 0, 0);
    for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++)
      t.z[j * t.nx + i] = 400 + j * 0.13 + 2.2 * Math.sin(i / 23) + 1.1 * Math.sin(j / 19 + i / 31) + 0.12 * Math.sin(i / 2.3) * Math.cos(j / 2.9);
    return t;
  }

  // ---------- Linie ----------
  // Zentripetale Catmull-Rom-Kurve durch die Stützpunkte, gleichmäßig nach DS abgetastet.
  // ease: Länge der weichen Übergänge in m. Mittelt die Lage, dadurch ändert sich der Kurvenradius allmählich statt schlagartig.
  function alignment(pts, ease = 0) {
    const p = pts.filter((q, i) => !i || Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) > 0.05);
    if (p.length < 2) return null;
    const ext = (a, b) => ({ x: 2 * a.x - b.x, y: 2 * a.y - b.y });
    const q = [ext(p[0], p[1]), ...p, ext(p[p.length - 1], p[p.length - 2])], raw = [];
    for (let i = 1; i < q.length - 2; i++) {
      const [a, b, c, d] = [q[i - 1], q[i], q[i + 1], q[i + 2]];
      const T = (u, v) => Math.sqrt(Math.hypot(u.x - v.x, u.y - v.y));
      const t1 = T(a, b), t2 = t1 + T(b, c), t3 = t2 + T(c, d);
      const n = Math.ceil(Math.hypot(c.x - b.x, c.y - b.y) / DS) + 1;
      const L = (u, v, ta, tb, t) => ({ x: (u.x * (tb - t) + v.x * (t - ta)) / (tb - ta), y: (u.y * (tb - t) + v.y * (t - ta)) / (tb - ta) });
      for (let k = i === 1 ? 0 : 1; k <= n; k++) {
        const t = t1 + (t2 - t1) * k / n;
        const A1 = L(a, b, 0, t1, t), A2 = L(b, c, t1, t2, t), A3 = L(c, d, t2, t3, t);
        raw.push(L(L(A1, A2, 0, t2, t), L(A2, A3, t1, t3, t), t1, t2, t));
      }
    }
    const a = resample(raw);
    if (!a || !(ease > 0)) return a;
    const sx = smooth(a.x, ease), sy = smooth(a.y, ease);
    return resample(sx.map((x, i) => ({ x, y: sy[i] })));
  }
  function resample(raw) {
    const x = [raw[0].x], y = [raw[0].y];
    let acc = 0;
    for (let i = 1; i < raw.length; i++) {
      const dx = raw[i].x - raw[i - 1].x, dy = raw[i].y - raw[i - 1].y, len = Math.hypot(dx, dy);
      while (acc + len >= x.length * DS - 1e-9 && len > 0) {
        const f = (x.length * DS - acc) / len;
        x.push(raw[i - 1].x + dx * f); y.push(raw[i - 1].y + dy * f);
      }
      acc += len;
    }
    return x.length > 10 ? { n: x.length, x, y } : null;
  }

  function smooth(a, win) {
    const n = a.length, w = Math.round(win / DS / 2);
    if (w < 1) return a.slice();
    let src = a;
    for (let pass = 0; pass < 2; pass++) {
      const sum = [0], out = new Array(n);
      for (let i = 0; i < n; i++) sum.push(sum[i] + src[i]);
      for (let i = 0; i < n; i++) { const h = Math.min(w, i, n - 1 - i); out[i] = (sum[i + h + 1] - sum[i - h]) / (2 * h + 1); }
      src = out;
    }
    return src;
  }

  // ---------- Bauformen ----------
  // Höhen und Winkel gelten relativ zur geglätteten Grundlinie. s = Station der Absprungkante.
  const TYPES = { table: 'Table', double: 'Double', drop: 'Drop', roller: 'Roller', berm: 'Anlieger' };
  const isJump = f => f.type === 'table' || f.type === 'double' || f.type === 'drop';
  const DEFAULTS = {
    table: { h: 1.0, angle: 22, gap: 4, hl: 1.0, landing: 24 },
    double: { h: 1.0, angle: 22, gap: 4, hl: 1.0, landing: 24 },
    drop: { h: 0.9, angle: 0, gap: 2.5, hl: 0.5, landing: 20 },
    roller: { h: 0.5, gap: 5 },
    berm: { h: 0.9, angle: 35, gap: 12 }, // h = Höhe der Außenwand, gap = Länge, s = Mitte
  };

  function shape(f) {
    if (f.type === 'berm') return { from: -f.gap / 2, to: f.gap / 2, at: () => 0 };
    if (f.type === 'roller') return { from: -f.gap / 2, to: f.gap / 2, at: t => f.h / 2 * (1 + Math.cos(2 * Math.PI * t / f.gap)) };
    const m = Math.tan(rad(f.landing)), foot = f.hl * 0.25; // unteres Viertel der Landung läuft als Parabel aus
    const straight = (f.hl - foot) / m, runout = 2 * foot / m, end = f.gap + straight + runout;
    let up, ramp, R = null;
    if (f.type === 'drop') { ramp = Math.max(4, f.h * 8); up = t => { const u = 1 + t / ramp; return f.h * u * u * (3 - 2 * u); }; }
    else { R = f.h / (1 - Math.cos(rad(f.angle))); ramp = R * Math.sin(rad(f.angle)); up = t => R - Math.sqrt(R * R - (t + ramp) ** 2); }
    return {
      from: -ramp, to: end, R, straight,
      at: t => {
        if (t <= 1e-6) return up(Math.min(0, t));
        if (t < f.gap - 1e-6) return f.type === 'table' ? f.h + (f.hl - f.h) * t / f.gap : 0;
        const d = t - f.gap;
        return d <= straight ? f.hl - m * d : foot * ((end - t) / runout) ** 2;
      },
    };
  }

  // Landung nach der Flugbahn: Die Fläche liegt überall so, dass jede Sprungweite mit derselben Fallhöhe f.soft aufkommt.
  // Aus Absprungkante und Winkel folgt für jeden Landepunkt Tempo und Flugrichtung, daraus die nötige Neigung.
  function adapted(f, base, i0) {
    const sh = shape(f), zb = t => { const q = (i0 + t / DS), i = Math.floor(q); return base[i] + (base[i + 1] - base[i]) * (q - i); };
    const lip = base[i0] + f.h, ta = (base[i0 + 1] - base[i0 - 1]) / (2 * DS) + Math.tan(rad(f.angle)), dx = 0.05, off = [];
    let x = f.gap, y = zb(x) + f.hl - lip, foot = 0, m = 0;
    for (;; x += dx) {
      const o = y - zb(x) + lip, D = x * ta - y;
      if (!Number.isFinite(o) || D <= 0 || o > f.hl * 1.5 || x > f.gap + 30) return null;
      off.push(o);
      const v2 = G * x * x * (1 + ta * ta) / (2 * D) - 2 * G * y, dir = Math.atan(2 * y / x - ta) + Math.asin(Math.min(1, Math.sqrt(2 * G * f.soft / v2)));
      const slope = Math.max(-1, Math.tan(dir)); m = (zb(x + dx) - zb(x)) / dx - slope; // Gefälle gegenüber der Grundlinie
      if (m > 0.05 && o <= Math.min(f.hl * 0.5, m * m * 2.5)) { foot = o; break; }     // Auslauf mit etwa 5 m Radius
      y += slope * dx;
    }
    const zone = x - f.gap, runout = 2 * foot / m, end = x + runout;
    return { ...sh, to: end, straight: zone, steep: deg(Math.atan(m)), at: t => {
      if (t < f.gap - 1e-6) return sh.at(t);
      if (t >= x) return foot * Math.max(0, (end - t) / runout) ** 2;
      const q = (t - f.gap) / dx, i = Math.min(Math.floor(q + 1e-9), off.length - 2); return off[i] + (off[i + 1] - off[i]) * (q - i);
    } };
  }

  function design(p) {
    const a = alignment(p.points, p.ease);
    if (!a) return null;
    const ground = a.x.map((x, i) => heightAt(p.terrain, x, a.y[i]));
    const base = smooth(ground, p.smoothing), off = new Float64Array(a.n), length = (a.n - 1) * DS;
    const feats = p.features.map((f, idx) => {
      const i0 = Math.round(f.s / DS), s = i0 * DS, own = f.soft > 0 && isJump(f) && i0 > 0 && i0 < a.n - 1 ? adapted(f, base, i0) : null, sh = own || shape(f);
      const from = s + sh.from, to = s + sh.to, fits = from >= 0 && to <= length;
      if (fits) for (let i = Math.ceil(from / DS); i <= to / DS; i++) { const o = sh.at((i - i0) * DS); if (Math.abs(o) > Math.abs(off[i])) off[i] = o; }
      return { idx, f, sh, i0, s, from, to, fits };
    }).sort((u, v) => u.s - v.s);
    return { ...a, length, ground, base, z: base.map((b, i) => b + off[i]), feats };
  }

  const zAt = (d, s) => { const f = clamp(s / DS, 0, d.n - 1), i = Math.min(Math.floor(f), d.n - 2); return d.z[i] + (d.z[i + 1] - d.z[i]) * (f - i); };

  // ---------- Fahrphysik (Punktmasse) ----------
  function flight(d, ft, v, rider) {
    const { f, i0 } = ft, k = 0.5 * RHO * rider.cda / rider.mass, dt = 0.004;
    const slope = (d.base[i0 + 1] - d.base[i0 - 1]) / (2 * DS) + Math.tan(rad(f.angle)), al = Math.atan(slope);
    let s = ft.s, z = d.z[i0], vx = v * Math.cos(al), vz = v * Math.sin(al), t = 0;
    const path = [{ t, s, z, v }];
    for (;;) {
      const sp = Math.hypot(vx, vz), ax = -k * sp * vx, az = -G - k * sp * vz;
      const ns = s + vx * dt + ax * dt * dt / 2, nz = z + vz * dt + az * dt * dt / 2;
      vx += ax * dt; vz += az * dt; t += dt; s = ns; z = nz;
      const g = zAt(d, s);
      if (z <= g) { z = g; break; }
      path.push({ t, s, z, v: Math.hypot(vx, vz) });
      if (s >= d.length || t > 10) return { out: true, path, dist: s - ft.s, air: t, efh: Infinity, vTan: vx, vx, launch: deg(al), s };
    }
    const sl = Math.atan((zAt(d, s + 0.2) - zAt(d, s - 0.2)) / 0.4);
    const vn = -vz * Math.cos(sl) + vx * Math.sin(sl), vTan = vx * Math.cos(sl) + vz * Math.sin(sl);
    path.push({ t, s, z, v: Math.max(0, vTan) });
    // Äquivalente Fallhöhe: so hoch müsste man senkrecht auf ebenen Boden fallen, um gleich hart aufzukommen.
    return { path, dist: s - ft.s, air: t, efh: Math.max(0, vn) ** 2 / (2 * G), vTan, vx, launch: deg(al), s };
  }

  function verdict(ft, fl, maxEfh) {
    if (fl.out) return 'long';
    if (fl.dist < ft.f.gap) return 'short';
    if (fl.s > ft.to) return 'long';
    return fl.efh > maxEfh ? 'hard' : 'ok';
  }

  function speedWindow(d, ft, rider, maxEfh) {
    let lo = null, hi = null;
    for (let v = 2; v <= 22; v += 0.1) if (verdict(ft, flight(d, ft, v, rider), maxEfh) === 'ok') { lo ??= v; hi = v; } else if (lo) break;
    return lo ? { lo, hi } : null;
  }

  // Fährt die Strecke einmal ab. rider: { mass, cda, crr, v0, vmax }
  function simulate(d, rider, maxEfh) {
    const k = 0.5 * RHO * rider.cda / rider.mass, V_MIN = 1.5;
    const speed = new Array(d.n).fill(null), path = [], jumps = [], lips = new Map();
    d.feats.forEach(ft => { if (ft.fits && isJump(ft.f)) lips.set(ft.i0, ft); });
    let v = Math.max(V_MIN, rider.v0), t = 0, i = 0, stall = null;
    while (i < d.n - 1) {
      speed[i] = v; path.push({ t, s: i * DS, z: d.z[i], v });
      const ft = lips.get(i);
      if (ft) {
        const fl = flight(d, ft, v, rider), status = verdict(ft, fl, maxEfh);
        jumps.push({ ft, v, ...fl, status, gforce: ft.sh.R ? 1 + v * v / (G * ft.sh.R) : null });
        for (const q of fl.path) path.push({ t: t + q.t, s: q.s, z: q.z, v: q.v, air: true });
        t += fl.air;
        // Wer in die Lücke fällt, fährt in der Rechnung ab dem Landehügel weiter, damit der Rest auswertbar bleibt.
        const gapFall = status === 'short' && ft.f.type !== 'table';
        const next = Math.max(i + 1, Math.ceil((gapFall ? ft.s + ft.f.gap : fl.s) / DS));
        v = Math.max(V_MIN, gapFall ? fl.vx : fl.vTan);
        i = Math.min(next, d.n - 1);
        continue;
      }
      const dz = d.z[i + 1] - d.z[i], dl = Math.hypot(DS, dz);
      const v2 = v * v + 2 * (rider.power || 0) / (rider.mass * v) * dl - 2 * G * dz - 2 * rider.crr * G * DS - 2 * k * v * v * dl;
      let nv = Math.sqrt(Math.max(0, v2));
      if (nv < V_MIN) { stall ??= i * DS; nv = V_MIN; }
      nv = Math.min(nv, rider.vmax);
      t += dl / ((v + nv) / 2); v = nv; i++;
    }
    speed[d.n - 1] = v; path.push({ t, s: (d.n - 1) * DS, z: d.z[d.n - 1], v });
    return { speed, path, jumps, time: t, stall, vEnd: v };
  }

  // Kurven: Radius und nötige Schräglage/Anliegerneigung bei berechnetem Tempo
  function radiusAt(d, i) {
    const w = 15, a = Math.max(0, i - w), b = Math.min(d.n - 1, i + w), m = (a + b) >> 1;
    const A = Math.hypot(d.x[m] - d.x[a], d.y[m] - d.y[a]), B = Math.hypot(d.x[b] - d.x[m], d.y[b] - d.y[m]), C = Math.hypot(d.x[b] - d.x[a], d.y[b] - d.y[a]);
    const cr = (d.x[m] - d.x[a]) * (d.y[b] - d.y[a]) - (d.y[m] - d.y[a]) * (d.x[b] - d.x[a]);
    return Math.abs(cr) < 1e-9 ? Infinity : A * B * C / (2 * cr);
  }
  function corners(d, sim, limit = 15) {
    const out = []; let cur = null;
    for (let i = 5; i < d.n - 5; i++) {
      const r = radiusAt(d, i), side = r > 0 ? 'links' : 'rechts';
      if (Math.abs(r) < limit) {
        if (!cur || cur.side !== side) { cur = { side, from: i * DS, r: Infinity, bank: 0, v: 0 }; out.push(cur); }
        cur.to = i * DS; cur.r = Math.min(cur.r, Math.abs(r));
        const v = sim.speed[i];
        if (v != null) { const b = deg(Math.atan(v * v / (G * Math.abs(r)))); if (b > cur.bank) { cur.bank = b; cur.v = v; } }
      } else cur = null;
    }
    return out.filter(c => c.to - c.from > 1.5);
  }

  // ---------- Querprofile & Massen ----------
  // Querneigung für Anlieger: nötige Schräglage minus 15°, die der Reifen auf ebenem Boden hält.
  // Ergebnis je Station: Anstieg quer zur Fahrt (positiv = rechte Seite höher, also Linkskurve).
  function banking(d, sim, maxBank) {
    const t = new Array(d.n).fill(0);
    if (!(maxBank > 0)) return t;
    const flat = new Uint8Array(d.n);
    for (const f of d.feats) if (f.fits) for (let i = Math.max(0, Math.round(f.from / DS)); i <= Math.min(d.n - 1, f.to / DS); i++) flat[i] = 1;
    for (let i = 5; i < d.n - 5; i++) {
      const v = sim.speed[i], r = radiusAt(d, i); if (v == null || flat[i] || !Number.isFinite(r)) continue;
      t[i] = Math.sign(r) * Math.tan(rad(clamp(deg(Math.atan(v * v / (G * Math.abs(r)))) - 15, 0, maxBank)));
    }
    return smooth(t, 3);
  }

  // Von Hand gesetzte Anlieger: Kurvenrichtung, nötige Schräglage und Tempo, bis zu dem die Wand trägt
  function bermInfo(d, sim, ft) {
    let r = Infinity, side = 1, v = 0, lean = 0;
    for (let i = Math.max(5, Math.round(ft.from / DS)); i <= Math.min(d.n - 6, ft.to / DS); i++) {
      const q = radiusAt(d, i); if (Math.abs(q) < r) { r = Math.abs(q); side = Math.sign(q); }
      if (sim.speed[i] != null && Number.isFinite(q)) { const a = deg(Math.atan(sim.speed[i] ** 2 / (G * Math.abs(q)))); if (a > lean) { lean = a; v = sim.speed[i]; } }
    }
    return { r, side, v, lean, curve: r < 30, vMax: Math.sqrt(G * r * Math.tan(rad(Math.min(80, ft.f.angle + 15)))) };
  }
  // Vorschläge für Kurven ohne Anlieger, engste Schräglage zuerst
  function bermIdeas(d, sim) {
    return corners(d, sim, 20).filter(c => c.bank > 20).map(c => {
      const gap = Math.round((c.to - c.from + 3) * 2) / 2, s = Math.round((c.from + c.to) / 2 * 10) / 10;
      return { bank: c.bank, f: { type: 'berm', s, gap, angle: clamp(Math.ceil((c.bank - 15) / 5) * 5, 20, 55), h: Math.round(clamp(0.4 + c.bank / 70, 0.6, 1.5) * 10) / 10 } };
    }).filter(q => q.f.s - q.f.gap / 2 >= 0 && q.f.s + q.f.gap / 2 <= d.length && !d.feats.some(e => e.f.type !== 'roller' && e.from < q.f.s + q.f.gap / 2 && q.f.s - q.f.gap / 2 < e.to)).sort((a, b) => b.bank - a.bank);
  }

  function sections(p, d, step = 0.3, bank = 1.25, tilt = null, sim = null) { // Böschung 1:1,25
    const every = Math.max(1, Math.round(step / DS)), du = 0.25, half = p.width / 2, list = [];
    const walls = sim ? d.feats.filter(f => f.fits && f.f.type === 'berm').map(f => ({ f, side: bermInfo(d, sim, f).side, m: Math.tan(rad(f.f.angle)) })) : [];
    const extra = Math.max(0, ...walls.map(q => q.f.f.h / q.m + 0.3 + q.f.f.h * bank - half)), reach = Math.ceil((half + 5 + extra) / du);
    let cut = 0, fill = 0, dug = 0;
    const idx = []; for (let i = 0; i < d.n; i += every) idx.push(i);
    for (const i of idx) {
      const a = Math.max(0, i - 2), b = Math.min(d.n - 1, i + 2), l = Math.hypot(d.x[b] - d.x[a], d.y[b] - d.y[a]) || 1;
      const nx = -(d.y[b] - d.y[a]) / l, ny = (d.x[b] - d.x[a]) / l, z = d.z[i], wall = walls.find(e => i * DS >= e.f.from && i * DS <= e.f.to), q = tilt && !wall ? tilt[i] : 0, pts = [];
      // An beiden Enden läuft die Wand auf 3 m (kurze Anlieger: ein Drittel) weich aus
      const run = wall ? clamp(Math.min(i * DS - wall.f.from, wall.f.to - i * DS) / Math.min(3, wall.f.f.gap / 3), 0, 1) : 0, on = run * run * (3 - 2 * run), edge = wall ? half + (Math.max(half, wall.f.f.h / wall.m + 0.3) - half) * on : half;
      for (let j = -reach; j <= reach; j++) {
        const u = j * du, x = d.x[i] + nx * u, y = d.y[i] + ny * u, g = heightAt(p.terrain, x, y), o = wall ? -wall.side * u : 0, e = o > 0 ? Math.max(0, o - edge) : Math.max(0, Math.abs(u) - half);
        // Anlieger: innen eben, ab der Mitte steigt die Wand nach außen bis zur Krone. Sonst Neigung um die Mitte, links ist u > 0
        const k = o > 0 ? z + Math.min(o * wall.m, wall.f.f.h) * on : z - q * clamp(u, -half, half);
        const zz = e === 0 ? k : k > g ? Math.max(g, k - e / bank) : Math.min(g, k + e / bank);
        const area = (zz - g) * du * every * DS;
        area > 0 ? fill += area : cut -= area;
        if (e === 0 || Math.abs(zz - g) > 0.05) dug += du * every * DS;
        pts.push({ u, x, y, z: zz, g });
      }
      list.push({ s: i * DS, i, nx, ny, pts });
    }
    return { list, cut, fill, half, extra, dug };
  }

  // ---------- Wasser ----------
  // Fließwege nach D8 mit Priority-Flood: Vom Rand her wird immer die niedrigste Zelle geöffnet, so entwässert auch jede Senke.
  // acc = Einzugsgebiet je Zelle in m². Wasser von außerhalb des geladenen Geländes ist nicht enthalten.
  function water(t) {
    const m = Math.max(1, Math.ceil(Math.sqrt(t.nx * t.ny / 400000))), nx = Math.floor((t.nx - 1) / m) + 1, ny = Math.floor((t.ny - 1) / m) + 1, n = nx * ny, cell = t.cell * m;
    const z = new Float64Array(n), to = new Int32Array(n).fill(-1), seen = new Uint8Array(n), order = new Int32Array(n), heap = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = t.z[j * m * t.nx + i * m];
    const push = k => { let i = heap.push(k) - 1; while (i) { const p = (i - 1) >> 1; if (z[heap[p]] <= z[k]) break; heap[i] = heap[p]; i = p; } heap[i] = k; };
    const pop = () => { const top = heap[0], k = heap.pop(), l = heap.length; if (l) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= l) break; if (c + 1 < l && z[heap[c + 1]] < z[heap[c]]) c++; if (z[heap[c]] >= z[k]) break; heap[i] = heap[c]; i = c; } heap[i] = k; } return top; };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (!i || !j || i === nx - 1 || j === ny - 1) { seen[j * nx + i] = 1; push(j * nx + i); }
    const raw = z.slice();
    let c = 0;
    while (heap.length) {
      const k = pop(), i = k % nx, j = (k - i) / nx; order[c++] = k;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b, q = y * nx + x; if (x < 0 || y < 0 || x >= nx || y >= ny || seen[q]) continue; seen[q] = 1; to[q] = k; if (z[q] < z[k]) z[q] = z[k]; push(q); }
    }
    // Außerhalb von Senken zählt das steilste Gefälle, nicht der zuerst gefundene Nachbar
    for (let k = 0; k < n; k++) { if (to[k] < 0 || z[k] !== raw[k]) continue; const i = k % nx, j = (k - i) / nx; let s = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const q = (j + b) * nx + i + a, g = (z[k] - z[q]) / Math.hypot(a, b); if (g > s) { s = g; to[k] = q; } } }
    const acc = new Float32Array(n).fill(cell * cell);
    for (let i = n - 1; i >= 0; i--) if (to[order[i]] >= 0) acc[to[order[i]]] += acc[order[i]];
    return { nx, ny, cell, acc, to };
  }
  // Topografische Erosionsgefahr (Sediment-Transport-Index): viel Zufluss auf steilem Hang. Boden, Bewuchs und Regen fehlen.
  function erosion(t, w) {
    const o = new Float32Array(w.acc.length), h = (i, j) => heightAt(t, clamp(i, 0, w.nx - 1) * w.cell, clamp(j, 0, w.ny - 1) * w.cell);
    for (let j = 0; j < w.ny; j++) for (let i = 0; i < w.nx; i++) { const g = Math.hypot(h(i + 1, j) - h(i - 1, j), h(i, j + 1) - h(i, j - 1)) / (2 * w.cell), k = j * w.nx + i; o[k] = (w.acc[k] / w.cell / 22.13) ** 0.6 * (g / Math.hypot(1, g) / 0.0896) ** 1.3; }
    return o;
  }
  // Abschnitte, in denen Wasser den Trail entlangläuft: steiler als 15 % oder steiler als der halbe Hang (Halbe-Hang-Regel)
  function steepParts(d, t) {
    const out = []; let cur = null;
    for (let i = 15; i < d.n - 15; i += 5) {
      const g = Math.abs(d.base[i + 15] - d.base[i - 15]) / (30 * DS), x = d.x[i], y = d.y[i], hill = Math.hypot(heightAt(t, x + 2, y) - heightAt(t, x - 2, y), heightAt(t, x, y + 2) - heightAt(t, x, y - 2)) / 4;
      if (!(g > 0.15 || (g > 0.08 && g > hill / 2))) continue;
      const s = i * DS; if (cur && s - cur.to < 5) { cur.to = s; cur.grade = Math.max(cur.grade, g); } else out.push(cur = { from: s, to: s, grade: g });
    }
    return out.filter(c => c.to - c.from >= 5);
  }
  // Rohrdurchmesser in mm: Abfluss nach Fließzeitverfahren (Wald, Beiwert 0,3), Wellrohr nach Manning, 3 % Gefälle, voll gefüllt
  function pipe(area, rain) {
    const q = 0.3 * rain / 3.6e6 * area, D = (q * 0.024 * 4 ** (5 / 3) / (Math.PI * Math.sqrt(0.03))) ** (3 / 8) * 1000;
    return { q, dn: [300, 400, 500, 600, 800, 1000].find(n => n >= D) || null };
  }

  // Stellen, an denen ein Fließweg die Linie kreuzt, und Senken im geplanten Längsprofil
  function wetSpots(d, w, min) {
    const cross = [], sinks = []; let cur = null;
    for (let i = 0; i < d.n; i += 3) {
      const x = Math.round(d.x[i] / w.cell), y = Math.round(d.y[i] / w.cell), a = x >= 0 && y >= 0 && x < w.nx && y < w.ny ? w.acc[y * w.nx + x] : 0;
      if (a < min) continue;
      if (cur && i * DS - cur.last < 8) { cur.last = i * DS; if (a > cur.area) { cur.area = a; cur.s = i * DS; } } else cross.push(cur = { s: i * DS, area: a, last: i * DS });
    }
    for (let i = 1; i < d.n - 1; i++) {
      if (d.z[i] >= d.z[i - 1] || d.z[i] > d.z[i + 1]) continue;
      let a = d.z[i], b = a;
      for (let k = i; k >= 0 && d.z[k] >= d.z[i]; k--) a = Math.max(a, d.z[k]);
      for (let k = i; k < d.n && d.z[k] >= d.z[i]; k++) b = Math.max(b, d.z[k]);
      const depth = Math.min(a, b) - d.z[i]; if (depth > 0.1) sinks.push({ s: i * DS, depth });
    }
    return { cross, sinks };
  }

  // Sucht die Sprungweite, bei der der Fahrer im oberen Drittel der Landung aufkommt, höchstens 1 m und ein Viertel der Flugweite hinter der Kante.
  function fitGap(p, idx) {
    const orig = p.features[idx];
    const err = L => {
      const f = { ...orig, gap: L }, q = { ...p, features: p.features.map((g, i) => i === idx ? f : g) };
      const d = design(q), ft = d && d.feats.find(e => e.idx === idx);
      if (!ft || !ft.fits) return -1;
      const j = simulate(d, p.rider, p.maxEfh).jumps.find(e => e.ft === ft);
      return j ? j.dist - L - Math.min(1, ft.sh.straight / 3, j.dist / 4) : -1;
    };
    // Von weit nach kurz suchen: Bei sehr kurzer Lücke kann eine hohe Landekante im Weg stehen, Halbieren würde dort scheitern
    const d0 = design(p), f0 = d0 && d0.feats.find(e => e.idx === idx), v = f0 && simulate(d0, p.rider, p.maxEfh).speed[f0.i0];
    if (v == null) return null;
    for (let L = Math.min(25, Math.ceil(v * v / G * 1.6 + 3)); L >= 0.8; L -= 0.5) if (err(L) >= 0) {
      for (let k = 4; k > 0; k--) if (err(L + k / 10) >= 0) return Math.round((L + k / 10) * 10) / 10;
      return Math.round(L * 10) / 10;
    }
    return null;
  }

  // Sucht den Rollwiderstand, bei dem das berechnete Tempo am besten zum gemessenen passt. measured: [{ i, v }]
  function calibrate(d, rider, maxEfh, measured) {
    const m = measured.filter(q => Number.isFinite(q.v));
    if (m.length < 5) return null;
    const start = m.filter(q => q.i * DS < 10), v0 = start.length ? start.reduce((a, q) => a + q.v, 0) / start.length : rider.v0;
    let best = null;
    for (let c = 0.005; c <= 0.15; c += 0.0025) {
      const sp = simulate(d, { ...rider, v0, crr: c }, maxEfh).speed;
      let e = 0, n = 0;
      for (const q of m) if (sp[q.i] != null) { e += (sp[q.i] - q.v) ** 2; n++; }
      if (n && (!best || e / n < best.e)) best = { e: e / n, crr: Math.round(c * 1e4) / 1e4 };
    }
    return best && { v0: Math.round(v0 * 10) / 10, crr: best.crr, rms: Math.sqrt(best.e) };
  }

  root.Trail = { mergeGrids, calibrate, G, DS, TYPES, DEFAULTS, isJump, bermInfo, bermIdeas, heightAt, parseTerrain, demoTerrain, alignment, shape, design, zAt, flight, verdict, speedWindow, simulate, radiusAt, corners, banking, water, erosion, steepParts, pipe, wetSpots, sections, fitGap, clamp };
  if (typeof module !== 'undefined') module.exports = root.Trail;
})(typeof window !== 'undefined' ? window : globalThis);
