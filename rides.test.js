const test = require('node:test'), assert = require('node:assert'), zlib = require('node:zlib');
const R = require('./rides.js');
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} statt ${b}`);
const LAT = 51.04, LON = 7.6;

function fit(n, lat0 = LAT) { // kleine FIT-Datei: Definition, Punkte, ein Punkt ohne GPS, Entwicklerfeld
  const rec = []; const def = Buffer.from([0x60, 0, 0, 20, 0, 4, 253, 4, 0x86, 0, 4, 0x85, 1, 4, 0x85, 2, 2, 0x84, 1, 0, 1, 0]); rec.push(def);
  for (let i = 0; i <= n; i++) { const b = Buffer.alloc(16); b.writeUInt32LE(1000000000 + i, 1); b.writeInt32LE(i === n ? 0x7fffffff : Math.round((lat0 - i * 5 / 111200) / 180 * 2 ** 31), 5); b.writeInt32LE(i === n ? 0x7fffffff : Math.round(LON / 180 * 2 ** 31), 9); b.writeUInt16LE((300 - i + 500) * 5, 13); rec.push(b); }
  const body = Buffer.concat(rec), h = Buffer.alloc(14); h[0] = 14; h.writeUInt32LE(body.length, 4); h.write('.FIT', 8); return Buffer.concat([h, body, Buffer.alloc(2)]);
}
function zip(files) { const parts = [], dir = []; let off = 0; for (const [name, data, store] of files) { const c = store ? data : zlib.deflateRawSync(data), n = Buffer.from(name), l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50); l.writeUInt16LE(n.length, 26); const d = Buffer.alloc(46); d.writeUInt32LE(0x02014b50); d.writeUInt16LE(store ? 0 : 8, 10); d.writeUInt32LE(c.length, 20); d.writeUInt32LE(data.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(off, 42); parts.push(l, n, c); dir.push(d, n); off += 30 + n.length + c.length; } const dd = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt32LE(dd.length, 12); e.writeUInt32LE(off, 16); return new Blob([...parts, dd, e]); }
const tcx = `<Trackpoint><Time>2026-05-01T10:00:00Z</Time><Position><LatitudeDegrees>${LAT}</LatitudeDegrees><LongitudeDegrees>${LON}</LongitudeDegrees></Position><AltitudeMeters>300</AltitudeMeters></Trackpoint>`.repeat(6);

test('FIT: Ort, Höhe, Zeit, ungültige Punkte und Entwicklerfelder', () => {
  const p = R.parseFit(new Uint8Array(fit(20))); assert.equal(p.length, 20); near(p[0].lat, LAT, 1e-6); near(p[19].lat, LAT - 95 / 111200, 1e-6); near(p[3].ele, 297, 0.01); assert.equal(p[5].t - p[0].t, 5); assert.equal(new Date(p[0].t * 1000).getUTCFullYear(), 2021);
  assert.deepEqual(R.parseFit(new Uint8Array(20)), []);
});
test('Strava-ZIP: alle Formate, Titel aus der CSV, nur Fahrten in der Nähe', async () => {
  const head = 'Aktivitäts-ID,Datum,"Name der Aktivität",Art,Beschreibung,Dateiname\n';
  const z = zip([['activities.csv', Buffer.from(head + '1,01.05.2026,"Haus, Trail ""Nord""",Rad,"mehr\nZeilen",activities/1.fit.gz\n2,02.05.2026,Urlaub,Rad,,activities/2.fit.gz\n')], ['activities/1.fit.gz', zlib.gzipSync(fit(20)), true], ['activities/2.fit.gz', zlib.gzipSync(fit(20, 47)), true], ['activities/3.tcx.gz', zlib.gzipSync(Buffer.from(tcx)), true],
    ['activities/4.gpx', Buffer.from(`<gpx><trk><name>GPX</name><trkseg>${`<trkpt lat="${LAT}" lon="${LON}"><ele>1</ele></trkpt>`.repeat(6)}</trkseg></trk></gpx>`)], ['activities/5.fit.gz', Buffer.from('kaputt'), true], ['media/foto.jpg', Buffer.from('x')]]);
  let last; const r = await R.fromZip(z, { lat: LAT, lon: LON }, 20000, (...a) => { last = a; });
  assert.deepEqual(r.rides.map(e => e.name).sort(), ['3', 'GPX', 'Haus, Trail "Nord"']); assert.equal(r.total, 5); assert.equal(r.bad, 1); assert.deepEqual(last, [5, 5, 3]);
  await assert.rejects(R.fromZip(new Blob(['kein zip']), { lat: LAT, lon: LON }, 1), /keine vollständige ZIP/);
});
test('Ausschnitt schneidet Fahrten in Teilstücke', () => {
  const pts = []; for (let i = 0; i < 100; i++) pts.push({ lat: LAT, lon: LON + (i < 50 ? i : 100 - i) * 1e-4, ele: 300, t: 1.7e9 + i }); const p = R.pack({ name: 'Hin und zurück', pts });
  const c = R.clip(p, { w: LON - 1, e: LON + 30.5e-4, s: LAT - 1, n: LAT + 1 }, 50); assert.equal(c.length, 2); near(c[0].len, 30 * 1e-4 * 111200 * Math.cos(50.04 * Math.PI / 180), 12); near(c[1].pts[1].t - c[1].pts[0].t, 1, 0.01);
});
test('Segment aus langer Tour: richtiger Durchgang, Richtung, Länge', () => {
  const pts = [], add = (x, y) => pts.push({ lat: LAT + y / 111200, lon: LON + x / (111200 * Math.cos(LAT * Math.PI / 180)), ele: 300, t: pts.length }); // Meter
  for (let i = 0; i < 2000; i++) add(-10000 + i * 5, 0); for (let i = 0; i <= 200; i++) add(i * 5, 0); // Anfahrt, dann Trail 0..1000 m
  for (let i = 1; i < 60; i++) add(1000, i * 10); for (let i = 0; i < 100; i++) add(1000 - i * 10, 600); for (let i = 60; i > 0; i--) add(0, i * 10); // außen herum zurück
  for (let i = 0; i <= 200; i++) add(i * 5, 1); const r = R.pack({ name: 'x', pts }), at = x => ({ lat: LAT, lon: LON + x / (111200 * Math.cos(LAT * Math.PI / 180)) });
  const b = R.between(r, at(100), at(800)); near(b.len, 700, 12); assert.ok(b.j > b.i); assert.equal(R.part(r, b.i, b.j).pts.length, b.j - b.i + 1);
  const back = R.between(r, at(800), at(100)); assert.ok(!back || back.len > 1500); assert.equal(R.between(r, at(100), at(800), 25, 500), null); assert.equal(R.between(r, at(100), { lat: LAT + 1, lon: LON }), null);
  near(R.nearest([r], { lat: LAT + 8 / 111200, lon: at(300).lon }, 30).lat, LAT, 2e-5); assert.equal(R.nearest([r], { lat: LAT + 0.01, lon: LON }, 30), null);
});
