// Freie Online-Karten: Höhen (Mapterhorn, Ersatz: AWS Terrain Tiles) und Kartenbilder (OpenStreetMap, basemap.de).
(function (root) {
  'use strict';
  const G = typeof module !== 'undefined' ? require('./gpx.js') : root.Gpx;
  const HEIGHTS = [
    { name: 'Mapterhorn', size: 512, max: 16, min: 10, url: (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`, link: 'https://mapterhorn.com/attribution', credit: '© Mapterhorn' },
    { name: 'AWS Terrain Tiles', size: 256, max: 13, min: 10, url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, link: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md', credit: 'Höhen: Tilezen/AWS' },
  ];
  const BASE = {
    osm: { name: 'OpenStreetMap', max: 19, url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, link: 'https://www.openstreetmap.org/copyright', credit: '© OpenStreetMap-Mitwirkende' },
    bkg: { name: 'basemap.de (nur Deutschland)', max: 17, embed: true, url: (z, x, y) => `https://sgx.geodatenzentrum.de/wmts_basemapde/tile/1.0.0/de_basemapde_web_raster_farbe/default/GLOBAL_WEBMERCATOR/${z}/${y}/${x}.png`, link: 'https://basemap.de', credit: '© basemap.de / BKG' },
  };

  // Web-Mercator, normiert auf 0..1
  const merc = p => { const s = Math.sin(p.lat * Math.PI / 180); return { x: p.lon / 360 + 0.5, y: 0.5 - Math.atanh(s) / (2 * Math.PI) }; };
  // Lokale Meter -> Mercator. Zwischen den vier Ecken bilinear, bei wenigen km Kantenlänge genauer als 10 cm.
  function warp(t) {
    const W = (t.nx - 1) * t.cell, H = (t.ny - 1) * t.cell, e0 = t.x0 % 1e6;
    const c = (x, y) => merc(G.fromUtm(e0 + x, t.y0 + y, t.zone)), a = c(0, 0), b = c(W, 0), d = c(0, H), e = c(W, H);
    const f = (x, y) => { const u = x / W, v = y / H, m = k => (a[k] * (1 - u) + b[k] * u) * (1 - v) + (d[k] * (1 - u) + e[k] * u) * v; return { x: m('x'), y: m('y') }; };
    const xs = [a, b, d, e].map(q => q.x), ys = [a, b, d, e].map(q => q.y);
    return { f, W, H, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  }
  const tilesIn = (box, z) => { const n = 2 ** z, o = []; for (let y = Math.floor(box[1] * n); y <= Math.floor(box[3] * n); y++) for (let x = Math.floor(box[0] * n); x <= Math.floor(box[2] * n); x++) o.push([z, x, y]); return o; };

  async function image(url) { // null = Kachel gibt es nicht
    const r = await fetch(url);
    if (r.status === 404 || r.status === 204) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  }
  async function heightTile(url) {
    const b = await image(url); if (!b) return null;
    const c = Object.assign(document.createElement('canvas'), { width: b.width, height: b.height }), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(b, 0, 0); const d = g.getImageData(0, 0, b.width, b.height).data, z = new Float32Array(b.width * b.height);
    for (let i = 0; i < z.length; i++) z[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    return z;
  }

  // Leeres Raster in UTM: Mittelpunkt/Größe -> { nx, ny, cell, x0, y0, zone }
  function frame(x0, y0, x1, y1, zone) {
    const cell = Math.max(1, Math.ceil(Math.sqrt((x1 - x0) * (y1 - y0) / 2.3e6) * 2) / 2);
    x0 = Math.floor(x0); y0 = Math.floor(y0);
    return { nx: Math.ceil((x1 - x0) / cell) + 1, ny: Math.ceil((y1 - y0) / cell) + 1, cell, x0, y0, zone };
  }

  // Füllt das Raster aus einer Höhenquelle. load(url) liefert Float32Array oder null (fehlende Kachel).
  async function fillHeights(t, src, load) {
    const w = warp(t), S = src.size, cache = new Map(), done = new Map();
    const get = (z, x, y) => { const k = `${z}/${x}/${y}`; if (!cache.has(k)) cache.set(k, load(src.url(z, x, y)).then(d => { done.set(k, d); return d; })); return cache.get(k); };
    const use = new Map(); let zMin = 99;
    await Promise.all(tilesIn(w.box, src.max).map(async ([z, x, y]) => { // feinste vorhandene Kachel, sonst die nächstgröbere
      const id = `${x}/${y}`;
      while (z >= src.min) { if (await get(z, x, y)) { use.set(id, z); zMin = Math.min(zMin, z); return; } z--; x >>= 1; y >>= 1; }
      throw new Error('Für diese Gegend gibt es keine Höhendaten.');
    }));
    const z = new Float32Array(t.nx * t.ny), n = 2 ** src.max;
    for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++) {
      const m = w.f(i * t.cell, j * t.cell), tz = use.get(`${Math.floor(m.x * n)}/${Math.floor(m.y * n)}`), N = 2 ** tz * S, gx = m.x * N - 0.5, gy = m.y * N - 0.5;
      const ox = Math.floor(m.x * N / S), oy = Math.floor(m.y * N / S), own = done.get(`${tz}/${ox}/${oy}`), px = Math.floor(gx), py = Math.floor(gy), u = gx - px, v = gy - py;
      const at = (a, b) => { const d = done.get(`${tz}/${Math.floor(a / S)}/${Math.floor(b / S)}`); if (d) return d[(b % S) * S + a % S]; return own[Math.min(S - 1, Math.max(0, b - oy * S)) * S + Math.min(S - 1, Math.max(0, a - ox * S))]; };
      z[j * t.nx + i] = (at(px, py) * (1 - u) + at(px + 1, py) * u) * (1 - v) + (at(px, py + 1) * (1 - u) + at(px + 1, py + 1) * u) * v;
    }
    const lat = G.fromUtm(t.x0 % 1e6, t.y0, t.zone).lat;
    return { ...t, z, online: { name: src.name, credit: src.credit, link: src.link, res: 40075016 * Math.cos(lat * Math.PI / 180) / 2 ** zMin / S } };
  }
  async function terrain(fr) {
    let err;
    for (const s of HEIGHTS) try { return await fillHeights(fr, s, heightTile); } catch (e) { err = e; }
    throw new Error(/keine Höhendaten/.test(err.message) ? err.message : 'Die Höhendaten sind nicht erreichbar. Prüfe die Internetverbindung.');
  }

  // Kartenbild passend zum Raster, Kantenlänge Zweierpotenz (für die 3D-Textur)
  async function basemap(t, key) {
    const src = BASE[key], w = warp(t); let z = src.max;
    while (tilesIn(w.box, z).length > 30) z--;
    const n = 2 ** z * 256, C = 2048, c = Object.assign(document.createElement('canvas'), { width: C, height: C }), g = c.getContext('2d');
    // Affine Abbildung Kachelpixel -> Bild aus drei Ecken (Nordwest, Nordost, Südwest)
    const o = w.f(0, w.H), a = w.f(w.W, w.H), b = w.f(0, 0), ax = (a.x - o.x) * n, ay = (a.y - o.y) * n, bx = (b.x - o.x) * n, by = (b.y - o.y) * n, det = (ax * by - bx * ay) / C;
    g.fillStyle = '#ddd'; g.fillRect(0, 0, C, C); g.setTransform(by / det, -ay / det, -bx / det, ax / det, 0, 0);
    let got = 0, failed = 0;
    const todo = tilesIn(w.box, z);
    // Höchstens vier Abrufe zugleich, zwei Wiederholungen: Einzelne Ausfälle sollen nicht die ganze Karte kosten
    await Promise.all([0, 1, 2, 3].map(async () => {
      for (let q; (q = todo.pop());) for (let a = 0; ; a++) try {
        const b2 = await image(src.url(...q)); if (b2) { got++; g.drawImage(b2, q[1] * 256 - o.x * n, q[2] * 256 - o.y * n, 256.5, 256.5); } break;
      } catch { if (a === 2) { failed++; break; } await new Promise(r => setTimeout(r, 400 * (a + 1))); }
    }));
    if (!got) throw new Error(failed ? 'Kartenserver nicht erreichbar.' : 'Für diese Gegend gibt es hier keine Karte.');
    return { canvas: c, failed };
  }

  // „50.123, 9.456“ oder Ortsname (Suche bei OpenStreetMap/Nominatim)
  async function find(text) {
    const m = text.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/) || text.trim().match(/^(-?\d{1,2},\d+)\s*[;\s]\s*(-?\d{1,3},\d+)$/);
    if (m) { const p = { lat: +m[1].replace(',', '.'), lon: +m[2].replace(',', '.') }; if (Math.abs(p.lat) < 80 && Math.abs(p.lon) <= 180) return [{ ...p, name: text.trim() }]; }
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=de&q=' + encodeURIComponent(text);
    let r; try { r = await fetch(url).catch(() => new Promise(ok => setTimeout(ok, 1200)).then(() => fetch(url))); if (!r.ok) throw 0; r = await r.json(); } catch { throw new Error('Die Ortssuche ist nicht erreichbar. Gib stattdessen Koordinaten ein, zum Beispiel 50.123, 9.456.'); }
    if (!r.length) throw new Error('Ort nicht gefunden.');
    return r.map(q => ({ lat: +q.lat, lon: +q.lon, name: String(q.display_name) }));
  }
  root.Maps = { HEIGHTS, BASE, merc, warp, tilesIn, frame, fillHeights, terrain, basemap, find };
  if (typeof module !== 'undefined') module.exports = root.Maps;
})(typeof window !== 'undefined' ? window : globalThis);
