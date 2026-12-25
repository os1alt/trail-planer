const test = require('node:test'), assert = require('node:assert');
const G = require('./gpx.js');
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} statt ${b}`);
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;

test('UTM: Zentralmeridian und bekannte Bogenlänge', () => {
  const p = G.toUtm(0, 9, 32); near(p.x, 500000, 0.001); near(p.y, 0, 0.001);
  // Meridianbogen 0–45° (WGS84) = 4984944,378 m
  near(G.toUtm(45, 9, 32).y, 4984944.378 * 0.9996, 0.01);
  // CN Tower, bekanntes Beispiel: 17T 630084 E 4833438 N
  const c = G.toUtm(43.642567, -79.387139, 17); near(c.x, 630084, 1); near(c.y, 4833438, 1.5);
});

test('GPX lesen: Segmente, Zeit, Höhe, Namensraum', () => {
  const pt = i => `<trkpt lat="50.${1000 + i}" lon="9.0"><ele>${300 - i}</ele><time>2026-05-01T10:00:0${i}Z</time></trkpt>`;
  const seg = `<trkseg>${[0, 1, 2, 3, 4, 5].map(pt).join('')}</trkseg>`;
  const t = G.parseGpx(`<gpx><trk><name><![CDATA[Haus]]></name>${seg}${seg}</trk></gpx>`);
  assert.equal(t.length, 2); assert.equal(t[1].name, 'Haus (2)'); assert.equal(t[0].pts[3].ele, 297); near(t[0].pts[5].t - t[0].pts[0].t, 5, 0);
  assert.equal(G.parseGpx('<gpx></gpx>').length, 0);
});

const truth = d => ({ x: d, y: 20 * Math.sin(d / 30) });
const run = (noise, bias) => { let l = 0; const pts = []; for (let d = 0, t = 0; d <= 200; d += 5, t++) { const p = truth(d), q = { x: p.x + rnd() * noise, y: p.y + bias + rnd() * noise, ele: 400 - d / 10, t, v: 5 }; if (pts.length) { const a = pts[pts.length - 1]; l += Math.hypot(q.x - a.x, q.y - a.y); } q.d = l; pts.push(q); } return { name: '', pts, len: l }; };
const err = line => { let s = 0; for (const p of line) { let m = 1e9; for (let d = -10; d < 210; d += 0.5) { const q = truth(d); m = Math.min(m, Math.hypot(q.x - p.x, q.y - p.y)); } s += m; } return s / line.length; };

test('Mitteln mehrerer Fahrten ist genauer als eine einzelne', () => {
  const t = [run(3, 3), run(3, -2.5), run(3, 0.5), run(3, -1), run(3, 0.2)];
  const one = G.merge([t[0]], 0), all = G.merge(t, 0);
  assert.equal(all.runs, 5); assert.ok(err(all.line) < err(one.line) / 2, `${err(all.line)} gegen ${err(one.line)}`);
  assert.ok(all.points.length < all.line.length); near(all.line[20].v, 5, 0.1);
});
test('Rückweg wird nicht mitgemittelt', () => {
  const a = run(0, 0), b = run(0, 6); b.pts.reverse(); b.pts.forEach(p => { p.d = b.len - p.d; });
  near(err(G.merge([a, b], 0).line), 0, 0.3);
});
test('Ausschnitt', () => { const t = run(0, 0), m = G.merge([t], 0, 0.25, 0.75); near(m.line.length * 2, t.len / 2, 4); assert.throws(() => G.merge([t], 0, 0.5, 0.51)); });
test('Zone passend zum Geländemodell, auch mit Zonen-Prefix', () => {
  const tr = [{ pts: [0, 1, 2].map(i => ({ lat: 50 + i * 1e-4, lon: 12.1 })) }], u = G.toUtm(50, 12.1, 32);
  const g = { nx: 201, ny: 201, cell: 1, x0: u.x - 100, y0: u.y - 100 };
  assert.deepEqual(G.projection(g, tr), { zone: 32, add: 0, inside: true });
  assert.equal(G.projection({ ...g, x0: g.x0 + 32e6 }, tr).add, 32e6);
  assert.equal(G.projection({ ...g, y0: 0 }, tr).inside, false);
});
test('Gelände aus GPS-Höhe folgt dem Gefälle', () => {
  const t = G.terrainFromLine(G.merge([run(0, 0)], 0).line, 1000, 2000), at = (x, y) => t.z[Math.round((y - t.shift.y) / t.cell) * t.nx + Math.round((x - t.shift.x) / t.cell)];
  near(at(50, truth(50).y), 395, 1); near(at(150, truth(150).y), 385, 1);
});
test('Gleiche Strecke wird erkannt, Nachbartrail und Rückweg nicht', () => {
  const a = run(1, 0); assert.ok(G.overlap(a, run(3, 2)) > 0.9); assert.ok(G.overlap(a, run(1, 60)) < 0.1);
  const b = run(0, 1); b.pts.reverse(); b.pts.forEach(p => { p.d = b.len - p.d; }); assert.ok(G.overlap(a, b) < 0.1);
});
test('Lange Touren: schnell, und nur der Ausschnitt zählt', () => {
  const tour = k => { const pts = []; let l = 0; for (let i = 0; i < 6000; i++) { const p = { x: i * 6, y: 40 * Math.sin(i / 60) + rnd() * 3 + k, ele: 300, t: i, v: 6 }; if (i) l += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y); p.d = l; pts.push(p); } return { name: '', pts, len: l }; };
  const t = [0, 1, 2, -1, -2].map(tour), a = Date.now(), m = G.merge(t, 0, 0.5, 0.56); assert.equal(m.runs, 5); assert.ok(m.line.length > 900); assert.ok(Date.now() - a < 3000, `${Date.now() - a} ms`);
  assert.throws(() => G.merge(t, 0), /höchstens 5 km/);
});
