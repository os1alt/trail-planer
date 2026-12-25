// Freie Online-Karten: Höhen (Mapterhorn, Ersatz: AWS Terrain Tiles) und Kartenbilder (OpenStreetMap, basemap.de).
(function (root) {
  'use strict';
  const G = typeof module !== 'undefined' ? require('./gpx.js') : root.Gpx;
  const HEIGHTS = [
    { name: 'Mapterhorn', size: 512, max: 16, min: 10, url: (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`, link: 'https://mapterhorn.com/attribution', credit: '© Mapterhorn' },
    { name: 'AWS Terrain Tiles', size: 256, max: 13, min: 10, url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, link: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md', credit: 'Höhen: Tilezen/AWS' },
  ];
  const NRW = { zone: 32, box: [280000, 5577000, 532000, 5821000], link: 'https://www.bezreg-koeln.nrw.de/geobasis-nrw', credit: '© Geobasis NRW' };
  const wayback = id => ({ sat: true, archive: true, max: 20, tiles: 100, url: (z, x, y) => `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/${id}/${z}/${y}/${x}`, link: 'https://livingatlas.arcgis.com/wayback/', credit: 'Bild: Esri Wayback, Geobasis NRW' });
  const BASE = {
    // Feste Stände aus dem Esri-Archiv (Wayback): im Oberbergischen über die ganze Region einheitlich, anders als der aktuelle Stand
    luft21: { ...wayback(52930), name: 'Luftbild Juni 2021 (sehr scharf)', gamma: 0.95, note: 'Aufnahme um Juni 2021' },
    winter: { ...wayback(10312), name: 'Winterbild ohne Laub (Archivstand 2022)', gamma: 0.85, note: 'Archivstand Februar 2022' },
    esri: { name: 'Satellit aktuell', sat: true, gamma: 0.72, max: 19, tiles: 100, url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, link: 'https://goto.arcgisonline.com/maps/World_Imagery', credit: 'Bild: Esri, Maxar, Earthstar Geographics' },
    laser: { name: 'Waldboden aus Laserdaten', local: true },
    nrwdop: { ...NRW, sat: true, gamma: 0.95, name: 'Luftbild NRW', wms: 'https://www.wms.nrw.de/geobasis/wms_nw_dop', layer: 'nw_dop_rgb', format: 'image/jpeg' },
    nrwdtk: { ...NRW, name: 'Topografische Karte NRW', wms: 'https://www.wms.nrw.de/geobasis/wms_nw_dtk10', layer: 'nw_dtk10_col', format: 'image/png' },
    osm: { name: 'OpenStreetMap', max: 19, url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, link: 'https://www.openstreetmap.org/copyright', credit: '© OpenStreetMap-Mitwirkende' },
    bkg: { name: 'basemap.de (nur Deutschland)', max: 17, embed: true, url: (z, x, y) => `https://sgx.geodatenzentrum.de/wmts_basemapde/tile/1.0.0/de_basemapde_web_raster_farbe/default/GLOBAL_WEBMERCATOR/${z}/${y}/${x}.png`, link: 'https://basemap.de', credit: '© basemap.de / BKG' },
  };

  // Handys bekommen kleinere Raster und Bilder, damit der Speicher reicht
  const phone = typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/.test(navigator.userAgent || '');
  // Schärfestufen: f = Größe des scharfen Bereichs, tiles = Obergrenze an Bildkacheln je Bild (eine Kachel hat rund 16 kB)
  const LEVELS = { klein: { f: 0.6, tiles: 250 }, normal: { f: 1, tiles: 600 }, gross: { f: 1.6, tiles: 1300 } };
  let level = 'normal'; const setLevel = v => { if (LEVELS[v]) level = v; }, scale = () => LEVELS[level];
  const budget = C => Math.round(LEVELS[level].tiles * (phone ? 0.4 : 1) * (C > 2048 || phone ? 1 : 0.35));
  const px = t => !phone && Math.max(t.nx, t.ny) * t.cell > 1000 ? 4096 : 2048;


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

  // Liegt das Gelände ganz im Gebiet der Karte? Quellen ohne Gebiet gelten überall.
  const covers = (key, t) => { const s = BASE[key], e = t.x0 % 1e6; return !!s && (!s.box || (t.zone === s.zone && e >= s.box[0] && t.y0 >= s.box[1] && e + (t.nx - 1) * t.cell <= s.box[2] && t.y0 + (t.ny - 1) * t.cell <= s.box[3])); };
  // WMS liefert den Ausschnitt direkt in UTM, passend zum Raster
  const wmsUrl = (s, t, size) => { const e = t.x0 % 1e6; return `${s.wms}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${s.layer}&STYLES=&CRS=EPSG:${25800 + s.zone}&BBOX=${e},${t.y0},${e + (t.nx - 1) * t.cell},${t.y0 + (t.ny - 1) * t.cell}&WIDTH=${size}&HEIGHT=${size}&FORMAT=${s.format}`; };
  async function wms(t, src, C) {
    const c = Object.assign(document.createElement('canvas'), { width: C, height: C }), g = c.getContext('2d'), url = wmsUrl(src, t, C);
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) }); if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) throw new Error('kein Bild');
    g.drawImage(await createImageBitmap(await r.blob()), 0, 0, C, C); return { canvas: c, failed: 0 };
  }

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
    const cell = Math.max(1, Math.ceil(Math.sqrt((x1 - x0) * (y1 - y0) / (phone ? 2.4e6 : 9e6)) * 2) / 2);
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
    let lx = -1, ly = -1, tz = 0, N = 0, ox = -1, oy = -1, oz = -1, own = null; // zuletzt benutzte Kachel, spart Millionen Suchen
    for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++) {
      const m = w.f(i * t.cell, j * t.cell), ax = Math.floor(m.x * n), ay = Math.floor(m.y * n);
      if (ax !== lx || ay !== ly) { lx = ax; ly = ay; tz = use.get(`${ax}/${ay}`); N = 2 ** tz * S; }
      const gx = m.x * N - 0.5, gy = m.y * N - 0.5, qx = Math.floor(m.x * N / S), qy = Math.floor(m.y * N / S), px = Math.floor(gx), py = Math.floor(gy), u = gx - px, v = gy - py;
      if (qx !== ox || qy !== oy || tz !== oz) { ox = qx; oy = qy; oz = tz; own = done.get(`${tz}/${ox}/${oy}`); }
      const bx = px - ox * S, by = py - oy * S;
      if (bx >= 0 && by >= 0 && bx < S - 1 && by < S - 1) { const k = by * S + bx; z[j * t.nx + i] = (own[k] * (1 - u) + own[k + 1] * u) * (1 - v) + (own[k + S] * (1 - u) + own[k + S + 1] * u) * v; continue; }
      const at = (a, b) => { const d = done.get(`${tz}/${Math.floor(a / S)}/${Math.floor(b / S)}`); if (d) return d[(b % S) * S + a % S]; return own[Math.min(S - 1, Math.max(0, b - oy * S)) * S + Math.min(S - 1, Math.max(0, a - ox * S))]; };
      z[j * t.nx + i] = (at(px, py) * (1 - u) + at(px + 1, py) * u) * (1 - v) + (at(px, py + 1) * (1 - u) + at(px + 1, py + 1) * u) * v;
    }
    const lat = G.fromUtm(t.x0 % 1e6, t.y0, t.zone).lat;
    return { ...t, z, online: { name: src.name, credit: src.credit, link: src.link, res: 40075016 * Math.cos(lat * Math.PI / 180) / 2 ** zMin / S } };
  }
  async function terrain(fr) {
    let err;
    for (const s of HEIGHTS) try {
      // Für große Ausschnitte reichen gröbere Kacheln: Auflösung passend zur Rasterweite
      const fit = Math.ceil(Math.log2(40075016 * Math.cos(G.fromUtm(fr.x0 % 1e6, fr.y0, fr.zone).lat * Math.PI / 180) / s.size / fr.cell));
      return await fillHeights(fr, { ...s, max: Math.min(s.max, Math.max(fit, 8)), min: Math.min(s.min, 8) }, heightTile);
    } catch (e) { err = e; }
    throw new Error(/keine Höhendaten/.test(err.message) ? err.message : 'Die Höhendaten sind nicht erreichbar. Prüfe die Internetverbindung.');
  }

  // Kartenbild passend zum Raster, Kantenlänge Zweierpotenz (für die 3D-Textur)
  // So viele Kacheln würde basemap() laden
  function count(t, key, C = px(t), zMax = 99) { const src = BASE[key], b = warp(t).box, most = src.tiles ? budget(C) : 30; if (src.wms || src.local) return 0; let z = Math.min(src.max, zMax); while (tilesIn(b, z).length > most) z--; return tilesIn(b, z).length; }
  async function basemap(t, key, C = px(t), zMax = 99, progress = null) {
    const src = BASE[key]; if (src.wms) return wms(t, src, C);
    const w = warp(t); let z = Math.min(src.max, zMax);
    const most = src.tiles ? budget(C) : 30;
    while (tilesIn(w.box, z).length > most) z--;
    const n = 2 ** z * 256, c = Object.assign(document.createElement('canvas'), { width: C, height: C }), g = c.getContext('2d');
    // Affine Abbildung Kachelpixel -> Bild aus drei Ecken (Nordwest, Nordost, Südwest)
    const o = w.f(0, w.H), a = w.f(w.W, w.H), b = w.f(0, 0), ax = (a.x - o.x) * n, ay = (a.y - o.y) * n, bx = (b.x - o.x) * n, by = (b.y - o.y) * n, det = (ax * by - bx * ay) / C;
    g.fillStyle = '#ddd'; g.fillRect(0, 0, C, C); g.setTransform(by / det, -ay / det, -bx / det, ax / det, 0, 0);
    let got = 0, failed = 0;
    // Das Archiv leitet jede Kachel auf einen anderen Stand um. Ziel an der ersten Kachel ablesen, den Rest direkt holen.
    let direct = null;
    if (src.archive) try { const q = tilesIn(w.box, z), p = q[q.length >> 1], x = await fetch(src.url(...p)), end = `/${p[0]}/${p[2]}/${p[1]}`; if (x.ok && x.redirected && x.url.endsWith(end)) direct = x.url.slice(0, -end.length); } catch { /* dann eben mit Umweg */ }
    const load = async q => { if (direct) try { const b = await image(`${direct}/${q[0]}/${q[2]}/${q[1]}`); if (b) return b; } catch { /* Umweg versuchen */ } return image(src.url(...q)); };
    const todo = tilesIn(w.box, z), mx = (w.box[0] + w.box[2]) / 2 * 2 ** z - 0.5, my = (w.box[1] + w.box[3]) / 2 * 2 ** z - 0.5, far = q => (q[1] - mx) ** 2 + (q[2] - my) ** 2, all = todo.length;
    todo.sort((a, b) => far(b) - far(a)); // Mitte zuerst
    // Wenige Abrufe zugleich, zwei Wiederholungen: Einzelne Ausfälle sollen nicht die ganze Karte kosten
    await Promise.all([...Array(src.tiles ? 24 : 4)].map(async () => {
      for (let q; (q = todo.pop()); progress && progress(1 - todo.length / all)) for (let a = 0; ; a++) try {
        const b2 = await load(q); if (b2) { got++; g.drawImage(b2, q[1] * 256 - o.x * n, q[2] * 256 - o.y * n, 256.5, 256.5); } break;
      } catch { if (failed > 20 && !got) throw new Error('Kartenserver nicht erreichbar.'); if (a === 2 || (failed > 8 && !got)) { failed++; break; } await new Promise(r => setTimeout(r, 400 * (a + 1))); }
    }));
    if (!got) throw new Error(failed ? 'Kartenserver nicht erreichbar.' : 'Für diese Gegend gibt es hier keine Karte.');
    return { canvas: c, failed };
  }

  // Aufnahmedaten des aktuellen Satellitenbilds an fünf Stellen, z. B. ['03/2024', '03/2025']
  async function dates(t) {
    const W = (t.nx - 1) * t.cell, H = (t.ny - 1) * t.cell, out = new Set();
    await Promise.all([[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].map(async ([a, b]) => {
      const p = G.fromUtm(t.x0 % 1e6 + W * a, t.y0 + H * b, t.zone), d = 0.0005;
      const r = await (await fetch(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/identify?geometry=${p.lon},${p.lat}&geometryType=esriGeometryPoint&sr=4326&layers=all&tolerance=0&mapExtent=${p.lon - d},${p.lat - d},${p.lon + d},${p.lat + d}&imageDisplay=800,800,96&returnGeometry=false&f=json`, { signal: AbortSignal.timeout(12000) })).json();
      const v = r.results && r.results[0] && String(r.results[0].attributes['DATE (YYYYMMDD)'] || ''); if (/^\d{8}$/.test(v)) out.add(v.slice(0, 6));
    }));
    return [...out].sort().map(v => v.slice(4) + '/' + v.slice(0, 4));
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
  root.Maps = { HEIGHTS, BASE, merc, warp, tilesIn, covers, wmsUrl, px, frame, fillHeights, terrain, basemap, find, phone, dates, count, setLevel, scale };
  if (typeof module !== 'undefined') module.exports = root.Maps;
})(typeof window !== 'undefined' ? window : globalThis);
