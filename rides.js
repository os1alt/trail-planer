// Fahrten aus dem Strava-Komplettexport (ZIP) oder einzelnen Dateien lesen: GPX, TCX, FIT, auch .gz. Alles bleibt im Browser.
(function (root) {
  'use strict';
  const G = typeof module !== 'undefined' ? require('./gpx.js') : root.Gpx;
  const inflate = async (blob, kind) => new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer());

  // ZIP-Verzeichnis lesen, ohne die ganze Datei zu laden (Exporte mit Fotos sind oft mehrere GB groß)
  async function zipEntries(file) {
    const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
    const from = Math.max(0, file.size - 65600), tail = await view(from, file.size); let e = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('Das ist keine vollständige ZIP-Datei. Lade den Export noch einmal herunter.');
    let size = tail.getUint32(e + 12, true), off = tail.getUint32(e + 16, true);
    if (e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50) { const p = Number(tail.getBigUint64(e - 12, true)), z = await view(p, p + 56); size = Number(z.getBigUint64(40, true)); off = Number(z.getBigUint64(48, true)); } // ZIP64
    const d = await view(off, off + size), out = [], dec = new TextDecoder();
    for (let i = 0; i + 46 <= d.byteLength && d.getUint32(i, true) === 0x02014b50;) {
      const n = d.getUint16(i + 28, true), x = d.getUint16(i + 30, true), c = d.getUint16(i + 32, true); let packed = d.getUint32(i + 20, true), full = d.getUint32(i + 24, true), at = d.getUint32(i + 42, true);
      for (let q = i + 46 + n; q + 4 <= i + 46 + n + x;) { const id = d.getUint16(q, true), len = d.getUint16(q + 2, true); if (id === 1) { let r = q + 4; if (full === 0xffffffff) { r += 8; } if (packed === 0xffffffff) { packed = Number(d.getBigUint64(r, true)); r += 8; } if (at === 0xffffffff) at = Number(d.getBigUint64(r, true)); } q += 4 + len; }
      out.push({ name: dec.decode(new Uint8Array(d.buffer, d.byteOffset + i + 46, n)), method: d.getUint16(i + 10, true), packed, at }); i += 46 + n + x + c;
    }
    return out;
  }
  async function zipRead(file, e) {
    const h = new DataView(await file.slice(e.at, e.at + 30).arrayBuffer()), a = e.at + 30 + h.getUint16(26, true) + h.getUint16(28, true), b = file.slice(a, a + e.packed);
    return e.method === 8 ? inflate(b, 'deflate-raw') : new Uint8Array(await b.arrayBuffer());
  }

  // Garmin FIT: nur die Messpunkte (Nachricht 20) mit Ort, Höhe und Zeit
  function parseFit(u) {
    const d = new DataView(u.buffer, u.byteOffset, u.byteLength), h = u[0]; if (u.length < 14 || d.getUint32(8, true) !== 0x5449462e) return [];
    const end = Math.min(u.length, h + d.getUint32(4, true)), defs = {}, pts = []; let i = h, last = 0;
    while (i < end) {
      const b = u[i++]; let id = b & 15, t = null;
      if (b & 128) { id = (b >> 5) & 3; const o = b & 31; t = last + ((o - (last & 31) + 32) & 31); last = t; }
      else if (b & 64) {
        const le = u[i + 1] === 0, msg = d.getUint16(i + 2, le), n = u[i + 4], f = []; i += 5;
        for (let k = 0; k < n; k++, i += 3) f.push([u[i], u[i + 1]]);
        let extra = 0; if (b & 32) { const m = u[i++]; for (let k = 0; k < m; k++, i += 3) extra += u[i + 1]; }
        defs[id] = { le, msg, f, extra }; continue;
      }
      const q = defs[id]; if (!q) break; let lat, lon, ele;
      for (const [num, len] of q.f) {
        if (num === 253 && len === 4) t = last = d.getUint32(i, q.le);
        else if (q.msg === 20) { if (num === 0 && len === 4) lat = d.getInt32(i, q.le); else if (num === 1 && len === 4) lon = d.getInt32(i, q.le); else if (num === 2 && len === 2 && ele === undefined) { const v = d.getUint16(i, q.le); if (v !== 0xffff) ele = v / 5 - 500; } else if (num === 78 && len === 4) { const v = d.getUint32(i, q.le); if (v !== 0xffffffff) ele = v / 5 - 500; } }
        i += len;
      }
      i += q.extra;
      if (q.msg === 20 && lat !== undefined && lon !== undefined && lat !== 0x7fffffff && lon !== 0x7fffffff) pts.push({ lat: lat * 180 / 2 ** 31, lon: lon * 180 / 2 ** 31, ele: ele ?? NaN, t: t === null ? NaN : t + 631065600 });
    }
    return pts;
  }
  function parseTcx(s) {
    const pts = [];
    for (const m of s.matchAll(/<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint>/g)) { const v = k => (m[1].match(new RegExp(`<${k}>\\s*([^<\\s]+)`)) || [])[1], lat = Number(v('LatitudeDegrees') ?? NaN), lon = Number(v('LongitudeDegrees') ?? NaN); if (Number.isFinite(lat) && Number.isFinite(lon)) pts.push({ lat, lon, ele: Number(v('AltitudeMeters') ?? NaN), t: Date.parse(v('Time') ?? '') / 1000 }); }
    return pts;
  }
  const isTrack = n => /\.(gpx|tcx|fit)(\.gz)?$/i.test(n);
  // Inhalt einer Datei -> Fahrten [{ name, pts }]
  async function parse(name, bytes) {
    if (/\.gz$/i.test(name)) { bytes = await inflate(new Blob([bytes]), 'gzip'); name = name.slice(0, -3); }
    const label = name.split('/').pop().replace(/\.\w+$/, ''), one = pts => pts.length > 4 ? [{ name: label, pts }] : [];
    if (/\.fit$/i.test(name)) return one(parseFit(bytes));
    const s = new TextDecoder().decode(bytes); if (/\.tcx$/i.test(name)) return one(parseTcx(s));
    return G.parseGpx(s).map(t => ({ ...t, name: t.name === 'Fahrt' ? label : t.name }));
  }

  function csv(s) { const rows = [[]]; let v = '', q = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '"') { if (s[i + 1] === '"') { v += c; i++; } else q = false; } else v += c; } else if (c === '"') q = true; else if (c === ',') { rows[rows.length - 1].push(v); v = ''; } else if (c === '\n') { rows[rows.length - 1].push(v.replace(/\r$/, '')); v = ''; rows.push([]); } else v += c; } if (v || rows[rows.length - 1].length) rows[rows.length - 1].push(v); return rows; }
  // activities.csv: Dateiname -> Titel. Spalten 1 bis 3 sind Datum, Name und Sportart, unabhängig von der Sprache.
  function titles(s) { const m = new Map(); for (const r of csv(s).slice(1)) { const f = r.find(c => /^activities\/\S+$/.test(c)); if (f) m.set(f, { title: (r[2] || '').trim(), date: (r[1] || '').trim(), sport: (r[3] || '').trim() }); } return m; }

  // Liest alle Fahrten, die näher als radius m an der Mitte vorbeikommen. onProgress(erledigt, gesamt, gefunden)
  async function fromZip(file, mid, radius, onProgress) {
    const all = await zipEntries(file), list = all.filter(e => isTrack(e.name)), idx = all.find(e => /(^|\/)activities\.csv$/i.test(e.name));
    if (!list.length) throw new Error('In dieser ZIP-Datei sind keine Fahrten. Erwartet wird der Komplettexport von Strava mit dem Ordner „activities“.');
    const names = idx ? titles(new TextDecoder().decode(await zipRead(file, idx))) : new Map(), out = [], ky = 111200, kx = ky * Math.cos(mid.lat * Math.PI / 180); let done = 0, bad = 0;
    const next = list[Symbol.iterator]();
    await Promise.all([...Array(8)].map(async () => { for (let q = next.next(); !q.done; q = next.next()) {
      try {
        const e = q.value, key = e.name.slice(Math.max(0, e.name.lastIndexOf('activities/'))), info = names.get(key);
        for (const t of await parse(e.name, await zipRead(file, e))) if (t.pts.some(p => Math.hypot((p.lon - mid.lon) * kx, (p.lat - mid.lat) * ky) < radius)) out.push({ name: info && info.title ? info.title : t.name, sport: info ? info.sport : '', pts: t.pts });
      } catch { bad++; }
      if (++done % 10 === 0 || done === list.length) onProgress && onProgress(done, list.length, out.length);
    } }));
    return { rides: out, total: list.length, bad };
  }

  // Platzsparend ablegen: Koordinaten als ganze Zahlen (1e-7 Grad, etwa 1 cm)
  const pack = r => { const n = r.pts.length, t0 = r.pts[0].t; return { name: r.name.slice(0, 80), sport: r.sport || '', t0, lat: Int32Array.from(r.pts, p => p.lat * 1e7), lon: Int32Array.from(r.pts, p => p.lon * 1e7), ele: Float32Array.from(r.pts, p => p.ele), dt: Float32Array.from(r.pts, p => p.t - t0), n }; };
  // Teilstücke einer Fahrt innerhalb eines Rechtecks { w, s, e, n } in Grad
  function clip(r, b, min = 100) {
    const out = []; let cur = null, len = 0; const kx = 111200 * Math.cos(b.s * Math.PI / 180);
    const close = () => { if (cur && cur.length > 4 && len >= min) out.push({ name: r.name, pts: cur, len }); cur = null; len = 0; };
    for (let i = 0; i < r.n; i++) { const lat = r.lat[i] / 1e7, lon = r.lon[i] / 1e7; if (lat < b.s || lat > b.n || lon < b.w || lon > b.e) { close(); continue; } const p = { lat, lon, ele: r.ele[i], t: r.t0 + r.dt[i] }; if (cur) { const l = cur[cur.length - 1]; len += Math.hypot((lon - l.lon) * kx, (lat - l.lat) * 111200); } else cur = []; cur.push(p); }
    close(); return out;
  }
  // Nächster Punkt aller Fahrten zu p = { lat, lon }, höchstens tol Meter entfernt
  function nearest(rides, p, tol) {
    const kx = 111200 * Math.cos(p.lat * Math.PI / 180), la = p.lat * 1e7, lo = p.lon * 1e7, w = tol / kx * 1e7, h = tol / 111200 * 1e7; let best = null, m = tol;
    for (const r of rides) for (let i = 0; i < r.n; i++) if (Math.abs(r.lat[i] - la) < h && Math.abs(r.lon[i] - lo) < w) { const d = Math.hypot((r.lon[i] - lo) * kx, (r.lat[i] - la) * 111200) / 1e7; if (d < m) { m = d; best = { lat: r.lat[i] / 1e7, lon: r.lon[i] / 1e7 }; } }
    return best;
  }
  // Kürzestes Stück einer Fahrt von a nach b. Wer den Trail mehrmals fährt, liefert den kürzesten Durchgang.
  function between(r, a, b, tol = 25, max = 5000) {
    const kx = 111200 * Math.cos(a.lat * Math.PI / 180), dist = (i, p) => Math.hypot((r.lon[i] / 1e7 - p.lon) * kx, (r.lat[i] / 1e7 - p.lat) * 111200); let best = null, s = -1, sd = tol, len = 0, e = -1, ed = tol, el = 0;
    const done = () => { if (e >= 0 && el >= 30 && el <= max && (!best || el < best.len)) best = { i: s, j: e, len: el }; e = -1; ed = tol; };
    for (let i = 0; i < r.n; i++) {
      if (s >= 0 && i > s) len += Math.hypot((r.lon[i] - r.lon[i - 1]) * kx, (r.lat[i] - r.lat[i - 1]) * 111200) / 1e7;
      const da = dist(i, a); if (da < tol) { if (len > 2 * tol + 30 || s < 0) { done(); s = i; sd = da; len = 0; } else if (da < sd) { s = i; sd = da; len = 0; } } // Start neu setzen, wenn die Fahrt wieder vorbeikommt
      if (s >= 0 && i > s) { const db = dist(i, b); if (db < ed) { ed = db; e = i; el = len; } else if (e >= 0 && db > 3 * tol) { done(); s = -1; sd = tol; len = 0; } }
    }
    done(); return best;
  }
  const part = (r, i, j) => { const pts = []; for (let k = i; k <= j; k++) pts.push({ lat: r.lat[k] / 1e7, lon: r.lon[k] / 1e7, ele: r.ele[k], t: r.t0 + r.dt[k] }); return { name: r.name, pts }; };
  root.Rides = { zipEntries, zipRead, parseFit, parseTcx, parse, isTrack, titles, fromZip, pack, clip, nearest, between, part };
  if (typeof module !== 'undefined') module.exports = root.Rides;
})(typeof window !== 'undefined' ? window : globalThis);
