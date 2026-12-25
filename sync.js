// Abgleich zwischen Geräten über ein privates GitHub-Repo. Der Schlüssel liegt nur in den gekoppelten Browsern.
(function (root) {
  'use strict';
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
  const pump = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

  function client({ repo, token }, fetcher = (...a) => fetch(...a)) {
    const call = async (path, opt = {}) => {
      let r; try { r = await fetcher(`https://api.github.com/repos/${repo}${path}`, { cache: 'no-store', ...opt, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', ...opt.headers } }); } catch { throw Object.assign(new Error('Keine Verbindung zu GitHub.'), { code: 'offline' }); }
      if (r.ok) return r; const code = r.status;
      throw Object.assign(new Error(code === 401 ? 'Der Schlüssel ist ungültig oder abgelaufen.' : code === 403 ? 'Der Schlüssel darf in diesem Repo nicht schreiben. Er braucht „Contents: Read and write“.' : code === 404 ? 'Das Repo wurde nicht gefunden, oder der Schlüssel gilt nicht dafür.' : code === 409 || code === 422 ? 'Gleichzeitige Änderung' : `GitHub antwortet mit Fehler ${code}.`), { code });
    };
    return {
      async check() { const r = await (await call('')).json(); if (!r.private) throw Object.assign(new Error('Dieses Repo ist öffentlich. Deine Fahrten gehören in ein privates Repo.'), { code: 'public' }); },
      async list() { try { const l = await (await call('/contents/')).json(); return new Map((Array.isArray(l) ? l : []).map(f => [f.name, f.sha])); } catch (e) { if (e.code === 404) return new Map(); throw e; } }, // leeres Repo
      async read(sha) { return new Uint8Array(await (await call(`/git/blobs/${sha}`, { headers: { Accept: 'application/vnd.github.raw+json' } })).arrayBuffer()); },
      async write(name, bytes, sha) { const r = await (await call(`/contents/${name}`, { method: 'PUT', body: JSON.stringify({ message: 'Trail-Planer: Abgleich', content: b64(bytes), ...(sha ? { sha } : {}) }) })).json(); return r.content.sha; },
    };
  }

  // Fahrten kompakt verpacken: Kopf als JSON, danach Unterschiede von Punkt zu Punkt als ganze Zahlen, alles gepackt
  const NONE = -2147483648;
  function newest(rides, most = 3e6) { const list = []; let n = 0; for (const r of [...rides].sort((a, b) => b.t0 - a.t0)) { if (n + r.n > most) break; n += r.n; list.push(r); } return list; }
  // from: Zeitpunkt, ab dem Fahrten gelten. Ältere Dateien werden nach dem Löschen ignoriert.
  async function packRides(rides, from = 0, most = 3e6) {
    const list = newest(rides, most), n = list.reduce((a, r) => a + r.n, 0);
    const head = new TextEncoder().encode(JSON.stringify({ from, list: list.map(r => ({ name: r.name, sport: r.sport, t0: r.t0, n: r.n })) })), pad = (4 - (head.length + 4) % 4) % 4, out = new Uint8Array(4 + head.length + pad + n * 16), d = new Int32Array(out.buffer, 4 + head.length + pad);
    new DataView(out.buffer).setUint32(0, head.length, true); out.set(head, 4); let k = 0;
    for (const r of list) for (const get of [i => r.lat[i], i => r.lon[i], i => Number.isFinite(r.ele[i]) ? Math.round(r.ele[i] * 10) : NONE, i => Number.isFinite(r.dt[i]) ? Math.round(r.dt[i] * 10) : NONE]) { let last = 0; for (let i = 0; i < r.n; i++) { const v = get(i); if (v === NONE) d[k++] = NONE; else { d[k++] = v - last; last = v; } } }
    return pump(out, new CompressionStream('gzip'));
  }
  async function unpackRides(bytes) {
    const u = await pump(bytes, new DecompressionStream('gzip')), h = new DataView(u.buffer).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(u.subarray(4, 4 + h))), d = new Int32Array(u.buffer, 4 + h + (4 - (h + 4) % 4) % 4); let k = 0;
    const rides = head.list.map(r => { const col = (T, f) => { const a = new T(r.n); let last = 0; for (let i = 0; i < r.n; i++) { const v = d[k++]; if (v === NONE) a[i] = NaN; else { last += v; a[i] = last / f; } } return a; }; return { ...r, lat: col(Int32Array, 1), lon: col(Int32Array, 1), ele: col(Float32Array, 10), dt: col(Float32Array, 10) }; });
    return { from: head.from, rides };
  }
  const rideKey = r => `${Math.round(r.t0) || 0}/${r.n}/${r.lat[0]}`;
  const mergeRides = (a, b) => { const m = new Map(a.map(r => [rideKey(r), r])); for (const r of b) if (!m.has(rideKey(r))) m.set(rideKey(r), r); return [...m.values()]; };

  // Gleicher Inhalt ergibt immer denselben Text, egal in welcher Reihenfolge er entstanden ist
  const canon = v => Array.isArray(v) ? `[${v.map(e => canon(e ?? null)).join()}]` : v && typeof v === 'object' ? `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join()}}` : JSON.stringify(v ?? null);

  const link = (base, c) => `${base}#koppeln=${btoa(JSON.stringify([c.repo, c.token])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  function fromLink(hash) { const m = /^#koppeln=([\w-]+)$/.exec(hash); if (!m) return null; try { const [repo, token] = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))); return /^[\w.-]+\/[\w.-]+$/.test(repo) && /^\w{20,255}$/.test(token) ? { repo, token } : null; } catch { return null; } }
  root.Sync = { client, packRides, unpackRides, newest, rideKey, mergeRides, canon, link, fromLink };
  if (typeof module !== 'undefined') module.exports = root.Sync;
})(typeof window !== 'undefined' ? window : globalThis);
