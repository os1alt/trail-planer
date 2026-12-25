const test = require('node:test'), assert = require('node:assert'); const O = require('./osm.js');
const g = a => a.map(p => p && { lat: p[0], lon: p[1] });
test('Overpass-Antwort: Arten, Lücken, Namen, Schutzgebiete', () => {
  const r = O.read({ elements: [{ type: 'way', tags: { highway: 'track', name: 'Forstweg' }, geometry: g([[51, 7], [51.1, 7], null, [51.2, 7], [51.3, 7]]) }, { type: 'way', tags: { highway: 'path' }, geometry: g([[51, 7], [51, 8]]) }, { type: 'way', tags: { waterway: 'stream' }, geometry: g([[51, 7], [51, 8]]) }, { type: 'way', tags: { highway: 'residential' }, geometry: g([[51, 7], [51, 8]]) },
    { type: 'relation', tags: { boundary: 'protected_area', name: 'NSG Test' }, members: [{ type: 'way', geometry: g([[51, 7], [51, 8]]) }, { type: 'node' }] }, { type: 'node', lat: 51, lon: 7, tags: { place: 'village', name: 'Dorf' } }, { type: 'way', tags: { building: 'yes' }, geometry: g([[1, 1], [2, 2]]) }] });
  assert.deepEqual(r.lines.map(l => l.kind), ['forst', 'forst', 'pfad', 'wasser', 'strasse', 'schutz']); assert.deepEqual(r.areas, ['NSG Test']); assert.deepEqual(r.labels.map(l => l.name), ['Dorf', 'Forstweg']);
  assert.match(O.query({ s: 51, w: 7, n: 51.1, e: 7.1 }), /way\[highway\]\(51\.00000,7\.00000,51\.10000,7\.10000\)/);
});
