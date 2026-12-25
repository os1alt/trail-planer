// Oberfläche des Trail-Planers. Rechnen passiert in core.js und gpx.js.
{
  'use strict';
  const T = Trail, $ = id => document.getElementById(id), DS = T.DS;
  const num = (v, n = 1) => Number.isFinite(v) ? v.toLocaleString('de-DE', { minimumFractionDigits: n, maximumFractionDigits: n }) : '–';
  const kmh = v => num(v * 3.6, 0) + ' km/h';
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const touch = matchMedia('(pointer: coarse)').matches;
  const css = n => { const e = $('hint'), o = e.style.outlineColor; e.style.outlineColor = `var(${n})`; const c = getComputedStyle(e).outlineColor; e.style.outlineColor = o; return c; };
  const VERDICT = { ok: 'passt', short: 'zu kurz', long: 'zu weit', hard: 'harte Landung' };

  let P, D = null, S = null, slow = null, fast = null, SEC = null, windows = new Map(), measured = [];
  let stash = null; // Projekt, während die Übersicht offen ist
  let TILT = [], waterOn = false, pov = false;
  let sel = -1, mode = 'move', view = 'map', cursor = null, rideT = null, glv = null, glDirty = true, glFresh = true;
  const past = [], future = [];

  // ---------- Projekt ----------
  function demo() {
    const p = { name: 'Beispiel-Trail', terrain: { ...T.demoTerrain(), demo: true }, smoothing: 8, width: 1.8, maxEfh: 1, maxBank: 35, ease: 4, rain: 100, rider: { power: 0, mass: 85, cda: 0.55, crr: 0.035, v0: 4, vmax: 10 }, measured: [], features: [],
      points: [[62, 212], [60, 190], [64, 165], [72, 142], [88, 126], [94, 112], [80, 100], [58, 92], [46, 78], [54, 62], [62, 40], [64, 12]].map(([x, y]) => ({ x, y })) };
    p.features = [{ type: 'roller', s: 22, ...T.DEFAULTS.roller }, { type: 'table', s: 48, ...T.DEFAULTS.table }, { type: 'drop', s: 134, ...T.DEFAULTS.drop }, { type: 'double', s: 192, ...T.DEFAULTS.double }];
    p.features.forEach(f => { if (T.isJump(f)) f.soft = 0.3; });
    p.features.forEach((f, i) => { if (T.isJump(f)) f.gap = T.fitGap(p, i) ?? f.gap; });
    return p;
  }
  const snap = () => ({ terrain: P.terrain, json: JSON.stringify({ ...P, terrain: null }) });
  const restore = s => { P = { ...JSON.parse(s.json), terrain: s.terrain }; };
  function remember() { past.push(snap()); if (past.length > 100) past.shift(); future.length = 0; }
  function step(from, to) {
    if (stash) return closeOverview(); if (!from.length) return;
    to.push(snap()); const t = P.terrain, sg = P.seg; restore(from.pop()); if (P.terrain === t && !P.seg && P.points.length && sg) P.seg = sg; // Rückgängig soll keinen zweiten Eintrag erzeugen
    sel = -1; if (P.terrain !== t) terrainChanged(); update();
  }

  // Speicher im Browser: Gelände getrennt, weil es groß ist und sich selten ändert
  const db = new Promise(res => { try { const r = indexedDB.open('trail-planer', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch { res(null); } });
  let segTimer = 0, savedTerrain = null, saveTimer = 0, saveFailed = false;
  function save() {
    if (stash) return; clearTimeout(segTimer); segTimer = setTimeout(() => { ownTrail(); keepPlan(); segList(); }, 800); // Übersicht nicht über das Projekt speichern
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const d = await db, fail = () => { if (!saveFailed) { saveFailed = true; note('Automatisches Speichern klappt in diesem Browser nicht. Sichere bitte die Projektdatei.'); } };
      if (!d) return fail();
      try {
        if (stash) return;
        const tx = d.transaction('kv', 'readwrite'), st = tx.objectStore('kv'), t = P.terrain;
        if (savedTerrain !== t) st.put(t, 'terrain');
        st.put({ ...P, terrain: null }, 'project');
        tx.oncomplete = () => { savedTerrain = t; }; tx.onerror = tx.onabort = fail;
      } catch { fail(); }
    }, 400);
  }
  async function load() {
    const d = await db; if (!d) return null;
    try {
      const st = d.transaction('kv').objectStore('kv'), get = k => new Promise((ok, no) => { const r = st.get(k); r.onsuccess = () => ok(r.result); r.onerror = no; });
      const [terrain, p] = await Promise.all([get('terrain'), get('project')]);
      if (terrain && p) { savedTerrain = terrain; if (terrain.map && !Maps.BASE[terrain.map.key]) terrain.map = firstMap(terrain); if (terrain.map && !terrain.map.chosen && !terrain.map.url) terrain.map = firstMap(terrain); /* früher waren andere Bilder voreingestellt */ return { ...p, terrain }; }
    } catch { /* Beispiel laden */ }
    return null;
  }

  let noteTimer = 0;
  function note(text) { $('note').textContent = text; $('note').hidden = false; clearTimeout(noteTimer); noteTimer = setTimeout(() => { $('note').hidden = true; }, 8000); }

  // ---------- Berechnen ----------
  function compute(full) {
    D = T.design(P); SEC = full ? null : SEC;
    if (!D) { S = slow = fast = SEC = null; windows = new Map(); measured = []; return; }
    const r = P.rider;
    S = T.simulate(D, r, P.maxEfh);
    if (!full) return;
    slow = T.simulate(D, { ...r, v0: r.v0 * 0.9, crr: r.crr * 1.3 }, P.maxEfh);
    fast = T.simulate(D, { ...r, v0: r.v0 * 1.1, crr: r.crr * 0.7 }, P.maxEfh);
    TILT = T.banking(D, S, P.maxBank ?? 35); SEC = T.sections(P, D, D.length > 3000 ? 1 : D.length > 1500 ? 0.6 : 0.3, 1.25, TILT, S);
    windows = new Map(D.feats.filter(f => f.fits && T.isJump(f.f)).map(f => [f.idx, T.speedWindow(D, f, r, P.maxEfh)]));
    measured = (P.measured || []).map(q => ({ ...nearest(q.x, q.y), v: q.v })).filter(q => q.dist < 6 && Number.isFinite(q.v)).sort((a, b) => a.i - b.i);
  }
  function nearest(x, y) { let i = 0, m = Infinity; for (let k = 0; k < D.n; k += 2) { const d = (D.x[k] - x) ** 2 + (D.y[k] - y) ** 2; if (d < m) { m = d; i = k; } } return { i, dist: Math.sqrt(m) }; }
  function update(full = true) {
    compute(full); glDirty = true;
    if (full) { panel(); save(); }
    paint();
  }
  // Bauwerke sollen am selben Ort bleiben, wenn sich die Linie davor ändert
  function editLine(fn, full) {
    const at = D ? P.features.map(f => { const i = Math.min(D.n - 1, Math.round(f.s / DS)); return [D.x[i], D.y[i]]; }) : null;
    fn(); D = T.design({ ...P, features: [] });
    if (D && at) P.features.forEach((f, k) => { f.s = Math.round(nearest(...at[k]).i * DS * 10) / 10; });
    update(full);
  }

  // ---------- Zeichnen ----------
  function fitCanvas(c) { const r = Math.min(2, devicePixelRatio || 1), w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, c.clientWidth, c.clientHeight); return g; }
  function speedRgb(v) { // blau (langsam) – gelb – rot (schnell)
    if (v == null) return [0.83, 0, 0.42];
    const u = T.clamp((v * 3.6 - 10) / 35, 0, 1), a = [[0.05, 0.3, 0.65], [0.98, 0.8, 0.1], [0.8, 0.1, 0.05]], k = u < 0.5 ? 0 : 1, f = u * 2 - k;
    return a[k].map((c, i) => c + (a[k + 1][i] - c) * f);
  }
  const rgb = c => `rgb(${c.map(v => Math.round(v * 255))})`;
  const cam = { x: 0, y: 0, k: 3 };
  let relief = null, contour = null, contourStep = 1;

  function terrainChanged() {
    const t = P.terrain, q = Math.max(1, Math.ceil(Math.max(t.nx, t.ny) / 900)), w = Math.floor((t.nx - 1) / q) + 1, h = Math.floor((t.ny - 1) / q) + 1;
    const at = (i, j) => t.z[Math.min(t.ny - 1, Math.max(0, j * q)) * t.nx + Math.min(t.nx - 1, Math.max(0, i * q))];
    let lo = Infinity, hi = -Infinity; for (const v of t.z) { if (v < lo) lo = v; if (v > hi) hi = v; }
    relief = el('canvas', { width: w, height: h }); relief.q = q;
    const g = relief.getContext('2d'), im = g.createImageData(w, h), c = t.cell * q * 2;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const dx = (at(i + 1, j) - at(i - 1, j)) / c, dy = (at(i, j + 1) - at(i, j - 1)) / c, n = Math.hypot(dx, dy, 1);
      const L = T.clamp((dx * 0.6 - dy * 0.6 + 0.65) / n / 0.75, 0.25, 1.25), u = (at(i, j) - lo) / (hi - lo || 1), k = ((h - 1 - j) * w + i) * 4;
      im.data[k] = (176 + 50 * u) * L; im.data[k + 1] = (190 + 28 * u) * L; im.data[k + 2] = (146 + 45 * u) * L; im.data[k + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    // Höhenlinien
    contourStep = [0.5, 1, 2, 5, 10, 20, 50, 100].find(s => (hi - lo) / s <= 40) || 200;
    contour = new Path2D();
    const m = Math.max(1, Math.ceil(Math.max(t.nx, t.ny) / 350)), cl = t.cell * m, zz = (i, j) => t.z[j * m * t.nx + i * m];
    for (let j = 0; (j + 1) * m < t.ny; j++) for (let i = 0; (i + 1) * m < t.nx; i++) {
      const v = [zz(i, j), zz(i + 1, j), zz(i + 1, j + 1), zz(i, j + 1)], a = Math.min(...v), b = Math.max(...v), co = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      for (let z = Math.ceil(a / contourStep) * contourStep; z <= b; z += contourStep) {
        const p = []; for (let e = 0; e < 4; e++) { const f = (e + 1) % 4; if ((v[e] < z) !== (v[f] < z)) { const u = (z - v[e]) / (v[f] - v[e]); p.push([(co[e][0] + (co[f][0] - co[e][0]) * u) * cl, (co[e][1] + (co[f][1] - co[e][1]) * u) * cl]); } }
        for (let e = 0; e + 1 < p.length; e += 2) { contour.moveTo(...p[e]); contour.lineTo(...p[e + 1]); }
      }
    }
    glFresh = true; rideT = null; loadMap().then(loadScenery); loadWays();
    if (scrollY) scrollTo({ top: 0 }); // am Handy steht die Karte über den Eingaben
    requestAnimationFrame(fitView);
  }
  // ---------- Online-Karten ----------
  let mapReady = false, mapImg = null, shown = null, mapJob = 0; // shown: Quelle des sichtbaren Bildes
  // Das Kartenbild hängt am Gelände (t.map), damit es bei „Rückgängig“ zum Gelände passt
  const squared = (i, t) => { const n = Math.min(Maps.px(t), Math.max(2048, i.naturalWidth)), c = el('canvas', { width: n, height: n }); c.getContext('2d').drawImage(i, 0, 0, n, n); return c; };
  async function loadMap() {
    const t = P.terrain, job = ++mapJob, m = t.map; mapReady = false; mapImg = shown = detail = null; glDirty = true; credit(); $('base').value = m ? m.key : ''; $('base').disabled = !t.zone || !!t.demo;
    for (const o of $('base').options) o.disabled = !!o.value && !Maps.covers(o.value, t);
    texture(); paint(); if (!m) return;
    const show = (c, key) => { mapReady = true; mapImg = c; shown = key; detail = null; texture(); tone(); credit(); paint(); }, wait = () => { $('credit').hidden = false; $('credit').append(document.createTextNode(' Kartenbild lädt …')); };
    const src = Maps.BASE[m.key]; if (src.local) return show(forestFloor(t), m.key); wait();
    // Landesdienste antworten manchmal langsam oder gar nicht: Satellitenbild sofort zeigen, danach ersetzen
    if (src.wms && !m.url) try { const r = await Maps.basemap(t, 'esri'); if (job !== mapJob) return; show(r.canvas, 'esri'); wait(); loadScenery(); } catch { if (job !== mapJob) return; }
    try {
      let c;
      if (m.url) { const i = new Image(); i.src = m.url; await i.decode(); c = squared(i, t); }
      else {
        // Beim Suchen reicht eine schnelle Vorschau. Richtig scharf wird es erst über den Knopf (m.sharp).
        if (src.sat && !src.wms) { const q = await Maps.basemap(t, m.key, 2048, 17); if (job !== mapJob) return; show(q.canvas, m.key); if (t.overview || !m.sharp) return; wait(); }
        const r = await Maps.basemap(t, m.key, undefined, undefined, v => { if (job === mapJob) busyText(v); }); if (job !== mapJob) return; c = r.canvas;
        if (r.failed) note('Einige Kartenkacheln fehlen. Wähle das Kartenbild erneut, um sie nachzuladen.'); else if (src.embed) { m.url = c.toDataURL('image/jpeg', 0.85); savedTerrain = null; save(); }
      }
      if (job === mapJob) show(c, m.key);
    } catch (e) {
      if (job !== mapJob) return; credit();
      if (src.wms) { $('base').value = shown || ''; return note(`${src.name} antwortet gerade nicht.${shown ? ` Du siehst ${Maps.BASE[shown].name}.` : ''}`); }
      note(m.key === 'osm' && location.protocol === 'file:' ? 'OpenStreetMap liefert keine Karten an direkt geöffnete Dateien. Wähle ein anderes Kartenbild oder starte den Planer über einen Server (siehe README).' : `Das Kartenbild konnte nicht geladen werden. ${/keine Karte/.test(e.message) ? e.message : 'Das Gelände ist trotzdem da.'}`);
    }
  }
  // Bildaufbereitung und Hintergrund passend zum gezeigten Kartenbild
  function tone() {
    if (!glv) return; const t = P.terrain, sat = !!(shown && Maps.BASE[shown].sat), gm = sat ? Maps.BASE[shown].gamma : 0;
    glv.setLook(gm, scenery && scenery.key !== 'esri' ? gm : 0.8); glv.setBackdrop(sat && scenery && scenery.of === t ? scenery : null, t);
  }
  // Waldboden: Laserhöhen ohne Bäume. Helligkeit aus Licht von vier Seiten, Farbe aus der Lage zur Umgebung (Rücken hell, Mulden und Gräben blau).
  function forestFloor(t) {
    const { nx, ny, cell, z } = t, r = Math.max(2, Math.round(8 / cell)), sum = new Float64Array((nx + 1) * (ny + 1)), z0 = z[0];
    for (let j = 0; j < ny; j++) { let a = 0; for (let i = 0; i < nx; i++) { a += z[j * nx + i] - z0; sum[(j + 1) * (nx + 1) + i + 1] = sum[j * (nx + 1) + i + 1] + a; } }
    const c = el('canvas', { width: nx, height: ny }), g = c.getContext('2d'), im = g.createImageData(nx, ny), at = (i, j) => z[T.clamp(j, 0, ny - 1) * nx + T.clamp(i, 0, nx - 1)];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * cell), dy = (at(i, j + 1) - at(i, j - 1)) / (2 * cell), n = Math.hypot(dx, dy, 1), li = (x, y) => Math.max(0, (-dx * x - dy * y + 0.7) / n / 1.22);
      const L = 0.5 * li(-0.7, 0.7) + 0.2 * li(0.7, 0.7) + 0.2 * li(-0.7, -0.7) + 0.1 * li(0.7, -0.7);
      const x0 = Math.max(0, i - r), x1 = Math.min(nx, i + r + 1), y0 = Math.max(0, j - r), y1 = Math.min(ny, j + r + 1), m = (sum[y1 * (nx + 1) + x1] - sum[y0 * (nx + 1) + x1] - sum[y1 * (nx + 1) + x0] + sum[y0 * (nx + 1) + x0]) / ((x1 - x0) * (y1 - y0)) + z0;
      const q = T.clamp((z[j * nx + i] - m) / 0.8, -1, 1), b = 60 + 235 * L, k = ((ny - 1 - j) * nx + i) * 4;
      im.data[k] = b * (0.98 + (q > 0 ? 0.1 * q : 0.3 * q)); im.data[k + 1] = b * (0.95 + (q > 0 ? 0.07 * q : 0.17 * q)); im.data[k + 2] = b * (0.88 - (q > 0 ? 0.08 * q : 0.03 * q)); im.data[k + 3] = 255;
    }
    g.putImageData(im, 0, 0); const o = el('canvas', { width: Maps.px(t), height: Maps.px(t) }), h = o.getContext('2d'); h.imageSmoothingQuality = 'high'; h.drawImage(c, 0, 0, o.width, o.height); return o;
  }

  // Nahbild in höchster Schärfe rund um die Stelle, die gerade zu sehen ist
  let detail = null;
  function placeDetail() {
    const t = P.terrain, W = (t.nx - 1) * t.cell, H = (t.ny - 1) * t.cell, d = detail; if (!glv) return; let c = d.canvas;
    if (layered()) { const N = c.width; c = el('canvas', { width: N, height: N }); const g = c.getContext('2d'); g.drawImage(d.canvas, 0, 0); if (wayOn && ways.img) { const n = ways.img.width; g.globalAlpha = 0.5; g.drawImage(ways.img, d.x / W * n, (1 - (d.y + d.size) / H) * n, d.size / W * n, d.size / H * n, 0, 0, N, N); g.globalAlpha = 1; } g.setTransform(N / d.size, 0, 0, -N / d.size, -d.x * N / d.size, (d.y + d.size) * N / d.size); overlay(g, 0); }
    glv.setDetail(c, d.x / W, 1 - (d.y + d.size) / H, d.size / W, d.size / H);
  }
  const focus = () => pov && D ? xyAt(cursor ?? 0) : view === 'gl' && glv ? glv.center() : [cam.x, cam.y];
  const viewSize = () => pov ? 200 : view === 'gl' && glv ? glv.cam.dist : $('view').clientWidth / cam.k / 1.3; // etwa so viele Meter sind zu sehen
  // Welches Nahbild würde die aktuelle Ansicht sichtbar schärfer machen? null = keins
  function detailPlan() {
    const t = P.terrain, key = shown; if (!key || !mapImg || !Maps.BASE[key].sat || t.overview) return null;
    const dist = viewSize(), size = (dist < 260 ? 600 : dist < 520 ? 1100 : dist < 1100 ? 1600 : 2200) * Maps.scale().f / (Maps.phone ? 2 : 1), W = (t.nx - 1) * t.cell, H = (t.ny - 1) * t.cell;
    if (W < size * 1.2 && H < size * 1.2 || dist > 2800 || Math.max(W, H) / Math.max(mapImg.width, Maps.px(t)) < size / (Maps.phone ? 2048 : 4096) * 1.35) return null;
    const c = focus(), x = T.clamp(c[0] - size / 2, 0, Math.max(0, W - size)), y = T.clamp(c[1] - size / 2, 0, Math.max(0, H - size));
    if (detail && detail.of === t && detail.key === key && detail.size <= size && Math.hypot(detail.x + detail.size / 2 - x - size / 2, detail.y + detail.size / 2 - y - size / 2) < detail.size * 0.25) return null;
    return { t, key, x, y, size };
  }
  async function loadDetail() {
    const p = detailPlan(); if (!p) return; const { t, key, x, y, size } = p;
    const r = await Maps.basemap({ nx: 2, ny: 2, cell: size, x0: t.x0 + x, y0: t.y0 + y, zone: t.zone }, key, Maps.phone ? 2048 : 4096, undefined, busyText);
    if (P.terrain !== t || shown !== key) return; detail = { of: t, key, x, y, size, canvas: r.canvas }; if (view === 'gl') placeDetail(); paint();
  }

  // Knopf „Ausschnitt scharf laden“: macht genau das scharf, was gerade zu sehen ist
  let sharpening = false;
  const busyText = v => { if (sharpening) $('sharp').textContent = `Lädt … ${Math.round(v * 100)} %`; };
  const beyond = () => { const t = P.terrain, c = focus(); return c[0] < 0 || c[1] < 0 || c[0] > (t.nx - 1) * t.cell || c[1] > (t.ny - 1) * t.cell; };
  function sharpButton() {
    const b = $('sharp'), t = P.terrain; b.disabled = sharpening; if (sharpening) return;
    const sat = shown && Maps.BASE[shown].sat, off = !nonlocal && t.online && !pov && beyond();
    b.hidden = nonlocal || !(t.overview || off || (mapReady && sat && t.map && ((!t.map.sharp && !t.map.url && !Maps.BASE[t.map.key].wms) || detailPlan())));
    // Ungefähre Datenmenge dazuschreiben
    let n = 0; if (!b.hidden) { const far = Maps.phone || Maps.scale().f < 1 ? 60 : 380; if (t.overview || off) { const h = areaSize(), c = focus(), key = shown && Maps.BASE[shown].sat ? shown : 'esri', q = { nx: 2, ny: 2, cell: 2 * h, x0: t.x0 + c[0] - h, y0: t.y0 + c[1] - h, zone: t.zone }; n = Maps.count(q, key, Maps.px(q)) + Maps.count(q, key, 2048, 17) + far + (Maps.phone ? 150 : 100); } else { if (!t.map.sharp) n += Maps.count(t, t.map.key) + far; const p = detailPlan(); if (p) n += Maps.count({ nx: 2, ny: 2, cell: p.size, x0: t.x0 + p.x, y0: t.y0 + p.y, zone: t.zone }, p.key, Maps.phone ? 2048 : 4096); } }
    b.textContent = `${t.overview || off ? 'Diesen Ausschnitt laden' : 'Ausschnitt scharf laden'}, ca. ${Math.max(1, Math.round(n * 0.02))} MB`;
  }
  try { Maps.setLevel(localStorage.getItem('trail-planer-schaerfe') || 'normal'); } catch { /* egal */ }
  $('level').value = Maps.scale().f < 1 ? 'klein' : Maps.scale().f > 1 ? 'gross' : 'normal';
  $('level').onchange = e => { Maps.setLevel(e.target.value); try { localStorage.setItem('trail-planer-schaerfe', e.target.value); } catch { /* egal */ } if (P.terrain.map && !P.terrain.map.url) { P.terrain.map.sharp = false; detail = null; savedTerrain = null; save(); } texture(); paint(); };
  $('sharp').onclick = async () => {
    if (sharpening) return; const t = P.terrain; sharpening = true; $('sharp').disabled = true; $('sharp').textContent = 'Lädt …';
    try {
      if (t.overview || beyond()) await moveArea();
      if (P.terrain.overview) return;
      const m = P.terrain.map; if (m && !m.sharp && !m.url && Maps.BASE[m.key].sat && !Maps.BASE[m.key].wms) { m.sharp = true; savedTerrain = null; save(); await loadMap(); }
      loadScenery(); await loadDetail();
    } catch (e) { note(e.message || 'Das scharfe Bild konnte nicht geladen werden.'); } finally { sharpening = false; paint(); }
  };
  // Gelände für die sichtbare Stelle holen. Eine vorhandene Strecke bleibt erhalten, wenn beides zusammen höchstens 5 km misst.
  function areaSize() { const f = Maps.scale().f / (Maps.phone ? 1.7 : 1); return Math.min(2000, T.clamp(viewSize() * 0.9 * f, 1100 * f, 1500 * f)); } // halbe Kantenlänge in Metern
  async function moveArea() {
    const t = P.terrain, e0 = t.x0 % 1e6, c = focus(), h = areaSize(); let b = [c[0] - h, c[1] - h, c[0] + h, c[1] + h];
    if (!stash && P.points.length) { const xs = P.points.map(p => p.x), ys = P.points.map(p => p.y); b = [Math.min(b[0], ...xs.map(x => x - 100)), Math.min(b[1], ...ys.map(y => y - 100)), Math.max(b[2], ...xs.map(x => x + 100)), Math.max(b[3], ...ys.map(y => y + 100))]; if (b[2] - b[0] > 5000 || b[3] - b[1] > 5000) throw new Error('Diese Stelle ist zu weit von deiner Strecke entfernt. Leere zuerst die Linie oder sichere das Projekt.'); }
    const n = await Maps.terrain(Maps.frame(e0 + b[0], t.y0 + b[1], e0 + b[2], t.y0 + b[3], t.zone)); if (P.terrain !== t) return;
    const at = [e0 + c[0] - n.x0, t.y0 + c[1] - n.y0], fresh = !P.points.length || !!stash; closeOverview(); n.map = t.map && Maps.covers(t.map.key, n) && !t.map.url ? { key: t.map.key, chosen: t.map.chosen } : firstMap(n);
    adopt(n); setView(view); if (fresh && !P.points.length) setMode('draw'); fitView(); if (P.points.length && view === 'gl') requestAnimationFrame(() => requestAnimationFrame(() => { if (glv) glv.focus(at[0], at[1], T.heightAt(n, ...at), 600); paint(); }));
  }

  // Umgebung bis zum Horizont, nur als Kulisse. Wird nicht gespeichert.
  let scenery = null, sceneryFor = null;
  async function loadScenery() {
    const t = P.terrain, same = shown === 'luft21' || shown === 'winter', key = same ? shown : 'esri', fine = !!(t.map && t.map.sharp) && !Maps.phone && Maps.scale().f >= 1; if (scenery && scenery.of === t && scenery.key === key && (scenery.fine || !fine)) return;
    if (scenery && scenery.of !== t) { scenery = null; if (glv) glv.setBackdrop(null); }
    if (nonlocal || !t.zone || t.demo || t.overview || !t.online || !shown || !Maps.BASE[shown].sat) return;
    const e = t.x0 % 1e6 + (t.nx - 1) * t.cell / 2, n = t.y0 + (t.ny - 1) * t.cell / 2, R = 7000;
    try {
      const c = fine ? 28 : 50, f = { nx: 14000 / c + 1, ny: 14000 / c + 1, cell: c, x0: Math.floor(e - R), y0: Math.floor(n - R), zone: t.zone }, b = scenery && !!scenery.fine === fine ? scenery.terrain : await Maps.terrain(f), r = await Maps.basemap(b, key, fine ? 4096 : 2048, fine ? 15 : 14);
      if (P.terrain !== t) return;
      if (!same) { // Der aktuelle Stand ist ein Flickenteppich: als ruhigen, einfarbigen Hintergrund zeigen
        const g = r.canvas.getContext('2d'), N = r.canvas.width; g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'color'; g.globalAlpha = 0.85; g.fillStyle = '#66755a'; g.fillRect(0, 0, N, N); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 0.5; g.fillStyle = '#5f6e55'; g.fillRect(0, 0, N, N); g.globalAlpha = 1;
      }
      scenery = { of: t, key, fine, terrain: b, canvas: r.canvas }; tone(); paint();
    } catch { /* dann ohne Kulisse */ }
  }
  let taken = { of: null, text: '' }; const mapBusy = () => /lädt/.test($('credit').textContent);
  function credit() {
    const t = P.terrain, a = [t.online, shown && Maps.BASE[shown].credit && Maps.BASE[shown], wayOn && ways.of === t && shown !== 'osm' && Maps.BASE.osm].filter(Boolean);
    const age = shown && (Maps.BASE[shown].note || (shown === 'esri' && taken.of === t && taken.text)); if (shown === 'esri' && taken.of !== t && !t.demo) { taken = { of: t, text: '' }; Maps.dates(t).then(d => { if (d.length) { taken.text = 'Aufnahme ' + d.join(' und '); if (P.terrain === t && !mapBusy()) credit(); } }).catch(() => {}); }
    $('credit').replaceChildren(...a.flatMap((c, i) => [i ? ', ' : '', el('a', { href: c.link, target: '_blank', rel: 'noopener', textContent: c.credit })]), age ? ` · ${age}` : ''); $('credit').hidden = !a.length;
  }
  const firstMap = t => ({ key: Maps.covers('luft21', t) ? 'luft21' : 'esri' });
  // Oberfläche für 3D: Kartenbild oder Relieffarbe mit Höhenlinien, auf Wunsch mit Wasserläufen
  function texture() {
    if (!glv) { glDirty = true; return; } // Das Gelände selbst ändert sich durch ein neues Bild nicht
    const t = P.terrain, W = (t.nx - 1) * t.cell, H = (t.ny - 1) * t.cell, N = mapImg ? mapImg.width : 2048, c = el('canvas', { width: N, height: N }), g = c.getContext('2d'), k = N / Math.max(W, H);
    if (mapImg) g.drawImage(mapImg, 0, 0); else { g.fillStyle = '#8b9a62'; g.fillRect(0, 0, N, N); }
    const w = waterOn && flow(); if (w) g.drawImage(w.risk, 0, 0, N, N);
    if (wayOn && ways.of === t && ways.img) { g.globalAlpha = 0.5; g.drawImage(ways.img, 0, 0, N, N); g.globalAlpha = 1; }
    g.setTransform(N / W, 0, 0, -N / H, 0, N);
    if (!mapImg) { g.lineWidth = 1.2 / k; g.strokeStyle = '#5a402c88'; g.stroke(contour); }
    if (w) { g.lineCap = 'round'; g.strokeStyle = '#0a5fb4'; g.lineWidth = Math.min(3 / k, 1.5); g.stroke(w.small); g.lineWidth = Math.min(6 / k, 3); g.stroke(w.big); }
    overlay(g, 1.6 / k);
    glv.setMap(c); if (detail) placeDetail(); else glv.setDetail(null);
  }

  // ---------- Überlagerungen: OpenStreetMap-Wege und eigene Fahrten ----------
  let wayOn = false, ways = { of: null }, ridesOn = false, rides = [], ridePaths = { of: null };
  const bounds = (t, pad = 0) => { const e = t.x0 % 1e6, W = (t.nx - 1) * t.cell, H = (t.ny - 1) * t.cell, c = [[-pad, -pad], [W + pad, -pad], [-pad, H + pad], [W + pad, H + pad]].map(([x, y]) => Gpx.fromUtm(e + x, t.y0 + y, t.zone)); return { s: Math.min(...c.map(p => p.lat)), n: Math.max(...c.map(p => p.lat)), w: Math.min(...c.map(p => p.lon)), e: Math.max(...c.map(p => p.lon)) }; };
  const local = (t, lat, lon) => { const u = Gpx.toUtm(lat, lon, t.zone); return [u.x - t.x0 % 1e6, u.y - t.y0]; };
  // g ist auf lokale Meter eingestellt, min = kleinste Strichbreite in Metern
  function overlay(g, min) {
    g.lineJoin = g.lineCap = 'round'; const t = P.terrain;
    if (wayOn && ways.of === t && ways.paths) for (const [k, st] of Object.entries(Osm.STYLES)) {
      const p = ways.paths[k]; if (!p) continue; const w = Math.max(st.width, min), z = w / st.width;
      g.setLineDash([]); g.lineWidth = w * 1.8; g.strokeStyle = '#00000066'; g.stroke(p); g.setLineDash((st.dash || []).map(v => v * z)); g.lineWidth = w; g.strokeStyle = st.color; g.stroke(p); g.setLineDash([]);
    }
    if (segs.length) {
      if (segPath.of !== t) { const p = new Path2D(); for (const q of segs) if (q.zone === t.zone && (q.id !== P.seg || t.overview)) q.points.forEach((a, i) => { const x = a.x - t.x0 % 1e6, y = a.y - t.y0; i ? p.lineTo(x, y) : p.moveTo(x, y); }); segPath.of = t; segPath.p = p; }
      g.lineWidth = Math.max(3, min * 2.6); g.strokeStyle = '#00000066'; g.stroke(segPath.p); g.lineWidth = Math.max(1.8, min * 1.6); g.strokeStyle = '#19e3ff'; g.stroke(segPath.p);
    }
    if (ridesOn && rides.length) {
      if (ridePaths.of !== t) {
        const p = new Path2D(), b = bounds(t, 50), la = (b.s + b.n) / 2, lo = (b.w + b.e) / 2, o = local(t, la, lo), h = 0.005, e = local(t, la, lo + h), n = local(t, la + h, lo), ex = (e[0] - o[0]) / h, ey = (e[1] - o[1]) / h, nx = (n[0] - o[0]) / h, ny = (n[1] - o[1]) / h, st = t.overview ? 5 : 1;
        for (const r of rides) { let on = false; for (let i = 0; i < r.n; i += st) { const a = r.lat[i] / 1e7, c = r.lon[i] / 1e7; if (a < b.s || a > b.n || c < b.w || c > b.e) { on = false; continue; } const x = o[0] + (c - lo) * ex + (a - la) * nx, y = o[1] + (c - lo) * ey + (a - la) * ny; on ? p.lineTo(x, y) : p.moveTo(x, y); on = true; } }
        ridePaths = { of: t, p };
      }
      g.lineWidth = Math.max(1.4, min); g.strokeStyle = t.overview ? '#ff2e88aa' : '#ff2e8877'; g.stroke(ridePaths.p);
    }
  }
  const layered = () => (wayOn && ways.of === P.terrain) || (ridesOn && rides.length > 0) || segs.length > 0;
  $('ways').onclick = async () => {
    const t = P.terrain, set = v => { wayOn = v; $('ways').setAttribute('aria-pressed', v); texture(); credit(); paint(); }; if (wayOn && ways.of === t) return set(false);
    if (!t.zone || t.demo) return note('Lade zuerst deine Gegend.'); if (nonlocal) return note('In dieser Ansicht sind Online-Karten gesperrt.');
    wayOn = true; $('ways').setAttribute('aria-pressed', true); loadWays();
  };
  async function loadWays() {
    const t = P.terrain; if (!wayOn || ways.of === t || !t.zone || t.demo) return; note('Wege werden geladen …'); const d = await Osm.load(bounds(t), !!t.overview); if (P.terrain !== t) return;
    if (d) {
      const paths = {}; for (const l of d.lines) { const p = paths[l.kind] ??= new Path2D(); l.pts.forEach((q, i) => { const c = local(t, ...q); i ? p.lineTo(...c) : p.moveTo(...c); }); }
      ways = { of: t, paths, areas: d.areas, labels: d.labels.map(l => { const [x, y] = local(t, l.lat, l.lon); return { ...l, x, y }; }).filter(l => l.x > 0 && l.y > 0 && l.x < (t.nx - 1) * t.cell && l.y < (t.ny - 1) * t.cell) }; note(d.areas.length ? `Achtung, Schutzgebiet im Ausschnitt: ${d.areas.slice(0, 4).join(', ')}. Dort gelten eigene Regeln.` : 'Wege aus OpenStreetMap geladen.');
    } else { // Ersatz: normale Karte halbtransparent darüber
      try { ways = { of: t, img: (await Maps.basemap(t, 'osm')).canvas }; note('Der Wegedienst antwortet gerade nicht. Du siehst stattdessen die OpenStreetMap-Karte halb durchsichtig über dem Luftbild.'); }
      catch { wayOn = false; $('ways').setAttribute('aria-pressed', false); return note('OpenStreetMap ist gerade nicht erreichbar.'); }
      if (P.terrain !== t) return;
    }
    texture(); credit(); paint();
  }

  const nonlocal = !!window.claude || /(^|\.)claude/.test(location.hostname); // dort sind Abrufe fremder Server gesperrt
  $('base').append(...Object.entries(Maps.BASE).map(([k, b]) => el('option', { value: k, textContent: b.name })), el('option', { value: '', textContent: 'Nur Relief' }));
  $('base').onchange = e => { P.terrain.map = e.target.value ? { key: e.target.value, chosen: true, sharp: !!(P.terrain.map && P.terrain.map.sharp) } : null; savedTerrain = null; save(); loadMap().then(loadScenery); };
  $('place').hidden = $('onlineRow').hidden = nonlocal; $('base').parentElement.hidden = nonlocal; $('offlineInfo').hidden = !nonlocal;
  // ---------- Übersicht: Umkreis von 20 km in 3D, Tippen lädt das feine Gelände ----------
  const HOME = 'trail-planer-ort', home = () => { try { return JSON.parse(localStorage.getItem(HOME)); } catch { return null; } };
  function closeOverview() { if (!stash) return; restore(stash); stash = null; sel = -1; cursor = null; $('back').hidden = true; document.body.classList.remove('overview'); terrainChanged(); update(); }
  async function openOverview(p, keep = true) {
    $('hits').replaceChildren(); if (p.lat < 0) return note('Online-Gelände gibt es im Planer bisher nur für die Nordhalbkugel.');
    note(`Umgebung von ${p.name.split(',')[0]} wird geladen …`); const R = 20000, zone = Gpx.zoneOf(p.lon), u = Gpx.toUtm(p.lat, p.lon, zone);
    try {
      const t = await Maps.terrain(Maps.frame(u.x - R, u.y - R, u.x + R, u.y + R, zone)); t.overview = p.name.split(',')[0].slice(0, 60); t.map = firstMap(t);
      if (keep) try { localStorage.setItem(HOME, JSON.stringify({ lat: p.lat, lon: p.lon, name: p.name })); } catch { /* dann eben ohne Merken */ }
      stash ??= snap(); clearTimeout(saveTimer); P = { ...P, name: t.overview, terrain: t, points: [], features: [], measured: [] }; sel = -1; cursor = null; waterOn = false; $('water').setAttribute('aria-pressed', false); pov = false; $('pov').setAttribute('aria-pressed', false);
      $('back').hidden = false; terrainChanged(); update(); setView('gl'); $('note').hidden = true;
    } catch (e) { note(e.message); }
  }
  async function resolve(fn) {
    if (!$('q').value.trim()) return note('Gib einen Ort oder Koordinaten ein.'); note('Suche …');
    try { const r = await Maps.find($('q').value); if (r.length === 1) return fn(r[0]); $('note').hidden = true; $('hits').replaceChildren(...r.map(p => el('button', { type: 'button', textContent: p.name, onclick: () => fn(p) }))); } catch (err) { note(err.message); }
  }
  $('around').onclick = () => { const h = home(); $('q').value.trim() ? resolve(openOverview) : h ? openOverview(h) : note('Gib zuerst einen Ort ein.'); };
  $('back').onclick = closeOverview;
  $('fine').onclick = async () => {
    const t = P.terrain, e0 = t.x0 % 1e6, xs = P.points.map(p => p.x), ys = P.points.map(p => p.y), mid = a => (Math.min(...a) + Math.max(...a)) / 2, h = a => Math.max(400, (Math.max(...a) - Math.min(...a)) / 2 + 200);
    note('Feines Gelände wird geladen …');
    try { const f = await Maps.terrain(Maps.frame(e0 + mid(xs) - h(xs), t.y0 + mid(ys) - h(ys), e0 + mid(xs) + h(xs), t.y0 + mid(ys) + h(ys), t.zone)); f.map = t.map && !t.map.url ? { ...t.map } : firstMap(f); adopt(f); } catch (e) { note(e.message); }
  };
  async function loadArea(p) {
    closeOverview(); $('hits').replaceChildren(); note('Gelände wird geladen …'); const h = +$('size').value / 2, zone = Gpx.zoneOf(p.lon), u = Gpx.toUtm(p.lat, p.lon, zone);
    if (p.lat < 0) return note('Online-Gelände gibt es im Planer bisher nur für die Nordhalbkugel.');
    try { const t = await Maps.terrain(Maps.frame(u.x - h, u.y - h, u.x + h, u.y + h, zone)); t.map = firstMap(t); adopt(t); setView('gl'); setMode('draw'); fitView(); } catch (e) { note(e.message); }
  }
  // Keine Formulare: In eingebetteten Ansichten kann das Absenden gesperrt sein
  $('q').onkeydown = e => { if (e.key === 'Enter') $('go').click(); };
  $('go').onclick = () => resolve(loadArea);

  function fitView() {
    const c = $('view'), t = P.terrain, xs = P.points.length > 1 ? P.points.map(p => p.x) : [0, (t.nx - 1) * t.cell], ys = P.points.length > 1 ? P.points.map(p => p.y) : [0, (t.ny - 1) * t.cell];
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    cam.x = (x0 + x1) / 2; cam.y = (y0 + y1) / 2; const h = covered(); cam.k = Math.min(c.clientWidth / (x1 - x0 + 24), (c.clientHeight - h - 60) / (y1 - y0 + 24)); cam.y -= (h / 2 - 30) / cam.k; glFresh = true; glDirty = true; paint();
  }
  // Fließwege werden erst berechnet, wenn sie gebraucht werden; erfundene GPS-Höhen taugen dafür nicht
  const WATER_MIN = 500, waters = new WeakMap();
  function flow() {
    const t = P.terrain; if (t.coarse) return null;
    if (!waters.has(t)) {
      const w = T.water(t), p = new Path2D(), big = new Path2D();
      for (let k = 0; k < w.acc.length; k++) if (w.acc[k] >= WATER_MIN && w.to[k] >= 0) { const q = w.acc[k] >= WATER_MIN * 8 ? big : p, a = k % w.nx, b = w.to[k] % w.nx; q.moveTo(a * w.cell, (k - a) / w.nx * w.cell); q.lineTo(b * w.cell, (w.to[k] - b) / w.nx * w.cell); }
      // Rot: viel Wasser auf steilem Hang
      const e = T.erosion(t, w), risk = el('canvas', { width: w.nx, height: w.ny }), g = risk.getContext('2d'), im = g.createImageData(w.nx, w.ny);
      for (let k = 0; k < e.length; k++) { const o = ((w.ny - 1 - Math.floor(k / w.nx)) * w.nx + k % w.nx) * 4; im.data[o] = 200; im.data[o + 1] = 30; im.data[o + 3] = T.clamp((e[k] - 15) * 6, 0, 170); } g.putImageData(im, 0, 0);
      waters.set(t, { ...w, small: p, big, risk });
    }
    return waters.get(t);
  }
  $('water').onclick = () => { if (stash) return note('Wasserläufe gibt es erst im feinen Gelände. Tippe dafür auf eine Stelle.'); if (!waterOn && !flow()) return note('Für Wasserläufe braucht es ein Geländemodell. GPS-Höhen sind dafür zu ungenau.'); waterOn = !waterOn; $('water').setAttribute('aria-pressed', waterOn); texture(); paint(); };
  const toScr = (x, y) => [$('view').clientWidth / 2 + (x - cam.x) * cam.k, $('view').clientHeight / 2 - (y - cam.y) * cam.k];
  const toWorld = (x, y) => [cam.x + (x - $('view').clientWidth / 2) / cam.k, cam.y - (y - $('view').clientHeight / 2) / cam.k];
  const xyAt = s => { const f = T.clamp(s / DS, 0, D.n - 1), i = Math.min(Math.floor(f), D.n - 2), u = f - i; return [D.x[i] + (D.x[i + 1] - D.x[i]) * u, D.y[i] + (D.y[i + 1] - D.y[i]) * u]; };

  let queued = false, drag = null;
  function paint() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } }
  function draw() {
    const pos = rideT != null && S ? at(rideT) : null;
    if (view === 'map') drawMap(pos); else draw3d(pos);
    drawChart(pos); drawTags(); drawCross(pos); if (!pos) sharpButton();
    $('speed').hidden = !pos; if (pos) $('speed').textContent = kmh(pos.v);
    $('hint').textContent = mode === 'seg' ? (segA ? 'Klicke jetzt auf das Ziel deines Segments' : 'Klicke auf der pinken Linie auf den Start deines Segments') : stash ? 'Tippe auf eine Stelle, um dort das feine Gelände zu laden. ' + (touch ? 'Ein Finger dreht, zwei Finger verschieben und zoomen.' : 'Linke Maustaste verschiebt, rechte dreht, Mausrad zoomt.') : pos ? `Station ${num(pos.s, 0)} m${pos.air ? ', in der Luft' : ''}` : view === 'gl' && pov ? 'Tippe ins Höhenprofil, um die Stelle zu wechseln' : view === 'gl' && mode === 'move' ? touch ? 'Ein Finger dreht, zwei Finger verschieben und zoomen. Punkte lassen sich ziehen.' : 'Linke Maustaste verschiebt, rechte dreht, Mausrad zoomt. Punkte lassen sich ziehen.'
      : { move: 'Punkte ziehen, Karte verschieben, mit Mausrad oder zwei Fingern zoomen', draw: P.points.length ? 'Tippe ins Gelände, um die Linie zu verlängern' : 'Tippe ins Gelände, um den Startpunkt oben zu setzen', add: 'Tippe auf die Linie, um einen Punkt einzufügen', del: 'Tippe auf einen Punkt, um ihn zu löschen' }[mode];
  }
  function drawMap(pos) {
    const g = fitCanvas($('map')), t = P.terrain, c = t.cell * relief.q, [x, y] = toScr(-c / 2, (relief.height - 0.5) * c), k = cam.k;
    g.imageSmoothingEnabled = true;
    if (mapImg) { const [a, b] = toScr(0, (t.ny - 1) * t.cell); g.imageSmoothingQuality = 'high'; g.drawImage(mapImg, a, b, (t.nx - 1) * t.cell * k, (t.ny - 1) * t.cell * k); }
    if (detail && detail.of === t) { const [a, b] = toScr(detail.x, detail.y + detail.size); g.drawImage(detail.canvas, a, b, detail.size * k, detail.size * k); }
    if (!mapImg) g.drawImage(relief, x, y, relief.width * c * k, relief.height * c * k);
    if (wayOn && ways.of === t && ways.img) { const [a, b] = toScr(0, (t.ny - 1) * t.cell); g.globalAlpha = 0.5; g.drawImage(ways.img, a, b, (t.nx - 1) * t.cell * k, (t.ny - 1) * t.cell * k); g.globalAlpha = 1; }
    if (waterOn && flow()) { const w = flow(), [a, b] = toScr(-w.cell / 2, (w.ny - 0.5) * w.cell); g.drawImage(w.risk, a, b, w.nx * w.cell * k, w.ny * w.cell * k); }
    g.save(); const [ox, oy] = toScr(0, 0); g.translate(ox, oy); g.scale(k, -k); g.lineWidth = 0.8 / k; g.strokeStyle = shown && Maps.BASE[shown].sat ? '#ffffff55' : '#6b4a3388'; g.stroke(contour);
    if (waterOn && flow()) { const w = flow(); g.lineCap = 'round'; g.strokeStyle = '#0a5fb4'; g.lineWidth = Math.min(1.8 / k, 1.5); g.stroke(w.small); g.lineWidth = 3.5 / k; g.stroke(w.big); }
    if (layered()) overlay(g, 1.5 / k);
    g.restore();
    if (SEC && D) footprint(g);
    if (D) {
      g.lineCap = g.lineJoin = 'round';
      const path = (a, b, st) => { g.beginPath(); for (let i = a; i <= b; i += st) { const q = toScr(D.x[i], D.y[i]); i === a ? g.moveTo(...q) : g.lineTo(...q); } };
      path(0, D.n - 1, 3); g.strokeStyle = '#3a2a20'; g.lineWidth = Math.max(8, P.width * k); g.stroke();
      for (let i = 0; i < D.n - 1; i += 15) { path(i, Math.min(D.n - 1, i + 15), 3); g.strokeStyle = rgb(speedRgb(S.speed[i])); g.lineWidth = Math.max(4, P.width * k * 0.55); g.stroke(); }
      D.feats.forEach(f => { if (!f.fits) return; path(Math.ceil(f.from / DS), Math.floor(f.to / DS), 2); g.strokeStyle = f.idx === sel ? '#d4006a' : '#fff'; g.lineWidth = f.idx === sel ? 6 : 3; g.stroke(); });
    }
    P.points.forEach((p, i) => { const [a, b] = toScr(p.x, p.y); g.beginPath(); g.arc(a, b, i ? 6 : 8, 0, 7); g.fillStyle = i ? '#fff' : '#231b16'; g.fill(); g.lineWidth = 2; g.strokeStyle = i ? '#231b16' : '#fff'; g.stroke(); });
    const s = pos ? pos.s : cursor;
    if (s != null && D) { const [a, b] = toScr(...xyAt(s)); g.beginPath(); g.arc(a, b, pos ? 10 : 7, 0, 7); g.fillStyle = '#d4006a'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke(); }
    if (mode === 'seg' && segA) { const [a, b] = toScr(...local(t, segA.lat, segA.lon)); g.beginPath(); g.arc(a, b, 9, 0, 7); g.fillStyle = '#d4006a'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke(); }
    // Maßstab
    const W = $('view').clientWidth, m = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find(q => q * k > 60) || 2000;
    g.fillStyle = '#231b16'; const y0 = innerWidth > 900 ? 70 : 20; g.fillRect(W - 16 - m * k, y0 + 6, m * k, 3); g.font = '13px system-ui'; g.textAlign = 'right'; g.fillText(`${m} m, Höhenlinien alle ${num(contourStep, contourStep < 1 ? 1 : 0)} m`, W - 16, y0);
  }
  // Baufläche: wie weit Auftrag (grün) und Abtrag (rot) neben die Strecke reichen
  function footprint(g) {
    g.lineWidth = Math.max(1, cam.k * 0.12);
    for (const [up, col] of [[true, '#1c7040'], [false, '#c42a12']]) {
      g.beginPath();
      for (const q of SEC.list) for (const side of [1, -1]) {
        let e = null; for (const p of q.pts) if (p.u * side >= SEC.half - 0.01 && Math.abs(p.z - p.g) > 0.05 && (p.z > p.g) === up && (!e || p.u * side > e.u * side)) e = p;
        if (e) { const a = SEC.half * side; g.moveTo(...toScr(D.x[q.i] + q.nx * a, D.y[q.i] + q.ny * a)); g.lineTo(...toScr(e.x + q.nx * side * 0.15, e.y + q.ny * side * 0.15)); }
      }
      g.strokeStyle = col; g.stroke();
    }
  }
  // Blick des Fahrers: Augen 1,5 m über der Strecke, Ziel 7 m voraus
  let eyeZ = null;
  function riderView(pos) {
    const s = T.clamp(pos.s, 0, D.length - 0.5), a = xyAt(s), b = xyAt(Math.min(D.length, s + 7)), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / l * 7, dy = (b[1] - a[1]) / l * 7;
    const z = pos.z + 1.5, tz = T.zAt(D, Math.min(D.length, s + 7)) + 0.9; eyeZ = eyeZ == null || Math.abs(eyeZ - tz) > 4 ? tz : eyeZ + (tz - eyeZ) * 0.15;
    return { eye: [a[0], a[1], z], target: [a[0] + dx, a[1] + dy, eyeZ] };
  }
  $('pov').onclick = () => { pov = !pov; eyeZ = null; $('pov').setAttribute('aria-pressed', pov); paint(); };
  // Höhe, die das schwebende Profil unten verdeckt
  const covered = () => { const v = $('view').getBoundingClientRect(), d = $('dock').getBoundingClientRect(); return d.height && d.top < v.bottom ? v.bottom - d.top : 0; };
  function draw3d(pos) {
    const c = $('gl'), r = Math.min(2, devicePixelRatio || 1), w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    if (!glv) { glv = View3D.create(c); if (glv) { texture(); if (scenery && scenery.of === P.terrain) glv.setBackdrop(scenery, P.terrain); tone(); } }
    if (!glv) { note('3D ist in diesem Browser nicht verfügbar (WebGL fehlt).'); setView('map'); return; }
    const busy = drag && drag.point >= 0 && drag.moved; // beim Ziehen nur die Linie als Vorschau zeichnen
    if (glDirty && !busy && (SEC || !D)) { glv.setScene(P.terrain, D, SEC, S ? S.jumps : [], speedRgb, S, !glFresh); if (glFresh && D) { const h = covered(); glv.cam.dist *= 1 + 1.8 * h / $('view').clientHeight; glv.pan(0, -h / 2 / Math.sin(glv.cam.pitch)); } glDirty = glFresh = false; }
    const here = pos || (pov && D ? { s: cursor ?? 0, z: T.zAt(D, cursor ?? 0) } : null);
    glv.render(pos ? [...xyAt(pos.s), pos.z] : null, pov && here ? riderView(here) : null, pov ? {} : { route: D && !busy ? Array.from({ length: Math.ceil(D.n / 10) }, (_, i) => [D.x[i * 10], D.y[i * 10], D.z[i * 10], speedRgb(S.speed[i * 10])]) : null, points: pos ? [] : mode === 'seg' ? (segA ? [segA].map(p => { const q = local(P.terrain, p.lat, p.lon); return [q[0], q[1], T.heightAt(P.terrain, ...q) + 0.4]; }) : []) : P.points.map(p => [p.x, p.y, T.heightAt(P.terrain, p.x, p.y) + 0.4]), line: busy && D ? Array.from({ length: Math.ceil(D.n / 5) }, (_, i) => [D.x[i * 5], D.y[i * 5], D.z[i * 5] + 0.4]) : null });
  }
  const nameEls = [], RANK = { segment: -1, city: 0, town: 1, gipfel: 2, village: 3, hamlet: 4, forst: 5, pfad: 5, wasser: 6, strasse: 7 };
  function drawNames() { // höchstens 24 Namen, ohne Überlappung, wichtige zuerst
    const box = $('names'), W = $('view').clientWidth, H = $('view').clientHeight, used = [], t = P.terrain, own = pov || !t.zone ? [] : segs.filter(q => q.zone === t.zone && !(P.seg === q.id && !stash)).map(q => { const m = q.points[q.points.length >> 1]; return { name: q.name, kind: 'segment', x: m.x - t.x0 % 1e6, y: m.y - t.y0 }; }).filter(l => l.x > 0 && l.y > 0 && l.x < (t.nx - 1) * t.cell && l.y < (t.ny - 1) * t.cell), list = [...own, ...(wayOn && ways.of === t && ways.labels && !pov ? ways.labels : [])]; let n = 0;
    const near = [...list].sort((a, b) => RANK[a.kind] - RANK[b.kind]);
    for (const l of near) {
      if (n >= (Maps.phone ? 14 : 24)) break; const q = place(l.x, l.y); if (q[0] < 30 || q[1] < 60 || q[0] > W - 30 || q[1] > H - 20) continue;
      const w = l.name.length * 7 + 14; if (used.some(u => Math.abs(u[0] - q[0]) < (u[2] + w) / 2 && Math.abs(u[1] - q[1]) < 20)) continue; used.push([q[0], q[1], w]);
      if (!nameEls[n]) { nameEls[n] = el('span'); box.append(nameEls[n]); } const e = nameEls[n++]; e.hidden = false; e.textContent = l.name; e.className = l.kind === 'segment' ? 'ort seg' : RANK[l.kind] < 5 ? 'ort' : ''; e.style.transform = `translate(${q[0]}px,${q[1]}px) translate(-50%,-50%)`;
    }
    for (let i = n; i < nameEls.length; i++) nameEls[i].hidden = true;
  }
  const tagEls = [];
  function drawTags() {
    drawNames();
    const box = $('tags'), W = $('view').clientWidth, H = $('view').clientHeight, fs = D ? D.feats.filter(f => f.fits) : [];
    while (tagEls.length < fs.length) { const b = el('button', { onclick: () => select(+b.dataset.i, true) }); tagEls.push(b); box.append(b); }
    tagEls.forEach((b, k) => {
      const f = fs[k]; let q = null;
      if (f) { const a = xyAt(f.s); if (view === 'map') q = toScr(...a); else { const p = glv && glv.project(a[0], a[1], D.z[f.i0] + 1.2); q = p && [p[0] * W, p[1] * H]; } }
      b.hidden = !q || q[0] < 0 || q[1] < 0 || q[0] > W || q[1] > H; if (b.hidden) return;
      const j = S.jumps.find(e => e.ft.idx === f.idx); b.dataset.i = f.idx; b.className = f.idx === sel ? 'sel' : '';
      b.textContent = f.idx === sel && j ? `${kmh(j.v)}, ${num(j.air, 2)} s, Fallhöhe ${num(j.efh)} m` : T.TYPES[f.f.type];
      b.style.transform = `translate(${Math.min(q[0] + 12, W - b.offsetWidth - 4)}px,${T.clamp(q[1] - 30, 2, H - 30)}px)`;
    });
  }

  let chartX = null;
  function drawChart(pos) {
    document.body.classList.toggle('noline', !D); if (!$('chart').clientWidth) return;
    const c = $('chart'), g = fitCanvas(c), W = c.clientWidth, H = c.clientHeight, L = 46, R = W - 14, zT = 22, zB = H * 0.6, vT = H * 0.7, vB = H - 24;
    const ink = css('--ink'), soft = css('--soft'), line = css('--line'), soil = css('--soil'), tape = css('--tape');
    g.font = '13px system-ui'; g.fillStyle = soft;
    g.textAlign = 'left';
    if (!D) { chartX = null; g.fillText(W < 480 ? 'Lade eine GPX-Fahrt oder zeichne.' : 'Lade eine GPX-Fahrt oder zeichne eine Linie.', L, H / 2); return; }
    const X = s => L + (R - L) * s / D.length; chartX = x => T.clamp((x - L) / (R - L), 0, 1) * D.length;
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < D.n; i++) { lo = Math.min(lo, D.z[i], D.ground[i]); hi = Math.max(hi, D.z[i], D.ground[i]); } S.jumps.forEach(j => j.path.forEach(q => { hi = Math.max(hi, q.z); }));
    const Z = z => zB - (z - lo) / (hi - lo || 1) * (zB - zT), st = Math.max(1, Math.floor(D.n / (R - L)));
    let vm = 8; for (const s of [S, fast]) s && s.path.forEach(q => { vm = Math.max(vm, q.v); }); measured.forEach(q => { vm = Math.max(vm, q.v); }); vm = Math.ceil(vm * 3.6 / 10) * 10 / 3.6;
    const V = v => vB - v / vm * (vB - vT);
    const poly = (n, fx, fy, inc = st) => { g.beginPath(); for (let i = 0; i < n; i += inc) i ? g.lineTo(fx(i), fy(i)) : g.moveTo(fx(i), fy(i)); };
    poly(D.n, i => X(i * DS), i => Z(D.z[i])); g.lineTo(R, zB + 4); g.lineTo(L, zB + 4); g.fillStyle = soil; g.fill();
    poly(D.n, i => X(i * DS), i => Z(D.ground[i])); g.strokeStyle = ink; g.lineWidth = 1; g.setLineDash([4, 3]); g.stroke(); g.setLineDash([]);
    g.strokeStyle = tape; g.lineWidth = 2; S.jumps.forEach(j => { poly(j.path.length, i => X(j.path[i].s), i => Z(j.path[i].z), 3); g.stroke(); });
    g.fillStyle = ink; g.textAlign = 'left'; g.fillText('Höhenprofil, überhöht (gestrichelt: heutiges Gelände)', L, 14);
    g.textAlign = 'right'; g.fillStyle = soft; g.fillText(num(hi, 0) + ' m', L - 5, zT + 6); g.fillText(num(lo, 0) + ' m', L - 5, zB);
    g.strokeStyle = line; g.lineWidth = 1; [0, vm / 2, vm].forEach(v => { g.beginPath(); g.moveTo(L, V(v)); g.lineTo(R, V(v)); g.stroke(); }); g.fillText(num(vm * 3.6, 0), L - 5, vT + 5); g.fillText('0', L - 5, vB);
    if (slow && fast && SEC) { g.beginPath(); slow.path.forEach((q, i) => i ? g.lineTo(X(q.s), V(q.v)) : g.moveTo(X(q.s), V(q.v))); [...fast.path].reverse().forEach(q => g.lineTo(X(q.s), V(q.v))); g.globalAlpha = 0.2; g.fillStyle = tape; g.fill(); g.globalAlpha = 1; }
    g.beginPath(); S.path.forEach((q, i) => i ? g.lineTo(X(q.s), V(q.v)) : g.moveTo(X(q.s), V(q.v))); g.strokeStyle = tape; g.lineWidth = 2; g.stroke();
    if (measured.length) { poly(measured.length, i => X(measured[i].i * DS), i => V(measured[i].v), 1); g.strokeStyle = ink; g.lineWidth = 1.5; g.setLineDash([2, 3]); g.stroke(); g.setLineDash([]); }
    g.fillStyle = ink; g.textAlign = 'left'; g.fillText(W < 480 ? (measured.length ? 'km/h (gepunktet: GPS)' : 'km/h (Fläche: langsam bis schnell)') : `Tempo in km/h, Fläche: langsame bis schnelle Fahrt${measured.length ? ', gepunktet: GPS' : ''}`, L, vT - 5);
    g.fillStyle = soft; g.textAlign = 'center'; const tick = [10, 20, 50, 100, 200, 500, 1000].find(q => D.length / q <= W / 90) || 2000; for (let s = 0; s <= D.length; s += tick) g.fillText(s + ' m', T.clamp(X(s), L, R - 16), H - 8);
    const s = pos ? pos.s : cursor; if (s != null) { g.strokeStyle = ink; g.lineWidth = 1; g.beginPath(); g.moveTo(X(s), zT); g.lineTo(X(s), vB); g.stroke(); }
  }

  function drawCross(pos) {
    if (!$('crossBox').open || !D || !SEC) return;
    const s = pos ? pos.s : cursor ?? 0, q = SEC.list[T.clamp(Math.round(s / ((SEC.list[1] || { s: 0.3 }).s || 0.3)), 0, SEC.list.length - 1)], c = $('cross'), g = fitCanvas(c), W = c.clientWidth, H = c.clientHeight;
    const pts = q.pts.filter(p => Math.abs(p.u) <= SEC.half + 3.5), mid = D.z[q.i], k = Math.min(W / (2 * SEC.half + 7), H / 5), X = u => W / 2 - u * k, Z = z => H * 0.62 - (z - mid) * k; // links = links in Fahrtrichtung
    g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(X(p.u), Z(p.z)) : g.moveTo(X(p.u), Z(p.z))); g.lineTo(X(pts[pts.length - 1].u), H); g.lineTo(X(pts[0].u), H); g.fillStyle = css('--soil'); g.fill();
    g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(X(p.u), Z(p.g)) : g.moveTo(X(p.u), Z(p.g))); g.strokeStyle = css('--ink'); g.lineWidth = 1.5; g.setLineDash([4, 3]); g.stroke(); g.setLineDash([]);
    g.beginPath(); for (const e of [SEC.half, -SEC.half]) { const y = Z(mid - (TILT[q.i] || 0) * e); e > 0 ? g.moveTo(X(e), y) : g.lineTo(X(e), y); } g.strokeStyle = css('--tape'); g.lineWidth = 4; g.stroke();
    g.fillStyle = css('--ink'); g.fillRect(12, 14, k, 3); g.font = '13px system-ui'; g.fillText('1 m', 12, 32);
    const b = Math.atan(TILT[q.i] || 0) * 180 / Math.PI, dz = mid - D.ground[q.i];
    $('crossInfo').textContent = `Station ${num(q.s)} m, ${Math.abs(dz) < 0.05 ? 'Mitte auf Geländehöhe' : `Mitte ${num(Math.abs(dz), 2)} m ${dz > 0 ? 'über' : 'unter'} dem Gelände`}${Math.abs(b) > 2 ? `, Anlieger ${num(Math.abs(b), 0)}° (außen ${b > 0 ? 'rechts' : 'links'})` : ''}. Blick in Fahrtrichtung, gestrichelt: heutiges Gelände.`;
    const r = $('crossPos'); r.max = D.length; if (document.activeElement !== r || pos) r.value = s;
  }
  $('crossPos').oninput = e => { cursor = e.target.valueAsNumber; paint(); }; $('crossBox').ontoggle = () => paint();

  // Einzelner Sprung, Höhe und Länge im gleichen Maßstab
  function drawJump(c) {
    const f = D && D.feats.find(e => e.idx === sel); if (!f || !f.fits) return;
    const g = fitCanvas(c), W = c.clientWidth, H = c.clientHeight, j = S.jumps.find(e => e.ft.idx === sel);
    const a = Math.max(0, f.from - 1), b = Math.min(D.length, Math.max(f.to, j && Number.isFinite(j.s) ? j.s : 0) + 1); let lo = Infinity, hi = -Infinity;
    for (let s = a; s < b; s += DS) { const z = T.zAt(D, s); lo = Math.min(lo, z); hi = Math.max(hi, z); } if (j) j.path.forEach(q => { if (q.s < b) hi = Math.max(hi, q.z); });
    const k = Math.min((W - 8) / (b - a), (H - 24) / (hi - lo + 0.4)), X = s => (W - k * (b - a)) / 2 + (s - a) * k, Z = z => H - 14 - (z - lo) * k;
    g.beginPath(); g.moveTo(X(a), H); for (let s = a; s <= b; s += DS) g.lineTo(X(s), Z(T.zAt(D, s))); g.lineTo(X(b), H); g.fillStyle = css('--soil'); g.fill();
    if (j) { g.beginPath(); j.path.forEach((q, i) => i ? g.lineTo(X(q.s), Z(q.z)) : g.moveTo(X(q.s), Z(q.z))); g.strokeStyle = css('--tape'); g.lineWidth = 2.5; g.stroke(); }
  }

  // ---------- Seitenleiste ----------
  const FIELDS = { h: ['Höhe Absprung (m)', 0.1, 3, 0.1], angle: ['Absprungwinkel (°)', 5, 60, 1], gap: ['Weite bis Landung (m)', 0.5, 25, 0.1], hl: ['Höhe Landung (m)', 0.2, 3, 0.1], landing: ['Landewinkel (°)', 8, 45, 1], soft: ['Fallhöhe überall (m)', 0.05, 0.8, 0.05] };
  function field(id, [label, min, max, stp], value, set) {
    const i = el('input', { id, type: 'number', min, max, step: stp, value, inputMode: 'decimal' });
    i.onchange = () => { const v = i.valueAsNumber; if (!Number.isFinite(v)) { i.value = value; return; } remember(); set(T.clamp(v, min, max)); update(); };
    return el('label', {}, label, i);
  }
  function problems(f) {
    if (!f.fits) return 'Passt hier nicht ganz auf die Strecke';
    if (f.f.type === 'berm' && !T.bermInfo(D, S, f).curve) return 'Hier ist keine Kurve';
    const o = D.feats.find(e => e !== f && e.fits && e.from < f.to && f.from < e.to); if (o) return `Überschneidet sich mit ${T.TYPES[o.f.type]} bei ${num(o.s, 0)} m`;
    if (T.isJump(f.f)) { const h = i => Math.atan2(D.y[Math.min(D.n - 1, i + 5)] - D.y[Math.max(0, i - 5)], D.x[Math.min(D.n - 1, i + 5)] - D.x[Math.max(0, i - 5)]); let d = Math.abs(h(Math.round(f.to / DS)) - h(f.i0)); d = Math.min(d, 2 * Math.PI - d); if (d > 0.17) return 'Liegt in einer Kurve, die Flugbahn ist aber gerade'; }
    return '';
  }
  function select(i, focus) {
    sel = i; const f = D && D.feats.find(e => e.idx === i);
    if (f && focus) { cursor = null; const [x, y] = xyAt(f.s); if (view === 'gl' && glv) { const b = xyAt(f.s + 3); glv.focus(x, y, D.z[f.i0], 22, Math.atan2(b[1] - y, b[0] - x) + Math.PI / 2 + 0.3); } else { cam.x = x; cam.y = y; cam.k = Math.max(cam.k, 9); } }
    panel(); paint();
  }
  function panel() {
    $('name').value = P.name; $('undo').disabled = !past.length; $('redo').disabled = !future.length;
    const t = P.terrain;
    $('terrainInfo').textContent = t.demo ? 'Aktuell: erfundenes Beispielgelände.' : t.overview ? `Übersicht: 20 km rund um ${t.overview}.` : t.online ? `Aktuell: ${t.online.name}, ${num((t.nx - 1) * t.cell, 0)} × ${num((t.ny - 1) * t.cell, 0)} m. ${t.online.res < 1.5 ? 'Feine Daten, meist aus amtlichen Lasermessungen.' : `Kacheln mit etwa ${num(t.online.res, 0)} m Auflösung. Gut für den Überblick, für Sprünge zu grob.`}` : t.coarse ? 'Aktuell: grobes Gelände aus GPS-Höhen. Tempo und Erdmassen sind damit nur grobe Schätzungen.' : `Aktuell: Geländemodell mit ${num(t.cell, t.cell % 1 ? 1 : 0)}-m-Raster, ${num((t.nx - 1) * t.cell, 0)} × ${num((t.ny - 1) * t.cell, 0)} m.${t.filled ? ` ${num(t.filled, 0)} fehlende Punkte wurden ergänzt.` : ''}`;
    const nrw = !stash && Maps.covers('nrwdop', t); $('nrw').hidden = !nrw; if (nrw) $('nrwOpen').href = Maps.wmsUrl(Maps.BASE.nrwdop, t, Maps.px(t));
    $('fine').hidden = nonlocal || !(D && t.online && t.online.res > 1.5);
    $('calib').hidden = !D || measured.length < 5;
    const fact = (a, b) => [el('dt', { textContent: a }), el('dd', { textContent: b })];
    $('facts').replaceChildren(...(D ? [['Länge', num(D.length, 0) + ' m'], ['Gefälle', num((D.z[0] - D.z[D.n - 1]) / D.length * 100) + ' %'], ['Fahrzeit', num(S.time, 0) + ' s'], ['Auftrag', num(SEC.fill) + ' m³'], ['Abtrag', num(SEC.cut) + ' m³']] : []).map(a => el('div', {}, ...fact(...a))));
    $('feats').replaceChildren(...(D ? D.feats : []).map(f => {
      const j = S.jumps.find(e => e.ft.idx === f.idx), pr = problems(f), w = windows.get(f.idx), tight = !pr && j && j.status === 'ok' && tightWindow(w), bm = f.f.type === 'berm' && f.fits ? T.bermInfo(D, S, f) : null, bad = pr || tight || (bm && bm.lean - 15 > f.f.angle) || (j && j.status !== 'ok'), b = el('button', { onclick: () => select(sel === f.idx ? -1 : f.idx, true) }, `${T.TYPES[f.f.type]} bei ${num(f.s, 0)} m`);
      b.setAttribute('aria-pressed', f.idx === sel); b.append(el('span', { className: bad ? 'bad' : 'ok', textContent: pr ? 'prüfen' : tight ? 'knapp' : j ? VERDICT[j.status] : bm ? (bm.lean - 15 <= f.f.angle ? 'passt' : 'zu flach') : f.f.type === 'roller' ? '' : 'wird überflogen' }));
      b.append(el('small', { textContent: (pr || (j ? `${kmh(j.v)}, ${num(j.air, 2)} s Airtime, ${num(j.dist)} m weit, Fallhöhe ${num(j.efh)} m` : bm ? `${num(f.f.angle, 0)}° Neigung, ${num(f.f.h)} m hoch, ${num(f.f.gap)} m lang, trägt bis ${kmh(Math.min(bm.vMax, 22))}` : `${num(f.f.h)} m hoch, ${num(f.f.gap)} m lang`)).replace(/(\d) (?=m\b|s\b|km)/g, '$1\u00a0') })); return b;
    }));
    $('allBerm').hidden = !D || !T.bermIdeas(D, S).length;
    $('allSoft').hidden = !P.features.some(f => T.isJump(f) && !(f.soft > 0));
    if (S && S.stall != null) $('feats').prepend(el('p', { className: 'bad', textContent: `Ab ${num(S.stall, 0)} m reicht der Schwung nicht. Der Planer rechnet dort mit Schrittgeschwindigkeit weiter.` }));
    editor(); settings();
    const cs = S ? T.corners(D, S) : [], tiltOf = c => { let m = 0; for (let i = Math.round(c.from / DS); i <= c.to / DS; i++) m = Math.max(m, Math.abs(TILT[i] || 0)); return Math.atan(m) * 180 / Math.PI; };
    const wf = D && flow(), wet = wf ? T.wetSpots(D, wf, WATER_MIN) : null, steep = D && !P.terrain.coarse ? T.steepParts(D, P.terrain) : [], row = (a, b) => el('div', {}, el('span', { textContent: a }), el('strong', { textContent: b }));
    $('wet').replaceChildren(el('p', { textContent: !D ? 'Noch keine Linie.' : !wf ? 'Für Wasserläufe braucht es ein Geländemodell.' : wet.cross.length + wet.sinks.length ? 'Hier solltest du Wasser ableiten. Zuflüsse von außerhalb des geladenen Geländes fehlen.' : `Kein Fließweg mit mehr als ${WATER_MIN} m² Einzugsgebiet und keine Senke auf der Linie. Zuflüsse von außerhalb des geladenen Geländes fehlen.` }),
      ...(wet ? [...wet.cross.map(c => { const q = T.pipe(c.area, P.rain ?? 100); return row(`Wasserlauf bei ${num(c.s, 0)} m, ${num(c.area, 0)} m²`, q.dn ? `Rohr DN ${q.dn}` : 'Brücke oder Furt'); }), ...wet.sinks.map(c => row(`Senke bei ${num(c.s, 0)} m`, `${num(c.depth, 1)} m tief`))] : []), ...(steep.length ? [el('p', { textContent: 'Hier läuft Wasser den Trail entlang und wäscht ihn aus. Plane Querneigung, Wellen oder Ableitungen ein.' }), ...steep.map(c => row(`${num(c.from, 0)} bis ${num(c.to, 0)} m`, `bis ${num(c.grade * 100, 0)} % steil`))] : []));
    $('corners').replaceChildren(el('p', { textContent: cs.length ? 'Schräglage beim berechneten Tempo. Daraus formt der Planer Anlieger. 15° hält er dabei ohne Neigung für fahrbar.' : 'Keine Kurve unter 15 m Radius.' }),
      ...cs.map(c => el('div', {}, el('span', { textContent: `${num(c.from, 0)} bis ${num(c.to, 0)} m, ${c.side}, Radius ${num(c.r)} m` }), el('strong', { textContent: num(c.bank, 0) + '°' + (tiltOf(c) > 2 ? `, Anlieger ${num(tiltOf(c), 0)}°` : '') }))));
  }
  $('allBerm').onclick = () => { const q = T.bermIdeas(D, S); remember(); P.features.push(...q.map(e => e.f)); update(); note(`${q.length} Anlieger gesetzt, Neigung passend zum Tempo.`); };
  $('allSoft').onclick = () => { remember(); P.features.forEach((f, i) => { if (!T.isJump(f)) return; f.soft = 0.3; f.gap = T.fitGap(P, i) ?? f.gap; }); update(); note('Alle Landungen folgen jetzt der Flugbahn, die Weiten passen zum Tempo.'); };
  // Unter 4 km/h Spielraum entscheidet schon ein Windstoß oder ein nasser Boden
  const tightWindow = w => !w || (w.hi - w.lo) * 3.6 < 4;
  function editor() {
    const f = P.features[sel], box = $('editor'); box.replaceChildren(); if (!f || !D) return;
    const j = S.jumps.find(e => e.ft.idx === sel), w = windows.get(sel), cv = el('canvas'), dl = el('dl');
    const add = (a, b) => dl.append(el('div', {}, el('dt', { textContent: a }), el('dd', { textContent: b })));
    if (T.isJump(f)) { add('Passendes Tempo', w ? `${num(w.lo * 3.6, 0)}–${num(w.hi * 3.6, 0)} km/h` : 'keins'); if (j) { add('Absprung absolut', num(j.launch, 0) + '°'); const top = Math.max(...j.path.map(q => q.z)) - D.z[D.feats.find(e => e.idx === sel).i0]; add('Höchster Punkt', `${num(top)} m über Kante`); if (j.gforce) add('Druck im Absprung', num(j.gforce) + ' g'); } }
    const keys = f.type === 'berm' ? { h: ['Höhe der Wand (m)', 0.3, 2, 0.1], angle: ['Neigung (°)', 20, 60, 1], gap: ['Länge (m)', 3, 60, 0.5] } : f.type === 'roller' ? { h: ['Höhe (m)', 0.1, 2, 0.1], gap: ['Länge (m)', 1, 15, 0.1] } : f.type === 'drop' ? { ...FIELDS, angle: ['Absprungwinkel (°)', 0, 30, 1] } : { ...FIELDS };
    if (T.isJump(f)) { delete keys[f.soft > 0 ? 'landing' : 'soft']; const sh = D.feats.find(e => e.idx === sel).sh; if (sh.steep) add('Landung', `bis ${num(sh.steep, 0)}° steil`); }
    const pos = el('input', { id: 'fPos', type: 'range', min: 0, max: Math.floor(D.length), step: 0.5, value: f.s }), lab = el('label', { className: 'wide' }, `Position: ${num(f.s)} m`, pos); let started = false;
    pos.oninput = () => { if (!started) { remember(); started = true; } f.s = pos.valueAsNumber; lab.firstChild.data = `Position: ${num(f.s)} m`; update(false); drawJump(cv); }; pos.onchange = () => update();
    box.append(cv, dl, el('div', { className: 'fields' }, lab, ...Object.entries(keys).map(([k, d]) => field('f_' + k, d, f[k], v => { f[k] = v; }))));
    if (T.isJump(f) && tightWindow(w)) box.append(el('p', { className: 'bad', textContent: `${w ? `Der Sprung klappt nur in einem Bereich von ${num((w.hi - w.lo) * 3.6)} km/h.` : 'Der Sprung klappt bei keinem Tempo.'} Mehr Spielraum bringen eine höhere Landung, ein flacherer Absprung oder eine kürzere Weite.` }));
    const row = el('div', { className: 'row' });
    if (T.isJump(f)) { const c = el('input', { id: 'fSoft', type: 'checkbox', checked: f.soft > 0, onchange: () => { remember(); f.soft = c.checked ? 0.3 : 0; update(); if (f.soft && !D.feats.find(e => e.idx === sel)?.sh.steep) note('Für diese Maße gibt es keine passende Landekurve. Der Planer nimmt weiter die gerade Landung.'); } }); box.append(el('label', { className: 'check' }, c, 'Landung an die Flugbahn anpassen')); }
    if (T.isJump(f)) row.append(el('button', { textContent: 'Weite ans Tempo anpassen', onclick: () => { const g = T.fitGap(P, sel); if (g == null) return note('Hier passt keine Weite. Der Fahrer ist zu langsam oder der Platz reicht nicht.'); remember(); f.gap = g; update(); } }));
    row.append(el('button', { textContent: 'Entfernen', onclick: () => { remember(); P.features.splice(sel, 1); sel = -1; update(); } })); box.append(row);
    if (f.type === 'berm') { cv.remove(); const b = T.bermInfo(D, S, D.feats.find(e => e.idx === sel)); add('Radius', b.curve ? num(b.r) + ' m' : 'keine Kurve'); add('Tempo dort', kmh(b.v)); add('Trägt bis', b.curve ? kmh(Math.min(b.vMax, 22)) : '–'); add('Außenwand', b.side > 0 ? 'rechts' : 'links'); } else drawJump(cv);
  }
  // Die Linie wird minimal kürzer oder länger, Bauwerke behalten ihren Ort
  function editEase(v) { editLine(() => { P.ease = v; }, true); }
  function settings() {
    const r = P.rider;
    $('settings').replaceChildren(field('s_v0', ['Starttempo (km/h)', 0, 60, 1], Math.round(r.v0 * 3.6), v => { r.v0 = v / 3.6; }), field('s_vm', ['Höchsttempo, bremst ab (km/h)', 10, 80, 1], Math.round(r.vmax * 3.6), v => { r.vmax = v / 3.6; }),
      field('s_m', ['Fahrer mit Rad (kg)', 20, 180, 1], r.mass, v => { r.mass = v; }), field('s_c', ['Rollwiderstand (0,02 hart, 0,06 weich)', 0.005, 0.2, 0.0025], r.crr, v => { r.crr = v; }), field('s_a', ['Luftwiderstand cwA (m²)', 0.1, 1.2, 0.05], r.cda, v => { r.cda = v; }),
      field('s_p', ['Tretleistung (Watt, 0 = rollen)', 0, 600, 10], r.power || 0, v => { r.power = v; }), field('s_b', ['Anlieger höchstens (°, 0 = keine)', 0, 60, 1], P.maxBank ?? 35, v => { P.maxBank = v; }), field('s_e', ['Höchste Fallhöhe (m)', 0.2, 2, 0.1], P.maxEfh, v => { P.maxEfh = v; }), field('s_w', ['Trailbreite (m)', 0.4, 6, 0.1], P.width, v => { P.width = v; }), field('s_g', ['Boden glätten über (m)', 0, 40, 1], P.smoothing, v => { P.smoothing = v; }), field('s_k', ['Weiche Kurvenübergänge (m)', 0, 12, 0.5], P.ease ?? 0, v => editEase(v)), field('s_r', ['Starkregen für Rohre (mm/h)', 20, 300, 10], P.rain ?? 100, v => { P.rain = v; }));
  }

  // ---------- Bedienung ----------
  function setView(v) { view = v; document.body.classList.toggle('overview', !!stash); $('map').hidden = v !== 'map'; $('gl').hidden = v !== 'gl'; $('pov').hidden = v !== 'gl'; document.querySelectorAll('#views button').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === v)); paint(); }
  function setMode(m) { mode = m; segA = null; $('segBtn').setAttribute('aria-pressed', m === 'seg'); document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m)); paint(); }
  $('views').onclick = e => e.target.dataset.view && setView(e.target.dataset.view);
  $('modes').onclick = e => e.target.dataset.mode && setMode(e.target.dataset.mode);
  $('fit').onclick = fitView; $('undo').onclick = () => step(past, future); $('redo').onclick = () => step(future, past);
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/INPUT/.test(e.target.tagName)) { e.preventDefault(); e.shiftKey ? step(future, past) : step(past, future); } });
  $('name').onchange = e => { if (stash) return panel(); remember(); P.name = e.target.value.trim() || 'Mein Trail'; update(); };
  $('adders').append(...Object.entries(T.TYPES).map(([k, n]) => el('button', { textContent: n + ' +', onclick: () => {
    if (!D) return note('Zeichne zuerst eine Linie.');
    if (k === 'berm') { // in die Kurve an der markierten Stelle, sonst in die mit der größten Schräglage
      const q = T.bermIdeas(D, S), b = cursor == null ? q[0] : [...q].sort((a, c) => Math.abs(a.f.s - cursor) - Math.abs(c.f.s - cursor))[0]; if (!b) return note('Es gibt keine Kurve mehr, die beim berechneten Tempo einen Anlieger braucht.');
      remember(); P.features.push(b.f); sel = P.features.length - 1; update(); return select(sel, true);
    }
    remember(); const last = Math.max(0, ...D.feats.map(f => f.to)), f = { type: k, s: 0, ...T.DEFAULTS[k] }, sh = T.shape(f); if (T.isJump({ type: k })) f.soft = 0.3;
    f.s = Math.round(T.clamp(cursor ?? last + 5 - sh.from, -sh.from, Math.max(-sh.from, D.length - sh.to)) * 10) / 10;
    P.features.push(f); if (T.isJump({ type: k })) f.gap = T.fitGap(P, P.features.length - 1) ?? f.gap; sel = P.features.length - 1; update(); select(sel, true);
  } })));

  const ptrs = new Map();
  // Geländepunkt <-> Bildschirm, je nach Ansicht
  const place = (x, y) => { if (view === 'map') return toScr(x, y); const q = glv && glv.project(x, y, T.heightAt(P.terrain, x, y) + 0.4); return q ? [q[0] * $('view').clientWidth, q[1] * $('view').clientHeight] : [-999, -999]; };
  const ground = (x, y) => view === 'map' ? toWorld(x, y) : glv && glv.pick(x / $('view').clientWidth, y / $('view').clientHeight, P.terrain);
  const hit = (x, y, r = 18) => { let b = -1, m = r; P.points.forEach((p, i) => { const [a, c] = place(p.x, p.y), d = Math.hypot(a - x, c - y); if (d < m) { m = d; b = i; } }); return b; };
  const loc = e => { const r = $('view').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function zoomMap(f, x, y) { const [a, b] = toWorld(x, y); cam.k = T.clamp(cam.k * f, 0.05, 80); const [c, d] = toWorld(x, y); cam.x += a - c; cam.y += b - d; }
  for (const c of [$('map'), $('gl')]) {
    c.onpointerdown = e => { c.setPointerCapture(e.pointerId); const q = loc(e); ptrs.set(e.pointerId, q); if (ptrs.size === 1) drag = { q, moved: false, point: mode === 'move' && !pov && e.button === 0 ? hit(...q, e.pointerType === 'touch' ? 26 : 18) : -1, button: e.button, shove: e.pointerType === 'mouse' && e.button !== 2 && !e.shiftKey }; else if (drag && drag.point < 0) drag.moved = true; };
    c.onpointermove = e => {
      if (!ptrs.has(e.pointerId) || !drag) return; const q = loc(e), o = ptrs.get(e.pointerId), dx = q[0] - o[0], dy = q[1] - o[1];
      if (ptrs.size === 2 && drag.point < 0) {
        const other = [...ptrs].find(([k]) => k !== e.pointerId)[1], f = Math.hypot(q[0] - other[0], q[1] - other[1]) / (Math.hypot(o[0] - other[0], o[1] - other[1]) || 1);
        if (view === 'map') { cam.x -= dx / 2 / cam.k; cam.y += dy / 2 / cam.k; zoomMap(f, (q[0] + other[0]) / 2, (q[1] + other[1]) / 2); } else { glv.pan(dx / 2, dy / 2); glv.cam.dist = T.clamp(glv.cam.dist / f, 4, 6000); }
        ptrs.set(e.pointerId, q); return paint();
      }
      if (!drag.moved && Math.hypot(q[0] - drag.q[0], q[1] - drag.q[1]) < 5) return;
      if (!drag.moved) { drag.moved = true; if (drag.point >= 0) remember(); }
      ptrs.set(e.pointerId, q);
      if (drag.point >= 0) { const w = ground(...q); if (w) editLine(() => { P.points[drag.point] = inside(...w); }, false); }
      else if (view === 'gl') { if (drag.shove) glv.pan(dx, dy); else { glv.cam.yaw -= dx * 0.007; glv.cam.pitch = T.clamp(glv.cam.pitch + dy * 0.006, 0.05, 1.55); } paint(); }
      else { cam.x -= dx / cam.k; cam.y += dy / cam.k; paint(); }
    };
    c.onpointerup = c.onpointercancel = e => {
      const d = drag; ptrs.delete(e.pointerId); if (ptrs.size || !d) return; drag = null;
      if (d.point >= 0 && d.moved) return update();
      if (d.moved || pov || d.button || e.type === 'pointercancel') return;
      const w = ground(...d.q); if (!w) return;
      if (mode === 'seg') return segClick(w);
      if (stash) { const t = P.terrain, g = Gpx.fromUtm(t.x0 % 1e6 + w[0], t.y0 + w[1], t.zone); return loadArea({ ...g, name: '' }); }
      const h = hit(...d.q); const [x, y] = w, px = D ? (() => { const n = nearest(x, y), a = place(D.x[n.i], D.y[n.i]); return Math.hypot(a[0] - d.q[0], a[1] - d.q[1]); })() : 0;
      if (mode === 'draw') { remember(); editLine(() => P.points.push(inside(x, y)), true); }
      else if (mode === 'del' && h >= 0) { remember(); editLine(() => P.points.splice(h, 1), true); }
      else if (mode === 'add' && D) {
        const n = nearest(x, y); if (px > 25) return note('Tippe näher an die Linie.');
        const after = P.points.filter(p => nearest(p.x, p.y).i <= n.i).length; remember(); editLine(() => P.points.splice(T.clamp(after, 1, P.points.length - 1), 0, inside(x, y)), true);
      } else if (mode === 'move' && D) { const n = nearest(x, y); cursor = px < 20 ? n.i * DS : null; paint(); }
    };
    c.oncontextmenu = e => e.preventDefault();
    c.addEventListener('wheel', e => { e.preventDefault(); const f = Math.exp(-e.deltaY * 0.0015); if (view === 'map') zoomMap(f, ...loc(e)); else glv.cam.dist = T.clamp(glv.cam.dist / f, 4, 6000); paint(); }, { passive: false });
  }
  const inside = (x, y) => ({ x: T.clamp(x, 0, (P.terrain.nx - 1) * P.terrain.cell), y: T.clamp(y, 0, (P.terrain.ny - 1) * P.terrain.cell) });
  $('chart').onpointerdown = $('chart').onpointermove = e => { if (!chartX || (e.type === 'pointermove' && !e.buttons)) return; cursor = chartX(e.offsetX); paint(); };

  // Fahrt abspielen
  function at(t) { const p = S.path; let a = 0, b = p.length - 1; while (b - a > 1) { const m = (a + b) >> 1; p[m].t <= t ? a = m : b = m; } const u = T.clamp((t - p[a].t) / (p[b].t - p[a].t || 1), 0, 1), l = k => p[a][k] + (p[b][k] - p[a][k]) * u; return { s: l('s'), z: l('z'), v: l('v'), air: p[a].air && p[b].air }; }
  let playing = false;
  $('play').onclick = () => {
    if (playing) { playing = false; return; } if (!S) return;
    playing = true; $('play').textContent = 'Anhalten'; const t0 = performance.now();
    const f = now => { rideT = Math.max(0, now - t0) / 1000; if (!playing || !S || rideT > S.time) { playing = false; rideT = null; eyeZ = null; $('play').textContent = 'Fahrt abspielen'; paint(); return; } draw(); requestAnimationFrame(f); }; requestAnimationFrame(f);
  };

  // ---------- Dateien ----------
  const picked = (id, fn) => { $(id).onchange = async e => { const fs = [...e.target.files]; e.target.value = ''; if (!fs.length) return; try { await fn(fs); } catch (err) { note(err.message || 'Die Datei konnte nicht gelesen werden.'); } }; };
  picked('fTerrain', async fs => {
    closeOverview();
    if (fs.some(f => /\.(tiff?|zip|la[sz])$/i.test(f.name))) throw new Error('Bitte entpackte ASC- oder XYZ-Dateien wählen. GeoTIFF lässt sich mit QGIS umwandeln.');
    note('Gelände wird gelesen …'); await new Promise(r => setTimeout(r, 30));
    const gs = []; for (const f of fs) gs.push(T.parseTerrain(await f.text()));
    const t = T.mergeGrids(gs); t.zone = t.x0 > 1e6 ? Math.floor(t.x0 / 1e6) : P.terrain.zone || 32; adopt(t);
  });
  function adopt(t) {
    keepPlan(); const old = P.terrain; remember();
    const pre = t.x0 > 1e6 && old.x0 < 1e6 ? Math.floor(t.x0 / 1e6) * 1e6 : 0, dx = old.x0 + pre - t.x0, dy = old.y0 - t.y0, mv = p => ({ ...p, x: p.x + dx, y: p.y + dy }), W = (t.nx - 1) * t.cell, H = (t.ny - 1) * t.cell;
    const pts = P.points.map(mv), out = old.demo || pts.some(p => p.x < 0 || p.y < 0 || p.x > W || p.y > H);
    const had = !old.demo && P.points.length; P.terrain = t; P.measured = out ? [] : (P.measured || []).map(mv); P.points = out ? [] : pts; if (out) { P.features = []; delete P.seg; } if (old.demo) P.name = 'Mein Trail';
    sel = -1; cursor = null; terrainChanged(); update();
    note(out && had ? 'Gelände geladen. Die bisherige Linie liegt nicht vollständig darin und wurde entfernt. Mit „Rückgängig“ kommt sie zurück.' : 'Gelände geladen.' + (out ? ' Lade jetzt deine GPX-Fahrten oder zeichne eine Linie.' : ''));
  }

  let imp = null;
  picked('fGpx', async fs => {
    const zip = fs.find(f => /\.zip$/i.test(f.name)); if (zip) return loadExport(zip);
    const raw = []; for (const f of fs) if (Rides.isTrack(f.name)) raw.push(...await Rides.parse(f.name, new Uint8Array(await f.arrayBuffer()))); else raw.push(...Gpx.parseGpx(await f.text()));
    if (!raw.length) throw new Error('In der Datei wurde keine Fahrt mit GPS-Punkten gefunden.');
    const km = p => { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot((p[i].lon - p[i - 1].lon) * 70000, (p[i].lat - p[i - 1].lat) * 111200); return l; };
    if (raw.some(t => km(t.pts) > 5000)) return addTours(raw);
    closeOverview(); choose(raw);
  });
  // Ganze Touren werden nicht selbst zur Strecke: als Linien zeigen, das Trailstück wird danach im Ausschnitt übernommen
  async function addTours(raw) {
    const known = new Set(rides.map(r => r.t0 + '/' + r.n)), neu = raw.map(Rides.pack).filter(r => !known.has(r.t0 + '/' + r.n));
    rides = [...rides, ...neu]; ridePaths = { of: null }; ridesOn = true; $('ridesBtn').setAttribute('aria-pressed', true); rideText();
    const d = await db; if (d) try { d.transaction('kv', 'readwrite').objectStore('kv').put(rides, 'rides'); rideState({ dirty: true }); syncSoon(); } catch { /* bleibt bis zum Neuladen */ }
    const t = P.terrain;
    if (t.zone && !t.demo && raw.some(q => Rides.clip(Rides.pack(q), bounds(t)).length)) { texture(); paint(); }
    else { const p = raw[0].pts[raw[0].pts.length >> 1]; await openOverview({ lat: p.lat, lon: p.lon, name: 'deine Fahrten' }, false); }
    setMode('seg'); note('Deine Fahrten sind die pinken Linien. Zoome heran und klicke auf den Start deines Segments, dann auf das Ziel.');
  }
  // Strava-Komplettexport: Fahrten im Umkreis von 25 km um die aktuelle Gegend merken (nur in diesem Browser)
  async function loadExport(f) {
    const t = P.terrain, h = home(), mid = t.zone && !t.demo ? Gpx.fromUtm(t.x0 % 1e6 + (t.nx - 1) * t.cell / 2, t.y0 + (t.ny - 1) * t.cell / 2, t.zone) : h; if (!mid) throw new Error('Öffne zuerst deine Gegend, zum Beispiel über „Umkreis 20 km“. Der Planer übernimmt nur Fahrten von dort.');
    $('rideInfo').textContent = 'Export wird gelesen …'; let r;
    try { r = await Rides.fromZip(f, mid, 25000, (a, b, n) => { $('rideInfo').textContent = `${num(a, 0)} von ${num(b, 0)} Fahrten geprüft, ${num(n, 0)} in deiner Gegend`; }); } catch (e) { rideText(); throw e; }
    rides = r.rides.map(Rides.pack); ridePaths = { of: null }; ridesOn = rides.length > 0; $('ridesBtn').setAttribute('aria-pressed', ridesOn); rideText(); texture(); paint();
    const d = await db; if (d) try { d.transaction('kv', 'readwrite').objectStore('kv').put(rides, 'rides'); rideState({ dirty: true }); syncSoon(); } catch { note('Die Fahrten konnten nicht gespeichert werden. Nach dem Neuladen musst du den Export noch einmal wählen.'); }
    if (rides.length) setMode('seg');
    note(rides.length ? `${num(rides.length, 0)} Fahrten aus deiner Gegend gefunden. Zoome heran und klicke auf den Start deines Segments.${r.bad ? ` ${num(r.bad, 0)} Dateien waren nicht lesbar.` : ''}` : 'In deiner Gegend gibt es in diesem Export keine Fahrten.');
  }
  function rideText() { $('rideBox').hidden = $('ridesBtn').hidden = $('segBtn').hidden = !rides.length; $('rideInfo').textContent = rides.length ? `${num(rides.length, 0)} Fahrten gespeichert${cfg ? '' : ', nur in diesem Browser'}.` : ''; }
  $('ridesBtn').onclick = () => { ridesOn = !ridesOn; $('ridesBtn').setAttribute('aria-pressed', ridesOn); texture(); paint(); };

  // ---------- Segmente: kurze Stücke aus langen Touren, jedes mit eigener Planung ----------
  let segs = [], dead = {}, ridesFrom = 0, segA = null, segNew = null;
  const segPath = { of: null };
  async function keepSegs(remote) { segPath.of = null; if (!remote) syncSoon(); const d = await db; if (d) try { d.transaction('kv', 'readwrite').objectStore('kv').put({ segs, dead, ridesFrom }, 'segments'); } catch { note('Die Segmente konnten nicht gespeichert werden.'); } }
  // Aktuelle Planung im zugehörigen Segment ablegen
  const planOf = () => { const t = P.terrain; return { ...JSON.parse(JSON.stringify({ ...P, terrain: null })), x0: t.x0 % 1e6, y0: t.y0, map: t.map && !t.map.url ? { key: t.map.key, chosen: t.map.chosen } : null }; };
  let asOpened = ''; // Stand beim Öffnen: nur echte Änderungen zählen als neue Fassung
  function keepPlan() { const g = !stash && segs.find(q => q.id === P.seg); if (!g) return; const plan = planOf(), now = Sync.canon(plan); if (now === asOpened) return; asOpened = now; g.plan = plan; g.saved = Date.now(); g.name = P.name; if (D) g.len = D.length; keepSegs(); }
  // Auch ein gezeichneter Trail kommt in die Liste, damit er auf allen Geräten da ist
  function ownTrail() { const t = P.terrain; if (stash || P.seg || t.demo || !t.zone || P.points.length < 2 || !D || (drag && drag.moved)) return; P.seg = Date.now().toString(36); segs.push({ id: P.seg, zone: t.zone, name: P.name, len: D.length, runs: 0, saved: Date.now(), time: 0, points: P.points.map(p => ({ x: p.x + t.x0 % 1e6, y: p.y + t.y0 })), measured: [] }); asOpened = ''; keepSegs(); }
  $('segBtn').onclick = $('segAdd').onclick = () => { if (!rides.length) return note('Lade zuerst deine Fahrten über „GPX oder Strava laden“.'); const on = mode !== 'seg'; if (on && !ridesOn) $('ridesBtn').click(); if (pov) $('pov').click(); setMode(on ? 'seg' : 'move'); scrollTo({ top: 0 }); };
  function segClick(w) {
    const t = P.terrain, e0 = t.x0 % 1e6, px = view === 'gl' ? glv.cam.dist * 0.9 / $('view').clientHeight : 1 / cam.k, hit = Rides.nearest(rides, Gpx.fromUtm(e0 + w[0], t.y0 + w[1], t.zone), Math.max(15, px * 22));
    if (!hit) return note('Klicke näher an eine pinke Linie.');
    if (!segA) { segA = hit; $('note').hidden = true; return paint(); }
    const find = (a, b) => rides.map(r => { const q = Rides.between(r, a, b); return q && Rides.part(r, q.i, q.j); }).filter(Boolean); let raw = find(segA, hit), turned = false; if (!raw.length) { raw = find(hit, segA); turned = raw.length > 0; }
    if (!raw.length) return note('Von diesem Start aus führt keine deiner Fahrten in höchstens 5 km dorthin. Klicke auf ein anderes Ziel.');
    try {
      const zone = Gpx.zoneOf(segA.lon), o = Gpx.toUtm(segA.lat, segA.lon, zone), tr = raw.slice(0, 40).map(q => Gpx.localize(q, { zone, add: 0 }, o.x, o.y)).filter(q => q.len > 20), by = tr.map((q, i) => [q.len, i]).sort((a, b) => a[0] - b[0]), lead = by[by.length >> 1][1], m = Gpx.merge(tr, lead), up = p => ({ ...p, x: p.x + o.x, y: p.y + o.y }), times = tr.map(q => q.dur).filter(v => v > 0).sort((a, b) => a - b);
      segNew = { id: Date.now().toString(36), zone, len: m.line.length * 2, runs: raw.length, saved: Date.now(), time: times[times.length >> 1] || 0, points: m.points.map(up), measured: m.line.filter(p => Number.isFinite(p.v)).map(p => { const q = up(p); return { x: q.x, y: q.y, v: p.v }; }) };
      segA = null; $('segName').value = `Segment ${segs.length + 1}`; $('segInfo').textContent = `${num(segNew.len, 0)} m, gemittelt aus ${segNew.runs} ${segNew.runs === 1 ? 'Durchfahrt' : 'Durchfahrten'}${segNew.time ? `, typische Zeit ${num(segNew.time, 0)} s` : ''}.${turned ? ' Start und Ziel sind getauscht, weil du in der anderen Richtung fährst.' : ''}`; $('segDlg').showModal(); $('segName').select(); paint();
    } catch (e) { segA = null; note(e.message); paint(); }
  }
  const segStore = () => { segNew.name = $('segName').value.trim().slice(0, 60) || 'Segment'; segs.push(segNew); keepSegs(); const g = segNew; segNew = null; $('segDlg').close(); segList(); texture(); paint(); return g; };
  $('segOpen').onclick = () => openSeg(segStore()); $('segMore').onclick = () => { segStore(); note('Gespeichert. Klicke auf den Start des nächsten Segments.'); }; $('segNo').onclick = () => { segNew = null; $('segDlg').close(); };
  function dropOpen() { delete P.seg; P.points = []; P.features = []; P.measured = []; sel = -1; cursor = null; update(); }
  function segList() {
    $('segCount').textContent = segs.length ? ` (${segs.length})` : ''; $('segHelp').hidden = segs.length > 0;
    $('segs').replaceChildren(...segs.map(g => { const b = el('button', { onclick: () => openSeg(g) }, el('strong', { textContent: g.name }), el('small', { textContent: `${num(g.len, 0)} m, ${g.runs ? `${g.runs} ${g.runs === 1 ? 'Durchfahrt' : 'Durchfahrten'}` : 'eigene Linie'}${g.plan && g.plan.features.length ? `, ${g.plan.features.length} ${g.plan.features.length === 1 ? 'Bauwerk' : 'Bauwerke'}` : ''}` })); b.setAttribute('aria-pressed', !stash && P.seg === g.id);
      const x = el('button', { className: 'x', textContent: 'Löschen', onclick: () => { if (x.dataset.sure) { segs = segs.filter(q => q !== g); dead[g.id] = Date.now(); keepSegs(); if (P.seg === g.id && !stash) dropOpen(); segList(); texture(); paint(); } else { x.dataset.sure = 1; x.textContent = 'Wirklich?'; setTimeout(() => { delete x.dataset.sure; x.textContent = 'Löschen'; }, 4000); } } }); return el('div', {}, b, x); }));
  }
  async function openSeg(g) {
    keepPlan(); note(`${g.name} wird geöffnet …`); const q = g.plan && g.plan.points.length ? JSON.parse(JSON.stringify(g.plan)) : null, pts = q ? q.points.map(p => ({ x: p.x + q.x0, y: p.y + q.y0 })) : g.points, xs = pts.map(p => p.x), ys = pts.map(p => p.y); if (!pts.length) return note('Dieses Segment hat keine Linie mehr.');
    const pad = a => Math.max(300, 600 - (Math.max(...a) - Math.min(...a)) / 2), X = pad(xs), Y = pad(ys);
    try {
      const t = await Maps.terrain(Maps.frame(Math.min(...xs) - X, Math.min(...ys) - Y, Math.max(...xs) + X, Math.max(...ys) + Y, g.zone)), mv = p => ({ ...p, x: p.x - t.x0, y: p.y - t.y0 }); t.map = q && q.map && Maps.BASE[q.map.key] ? { ...q.map } : firstMap(t);
      closeOverview(); keepPlan(); remember(); const old = P;
      if (q) { const { x0, y0, map, ...rest } = q, sh = p => ({ ...p, x: p.x + x0 - t.x0, y: p.y + y0 - t.y0 }); P = { ...rest, terrain: t, points: q.points.map(sh), measured: (q.measured || []).map(sh) }; }
      else { P = { ...old, rider: { ...old.rider }, terrain: t, name: g.name, seg: g.id, points: g.points.map(mv), features: [], measured: g.measured.map(mv) }; const v = P.measured.slice(0, 5); if (v.length) P.rider.v0 = Math.round(v.reduce((a, b) => a + b.v, 0) / v.length * 10) / 10; }
      sel = -1; cursor = null; segPath.of = null; ridesOn = false; $('ridesBtn').setAttribute('aria-pressed', false); setMode('move'); setView('gl'); terrainChanged(); update(); asOpened = Sync.canon(planOf()); segList(); note(`${g.name} ist geöffnet. Zieh die Punkte zurecht und setze deine Sprünge.`);
    } catch (e) { note(e.message); }
  }
  db.then(d => { if (!d) return; try { const q = d.transaction('kv').objectStore('kv').get('segments'); q.onsuccess = () => { const v = q.result; if (v) { segs = Array.isArray(v) ? v : v.segs; dead = v.dead || {}; ridesFrom = v.ridesFrom || 0; segList(); texture(); paint(); } startSync(); }; } catch { /* keine Segmente */ } });
  // Segmente aus einer Datei übernehmen. Gibt es eines schon, gewinnt die zuletzt geänderte Fassung.
  function takeSegs(list, gone = {}, remote = false) {
    let again = null; for (const [id, t] of Object.entries(gone || {})) if (Number.isFinite(t) && !(dead[id] >= t)) dead[id] = t;
    const fin = (...a) => a.every(Number.isFinite), pt = p => p && fin(p.x, p.y), types = Object.keys(T.TYPES); let n = 0; keepPlan();
    for (const g of Array.isArray(list) ? list : []) {
      if (!g || typeof g.id !== 'string' || !fin(g.zone, g.len) || !Array.isArray(g.points) || !g.points.every(pt)) continue; const q = g.plan;
      const ok = q && fin(q.x0, q.y0, q.width, q.smoothing, q.maxEfh) && Array.isArray(q.points) && q.points.every(pt) && Array.isArray(q.features) && q.features.every(e => e && types.includes(e.type) && fin(e.s, ...Object.keys(T.DEFAULTS[e.type]).map(k => e[k]))) && q.rider && fin(q.rider.mass, q.rider.cda, q.rider.crr, q.rider.v0, q.rider.vmax);
      const s = { ...g, name: String(g.name).slice(0, 60), runs: Number(g.runs) || 1, saved: Number(g.saved) || 0, measured: Array.isArray(g.measured) ? g.measured.filter(pt) : [], plan: ok ? { ...q, name: String(q.name).slice(0, 60) } : undefined }, i = segs.findIndex(e => e.id === g.id); if (dead[g.id] >= s.saved) continue;
      if (i < 0) segs.push(s); else if (s.saved > (segs[i].saved || 0) || (remote && s.saved === (segs[i].saved || 0) && Sync.canon(s) !== Sync.canon(segs[i]))) { segs[i] = s; if (P.seg === g.id && !stash) again = s; } else continue; n++;
    }
    const off = segs.filter(q => dead[q.id] >= (q.saved || 0)); if (off.length) { segs = segs.filter(q => !off.includes(q)); if (!stash && off.some(q => q.id === P.seg)) dropOpen(); }
    if (n || off.length) { keepSegs(remote); segList(); texture(); paint(); }
    if (again) { asOpened = Sync.canon(planOf()); openSeg(again); } // Fassung vom anderen Gerät zeigen
    return n;
  }
  // ---------- Abgleich zwischen Geräten ----------
  const CFG = 'trail-planer-abgleich'; let cfg = null, syncTimer = 0, syncBusy = false, syncAgain = false, lastSync = 0, seen = {};
  try { cfg = JSON.parse(localStorage.getItem(CFG)); } catch { cfg = null; }
  const syncSoon = () => { if (!cfg) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 4000); };
  const say = (t, bad = false) => { $('syncState').textContent = t; $('syncState').className = bad ? 'bad' : ''; };
  function syncView() { rideText(); $('syncOff').hidden = !!cfg; $('syncOn').hidden = !cfg; if (!cfg) { $('syncQr').hidden = true; say(''); } }
  async function syncNow() {
    if (!cfg || nonlocal) return; if (syncBusy) { syncAgain = true; return; } syncBusy = true; say('Wird abgeglichen …'); const c = Sync.client(cfg), enc = new TextEncoder(), dec = new TextDecoder();
    try {
      for (let round = 0; ; round++) try {
        const files = await c.list(), sha = files.get('segmente.json'), rs = files.get('fahrten.gz');
        if (sha && seen.seg !== sha) {
          let there; try { there = JSON.parse(dec.decode(await c.read(sha))); } catch (e) { if (e.code) throw e; there = {}; }
          if (there.fahrtenAb > ridesFrom) { ridesFrom = there.fahrtenAb; rides = []; rideState({ dirty: false }); await putRides(); }
          takeSegs(there.segmente, there.geloescht, true); seen = { seg: sha, text: Sync.canon(there) };
        }
        const data = { format: 'trail-planer-segmente', segmente: [...segs].sort((a, b) => a.id < b.id ? -1 : 1), geloescht: dead, fahrtenAb: ridesFrom }, text = Sync.canon(data);
        if (text !== seen.text && (sha || segs.length || rides.length)) seen = { seg: await c.write('segmente.json', enc.encode(text), sha), text };
        if (rs && rideState().sha !== rs) {
          const far = await Sync.unpackRides(await c.read(rs)); let dirty = far.from < ridesFrom;
          if (!dirty) { const n = rides.length, keys = new Set(far.rides.map(Sync.rideKey)); rides = Sync.mergeRides(rides, far.rides); if (rides.length !== n) await putRides(); dirty = Sync.newest(rides).some(q => !keys.has(Sync.rideKey(q))); }
          rideState({ sha: rs, dirty });
        }
        if (rideState().dirty && (rides.length || rs)) rideState({ sha: await c.write('fahrten.gz', await Sync.packRides(rides, ridesFrom), rs), dirty: false });
        break;
      } catch (e) { if ((e.code === 409 || e.code === 422) && round < 4) { await new Promise(r => setTimeout(r, 600 * (round + 1))); continue; } throw e; }
      lastSync = Date.now(); say(`Abgeglichen um ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}: ${segs.length} Trails, ${rides.length} Fahrten.`);
    } catch (e) { say(e.code === 'offline' ? 'Offline. Der Abgleich folgt, sobald wieder Internet da ist.' : `Abgleich nicht möglich: ${e.message}`, e.code !== 'offline'); }
    finally { syncBusy = false; if (syncAgain) { syncAgain = false; syncSoon(); } }
  }
  // Stand der Fahrten-Datei merken, damit sie nicht bei jedem Start neu geladen wird
  const rideState = v => { let q = {}; try { q = JSON.parse(localStorage.getItem(CFG + '-fahrten')) || {}; if (v) localStorage.setItem(CFG + '-fahrten', JSON.stringify(q = { ...q, ...v })); } catch { /* egal */ } return q; };
  async function putRides() { ridePaths = { of: null }; rideText(); texture(); paint(); const d = await db; if (d) try { d.transaction('kv', 'readwrite').objectStore('kv').put(rides, 'rides'); } catch { /* nur bis zum Neuladen */ } }
  async function connect(c) {
    say('Verbindung wird geprüft …'); $('syncGo').disabled = true;
    try { await Sync.client(c).check(); cfg = c; localStorage.setItem(CFG, JSON.stringify(c)); seen = {}; rideState({ sha: '', dirty: rides.length > 0 }); syncView(); await syncNow(); note('Dieses Gerät ist verbunden. Ab jetzt wird automatisch abgeglichen.'); } catch (e) { say(e.message, true); } finally { $('syncGo').disabled = false; }
  }
  $('syncGo').onclick = () => { const repo = $('syncRepo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''), token = $('syncToken').value.trim(); if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return say('Das Repo braucht die Form name/trail-daten.', true); if (!/^\w{20,255}$/.test(token)) return say('Füge den Schlüssel vollständig ein. Er beginnt mit github_pat_.', true); $('syncToken').value = ''; connect({ repo, token }); };
  $('syncNow').onclick = () => { seen = {}; syncNow(); };
  $('syncCut').onclick = () => { cfg = null; localStorage.removeItem(CFG); syncView(); note('Dieses Gerät ist getrennt. Deine Trails bleiben hier gespeichert.'); };
  $('syncAdd').onclick = () => { const b = $('syncQr'); if (!b.hidden) { b.hidden = true; return; } const q = qrcode(0, 'M'); q.addData(Sync.link(location.origin + location.pathname, cfg)); q.make(); const n = q.getModuleCount(), k = 5, c = $('qr'), g = c.getContext('2d'); c.width = c.height = (n + 8) * k; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 4) * k, (y + 4) * k, k, k); b.hidden = false; };
  $('syncCopy').onclick = async () => { try { await navigator.clipboard.writeText(Sync.link(location.origin + location.pathname, cfg)); note('Link kopiert. Er enthält deinen Schlüssel, schick ihn nur dir selbst.'); } catch { note('Kopieren ist hier nicht möglich. Nutze den QR-Code.'); } };
  function startSync() {
    const m = /^([\w-]+)\.github\.io$/.exec(location.hostname); if (m) $('syncRepo').value = `${m[1]}/trail-daten`;
    $('syncBox').hidden = nonlocal; syncView(); const c = Sync.fromLink(location.hash);
    if (/^#koppeln=/.test(location.hash)) { history.replaceState(null, '', location.pathname); if (c && !nonlocal) { $('syncBox').open = true; return connect(c); } note('Der Kopplungslink ist unvollständig. Scanne den QR-Code noch einmal.'); }
    if (cfg) syncNow();
  }
  document.addEventListener('visibilitychange', () => { if (!cfg) return; if (document.visibilityState === 'visible') { if (Date.now() - lastSync > 15000) syncNow(); } else { keepPlan(); clearTimeout(syncTimer); syncNow(); } });
  addEventListener('online', () => cfg && syncNow());
  setInterval(() => { if (cfg && document.visibilityState === 'visible' && Date.now() - lastSync > 60000) syncNow(); }, 20000);

  $('segSave').onclick = () => { keepPlan(); if (!segs.length) return note('Es gibt noch keine Segmente.'); const d = new Date(), p = v => String(v).padStart(2, '0'); offer('.json', JSON.stringify({ format: 'trail-planer-segmente', segmente: segs }), 'application/json', `Trail-Segmente-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`); };
  picked('fSeg', async ([f]) => { let q; try { q = JSON.parse(await f.text()); } catch { q = null; } if (!q || !Array.isArray(q.segmente)) throw new Error('In dieser Datei sind keine Segmente.'); const n = takeSegs(q.segmente); note(n ? `${n} ${n === 1 ? 'Segment' : 'Segmente'} übernommen. Tippe unter „Meine Segmente“ auf eines, um es zu öffnen.` : 'Alle Segmente aus der Datei sind hier schon auf dem neuesten Stand.'); });
  $('rideDel').onclick = async () => { rides = []; ridesFrom = Date.now(); rideState({ dirty: true }); keepSegs(); ridesOn = false; ridePaths = { of: null }; rideText(); texture(); paint(); const d = await db; if (d) d.transaction('kv', 'readwrite').objectStore('kv').delete('rides'); note('Die gespeicherten Fahrten sind aus diesem Browser gelöscht.'); };
  db.then(d => { if (!d) return; try { const q = d.transaction('kv').objectStore('kv').get('rides'); q.onsuccess = () => { if (Array.isArray(q.result)) { rides = q.result; rideText(); } }; } catch { /* keine Fahrten */ } });
  function choose(raw) {
    if (!raw.length) throw new Error('In der Datei wurde keine Fahrt mit GPS-Punkten gefunden.');
    const real = !P.terrain.demo && !P.terrain.coarse; let pr = Gpx.projection(real ? P.terrain : null, raw); const use = real && pr.inside; if (!use) pr = Gpx.projection(null, raw);
    const p0 = raw[0].pts[0], o = use ? { x: P.terrain.x0, y: P.terrain.y0 } : Gpx.toUtm(p0.lat, p0.lon, pr.zone), tracks = raw.map(t => Gpx.localize(t, pr, o.x, o.y)).filter(t => t.len > 10);
    if (!tracks.length) throw new Error('Die Fahrten sind kürzer als 10 m.');
    const by = tracks.map((t, i) => [t.len, i]).sort((a, b) => a[0] - b[0]);
    imp = { tracks, on: tracks.map(() => true), lead: by[by.length >> 1][1], use, o, zone: pr.zone, miss: real && !use }; $('onlineRow').hidden = use || nonlocal; $('from').value = 0; $('to').value = Math.min(100, Math.floor(4900 / tracks[imp.lead].len * 200) / 2);
    // Bei vielen Fahrten nur die anhaken, die mindestens 60 % der Leitfahrt mitfahren
    const many = tracks.length > 5, same = () => tracks.forEach((t, i) => { imp.on[i] = i === imp.lead || Gpx.overlap(tracks[imp.lead], t) > 0.6; $('tOn' + i).checked = imp.on[i]; });
    $('tracks').replaceChildren(...tracks.map((t, i) => {
      const cb = el('input', { type: 'checkbox', checked: true, id: 'tOn' + i, onchange: () => { imp.on[i] = cb.checked || i === imp.lead; cb.checked = imp.on[i]; merged(); } });
      const ra = el('input', { type: 'radio', name: 'lead', id: 'tLead' + i, checked: i === imp.lead, onchange: () => { imp.lead = i; imp.on[i] = true; cb.checked = true; $('from').value = 0; $('to').value = Math.min(100, Math.floor(4900 / t.len * 200) / 2); if (many) same(); merged(); } });
      return el('div', {}, el('label', {}, cb, el('span', { textContent: `${t.name}, ${num(t.len, 0)} m${t.dur > 0 ? `, ${num(t.dur, 0)} s` : ''}` })), el('label', {}, ra, 'Leitfahrt'));
    }));
    if (many) same();
    $('dlg').returnValue = ''; $('dlg').showModal(); merged();
  }
  function merged() {
    let a = +$('from').value / 100, b = +$('to').value / 100; const L = imp.tracks[imp.lead].len;
    $('oFrom').textContent = num(a * L, 0) + ' m'; $('oTo').textContent = num((1 - b) * L, 0) + ' m';
    const on = imp.tracks.filter((_, i) => imp.on[i]), lead = imp.tracks.slice(0, imp.lead).filter((_, i) => imp.on[i]).length;
    let msg = ''; imp.res = null; try { imp.res = Gpx.merge(on, lead, a, b); } catch (e) { msg = e.message; }
    if (imp.res) msg = `${num(imp.res.line.length * 2, 0)} m Linie aus ${imp.res.runs} ${imp.res.runs === 1 ? 'Fahrt' : 'Fahrten'}. ` + (imp.use ? 'Die Höhen kommen aus dem Geländemodell.' : (imp.miss ? 'Die Fahrten liegen nicht im geladenen Geländemodell. ' : '') + (wantOnline() ? 'Die Höhen lädt der Planer aus dem Internet.' : 'Die Höhen kommen aus dem GPS und sind nur grob.')) + ' Die bisherige Linie mit ihren Sprüngen wird ersetzt.';
    $('dlgInfo').textContent = msg; $('take').disabled = !imp.res;
    const c = $('preview'), g = fitCanvas(c), all = imp.tracks.flatMap(t => t.pts), mm = k => all.reduce((r, p) => [Math.min(r[0], p[k]), Math.max(r[1], p[k])], [Infinity, -Infinity]), [x0, x1] = mm('x'), [y0, y1] = mm('y');
    const k = Math.min((c.clientWidth - 20) / (x1 - x0 || 1), (c.clientHeight - 20) / (y1 - y0 || 1)), X = p => c.clientWidth / 2 + (p.x - (x0 + x1) / 2) * k, Y = p => c.clientHeight / 2 - (p.y - (y0 + y1) / 2) * k;
    c.onclick = e => { let b = -1, m = 25; imp.tracks.forEach((t, i) => t.pts.forEach(p => { const d = Math.hypot(X(p) - e.offsetX, Y(p) - e.offsetY); if (d < m - 0.01) { m = d; b = i; } })); if (b >= 0) $('tLead' + b).click(); };
    const ln = (pts, col, w) => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(X(p), Y(p)) : g.moveTo(X(p), Y(p))); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
    imp.tracks.forEach((t, i) => ln(t.pts, imp.on[i] ? css('--soil') : css('--line'), 1)); if (imp.res) { ln(imp.res.line, css('--tape'), 3); g.beginPath(); g.arc(X(imp.res.line[0]), Y(imp.res.line[0]), 6, 0, 7); g.fillStyle = css('--ink'); g.fill(); }
  }
  let mergeTimer = 0; $('from').oninput = $('to').oninput = () => { const L = imp.tracks[imp.lead].len; $('oFrom').textContent = num($('from').value / 100 * L, 0) + ' m'; $('oTo').textContent = num((1 - $('to').value / 100) * L, 0) + ' m'; clearTimeout(mergeTimer); mergeTimer = setTimeout(() => imp && merged(), 120); }; $('online').onchange = merged;
  function wantOnline() { return !imp.use && !nonlocal && $('online').checked; }
  $('take').onclick = () => $('dlg').close('ok'); $('drop').onclick = () => $('dlg').close('');
  $('dlg').onclose = async () => {
    if ($('dlg').returnValue !== 'ok' || !imp || !imp.res) { imp = null; return; }
    const { res, use, o, tracks, lead, zone } = imp, online = wantOnline(); imp = null; $('dlg').returnValue = '';
    try {
      let mv = p => p, t = P.terrain;
      if (use) t.zone = zone;
      let failed = '';
      if (online) {
        note('Gelände wird geladen …'); const m = k => res.line.map(p => p[k]), span = k => Math.max(...m(k)) - Math.min(...m(k)), pad = 300, px = Math.max(pad, 550 - span('x') / 2), py = Math.max(pad, 550 - span('y') / 2);
        try { t = await Maps.terrain(Maps.frame(o.x + Math.min(...m('x')) - px, o.y + Math.min(...m('y')) - py, o.x + Math.max(...m('x')) + px, o.y + Math.max(...m('y')) + py, zone)); t.map = firstMap(t); const dx = o.x - t.x0, dy = o.y - t.y0; mv = p => ({ ...p, x: p.x + dx, y: p.y + dy }); } catch (e) { failed = e.message + ' Die Höhen kommen deshalb grob aus dem GPS. '; }
      }
      if (!use && (!online || failed)) { t = Gpx.terrainFromLine(res.line, o.x, o.y); const sh = t.shift; mv = p => ({ ...p, x: p.x - sh.x, y: p.y - sh.y }); t.zone = zone; }
      keepPlan(); remember(); delete P.seg; P.terrain = t; P.points = res.points.map(mv).map(p => inside(p.x, p.y)); P.features = []; P.measured = res.line.map(mv).filter(p => Number.isFinite(p.v)).map(p => ({ x: p.x, y: p.y, v: p.v })); P.name = tracks[lead].name.slice(0, 60);
      const v = P.measured.slice(0, 5); if (v.length) P.rider.v0 = Math.round(v.reduce((a, q) => a + q.v, 0) / v.length * 10) / 10;
      sel = -1; cursor = null; terrainChanged(); update(); note(failed + 'Linie übernommen. Zieh die Punkte zurecht und setze deine Sprünge.');
    } catch (e) { note(e.message); }
  };
  $('calibrate').onclick = () => { const c = T.calibrate(D, P.rider, P.maxEfh, measured); if (!c) return note('Zu wenige Tempowerte im GPS.'); remember(); P.rider.crr = c.crr; P.rider.v0 = c.v0; update(); note(`Rollwiderstand ${num(c.crr, 4)}, Starttempo ${kmh(c.v0)}. Mittlere Abweichung vom GPS: ${num(c.rms * 3.6)} km/h. Bremsen und Treten stecken mit drin.`); };

  picked('fImg', async ([f]) => {
    const t = P.terrain, i = new Image(); i.src = URL.createObjectURL(f);
    try { await i.decode(); } catch { throw new Error('Das Bild konnte nicht gelesen werden.'); } finally { setTimeout(() => URL.revokeObjectURL(i.src), 5000); }
    if (Math.abs(i.naturalWidth / i.naturalHeight - 1) > 0.02) throw new Error('Das Bild muss quadratisch sein, so wie es Schritt 1 liefert. Bitte nicht zuschneiden und keinen Screenshot nehmen.');
    const c = squared(i, t);
    t.map = { key: 'nrwdop', url: c.toDataURL('image/jpeg', 0.88), chosen: true }; savedTerrain = null; save(); await loadMap(); note('NRW-Luftbild liegt jetzt auf dem Gelände.');
  });
  picked('fJson', async ([f]) => {
    closeOverview();
    const bad = () => { throw new Error('Das ist keine gültige Projektdatei.'); }; let q; try { q = JSON.parse(await f.text()); } catch { bad(); }
    const t = q.terrain, fin = (...a) => a.every(Number.isFinite), types = Object.keys(T.TYPES);
    if (q.format !== 'trail-planer' || !t || !fin(t.nx, t.ny, t.cell, t.x0, t.y0) || !Array.isArray(q.points) || !q.points.every(p => fin(p.x, p.y)) || !Array.isArray(q.features) || !q.features.every(e => types.includes(e.type) && fin(e.s, ...Object.keys(T.DEFAULTS[e.type]).map(k => e[k]))) || !q.rider || !fin(q.width, q.smoothing, q.maxEfh, q.rider.mass, q.rider.cda, q.rider.crr, q.rider.v0, q.rider.vmax)) bad();
    const z = new Float32Array(Uint8Array.from(atob(t.z), c => c.charCodeAt(0)).buffer); if (z.length !== t.nx * t.ny) bad();
    if (t.map && !(t.map.key in Maps.BASE && (t.map.url == null || /^data:image\/jpeg;base64,/.test(t.map.url)))) t.map = null;
    if (t.online && !/^https:\/\//.test(t.online.link)) t.online = null;
const more = takeSegs(q.segmente); delete q.segmente;
    remember(); delete q.format; if (!segs.some(g => g.id === q.seg)) delete q.seg; P = { ...q, name: String(q.name).slice(0, 60), measured: Array.isArray(q.measured) ? q.measured : [], maxBank: fin(q.maxBank) ? q.maxBank : 35, ease: fin(q.ease) ? T.clamp(q.ease, 0, 12) : 0, rain: fin(q.rain) ? q.rain : 100, features: q.features.map(e => ({ ...e, soft: fin(e.soft) ? T.clamp(e.soft, 0, 0.8) : 0 })), terrain: { ...t, z } }; sel = -1; cursor = null; terrainChanged(); update(); segList(); note(`Projekt geöffnet.${more ? ` ${more} Segmente wurden übernommen.` : ''}`);
  });
  const hosted = window.claude && window.claude.use ? window.claude.use('downloads').catch(() => null) : null;
  async function offer(ext, data, type, name) {
    const filename = ((name || P.name).replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'trail') + ext;
    if (hosted) { const d = await hosted; if (!d) return note('Herunterladen ist in dieser Ansicht nicht möglich.'); try { await d.save({ filename, data }); } catch { note('Die Datei wurde nicht gespeichert.'); } return; }
    const a = el('a', { href: URL.createObjectURL(new Blob([data], { type })), download: filename }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  $('xJson').onclick = () => { closeOverview(); const b = new Uint8Array(P.terrain.z.buffer, P.terrain.z.byteOffset, P.terrain.z.byteLength); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); offer('.json', JSON.stringify({ format: 'trail-planer', segmente: (keepPlan(), segs), ...P, terrain: { ...P.terrain, z: btoa(s) } }), 'application/json'); };
  $('xCsv').onclick = () => {
    if (!D) return note('Es gibt noch keine Linie.'); const t = P.terrain, n = (v, k) => v == null ? '' : v.toFixed(k).replace(/^-(0\.0+)$/, '$1').replace('.', ','), rows = ['Station (m);Rechtswert;Hochwert;Gelände (m);Soll (m);Auftrag + / Abtrag - (m);Tempo (km/h);Bemerkung'];
    const lips = new Map(D.feats.filter(f => f.fits).map(f => [f.i0, `${T.TYPES[f.f.type]} ${T.isJump(f.f) ? 'Absprungkante' : 'Mitte'}`])); D.feats.forEach(f => { if (f.fits && T.isJump(f.f)) lips.set(Math.round((f.s + f.f.gap) / DS), `${T.TYPES[f.f.type]} Landekante`); });
    for (let i = 0; i < D.n; i++) if (i % 10 === 0 || lips.has(i) || i === D.n - 1) rows.push([n(i * DS, 1), n(t.x0 + D.x[i], 2), n(t.y0 + D.y[i], 2), n(D.ground[i], 2), n(D.z[i], 2), n(D.z[i] - D.ground[i], 2), S.speed[i] == null ? '' : n(S.speed[i] * 3.6, 0), lips.get(i) || ''].join(';'));
    offer('.csv', '\ufeff' + rows.join('\r\n'), 'text/csv');
  };
  $('xDxf').onclick = () => {
    if (!D || !SEC) return note('Es gibt noch keine Linie.'); const t = P.terrain, o = ['0', 'SECTION', '2', 'ENTITIES'];
    for (const [layer, u] of [['ACHSE', 0], ['RAND_LINKS', SEC.half], ['RAND_RECHTS', -SEC.half]]) { o.push('0', 'POLYLINE', '8', layer, '66', '1', '10', '0', '20', '0', '30', '0', '70', '8'); for (const q of SEC.list) o.push('0', 'VERTEX', '8', layer, '10', (t.x0 + D.x[q.i] + q.nx * u).toFixed(3), '20', (t.y0 + D.y[q.i] + q.ny * u).toFixed(3), '30', D.z[q.i].toFixed(3), '70', '32'); o.push('0', 'SEQEND', '8', layer); }
    o.push('0', 'ENDSEC', '0', 'EOF'); offer('.dxf', o.join('\r\n') + '\r\n', 'application/dxf');
  };
  $('xGpx').onclick = () => {
    const t = P.terrain; if (!D) return note('Es gibt noch keine Linie.'); if (!t.zone || t.demo) return note('Das Beispielgelände liegt an keinem echten Ort. Lade zuerst deine Gegend.');
    const esc = v => v.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), at = i => { const p = Gpx.fromUtm(t.x0 % 1e6 + D.x[i], t.y0 + D.y[i], t.zone); return `lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}"><ele>${D.z[i].toFixed(2)}</ele>`; };
    const wp = [['Start', 0], ...D.feats.filter(f => f.fits).flatMap(f => !T.isJump(f.f) ? [[T.TYPES[f.f.type] + ' Mitte', f.i0]] : [[T.TYPES[f.f.type] + ' Absprung', f.i0], [T.TYPES[f.f.type] + ' Landung', Math.min(D.n - 1, Math.round((f.s + f.f.gap) / DS))]]), ['Ziel', D.n - 1]];
    const pts = []; for (let i = 0; i < D.n; i += 10) pts.push(`<trkpt ${at(i)}</trkpt>`); pts.push(`<trkpt ${at(D.n - 1)}</trkpt>`);
    offer('.gpx', `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Trail-Planer" xmlns="http://www.topografix.com/GPX/1/1">\n${wp.map(([n, i]) => `<wpt ${at(i)}<name>${n} ${(i * DS).toFixed(0)} m</name></wpt>`).join('\n')}\n<trk><name>${esc(P.name)}</name><trkseg>\n${pts.join('\n')}\n</trkseg></trk></gpx>\n`, 'application/gpx+xml');
  };
  $('xObj').onclick = () => { // Oberfläche von Strecke und Böschungen, lokale Meter, Z nach oben
    if (!D || !SEC) return note('Es gibt noch keine Linie.'); const n = SEC.list[0].pts.length, z0 = Math.floor(D.z[D.n - 1]), o = [`# Trail-Planer, Nullpunkt: ${P.terrain.x0} ${P.terrain.y0} ${z0}`];
    for (const q of SEC.list) for (const p of q.pts) o.push(`v ${p.x.toFixed(3)} ${p.y.toFixed(3)} ${(p.z - z0).toFixed(3)}`);
    for (let j = 0; j < SEC.list.length - 1; j++) for (let i = 1; i < n; i++) { const a = j * n + i; o.push(`f ${a} ${a + n} ${a + n + 1} ${a + 1}`); }
    offer('.obj', o.join('\n') + '\n', 'text/plain');
  };
  $('xXml').onclick = () => { // LandXML 1.2: Achse, Längsprofil und Oberfläche. Reihenfolge der Koordinaten: Hochwert, Rechtswert, Höhe
    if (!D || !SEC) return note('Es gibt noch keine Linie.');
    const t = P.terrain, x0 = t.x0, y0 = t.y0, name = P.name.replace(/[&<>"]/g, ' '), st = []; for (let i = 0; i < D.n; i += 5) st.push(i); if (st[st.length - 1] !== D.n - 1) st.push(D.n - 1);
    const rows = SEC.list.filter((_, i) => i % 2 === 0 || i === SEC.list.length - 1).map(q => q.pts.filter((_, i) => i % 2 === 0)), n = rows[0].length, now = new Date(), p2 = v => String(v).padStart(2, '0');
    const pts = rows.flat().map((p, i) => `<P id="${i + 1}">${(y0 + p.y).toFixed(3)} ${(x0 + p.x).toFixed(3)} ${p.z.toFixed(3)}</P>`), faces = [];
    for (let j = 0; j < rows.length - 1; j++) for (let i = 1; i < n; i++) { const a = j * n + i; faces.push(`<F>${a} ${a + n} ${a + n + 1}</F><F>${a} ${a + n + 1} ${a + 1}</F>`); }
    offer('.xml', `<?xml version="1.0" encoding="UTF-8"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}" time="${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}">
<Units><Metric areaUnit="squareMeter" linearUnit="meter" volumeUnit="cubicMeter" temperatureUnit="celsius" pressureUnit="milliBars"/></Units>
${t.zone && !t.demo ? `<CoordinateSystem desc="ETRS89 / UTM ${t.zone}N" epsgCode="${25800 + t.zone}"/>\n` : ''}<Project name="${name}"/><Application name="Trail-Planer"/>
<Alignments><Alignment name="${name}" length="${D.length.toFixed(3)}" staStart="0"><CoordGeom><IrregularLine><Start>${(y0 + D.y[0]).toFixed(3)} ${(x0 + D.x[0]).toFixed(3)}</Start><End>${(y0 + D.y[D.n - 1]).toFixed(3)} ${(x0 + D.x[D.n - 1]).toFixed(3)}</End><PntList2D>${st.map(i => `${(y0 + D.y[i]).toFixed(3)} ${(x0 + D.x[i]).toFixed(3)}`).join(' ')}</PntList2D></IrregularLine></CoordGeom>
<Profile name="${name}"><ProfAlign name="Trail">${st.map(i => `<PVI>${(i * DS).toFixed(2)} ${D.z[i].toFixed(3)}</PVI>`).join('')}</ProfAlign></Profile></Alignment></Alignments>
<Surfaces><Surface name="Trail"><Definition surfType="TIN"><Pnts>${pts.join('')}</Pnts><Faces>${faces.join('')}</Faces></Definition></Surface></Surfaces>
</LandXML>
`, 'application/xml');
  };

  // Planmappe: Bericht aufbauen und über den Druckdialog als PDF sichern
  $('xPrint').onclick = async () => {
    if (!D || !SEC) return note('Es gibt noch keine Linie.'); if (nonlocal) return note('Drucken ist in dieser Ansicht gesperrt. Öffne den Planer dafür auf der eigenen Webseite oder lokal.');
    const root = document.documentElement, theme = root.dataset.theme, old = { view, sel, cursor, waterOn, cam: { ...cam } }, img = (c, cls) => el('img', { src: c.toDataURL('image/png'), className: cls });
    root.dataset.theme = 'light'; sel = -1; cursor = null; waterOn = !!flow(); setView('map'); fitView(); draw();
    const map = img($('map'), 'big'), prof = img($('chart'), 'big'), tmp = el('canvas', { className: 'shot' }); document.body.append(tmp);
    const table = (head, rows) => el('table', {}, el('thead', {}, el('tr', {}, ...head.map(h => el('th', { textContent: h })))), el('tbody', {}, ...rows.map(q => el('tr', {}, ...q.map(c => el('td', { textContent: c }))))));
    const h = t => el('h2', { textContent: t }), p = t => el('p', { textContent: t }), jumps = S.jumps.map(j => { sel = j.ft.idx; drawJump(tmp); const w = windows.get(sel), f = j.ft.f; return el('section', {}, el('h3', { textContent: `${T.TYPES[f.type]} bei ${num(j.ft.s, 0)} m: ${j.status === 'ok' && tightWindow(w) ? 'knappes Tempofenster' : VERDICT[j.status]}` }), img(tmp, 'jump'),
      table(['Tempo', 'Passendes Tempo', 'Airtime', 'Weite', 'Fallhöhe', 'Absprung', 'Kante', 'Lücke', 'Landekante'], [[kmh(j.v), w ? `${num(w.lo * 3.6, 0)}–${num(w.hi * 3.6, 0)} km/h` : 'keins', num(j.air, 2) + ' s', num(j.dist) + ' m', num(j.efh, 2) + ' m', num(j.launch, 0) + '°', num(f.h) + ' m', num(f.gap) + ' m', num(f.hl) + ' m']])); });
    tmp.remove(); const cs = T.corners(D, S), wf = flow(), wet = wf && T.wetSpots(D, wf, WATER_MIN), r = P.rider, t = P.terrain;
    $('report').replaceChildren(el('h1', { textContent: P.name }), p(`Trail-Planung vom ${new Date().toLocaleDateString('de-DE')}. Lage: ${t.demo ? 'Beispielgelände' : `UTM-Zone ${t.zone || '?'}, Start ${num(t.x0 + D.x[0], 0)} / ${num(t.y0 + D.y[0], 0)}`}.`),
      table(['Länge', 'Höhenunterschied', 'Gefälle', 'Auftrag', 'Abtrag', 'Baufläche', 'Oberboden (15 cm)'], [[num(D.length, 0) + ' m', num(D.z[0] - D.z[D.n - 1]) + ' m', num((D.z[0] - D.z[D.n - 1]) / D.length * 100) + ' %', num(SEC.fill) + ' m³', num(SEC.cut) + ' m³', num(SEC.dug, 0) + ' m²', num(SEC.dug * 0.15) + ' m³']]),
      h('Lageplan'), map, p([t.online && t.online.credit, shown && Maps.BASE[shown].credit].filter(Boolean).join(', ') || 'Ohne Kartengrundlage.'), h('Längsprofil und Tempo'), prof, h('Sprünge'), ...(jumps.length ? jumps : [p('Keine.')]),
      h('Kurven'), cs.length ? table(['Station', 'Richtung', 'Radius', 'Tempo', 'Schräglage'], cs.map(c => [`${num(c.from, 0)}–${num(c.to, 0)} m`, c.side, num(c.r) + ' m', kmh(c.v), num(c.bank, 0) + '°'])) : p('Keine Kurve unter 15 m Radius.'),
      h('Wasser'), !wet ? p('Nicht berechnet, weil ein Geländemodell fehlt.') : wet.cross.length + wet.sinks.length ? table(['Station', 'Art', 'Größe', 'Vorschlag'], [...wet.cross.map(c => { const q = T.pipe(c.area, P.rain ?? 100); return [num(c.s, 0) + ' m', 'Wasserlauf', `${num(c.area, 0)} m², ${num(q.q * 1000, 0)} l/s`, q.dn ? `Rohr DN ${q.dn}` : 'Brücke oder Furt']; }), ...wet.sinks.map(c => [num(c.s, 0) + ' m', 'Senke', num(c.depth, 1) + ' m tief', 'Ableitung'])]) : p('Keine Auffälligkeiten.'),
      h('Annahmen'), p(`Fahrer mit Rad ${num(r.mass, 0)} kg, Rollwiderstand ${num(r.crr, 3)}, cwA ${num(r.cda, 2)} m², Starttempo ${kmh(r.v0)}, Höchsttempo ${kmh(r.vmax)}, Tretleistung ${num(r.power || 0, 0)} W, Fallhöhe höchstens ${num(P.maxEfh)} m, Breite ${num(P.width)} m, Böschung 1:1,25, Starkregen ${num(P.rain ?? 100, 0)} mm/h. Gelände: ${t.demo ? 'erfunden' : t.online ? `${t.online.name}, etwa ${num(t.online.res)} m Auflösung` : t.coarse ? 'grobe GPS-Höhen' : 'eigenes Geländemodell'}.`),
      p('Rechnerische Planungshilfe mit vereinfachter Physik. Sie ersetzt keine Prüfung vor Ort, kein Gutachten und keine Genehmigung.'));
    if (theme) root.dataset.theme = theme; else delete root.dataset.theme;
    ({ sel, cursor, waterOn } = old); Object.assign(cam, old.cam); setView(old.view); await Promise.all([...$('report').querySelectorAll('img')].map(i => i.decode().catch(() => {}))); window.print();
  };
  $('blank').onclick = () => { closeOverview(); keepPlan(); remember(); delete P.seg; P.points = []; P.features = []; P.measured = []; sel = -1; cursor = null; update(); segList(); setMode('draw'); };

  // ---------- Start ----------
  // Leisten ein- und ausblenden, Auswahl merken
  for (const [id, cls] of [['tMenu', 'nomenu'], ['tDock', 'nodock']]) {
    const key = 'trail-planer-' + cls, set = v => { document.body.classList.toggle(cls, v); $(id).setAttribute('aria-pressed', !v); };
    let v = false; try { v = localStorage.getItem(key) === '1'; } catch { /* egal */ } set(v);
    $(id).onclick = () => { const n = !document.body.classList.contains(cls); set(n); try { localStorage.setItem(key, n ? '1' : '0'); } catch { /* egal */ } };
  }
  $('full').onclick = () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => note('Vollbild ist in dieser Ansicht nicht möglich.')); };
  const ro = new ResizeObserver(() => paint()); ro.observe($('view')); ro.observe($('chart'));
  new MutationObserver(() => { paint(); if (P) panel(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  P = demo(); compute(true); terrainChanged(); setMode('move'); setView('gl'); panel();
  // Link mit Ort, z. B. …/#Musterstadt, öffnet direkt die Übersicht
  async function fromLink() { if (/^#koppeln=/.test(location.hash)) return; let n = ''; try { n = decodeURIComponent(location.hash.slice(1)).trim(); } catch { /* kaputter Link */ } if (!n || nonlocal) return; $('q').value = n; try { openOverview((await Maps.find(n))[0]); } catch (e) { note(e.message); } }
  const h0 = home(); if (h0) $('around').textContent = `20 km um ${h0.name.split(',')[0]}`;
  addEventListener('hashchange', fromLink);
  load().then(q => { if (q && !past.length && !stash) { P = q; asOpened = Sync.canon(planOf()); terrainChanged(); update(); } fromLink(); });
}
