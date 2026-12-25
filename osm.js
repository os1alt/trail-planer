// Wege, Bäche, Orte und Schutzgebiete aus OpenStreetMap (Overpass) als Linien für die Hybridansicht
(function (root) {
  'use strict';
  const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  // Reihenfolge = Zeichenreihenfolge. width in Metern, dash in Metern
  const STYLES = {
    schutz: { color: '#39ff7a', width: 2.5, dash: [14, 8] }, wasser: { color: '#4db8ff', width: 1.6 }, bahn: { color: '#222222', width: 2, dash: [6, 4] },
    strasse: { color: '#ffffff', width: 4 }, forst: { color: '#ffe28a', width: 2.4 }, pfad: { color: '#ff9a3d', width: 1.6, dash: [5, 3] },
  };
  const kind = t => t.boundary === 'protected_area' || t.leisure === 'nature_reserve' ? 'schutz' : t.waterway ? 'wasser' : t.railway ? 'bahn'
    : t.highway === 'track' ? 'forst' : /^(path|footway|cycleway|bridleway|steps)$/.test(t.highway || '') ? 'pfad' : t.highway ? 'strasse' : null;

  const query = (b, wide) => { const q = [b.s, b.w, b.n, b.e].map(v => v.toFixed(5)).join(','); return wide
    ? `[out:json][timeout:25];node[place~"^(city|town|village)$"](${q});out qt;`
    : `[out:json][timeout:25];(way[highway](${q});way[waterway](${q});way[railway=rail](${q});way[boundary=protected_area](${q});way[leisure=nature_reserve](${q});relation[boundary=protected_area](${q});relation[leisure=nature_reserve](${q});node[natural=peak](${q});node[place~"^(town|village|hamlet)$"](${q}););out geom(${q}) qt;`; };

  // Overpass-Antwort -> { lines: [{ kind, name, pts: [[lat, lon]] }], labels: [{ name, lat, lon, kind }], areas: [Schutzgebiete] }
  function read(json) {
    const lines = [], labels = [], areas = new Set(), long = new Map();
    for (const e of json.elements || []) {
      const t = e.tags || {}, k = kind(t);
      if (e.type === 'node') { if (t.name) labels.push({ name: t.name, lat: e.lat, lon: e.lon, kind: t.place || 'gipfel' }); continue; }
      if (!k) continue; if (k === 'schutz' && t.name) areas.add(t.name);
      const geo = e.type === 'way' ? [e.geometry] : (e.members || []).filter(m => m.type === 'way').map(m => m.geometry);
      for (const g of geo) { let cur = []; for (const p of [...(g || []), null]) { if (p) cur.push([p.lat, p.lon]); else { if (cur.length > 1) lines.push({ kind: k, pts: cur }); cur = []; } } } // Lücken = außerhalb des Ausschnitts
      if (t.name && (k === 'strasse' || k === 'forst' || k === 'pfad' || k === 'wasser') && e.geometry) { const g = e.geometry.filter(Boolean), o = long.get(t.name); if (g.length > 1 && (!o || g.length > o.n)) long.set(t.name, { n: g.length, name: t.name, lat: g[g.length >> 1].lat, lon: g[g.length >> 1].lon, kind: k }); }
    }
    return { lines, labels: [...labels, ...long.values()], areas: [...areas] };
  }
  async function load(b, wide) {
    for (const u of SERVERS) try { const r = await fetch(u, { method: 'POST', body: new URLSearchParams({ data: query(b, wide) }), signal: AbortSignal.timeout(15000) }); if (r.ok) return read(await r.json()); } catch { /* nächster Server */ }
    return null;
  }
  root.Osm = { STYLES, query, read, load };
  if (typeof module !== 'undefined') module.exports = root.Osm;
})(typeof window !== 'undefined' ? window : globalThis);
