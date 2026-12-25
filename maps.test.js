const test = require('node:test'), assert = require('node:assert');
const G = require('./gpx.js'), M = require('./maps.js');
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} statt ${b}`);

test('UTM hin und zurück', () => { for (const [lat, lon, z] of [[50.1, 9, 32], [47.5, 13.9, 33], [54, 6.2, 32], [-33, 151, 56]]) { const u = G.toUtm(lat, lon, z), p = G.fromUtm(u.x, u.y, z, lat < 0); near(p.lat, lat, 1e-8); near(p.lon, lon, 1e-8); } });
test('Eckeninterpolation bleibt bei 2 km unter 10 cm', () => {
  const u = G.toUtm(48, 11.9, 32), t = { ...M.frame(u.x, u.y, u.x + 2000, u.y + 2000, 32) }, w = M.warp(t), m = 40075016 * Math.cos(48 * Math.PI / 180);
  for (const [x, y] of [[1000, 1000], [500, 1500], [1000, 0]]) { const a = w.f(x, y), b = M.merc(G.fromUtm(t.x0 + x, t.y0 + y, 32)); near(Math.hypot(a.x - b.x, a.y - b.y) * m, 0, 0.1); }
});
test('Höhen landen an der richtigen Stelle, auch über Kachelgrenzen und mit gröberem Ersatz', async () => {
  const src = { ...M.HEIGHTS[0], size: 64, max: 16 }, u = G.toUtm(50, 9.02, 32), fr = M.frame(u.x, u.y, u.x + 900, u.y + 900, 32);
  // Künstliches Gelände: Höhe linear in Mercator-x und -y
  const h = m => (m.x - 0.525) * 1e6 + (m.y - 0.339) * 5e5;
  const load = async url => { const [z, x, y] = url.match(/(\d+)\/(\d+)\/(\d+)/).slice(1).map(Number); if (z === 16 && x % 2) return null; const a = new Float32Array(64 * 64), n = 2 ** z * 64; for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) a[j * 64 + i] = h({ x: (x * 64 + i + 0.5) / n, y: (y * 64 + j + 0.5) / n }); return a; };
  const t = await M.fillHeights(fr, src, load); let worst = 0;
  for (let j = 20; j < t.ny - 20; j += 37) for (let i = 20; i < t.nx - 20; i += 41) worst = Math.max(worst, Math.abs(t.z[j * t.nx + i] - h(M.merc(G.fromUtm(t.x0 + i * t.cell, t.y0 + j * t.cell, 32)))));
  near(worst, 0, 0.35); assert.ok(t.online.res > 10); // 1 m quer entspricht hier rund 0,04 Höheneinheiten
  await assert.rejects(M.fillHeights(fr, src, async () => null), /keine Höhendaten/);
});
test('Koordinaten erkennen', async () => {
  assert.deepEqual((await M.find('50.1, 9.2')).map(p => [p.lat, p.lon]), [[50.1, 9.2]]); assert.deepEqual((await M.find('50,1 9,2')).map(p => [p.lat, p.lon]), [[50.1, 9.2]]);
});
test('NRW-Dienste: Gebiet und Bildausschnitt', () => {
  const a = { nx: 401, ny: 401, cell: 1, x0: 467000, y0: 5671000, zone: 32 };
  assert.ok(M.covers('nrwdop', a)); assert.ok(M.covers('osm', a)); assert.ok(M.covers('nrwdop', { ...a, x0: 32467000 }));
  assert.ok(!M.covers('nrwdop', { ...a, y0: 5564000 })); assert.ok(!M.covers('nrwdop', { ...a, zone: 33 }));
  assert.match(M.wmsUrl(M.BASE.nrwdop, { ...a, x0: 32467000 }, 2048), /CRS=EPSG:25832&BBOX=467000,5671000,467400,5671400&/);
});
