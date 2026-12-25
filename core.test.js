// Start: node --test trail-planer/
const test = require('node:test'), assert = require('node:assert');
const T = require('./core.js');
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} statt ${b}`);
const plane = (grade = 0) => { const nx = 301, ny = 21, z = new Float32Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = 100 - i * grade; return { nx, ny, cell: 1, x0: 0, y0: 0, z }; };
const proj = (o = {}) => ({ terrain: plane(o.grade), points: [{ x: 5, y: 10 }, { x: 150, y: 10 }, { x: 290, y: 10 }], features: [], smoothing: 6, width: 2, maxEfh: 1, rider: { mass: 85, cda: 0, crr: 0, v0: 8, vmax: 99 }, ...o });
const run = p => { const d = T.design(p); return { d, r: T.simulate(d, p.rider, p.maxEfh) }; };

test('Linie: Länge stimmt', () => near(T.design(proj()).length, 285, 0.2));
test('Energieerhaltung ohne Reibung bergab', () => { const { d, r } = run(proj({ grade: 0.1 })); near(r.vEnd, Math.sqrt(64 + 2 * T.G * (d.z[0] - d.z[d.n - 1])), 0.01); });
test('Rollwiderstand bremst in der Ebene', () => { const { d, r } = run(proj({ rider: { mass: 85, cda: 0, crr: 0.01, v0: 10, vmax: 99 } })); near(r.vEnd, Math.sqrt(100 - 2 * 0.01 * T.G * d.length), 0.01); });
test('Flug entspricht der Wurfparabel', () => {
  // Table mit gleich hoher Landekante, gerade so lang wie der Wurf
  const p = proj({ features: [{ type: 'table', s: 100, h: 1, angle: 30, gap: 5, hl: 1, landing: 25 }] }), d = T.design(p), ft = d.feats[0], v = 7.6;
  const f = T.flight(d, ft, v, p.rider), a = Math.PI / 6, x = f.dist;
  near(f.launch, 30, 0.01);
  const z = x * Math.tan(a) - T.G * x * x / (2 * v * v * Math.cos(a) ** 2);
  near(T.zAt(d, f.s) - d.z[ft.i0], z, 0.03, 'Landehöhe');
  near(f.air, x / (v * Math.cos(a)), 0.01, 'Airtime');
});
test('Fallhöhe: flaches Auftreffen entspricht dem Höhenunterschied', () => {
  const p = proj({ features: [{ type: 'drop', s: 100, h: 1, angle: 0, gap: 20, hl: 0.5, landing: 20 }] }), d = T.design(p);
  near(T.flight(d, d.feats[0], 5, p.rider).efh, 1, 0.03);
});
test('Zu langsam = zu kurz, Tempofenster enthält gültige Tempi', () => {
  const p = proj({ features: [{ type: 'double', s: 100, h: 1, angle: 28, gap: 4, hl: 1, landing: 24 }] }), d = T.design(p), ft = d.feats[0];
  assert.equal(T.verdict(ft, T.flight(d, ft, 4, p.rider), 1), 'short');
  const w = T.speedWindow(d, ft, p.rider, 1);
  assert.ok(w && w.lo < w.hi);
  assert.equal(T.verdict(ft, T.flight(d, ft, (w.lo + w.hi) / 2, p.rider), 1), 'ok');
});
test('fitGap liefert einen passenden Sprung', () => {
  const p = proj({ grade: 0.05, features: [{ type: 'table', s: 100, h: 1, angle: 28, gap: 15, hl: 1, landing: 24 }] });
  assert.equal(run(p).r.jumps[0].status, 'short');
  p.features[0].gap = T.fitGap(p, 0);
  assert.equal(run(p).r.jumps[0].status, 'ok');
});
test('Kurvenradius', () => {
  const pts = []; for (let k = 0; k <= 12; k++) pts.push({ x: 50 + 8 * Math.cos(k * Math.PI / 12), y: 10 + 8 * Math.sin(k * Math.PI / 12) });
  const { d, r } = run(proj({ points: pts })), c = T.corners(d, r);
  assert.equal(c.length, 1); assert.equal(c[0].side, 'links'); 
  // An den Enden wird die Spline-Kurve wirklich enger, daher nur den Innenbereich gegen den Kreis prüfen.
  for (let i = 40; i < d.n - 40; i++) near(T.radiusAt(d, i), 8, 0.1);
  near(c[0].bank, Math.atan(64 / T.G / c[0].r) * 180 / Math.PI, 0.5);
});
test('Massen: ebene Strecke ohne Bauwerk = 0, Roller = Handrechnung', () => {
  const p = proj(); let m = T.sections(p, T.design(p)); near(m.cut + m.fill, 0, 0.01);
  p.features = [{ type: 'roller', s: 100, h: 0.5, gap: 6 }]; m = T.sections(p, T.design(p), 0.1);
  // Breite*∫h + Böschungen 1,25*∫h², mit ∫h = hL/2, ∫h² = 3h²L/8
  near(m.fill, 2 * 1.5 + 1.25 * 3 * 0.25 * 6 / 8, 0.45);
});
test('ASC-Import: Nordzeile zuerst, Lücken gefüllt', () => {
  const t = T.parseTerrain('ncols 3\nnrows 2\nxllcorner 1000\nyllcorner 2000\ncellsize 2\nNODATA_value -9999\n1 2 3\n4 -9999 6\n');
  assert.deepEqual([...t.z], [4, 4, 6, 1, 2, 3]); assert.equal(t.x0, 1001); assert.equal(t.filled, 1);
});
test('XYZ-Import in beliebiger Reihenfolge, Fehler bei Punktwolke', () => {
  const t = T.parseTerrain('500000.5 5400001.5 7\n500001.5 5400001.5 8\n500000.5 5400000.5 5\n500001.5 5400000.5 6\n');
  assert.deepEqual([...t.z], [5, 6, 7, 8]); assert.equal(t.cell, 1);
  assert.throws(() => T.parseTerrain('Hallo\nWelt'));
});
test('Kacheln zusammensetzen', () => {
  const g = x0 => ({ nx: 2, ny: 2, cell: 1, x0, y0: 0, z: new Float32Array([x0, x0 + 1, x0, x0 + 1]) }), t = T.mergeGrids([g(12), g(10)]);
  assert.deepEqual([...t.z], [10, 11, 12, 13, 10, 11, 12, 13]); assert.equal(t.x0, 10);
});
test('Abgleich findet den Rollwiderstand wieder', () => {
  const p = proj({ grade: 0.08, rider: { mass: 85, cda: 0.5, crr: 0.04, v0: 6, vmax: 99 } }), { d, r } = run(p);
  const m = []; for (let i = 0; i < d.n; i += 50) m.push({ i, v: r.speed[i] });
  near(T.calibrate(d, { ...p.rider, crr: 0.02 }, 1, m).crr, 0.04, 0.003);
});
test('Tretleistung beschleunigt', () => {
  const r = { mass: 85, cda: 0, crr: 0, v0: 5, vmax: 99, power: 200 }, { r: s, d } = run(proj({ rider: r }));
  near(s.vEnd, Math.cbrt(125 + 3 * 200 / 85 * d.length), 0.02); // v² dv = P/m ds
});
test('Anlieger: Außenseite höher, Massen ausgeglichen, Sprünge bleiben eben', () => {
  const pts = []; for (let k = 0; k <= 12; k++) pts.push({ x: 50 + 8 * Math.cos(k * Math.PI / 12), y: 10 + 8 * Math.sin(k * Math.PI / 12) });
  const p = proj({ points: pts }), { d, r } = run(p), t = T.banking(d, r, 35), m = T.sections(p, d, 0.3, 1.25, t), q = m.list[m.list.length >> 1].pts;
  near(Math.atan(t[d.n >> 1]) * 180 / Math.PI, Math.atan(64 / T.G / 8) * 180 / Math.PI - 15, 1);
  assert.ok(q.find(e => e.u === -1).z > 100.3 && q.find(e => e.u === 1).z < 99.7); // Linkskurve: rechts außen
  near(m.cut, m.fill, m.fill * 0.05); assert.ok(T.banking(d, r, 0).every(e => e === 0));
});
test('Wasser: sammelt sich im Tal, Senken laufen über, Masse bleibt erhalten', () => {
  const nx = 61, ny = 81, z = new Float32Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = Math.abs(i - 30) * 0.3 + j * 0.2 - (Math.hypot(i - 30, j - 40) < 3 ? 2 : 0);
  const t = { nx, ny, cell: 1, x0: 0, y0: 0, z }, w = T.water(t);
  let out = 0; w.to.forEach((k, i) => { if (k < 0) out += w.acc[i]; }); near(out, nx * ny, 1);
  assert.ok(w.acc[10 * nx + 30] > 2000, String(w.acc[10 * nx + 30])); assert.ok(w.acc[10 * nx + 10] < 200);
  const d = T.design(proj({ terrain: t, points: [{ x: 5, y: 15 }, { x: 55, y: 15 }] })), s = T.wetSpots(d, w, 500);
  assert.equal(s.cross.length, 1); near(s.cross[0].s, 25, 1.5); assert.equal(s.sinks.length, 1); near(s.sinks[0].s, 25, 1);
});
test('Landung nach Flugbahn: gleiche Fallhöhe bei verschiedenen Tempi, größeres Tempofenster', () => {
  const f = { type: 'table', s: 100, h: 1.2, angle: 28, gap: 6, hl: 1.2, landing: 24 };
  for (const grade of [0, 0.12]) {
    const a = proj({ grade, features: [{ ...f, soft: 0.3 }] }), d = T.design(a), ft = d.feats[0]; assert.ok(ft.sh.steep, 'angepasst'); let n = 0;
    for (let v = 5; v < 13; v += 0.02) { const q = T.flight(d, ft, v, a.rider); if (q.dist > f.gap + 0.3 && q.dist < f.gap + ft.sh.straight - 0.3) { n++; near(q.efh, 0.3, 0.04, `v=${v}`); } }
    assert.ok(n >= 10, String(n));
    const s = T.design(proj({ grade, features: [f] })), w = (x, e) => { const q = T.speedWindow(x, x.feats[0], a.rider, e); return q ? q.hi - q.lo : 0; };
    assert.ok(w(d, 1) > w(s, 1) * 1.5, `${w(d, 1)} gegen ${w(s, 1)}`);
  }
});
test('Weiche Übergänge: Lage bleibt, Radius ändert sich langsamer', () => {
  const pts = []; for (let x = 0; x <= 30; x += 3) pts.push({ x, y: 5 }); for (let w = 0.35; w < 2; w += 0.35) pts.push({ x: 30 + 8 * Math.sin(w), y: 13 - 8 * Math.cos(w) }); // Gerade, dann Bogen mit 8 m
  const a = T.alignment(pts), b = T.alignment(pts, 4);
  const jerk = l => { let m = 0; for (let i = 20; i < l.n - 25; i++) m = Math.max(m, Math.abs(1 / T.radiusAt(l, i + 5) - 1 / T.radiusAt(l, i))); return m; };
  assert.ok(jerk(b) < jerk(a) * 0.7, `${jerk(b)} ${jerk(a)}`); near(b.x[0], 0, 0.01); near(b.x[b.n - 1], pts[pts.length - 1].x, 0.15);
  let far = 0; for (let i = 0; i < b.n; i++) { let m = 9; for (let k = 0; k < a.n; k++) m = Math.min(m, Math.hypot(a.x[k] - b.x[i], a.y[k] - b.y[i])); far = Math.max(far, m); } assert.ok(far < 0.4, String(far));
});
test('Rohrgröße und steile Abschnitte', () => {
  assert.equal(T.pipe(700, 100).dn, 300); near(T.pipe(26511, 100).q, 0.221, 0.001); assert.equal(T.pipe(26511, 100).dn, 500); assert.equal(T.pipe(1e7, 100).dn, null);
  const p = proj({ grade: 0.2 }), s = T.steepParts(T.design(p), p.terrain); assert.equal(s.length, 1); near(s[0].grade, 0.2, 0.001);
  const q = proj({ grade: 0.05 }); assert.equal(T.steepParts(T.design(q), q.terrain).length, 0);
});
test('Startwerte neuer Sprünge ergeben auf typischem Gefälle einen sicheren Sprung mit Spielraum', () => {
  for (const type of ['table', 'double', 'drop']) for (const v0 of [6, 8, 10]) {
    const p = proj({ grade: 0.08, rider: { mass: 85, cda: 0.55, crr: 0.035, v0, vmax: v0 }, features: [{ type, s: 100, ...T.DEFAULTS[type], soft: 0.3 }] });
    const g = T.fitGap(p, 0); assert.ok(g, `${type} ${v0}: keine Weite`); p.features[0].gap = g;
    const { d, r } = run(p), w = T.speedWindow(d, d.feats[0], p.rider, 1);
    assert.equal(r.jumps[0].status, 'ok', `${type} ${v0}`); assert.ok((w.hi - w.lo) * 3.6 >= 4, `${type} ${v0}: ${(w.hi - w.lo) * 3.6}`);
  }
});
test('Eigener Anlieger: Wand außen, innen eben, Tempo und Vorschlag passen', () => {
  const pts = [{ x: 20, y: 5 }, { x: 40, y: 5 }]; for (let k = 1; k <= 8; k++) pts.push({ x: 45 + 7 * Math.sin(k * Math.PI / 8), y: 12 - 7 * Math.cos(k * Math.PI / 8) }); pts.push({ x: 25, y: 19 }); // Linkskurve
  const p = proj({ points: pts }), { d, r } = run(p), q = T.bermIdeas(d, r); assert.ok(q.length >= 1); p.features = [q[0].f];
  const a = run(p), ft = a.d.feats[0], b = T.bermInfo(a.d, a.r, ft); assert.ok(ft.fits && b.curve && b.side > 0); assert.ok(b.lean - 15 <= ft.f.angle && b.vMax >= b.v, `${b.lean} ${ft.f.angle}`);
  const m = T.sections(p, a.d, 0.3, 1.25, T.banking(a.d, a.r, 35), a.r), row = m.list.find(e => Math.abs(e.s - ft.s) < 0.2).pts, at = u => row.reduce((x, y) => Math.abs(y.u - u) < Math.abs(x.u - u) ? y : x);
  near(Math.max(...row.map(e => e.z)) - 100, ft.f.h, 0.02); near(at(0.75).z, 100, 0.01); near(at(-0.5).z, 100 + Math.min(ft.f.h, 0.5 * Math.tan(ft.f.angle * Math.PI / 180)), 0.02); near(row[0].z, 100, 0.01); near(row[row.length - 1].z, 100, 0.01);
  assert.equal(T.bermIdeas(a.d, a.r).length, q.length - 1); assert.equal(a.r.jumps.length, 0);
});
