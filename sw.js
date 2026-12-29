/* bewaart de hele app op dit toestel, zodat hij ook opent zonder internet. Met internet krijg je altijd de nieuwste versie */
const NAAM = 'chinees-app-', VERSIE = '89c9653880', LIJST = {"./":"ef56f677","fb.js?v=027e59e8":"027e59e8","firebase-config.js?v=860e496f":"860e496f","font/han500.woff2":"522e62c8","font/han700.woff2":"563576cc","font/hanx.woff2":"d6ab82a7","font/ins.woff2":"adbdfd9a","font/ns5.woff2":"8fa06e8c","font/ns6.woff2":"0a389be1","font/nx5.woff2":"358dd7ea","font/nx6.woff2":"c81f4c7f","hz/strokes.wasm":"4a54c2f6","icoon-180.png":"28a024f0","icoon-512.png":"04e379e9","icoon.svg":"0a6a58d1","lib/hanzi-writer-3.7.2.js":"2bfdaf43","lib/pinyin-pro-3.29.3.js":"097e036a","manifest.webmanifest":"f3176c4e","tts/ort-wasm-simd-threaded.mjs":"ef4db725","tts/ort-wasm-simd-threaded.wasm":"04b07da4","tts/ort.wasm.min.js?v=2":"b4dbccef","tts/stem.js?v=14":"f40e992b","tts/stem4.json?v=14":"11fdcc06","ut/l3.wasm":"d4673d8a","ut/l4.wasm":"f99b01b4","ut/m.wasm":"3fd3c1d8","ut/mg.wasm":"e89966ae","ut/mic.js":"188f9064","ut/ms.wasm":"679cce7f","ut/ng.wasm":"b31d0422","ut/ns.wasm":"ec47bc9c","ut/oor.js?v=12":"727b5626","ut/tok.json":"c0de997e"}, EIGEN = NAAM + VERSIE;
/* de grote delen van de stem bewaart de stem zelf al */
const STEM = /\/tts\/s[a-z]+\d[a-z]?\.wasm$/;
const oude = async () => (await caches.keys()).filter(k => k.startsWith(NAAM) && k !== EIGEN);
async function vul() {
  const c = await caches.open(EIGEN), O = [];
  for (const k of await oude()) { const o = await caches.open(k), l = await o.match('_lijst'); if (l) O.push([o, await l.json()]); }
  const W = Object.keys(LIJST); let i = 0;
  const loop = async () => {
    while (i < W.length) {
      const u = W[i++]; if (await c.match(u)) continue; let r = null;
      /* niet veranderd: overnemen in plaats van opnieuw ophalen */
      for (const [o, l] of O) if (l[u] === LIJST[u]) { r = await o.match(u); if (r) break; }
      if (!r) { r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(u + ' ' + r.status); }
      await c.put(u, r);
    }
  };
  await Promise.all([loop(), loop(), loop()]);
  await c.put('_lijst', new Response(JSON.stringify(LIJST)));
}
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(vul()); });
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await oude()) await caches.delete(k); await self.clients.claim(); })()));
const mijn = async (q, o) => (await caches.open(EIGEN)).match(q, o);
async function pagina(q) {
  const net = fetch(q), wacht = new Promise(z => setTimeout(z, 3500));
  /* geen of heel traag internet: de bewaarde versie */
  const r = await Promise.race([net.catch(() => null), wacht]); if (r && r.ok) return r;
  return (await mijn('./')) || r || net;
}
async function deel(q) {
  const r = await mijn(q); if (r) return r;
  try { return await fetch(q); } catch (e) { const o = await mijn(q, { ignoreSearch: true }); if (o) return o; throw e; }
}
self.addEventListener('fetch', e => {
  const q = e.request, u = new URL(q.url); if (q.method !== 'GET' || u.origin !== location.origin || STEM.test(u.pathname)) return;
  e.respondWith(q.mode === 'navigate' ? pagina(q) : deel(q));
});
