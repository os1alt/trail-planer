const test = require('node:test'), assert = require('node:assert'); const S = require('./sync.js'), R = require('./rides.js');
const ride = (t, n = 50) => R.pack({ name: `Tour ${t}`, sport: 'Rad', pts: Array.from({ length: n }, (_, i) => ({ lat: 51 + i * 1e-5, lon: 7.6 - i * 2e-5, ele: i % 7 ? 300 + i / 10 : NaN, t: t + i })) });
test('Fahrten verpacken und wieder lesen', async () => {
  const a = [ride(1000), ride(5000, 33)], { from, rides: b } = await S.unpackRides(await S.packRides(a, 77)); assert.equal(from, 77); assert.deepEqual(b.map(r => r.name), ['Tour 5000', 'Tour 1000']); assert.deepEqual([...b[1].lat], [...a[0].lat]); assert.ok(Number.isNaN(b[1].ele[0]) && Math.abs(b[1].ele[8] - 300.8) < 0.01); assert.equal(b[1].dt[49], 49);
  assert.equal((await S.unpackRides(await S.packRides(a, 0, 40))).rides.length, 1); assert.equal(S.mergeRides(a, b).length, 2); assert.equal(S.mergeRides(a, [ride(9)]).length, 3);
});
test('Vergleichstext unabhängig von der Reihenfolge', () => { assert.equal(S.canon({ b: [1, { d: 2, c: undefined }], a: NaN }), S.canon({ a: null, b: [1, { d: 2 }] })); });
test('Kopplungslink hin und zurück, Unsinn abgelehnt', () => {
  const c = { repo: 'name/trail-daten', token: 'github_pat_' + 'aB3_'.repeat(20) }, l = S.link('https://x.y/z/', c); assert.deepEqual(S.fromLink(new URL(l).hash), c); assert.equal(S.fromLink('#Gummersbach'), null); assert.equal(S.fromLink('#koppeln=abc'), null);
});
test('GitHub-Zugriff: leeres Repo, Fehlertexte, öffentliches Repo', async () => {
  const mk = (status, body) => S.client({ repo: 'a/b', token: 't' }, async () => new Response(JSON.stringify(body), { status }));
  assert.equal((await mk(404, {}).list()).size, 0); await assert.rejects(mk(401, {}).list(), /abgelaufen/); await assert.rejects(mk(200, { private: false }).check(), /öffentlich/); await mk(200, { private: true }).check();
  await assert.rejects(S.client({ repo: 'a/b', token: 't' }, async () => { throw new TypeError('x'); }).list(), e => e.code === 'offline');
});
