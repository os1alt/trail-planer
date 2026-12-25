// GPX lesen, in UTM umrechnen, mehrere Fahrten zu einer Linie mitteln. Ohne DOM, testbar in Node.
(function (root) {
  'use strict';
  const rad = Math.PI / 180;

  // Liefert Aufzeichnungen [{ name, pts: [{ lat, lon, ele, t }] }]; jedes Segment ist eine eigene Fahrt.
  function parseGpx(text) {
    const out = [], blocks = [];
    for (const m of text.matchAll(/<(?:\w+:)?(trk|rte)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?\1>/g)) {
      const name = (m[2].match(/<(?:\w+:)?name>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\//) || [])[1] || 'Fahrt';
      const segs = m[1] === 'trk' ? [...m[2].matchAll(/<(?:\w+:)?trkseg\b[^>]*>([\s\S]*?)<\/(?:\w+:)?trkseg>/g)].map(s => s[1]) : [m[2]];
      segs.forEach((s, i) => blocks.push([segs.length > 1 ? `${name} (${i + 1})` : name, s]));
    }
    for (const [name, body] of blocks) {
      const pts = [];
      for (const p of body.matchAll(/<(?:\w+:)?(trkpt|rtept)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?\1>)/g)) {
        const at = k => Number((p[2].match(new RegExp(`\\b${k}\\s*=\\s*["']([^"']+)`)) || [])[1] ?? NaN);
        const tag = k => ((p[3] || '').match(new RegExp(`<(?:\\w+:)?${k}>\\s*([^<\\s]+)`)) || [])[1];
        const lat = at('lat'), lon = at('lon'), ele = Number(tag('ele') ?? NaN), t = Date.parse(tag('time') ?? '') / 1000;
        if (Math.abs(lat) <= 84 && Math.abs(lon) <= 180) pts.push({ lat, lon, ele, t });
      }
      if (pts.length > 4) out.push({ name, pts });
    }
    return out;
  }

  const zoneOf = lon => Math.min(60, Math.floor((lon + 180) / 6) + 1);
  // Transversale Mercator-Projektion (Krüger-Reihe). WGS84 und ETRS89 sind hier praktisch gleich (< 1 m).
  function toUtm(lat, lon, zone) {
    const a = 6378137, f = 1 / 298.257223563, n = f / (2 - f), A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64);
    const al = [n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16, 13 * n * n / 48 - 3 * n ** 3 / 5, 61 * n ** 3 / 240];
    const e = 2 * Math.sqrt(n) / (1 + n), ph = lat * rad, dl = (lon - (zone * 6 - 183)) * rad;
    const t = Math.sinh(Math.atanh(Math.sin(ph)) - e * Math.atanh(e * Math.sin(ph)));
    const xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
    let E = eta, N = xi;
    al.forEach((c, i) => { const j = 2 * (i + 1); E += c * Math.cos(j * xi) * Math.sinh(j * eta); N += c * Math.sin(j * xi) * Math.cosh(j * eta); });
    return { x: 500000 + 0.9996 * A * E, y: 0.9996 * A * N + (lat < 0 ? 1e7 : 0) };
  }

  function fromUtm(x, y, zone, south = false) {
    const a = 6378137, f = 1 / 298.257223563, n = f / (2 - f), A = a / (1 + n) * (1 + n * n / 4 + n ** 4 / 64);
    const be = [n / 2 - 2 * n * n / 3 + 37 * n ** 3 / 96, n * n / 48 + n ** 3 / 15, 17 * n ** 3 / 480], de = [2 * n - 2 * n * n / 3 - 2 * n ** 3, 7 * n * n / 3 - 8 * n ** 3 / 5, 56 * n ** 3 / 15];
    const xi = (y - (south ? 1e7 : 0)) / (0.9996 * A), eta = (x - 500000) / (0.9996 * A); let X = xi, E = eta;
    be.forEach((c, i) => { const j = 2 * (i + 1); X -= c * Math.sin(j * xi) * Math.cosh(j * eta); E -= c * Math.cos(j * xi) * Math.sinh(j * eta); });
    const chi = Math.asin(Math.sin(X) / Math.cosh(E)); let ph = chi; de.forEach((c, i) => { ph += c * Math.sin(2 * (i + 1) * chi); });
    return { lat: ph / rad, lon: zone * 6 - 183 + Math.atan2(Math.sinh(E), Math.cos(X)) / rad };
  }

  // Zone des Geländemodells: Prefix im Rechtswert (32xxxxxx) oder die Zone, in der die Fahrt auf das Raster fällt.
  function projection(terrain, tracks) {
    const p = tracks[0].pts[tracks[0].pts.length >> 1], z0 = zoneOf(p.lon);
    if (!terrain) return { zone: z0, add: 0, inside: true };
    const prefix = terrain.x0 > 1e6 ? Math.floor(terrain.x0 / 1e6) : 0;
    for (const zone of prefix ? [prefix] : [z0, z0 - 1, z0 + 1]) {
      const add = prefix * 1e6;
      const hit = tracks.some(t => t.pts.some(q => { const u = toUtm(q.lat, q.lon, zone), x = u.x + add - terrain.x0, y = u.y - terrain.y0; return x > 0 && y > 0 && x < (terrain.nx - 1) * terrain.cell && y < (terrain.ny - 1) * terrain.cell; }));
      if (hit) return { zone, add, inside: true };
    }
    return { zone: z0, add: 0, inside: false };
  }

  // In lokale Meter umrechnen, Ausreißer entfernen und Tempo aus den Zeitstempeln bestimmen
  function localize(track, pr, x0, y0) {
    const pts = [];
    for (const p of track.pts) {
      const u = toUtm(p.lat, p.lon, pr.zone), q = { x: u.x + pr.add - x0, y: u.y - y0, ele: p.ele, t: p.t, v: NaN }, l = pts[pts.length - 1];
      if (l) {
        const d = Math.hypot(q.x - l.x, q.y - l.y);
        if (d < 0.3) continue;                                  // Stillstand
        if (q.t > l.t && d / (q.t - l.t) > 30) continue;        // GPS-Sprung (> 108 km/h)
      }
      pts.push(q);
    }
    let len = 0;
    pts.forEach((p, i) => { if (i) len += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y); p.d = len; });
    pts.forEach((p, i) => { const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)]; if (b.t > a.t) p.v = (b.d - a.d) / (b.t - a.t); });
    return { name: track.name, pts, len, dur: pts.length ? pts[pts.length - 1].t - pts[0].t : NaN };
  }

  function resample(pts, step) {
    const out = []; let next = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      while (next <= b.d) { const f = (next - a.d) / (b.d - a.d || 1), m = k => a[k] + (b[k] - a[k]) * f; out.push({ x: m('x'), y: m('y'), ele: m('ele'), v: m('v') }); next += step; }
    }
    return out;
  }

  // Anteil der Leitfahrt (0..1), den die andere Fahrt in gleicher Richtung mitfährt
  function overlap(lead, other, maxDist = 15) {
    const a = resample(lead.pts, 20), b = resample(other.pts, 5); let hit = 0;
    for (let i = 0; i < a.length - 1; i++) { const p = a[i], hx = a[i + 1].x - p.x, hy = a[i + 1].y - p.y; for (let j = 0; j < b.length - 1; j++) if (Math.abs(b[j].x - p.x) < maxDist && Math.hypot(b[j].x - p.x, b[j].y - p.y) < maxDist && (b[j + 1].x - b[j].x) * hx + (b[j + 1].y - b[j].y) * hy > 0) { hit++; break; } }
    return a.length > 1 ? hit / (a.length - 1) : 0;
  }

  const median = a => { const b = a.filter(Number.isFinite).sort((p, q) => p - q), n = b.length; return n ? (b[(n - 1) >> 1] + b[n >> 1]) / 2 : NaN; };

  // Punkte in Kästchen einsortieren, damit die Suche nach dem nächsten Punkt nicht jedes Mal alles durchläuft
  function index(list, size) {
    const m = new Map(), key = (a, b) => a * 1e6 + b;
    list.forEach((r, ti) => r.forEach((p, j) => { const k = key(Math.floor(p.x / size), Math.floor(p.y / size)), c = m.get(k); c ? c.push(ti, j) : m.set(k, [ti, j]); }));
    return (x, y, fn) => { const a = Math.floor(x / size), b = Math.floor(y / size); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = m.get(key(a + i, b + j)); if (c) for (let q = 0; q < c.length; q += 2) fn(c[q], c[q + 1]); } };
  }
  const MAX_LINE = 5000; // länger wird kein einzelner Trail
  // Mittelt Fahrten entlang der Leitfahrt. from/to = Ausschnitt der Leitfahrt (0..1).
  function merge(tracks, lead, from = 0, to = 1, maxDist = 15) {
    const L = tracks[lead].len, step = 2;
    if ((to - from) * L > MAX_LINE) throw new Error(`Der Ausschnitt ist ${Math.round((to - from) * L / 100) / 10} km lang. Kürze Anfang und Ende auf höchstens 5 km.`.replace('.', ','));
    let ref = resample(tracks[lead].pts, step).filter((p, i) => i * step >= from * L && i * step <= to * L);
    if (ref.length < 5) throw new Error('Der gewählte Ausschnitt ist zu kurz (mindestens 10 m).');
    // Nur die Umgebung des Ausschnitts zählt, auch wenn die Fahrten viel länger sind
    const xs = ref.map(p => p.x), ys = ref.map(p => p.y), pad = maxDist * 3, x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
    const res = tracks.map(t => resample(t.pts, 1).map((p, i, a) => ({ ...p, dx: a[Math.min(a.length - 1, i + 1)].x - a[Math.max(0, i - 1)].x, dy: a[Math.min(a.length - 1, i + 1)].y - a[Math.max(0, i - 1)].y })).filter(p => p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1)), find = index(res, maxDist);
    let runs = 1;
    for (let pass = 0; pass < 2; pass++) {
      const seen = new Set();
      ref = smooth(ref.map((p, i) => {
        const a = ref[Math.max(0, i - 2)], b = ref[Math.min(ref.length - 1, i + 2)], hx = b.x - a.x, hy = b.y - a.y, near = [];
        const best = [], bd = [];
        // Nur gleiche Fahrtrichtung zählt, damit der Rückweg nicht mitgemittelt wird
        find(p.x, p.y, (ti, j) => { const q = res[ti][j], d = Math.hypot(q.x - p.x, q.y - p.y); if (d < (bd[ti] ?? maxDist) && q.dx * hx + q.dy * hy > 0) { bd[ti] = d; best[ti] = q; } });
        best.forEach((q, ti) => { near.push(q); seen.add(ti); });
        if (!near.length) return p;
        // Nur quer zur Fahrtrichtung verschieben, sonst staucht sich die Linie
        const h = Math.hypot(hx, hy) || 1, nx = -hy / h, ny = hx / h, off = median(near.map(q => (q.x - p.x) * nx + (q.y - p.y) * ny));
        return { x: p.x + nx * off, y: p.y + ny * off, ele: median(near.map(q => q.ele)), v: median(near.map(q => q.v)) };
      }), 2);
      runs = seen.size;
    }
    return { line: ref, points: simplify(ref, 0.6).map(p => ({ x: p.x, y: p.y })), runs };
  }

  function smooth(a, w) {
    return a.map((p, i) => {
      const h = Math.min(w, i, a.length - 1 - i), s = a.slice(i - h, i + h + 1), m = k => { const v = s.map(q => q[k]).filter(Number.isFinite); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
      return { x: m('x'), y: m('y'), ele: m('ele'), v: m('v') };
    });
  }

  function simplify(p, tol) { // Douglas-Peucker
    const keep = new Set([0, p.length - 1]), st = [[0, p.length - 1]];
    while (st.length) {
      const [a, b] = st.pop(), dx = p[b].x - p[a].x, dy = p[b].y - p[a].y, l = Math.hypot(dx, dy);
      let m = 0, k = -1;
      for (let i = a + 1; i < b; i++) { const d = l ? Math.abs((p[i].x - p[a].x) * dy - (p[i].y - p[a].y) * dx) / l : Math.hypot(p[i].x - p[a].x, p[i].y - p[a].y); if (d > m) { m = d; k = i; } }
      if (m > tol) { keep.add(k); st.push([a, k], [k, b]); }
    }
    return p.filter((_, i) => keep.has(i));
  }

  // Notlösung ohne Geländemodell: Höhen aus dem GPS-Verlauf, quer zur Linie waagerecht ausgezogen.
  function terrainFromLine(line, x0, y0) {
    if (line.filter(p => Number.isFinite(p.ele)).length < line.length / 2) throw new Error('Die GPX-Datei enthält keine Höhen. Lade zuerst ein Geländemodell.');
    let last = line.find(p => Number.isFinite(p.ele)).ele;
    let pts = line.map(p => ({ ...p, ele: last = Number.isFinite(p.ele) ? p.ele : last }));
    pts = smooth(smooth(pts, 10), 10).map((p, i) => ({ x: line[i].x, y: line[i].y, z: p.ele })); // GPS-Höhe rauscht stark
    const pad = 30, ax = Math.min(...pts.map(p => p.x)) - pad, ay = Math.min(...pts.map(p => p.y)) - pad;
    const w = Math.max(...pts.map(p => p.x)) + pad - ax, h = Math.max(...pts.map(p => p.y)) + pad - ay;
    const cell = Math.max(2, Math.sqrt(w * h / 60000)), nx = Math.ceil(w / cell) + 1, ny = Math.ceil(h / cell) + 1, z = new Float32Array(nx * ny);
    const src = pts.filter((_, i) => i % Math.ceil(pts.length / 400) === 0);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = ax + i * cell, y = ay + j * cell; let s = 0, g = 0;
      for (const p of src) { const q = 1 / ((p.x - x) ** 2 + (p.y - y) ** 2 + 4) ** 2; s += q * p.z; g += q; }
      z[j * nx + i] = s / g;
    }
    return { nx, ny, cell, x0: x0 + ax, y0: y0 + ay, z, shift: { x: ax, y: ay }, coarse: true };
  }

  root.Gpx = { parseGpx, toUtm, fromUtm, zoneOf, projection, localize, overlap, merge, simplify, terrainFromLine };
  if (typeof module !== 'undefined') module.exports = root.Gpx;
})(typeof window !== 'undefined' ? window : globalThis);
