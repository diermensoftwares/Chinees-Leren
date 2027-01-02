/* bewaart de hele app op dit toestel, zodat hij ook opent zonder internet. Met internet krijg je altijd de nieuwste versie */
const NAAM = 'chinees-app-', VERSIE = '1c74cd3737', LIJST = {"./":"222a6c49-665074","fb.js?v=67ad28e4":"67ad28e4-255041","firebase-config.js?v=860e496f":"860e496f-402","font/han500.woff2":"b33a3611-195300","font/han700.woff2":"8056c34e-22564","font/hanx.woff2":"ae90fe4b-3132","font/ins.woff2":"adbdfd9a-30092","font/ns5.woff2":"8fa06e8c-13496","font/ns6.woff2":"0a389be1-13496","font/nx5.woff2":"358dd7ea-2000","font/nx6.woff2":"c81f4c7f-1984","font/ss6.woff2":"fd482aea-23412","hz/strokes.wasm":"4a54c2f6-486634","icoon-180.png":"27cf6e01-6629","icoon-512.png":"2fbe7651-23171","icoon.svg":"d6a612ad-1647","lib/hanzi-writer-3.7.2.js":"2bfdaf43-36966","lib/pinyin-pro-3.29.3.js":"097e036a-324448","manifest.webmanifest":"f3176c4e-325","tts/kg.wasm?v=9":"6efa4eb5-30463","tts/kr.wasm?v=9":"08a6318d-47702","tts/ks.wasm?v=9":"fbadbdac-44462","tts/stem.js?v=71":"b65d4fe9-72620","tts/stem4.json?v=71":"72f2131b-104566","ut/h7.wasm":"306577a8-3639140","ut/l3.wasm":"d4673d8a-101728","ut/l4.wasm":"f99b01b4-83776","ut/mic.js":"188f9064-321","ut/og.wasm":"9a342e47-35892","ut/oor.js?v=26":"cddb3919-55552","ut/or.wasm":"28848add-51672","ut/os.wasm":"561251f6-48432","ut/tok.json":"c0de997e-1310"}, EIGEN = NAAM + VERSIE;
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
  await stem(await (await c.match(W.find(u => u.startsWith('tts/stem4.json')))).json());
  await c.put('_lijst', new Response(JSON.stringify(LIJST)));
}
/* de nieuwe versie pas gebruiken als ook de stem die erbij hoort binnen is; tot dan blijft de vorige versie heel. De open pagina haalt de stem al op, zelf ophalen alleen als dat uitblijft */
async function stem(J) {
  const S = await caches.open('hsk-stem-v1'), er = async p => (await S.keys()).some(r => r.url.split('?')[0].endsWith('/' + p.u)); let t = 0;
  for (const p of Object.values(J.files).flat()) {
    while (!await er(p) && t++ < 60) await new Promise(z => setTimeout(z, 1000));
    if (await er(p)) continue;
    const r = await fetch(p.u); if (!r.ok) throw new Error(p.u + ' ' + r.status); await S.put(p.u, r);
  }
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
