/* de stem van de app: tekens -> duur en melodie -> klankbeeld -> geluid. Zelf getraind, alles draait op je eigen toestel */
var BASE = '', SR = 24000;
var CACHE_NAME = 'hsk-stem-v1', CANCEL = 0, STORED = 0;

function post(m, t) { try { self.postMessage(m, t || []); } catch (e) {} }
async function openCache() { try { if (self.caches) return await caches.open(CACHE_NAME); } catch (e) {} return null; }
function leaf(u) { return String(u).split('?')[0].split('/').pop(); }

/* wat al op dit apparaat staat, op bestandsnaam: na een nieuwe versie van de pagina blijft het model bruikbaar */
var OUD = [];
async function cacheMap(cache, keep) {
  var m = {};
  if (!cache) return m;
  try {
    var ks = await cache.keys();
    for (var i = 0; i < ks.length; i++) { var n = leaf(ks[i].url); if (keep[n] && !m[n]) m[n] = ks[i]; else OUD.push(ks[i]); }
  } catch (e) {}
  return m;
}

/* een deel laden, rechtstreeks op zijn plek in het geheugen */
async function loadPart(cache, have, p, out, off, onBytes) {
  var n = leaf(p.u);
  if (have[n]) {
    try { var hit = await cache.match(have[n]); if (hit) { var b = new Uint8Array(await hit.arrayBuffer()); if (b.length === p.n) { out.set(b, off); STORED++; onBytes(p.n); return; } } } catch (e) {}
  }
  for (var tr = 0; ; tr++) {
    var got = 0;
    try {
      var r = await fetch(BASE + p.u);
      if (!r.ok) throw new Error('download ' + n + ' ' + r.status);
      var rd = r.body && r.body.getReader ? r.body.getReader() : null;
      if (rd) { for (;;) { var x = await rd.read(); if (x.done) break; if (got + x.value.length > p.n) throw new Error('lengte ' + n); out.set(x.value, off + got); got += x.value.length; onBytes(x.value.length); } }
      else { var q = new Uint8Array(await r.arrayBuffer()); if (q.length > p.n) throw new Error('lengte ' + n); out.set(q, off); got = q.length; onBytes(got); }
      if (got !== p.n) throw new Error('onvolledig ' + n);
      break;
    } catch (e) { onBytes(-got); if (tr >= 2) throw e; await new Promise(function (z) { setTimeout(z, 700 * (tr + 1)); }); }
  }
  /* opslag vol: het bewaarde geluid weg (dat maakt de stem zo weer), anders wordt de hele stem elke keer opnieuw opgehaald */
  for (tr = 0; cache && tr < 2; tr++) {
    try { await cache.put(BASE + p.u, new Response(out.slice(off, off + p.n), { headers: { 'Content-Type': 'application/octet-stream' } })); STORED++; break; }
    catch (e) { try { var ks = await caches.keys(); for (var i = 0; i < ks.length; i++) if (/^hsk-clips-/.test(ks[i])) await caches.delete(ks[i]); } catch (x) {} }
  }
}

/* ---------- eigen rekenmotor ----------
   Alleen de paar rekenstappen die de vijf modellen nodig hebben (motor-stem/kern.c). Er is één blok geheugen: eerst de gewichten, daarachter een kladblok */
var K = null, G = null, F32 = null, NET = null, W0 = 0, KL0 = 0, KLP = 0;
function ruimte(eind) { var b = G.buffer.byteLength; if (eind > b) G.grow(Math.ceil((eind - b) / 65536)); if (!F32 || F32.buffer !== G.buffer) F32 = new Float32Array(G.buffer); }
/* n plaatsen (4 bytes) in het kladblok */
function nieuw(n) { var o = KLP; KLP = o + n * 4 + 15 & -16; ruimte(KLP); return o; }
function erin(a) { var o = nieuw(a.length); F32.set(a, o >> 2); return o; }
function eruit(o, n) { return F32.slice(o >> 2, (o >> 2) + n); }
/* sommen per kolom horen bij het rekenen in 8 bits; één keer uitrekenen */
function sommen(N) { if (Array.isArray(N)) { N.forEach(sommen); return; } if (!N || typeof N !== 'object') return; if (N.w !== undefined && N.k) { N.S = nieuw(N.m); K.som(W0 + N.w, N.k, N.m, N.S); if (N.v) { N.V = nieuw(N.m); K.som(W0 + N.v, N.k, N.m, N.V); } if (N.z7) { N.P = nieuw(N.m); K.paar(W0 + N.w, N.k, N.m, N.P); } return; } if (N.eb) { N.ep = nieuw(700 * 512); K.pak(W0 + N.e, 700, 512, N.ep); } for (var z in N) sommen(N[z]); }
var ARM = [0, 0];
/* er zijn vijf manieren van vermenigvuldigen. Alleen manieren die op dit toestel precies hetzelfde antwoord geven tellen mee; daarvan de snelste. Apart voor lagen in 7 bits (1) en in 8 bits (0) */
function snelst(man) {
  var l = NET.v.L[5].b, n = 8 * l.k, x = nieuw(n), y = nieuw(8 * l.m), i, r, goed, M, tel = [0, 0, 0, 0, 0];
  for (i = 0; i < n; i++) F32[(x >> 2) + i] = i % 97 === 0 ? 3 : i % 89 === 0 ? -3 : Math.sin(i * i) * (i & 512 ? 3 : 1);
  M = man.filter(function (a) { ARM[1] = a; vol(x, 8, l, y); var u = eruit(y, 8 * l.m); if (!goed) goed = u; return u.every(function (v, i) { return v === goed[i]; }) && rand(a, 1); });
  /* 1 is nooit sneller dan 4; 2 en 3 zijn dezelfde opdracht */
  M = M.filter(function (a) { return a !== 1 && !(a === 3 && M.indexOf(2) >= 0); });
  /* hoe vaak lukt het in een paar milliseconden. Zo telt een grove klok (Safari: hele milliseconden) niet mee, en de eerste ronde is om warm te lopen */
  if (M.length > 1) for (r = 0; r < 4; r++) M.forEach(function (a) { ARM[1] = a; var t0 = performance.now(), t, k = 0; while ((t = performance.now()) === t0 && k < 99) { vol(x, 8, l, y); k++; } t0 = t; k = 0; do { vol(x, 8, l, y); k++; t = performance.now() - t0; } while (t < 5); if (r) tel[a] = Math.max(tel[a], k / t); });
  ARM[1] = M.reduce(function (b, a) { return tel[a] > tel[b] ? a : b; }, M[0]);
  /* bij de gewone lagen hoort de manier voor hetzelfde soort toestel, als die daar ook klopt */
  ARM[0] = ARM[1] === 4 ? 1 : ARM[1]; if (!rand(ARM[0], 0)) ARM[0] = 0; return tel;
}
/* de vorige keer al gemeten wat hier het snelst is: dan alleen nog nakijken of het antwoord klopt */
function kent(a, man) {
  if (!a || a.length !== 2 || man.indexOf(a[0]) < 0 || man.indexOf(a[1]) < 0) return false; var l = NET.v.L[5].b, n = 8 * l.k, x = nieuw(n), y = nieuw(8 * l.m), i, u, v; for (i = 0; i < n; i++) F32[(x >> 2) + i] = i % 97 === 0 ? 3 : i % 89 === 0 ? -3 : Math.sin(i * i) * (i & 512 ? 3 : 1);
  ARM = [0, 0]; vol(x, 8, l, y); u = eruit(y, 8 * l.m); ARM = [a[0], a[1]]; vol(x, 8, l, y); v = eruit(y, 8 * l.m); return u.every(function (q, k) { return q === v[k]; }) && rand(a[1], 1) && rand(a[0], 0);
}
/* de grootste getallen die kunnen voorkomen: daar gaat een te krappe rekenmanier de fout in */
function rand(arm, z) {
  var k0 = KLP, k = 64, m = 4, N = z ? 64 : 127, w = nieuw(k), s = erin([1, 1, 1, 1]), b = nieuw(4), S = nieuw(4), P = nieuw(4), x = nieuw(k), y = nieuw(4), u = nieuw(4), q = nieuw(k * 24), I = new Int8Array(G.buffer), i, goed = true;
  for (i = 0; i < k * m; i++) I[w + i] = i < k ? N : i < 2 * k ? -N : i < 3 * k ? (i & 1 ? N : -N) : (i & 2 ? N : -N); for (i = 0; i < 4; i++) F32[(b >> 2) + i] = 0; K.som(w, k, m, S); K.paar(w, k, m, P);
  for (var c = 0; c < 3; c++) { for (i = 0; i < k; i++) F32[(x >> 2) + i] = c === 0 ? 1 : c === 1 ? (i & 1 ? 1 : -1) : (i & 2 ? 1 : -1); [[0, y], [arm, u]].forEach(function (v) { K.d8(x, 1, k, w, 0, s, b, S, 0, z ? P : 0, m, v[1], q, v[0]); }); for (i = 0; i < 4; i++) if (F32[(y >> 2) + i] !== F32[(u >> 2) + i]) goed = false; }
  KLP = k0; return goed;
}
function vol(x, T, l, y) { var q = nieuw((l.k + 15 & -16) * 24); K.d8(x, T, l.k, W0 + l.w, l.v ? W0 + l.v : 0, W0 + l.s, W0 + l.b, l.S, l.V || 0, l.P || 0, l.m, y, q, ARM[l.P ? 1 : 0]); KLP = q; return y; }
/* van d naar breed, buigen en weer terug naar d; per 32 beeldjes, dan past alles in het snelle geheugen */
function blok(h, T, d, L) { var B = 32, a = nieuw(B * L.a.m); for (var i = 0; i < T; i += B) { var m = Math.min(B, T - i), u = h + i * d * 4; vol(u, m, L.a, a); K.gelu(a, m * L.a.m); vol(a, m, L.b, u); } }
/* één laag: x wordt ter plekke bijgewerkt. e = het tijdstip van de ruisstap */
function laagje(x, T, L, e) {
  var k0 = KLP, d = L.d, h = nieuw(T * d); K.dw(x, T, d, W0 + L.dw, W0 + L.db, L.K, L.D, h, 0, T); K.ln(h, T, d, W0 + L.nw, W0 + L.nb, 1e-5);
  if (L.c) { var c = nieuw(L.c.m); vol(e, 1, L.c, c); K.ada(h, T, d, c); }
  blok(h, T, d, L); K.res(x, h, T, d, W0 + L.g); KLP = k0;
}
function letters(N, p, t) {
  var d = N.d, n = p.length, x = nieuw(n * d), i, k, s, e = W0 + N.e >> 2, tt = W0 + N.t >> 2, h = N.L.length >> 1;
  for (i = 0; i < n; i++) for (k = 0; k < d; k++) F32[(x >> 2) + i * d + k] = F32[e + p[i] * d + k] + F32[tt + t[i] * d + k];
  for (i = 0; i < h; i++) laagje(x, n, N.L[i]);
  var y = nieuw(n * NST * d), st = W0 + N.st >> 2; for (i = 0; i < n; i++) for (s = 0; s < NST; s++) for (k = 0; k < d; k++) F32[(y >> 2) + (i * NST + s) * d + k] = F32[(x >> 2) + i * d + k] + F32[st + s * d + k];
  for (i = h; i < N.L.length; i++) laagje(y, n * NST, N.L[i]);
  return vol(y, n * NST, N.o, nieuw(n * NST * N.o.m));
}
/* klanken -> wat ze betekenen (h, c) en hoe lang ze duren (d) */
function netA(p, t, sp) {
  KLP = KL0; var N = NET.a, n = p.length * NST, H = N.P.o.m, C = N.D.o.m, h = letters(N.P, p, t), x = nieuw(n * (H + 1)), i;
  for (i = 0; i < n; i++) { F32.copyWithin((x >> 2) + i * (H + 1), (h >> 2) + i * H, (h >> 2) + i * H + H); F32[(x >> 2) + i * (H + 1) + H] = sp; }
  var g = vol(x, n, N.du[0], nieuw(n * N.du[0].m)); K.gelu(g, n * N.du[0].m); var d = vol(g, n, N.du[1], nieuw(n)), u = { h: eruit(h, n * H), H: H, d: eruit(d, n), C: C }; KLP = KL0; u.c = eruit(letters(N.D, p, t), n * C); return u;
}
/* rijen van A (a breed) en B (b breed) naast elkaar */
function naast(A, a, B, b, L) { var x = nieuw(L * (a + b)), o = x >> 2, i; for (i = 0; i < L; i++) { F32.set(A.subarray(i * a, i * a + a), o + i * (a + b)); F32.set(B.subarray(i * b, i * b + b), o + i * (a + b) + a); } return x; }
function netB(h, H, ps, L) { KLP = KL0; var N = NET.b, x = vol(naast(h, H, ps, 3, L), L, N.i, nieuw(L * N.i.m)); N.L.forEach(function (l) { laagje(x, L, l); }); return eruit(vol(x, L, N.o, nieuw(L * 2)), L * 2); }
/* ---------- met zijn tweeën ----------
   De twee zware modellen (c en v) kunnen over twee rekenkernen verdeeld worden: deze worker doet de eerste helft van de beeldjes, de hulp de tweede.
   Bij elke laag kijkt een beeldje hoogstens 9 plaatsen opzij; alleen die randen gaan heen en weer. De uitkomst is tot op de laatste bit gelijk.
   Een deel: L = alle beeldjes hier in het geheugen (eigen + rand), van..tot = de eigen, buur = welke kant de ander zit (0 = alleen, 1 = erachter, -1 = ervoor) */
var RAND = 9, RANDM = 12, HULP = null, SAMEN = true, ALLEEN = false, BUUR = { poort: null, klus: 0, stop: 0, q: [], wacht: null };
function deel(L) { return { L: L, van: 0, tot: L, buur: 0 }; }
function stuur(x, R, d, r) { if (!R.buur) return; var o = (R.buur > 0 ? R.tot - r : R.van) * d + (x >> 2), a = F32.slice(o, o + r * d); BUUR.poort.postMessage({ t: 'rand', j: BUUR.klus, r: a }, [a.buffer]); }
function wek() { var w = BUUR.wacht; BUUR.wacht = null; if (w) w(); }
/* het volgende bericht van de ander, of niets als de klus gestopt is */
async function krijg(soort) { for (;;) { if (BUUR.stop >= BUUR.klus) return null; for (var i = 0; i < BUUR.q.length; i++) { var m = BUUR.q[i]; if (m.j === BUUR.klus && m.t === soort) { BUUR.q.splice(i, 1); return m; } } await new Promise(function (r) { BUUR.wacht = r; }); } }
/* alle lagen achter elkaar; x wordt ter plekke bijgewerkt. false = gestopt */
async function lagen(x, R, Ls, e, eps, id) {
  var d = Ls[0].d || 512, T = R.tot - R.van, ver = function (l) { return ((l.K || 7) >> 1) * (l.D || 1); };
  stuur(x, R, d, ver(Ls[0]));
  for (var z = 0; z < Ls.length; z++) {
    var L = Ls[z], k0 = KLP, r = ver(L), h, c = 0, a, i, m;
    if (R.buur) { var b = await krijg('rand'); if (!b || id <= CANCEL) return false; F32.set(b.r, (x >> 2) + (R.buur > 0 ? R.tot : R.van - r) * d); }
    else if (id !== undefined && z % 2 === 0) { await breathe(); if (id <= CANCEL) return false; }
    h = nieuw(T * d); K.dw(x, R.L, d, W0 + L.dw, W0 + L.db, L.K || 7, L.D || 1, h, R.van, R.tot); if (L.c) { c = nieuw(L.c.m); vol(e, 1, L.c, c); } a = nieuw(32 * L.a.m);
    /* het blok aan de rand eerst: dan is het al bij de ander voor die erom vraagt */
    for (var n = 0; n < T; n += 32) {
      m = Math.min(32, T - n); i = R.buur > 0 ? T - n - m : n; var u = h + i * d * 4; K.ln(u, m, d, W0 + L.nw, W0 + L.nb, eps); if (c) K.ada(u, m, d, c);
      vol(u, m, L.a, a); K.gelu(a, m * L.a.m); if (L.b.sc) K.schaal(a, m, L.a.m, W0 + L.b.sc); vol(a, m, L.b, u); K.res(x + (R.van + i) * d * 4, u, m, d, W0 + L.g); if (!n && z + 1 < Ls.length) stuur(x, R, d, ver(Ls[z + 1]));
    }
    KLP = k0;
  }
  return true;
}
/* één ruisstap: van de melodie (m) of van het klankbeeld (c). x en c: alleen de eigen beeldjes */
async function netS(N, x, a, c, b, t, R, id) {
  KLP = KL0; var n = N.nf, e = nieuw(n * 2), i, d = N.i.m, T = R.tot - R.van, fr = W0 + N.fr >> 2; for (i = 0; i < n; i++) { var v = Math.fround(t * F32[fr + i]); F32[(e >> 2) + i] = Math.sin(v); F32[(e >> 2) + n + i] = Math.cos(v); }
  var g = vol(e, 1, N.t0, nieuw(N.t0.m)); K.gelu(g, N.t0.m); var u = vol(g, 1, N.t2, nieuw(N.t2.m)), h = nieuw(R.L * d), y = h + R.van * d * 4; vol(naast(x, a, c, b, T), T, N.i, y);
  if (!await lagen(h, R, N.L, u, 1e-5, id)) return null; K.ln(y, T, d, W0 + N.nw, W0 + N.nb, 1e-5); return eruit(vol(y, T, N.o, nieuw(T * N.o.m)), T * N.o.m);
}
/* vijf rondes. Tijdstippen en weegfactoren zijn uitgerekend op echte teksten: even precies als acht tot twaalf gewone rondes */
async function ruisweg(x, C, cb, Z, R, id) {
  var x0 = x, VV = [], k, j, i; for (k = 0; k < Z.t.length; k++) { var v = await netS(NET.c, x, 100, C, cb, Z.t[k], R, id); if (!v) return null; VV.push(v); var w = Z.w[k], nx = new Float32Array(x.length); for (j = 0; j <= VV.length; j++) { var bn = j ? VV[j - 1] : x0, wj = w[j]; for (i = 0; i < nx.length; i++) nx[i] += wj * bn[i]; } x = nx; }
  return x;
}
/* de melodie: drie rondes, met weegfactoren die op echte teksten zijn uitgerekend. l0 en c: alleen de eigen beeldjes */
async function melodie(l0, c, b, R, id) {
  var m = NET.m, v = function (x, t) { return netS(m, x, 1, c, b, t, R, id); }, m0 = await v(l0, 0); if (!m0) return null; var m1 = await v(l0.map(function (v, i) { return v + 0.2 * m0[i]; }), 0.2); if (!m1) return null; var m2 = await v(l0.map(function (v, i) { return v + 1 * m1[i] * 0.8 - 0.2 * m0[i]; }), 0.6); if (!m2) return null;
  return l0.map(function (v, i) { return 1.027 * v + 0.1792 * m0[i] + 0.3928 * m1[i] + 0.4259 * m2[i]; });
}
/* klankbeeld M [100][L], beeldjes a..b met drie extra aan elke kant -> [beeldje][100] */
function strook(M, L, a, b) { var r = new Float32Array((b - a + 6) * 100); for (var i = a - 3; i < b + 3; i++) if (i >= 0 && i < L) for (var k = 0; k < 100; k++) r[(i - a + 3) * 100 + k] = M[k * L + i]; return r; }
/* strook -> per beeldje 513 sterktes (log) en 513 fases, op plaats uit */
async function netV(S, R, id) {
  var N = NET.v, d = 512, T = R.tot - R.van, x = nieuw(R.L * d), y = x + R.van * d * 4, r = erin(S); for (var i = 0; i < T; i++) K.df(r + i * 400, 1, 700, N.ep, W0 + N.eb, d, y + i * d * 4);
  K.ln(y, T, d, W0 + N.nw, W0 + N.nb, 1e-6); if (!await lagen(x, R, N.L, 0, 1e-6, id)) return 0; K.ln(y, T, d, W0 + N.fw, W0 + N.fb, 1e-6); return vol(y, T, N.o, nieuw(T * N.o.m));
}
/* de twee zware stukken, alleen of samen. Geeft null als er intussen iets anders voor moest */
function samen(L) { return HULP && SAMEN && L >= 40 ? L >> 1 : 0; }
function begin(L, h, r) { var j = ++BUUR.klus; BUUR.q.length = 0; BUUR.bezig = j; /* blijft de hulp hangen, dan verder zonder */ setTimeout(function () { if (BUUR.bezig === j && HULP) HULP.weg(); }, 12000); return { L: h + (r || RAND), van: 0, tot: h, buur: 1 }; }
function afbreken() { BUUR.bezig = 0; BUUR.stop = BUUR.klus; if (HULP) HULP.postMessage({ t: 'stop', j: BUUR.klus }); return null; }
async function melodieN(l0, c, b, L, id) {
  var h = L >= 100 ? samen(L) : 0; if (!h) return melodie(l0, c, b, deel(L), id); var R = begin(L, h, RANDM), a = l0.slice(h), d = c.slice(h * b); HULP.postMessage({ t: 'm', j: BUUR.klus, L: L - h, x: a, c: d, cb: b }, [a.buffer, d.buffer]);
  var u = await melodie(l0.slice(0, h), c, b, R, id), v = u && await krijg('uit'); if (!v || id <= CANCEL) return afbreken(); BUUR.bezig = 0; var y = new Float32Array(L); y.set(u); y.set(v.y, h); return y;
}
async function klankbeeld(x, C, cb, L, id) {
  var h = samen(L); if (!h) return ruisweg(x, C, cb, SJ.ronde, deel(L), id);
  var R = begin(L, h), a = x.slice(h * 100), c = C.slice(h * cb); HULP.postMessage({ t: 'c', j: BUUR.klus, L: L - h, x: a, c: c, cb: cb, Z: SJ.ronde }, [a.buffer, c.buffer]);
  var u = await ruisweg(x.subarray(0, h * 100), C, cb, SJ.ronde, R, id), v = u && await krijg('uit'); if (!v || id <= CANCEL) return afbreken(); BUUR.bezig = 0; var y = new Float32Array(L * 100); y.set(u); y.set(v.y, h * 100); return y;
}
async function stemgeluid(M, L, id) {
  KLP = KL0; var h = samen(L), U; if (!h) { U = await netV(strook(M, L, 0, L), deel(L), id); return U ? golf(U, L) : null; }
  var R = begin(L, h), s = strook(M, L, h, L); HULP.postMessage({ t: 'v', j: BUUR.klus, L: L - h, s: s }, [s.buffer]); var heel = nieuw(L * 1026); U = await netV(strook(M, L, 0, h), R, id);
  var v = U && await krijg('uit'); if (!v || id <= CANCEL) return afbreken(); BUUR.bezig = 0; F32.copyWithin(heel >> 2, U >> 2, (U >> 2) + h * 1026); F32.set(v.y, (heel >> 2) + h * 1026); return golf(heel, L);
}
/* de hulp zelf: een tweede worker met alleen de modellen c en v */
var KERN = async function () { var haal = async function (n) { var r = await fetch(BASE + 'tts/' + n + '?v=9'); if (!r.ok) throw new Error('motor ' + r.status); return (await WebAssembly.instantiate(await r.arrayBuffer(), {})).instance.exports; };
  /* de snelste motor die dit toestel aankan */
  try { K = await haal('kr.wasm'); return [0, 1, 2, 3, 4]; } catch (e) { } try { K = await haal('ks.wasm'); return [0, 1, 4]; } catch (e) { } K = await haal('kg.wasm'); return [0]; };
function hulpBericht(m) { hulpDoe(m).catch(function () { self.postMessage({ t: 'fout' }); }); }
async function hulpDoe(m) {
  if (m.t === 'rand') { BUUR.q.push(m); wek(); return; }
  if (m.t === 'stop') { BUUR.stop = Math.max(BUUR.stop, m.j); wek(); return; }
  if (m.t === 'begin') { BASE = m.base; await KERN(); G = K.memory; W0 = (K.begin() + 63 & -64) - m.van; ruimte(W0 + m.tot + 64); ARM = m.arm; NET = m.net; BUUR.poort = self; self.postMessage({ t: 'wil' }); return; }
  if (m.t === 'gewicht') { new Uint8Array(G.buffer).set(m.b, W0 + m.o); if (m.eind) { KLP = W0 + m.eind + 63 & -64; sommen(NET); KL0 = KLP; } self.postMessage({ t: m.eind ? 'klaar' : 'wil' }); return; }
  if (m.t !== 'c' && m.t !== 'v' && m.t !== 'm') return;
  BUUR.klus = m.j; BUUR.q = BUUR.q.filter(function (q) { return q.j >= m.j; }); KLP = KL0; var R = { L: m.L + RAND, van: RAND, tot: m.L + RAND, buur: -1 }, y;
  if (m.t === 'm') { R = { L: m.L + RANDM, van: RANDM, tot: m.L + RANDM, buur: -1 }; y = await melodie(m.x, m.c, m.cb, R); } else if (m.t === 'c') y = await ruisweg(m.x, m.c, m.cb, m.Z, R); else { var o = await netV(m.s, R); y = o && eruit(o, m.L * 1026); }
  if (y && BUUR.klus === m.j) self.postMessage({ t: 'uit', j: m.j, y: y }, [y.buffer]);
}
/* de hulp klaarzetten: de gewichten gaan in stukjes, dat houdt het geheugen laag */
function hulpStart() {
  var w, van = NET.c.i.w, o, STUK = 4194304, weg = function () { try { w.terminate(); } catch (e) { } if (HULP === w || !HULP) HULP = null; BUUR.stop = BUUR.klus; wek(); };
  (function zoek(N) { if (N && typeof N === 'object') for (var z in N) if (typeof N[z] === 'object') zoek(N[z]); else if (/^(w|s|b|v|dw|db|nw|nb|g|fr|e|eb|fw|fb)$/.test(z) && N[z] > 0) van = Math.min(van, N[z]); })({ m: NET.m, c: NET.c, v: NET.v }); van &= -64; o = van;
  try { w = new Worker(self.location.href); } catch (e) { return; } w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); weg(); };
  w.onmessage = function (e) { var m = e.data; if (m.t === 'fout') weg(); else if (m.t === 'rand' || m.t === 'uit') { BUUR.q.push(m); wek(); } else if (m.t === 'klaar') { if (ALLEEN) { weg(); return; } HULP = BUUR.poort = w; HULP.weg = weg; post({ type: 'hulp' }); } else if (m.t === 'wil') { var n = Math.min(NET.n, o + STUK), b = new Uint8Array(G.buffer).slice(W0 + o, W0 + n); w.postMessage({ t: 'gewicht', o: o, b: b, eind: n === NET.n ? n : 0 }, [b.buffer]); o = n; } };
  w.postMessage({ t: 'begin', base: BASE, van: van, tot: NET.n, arm: ARM, net: { m: NET.m, c: NET.c, v: NET.v } });
}
/* sterktes en fases -> geluid */
var TW = {};
function tabel(n) { if (!TW[n]) { var a = new Float32Array(n), h = n / 2; for (var k = 0; k < h; k++) { a[k] = Math.cos(2 * Math.PI * k / n); a[h + k] = Math.sin(2 * Math.PI * k / n); } TW[n] = a; } return TW[n]; }
function golf(U, T) { var L = 1024 + HOP * (T - 1), w = new Float32Array(1024), i, y, W, a, b; for (i = 0; i < 1024; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / 1024); y = nieuw(L); W = nieuw(L); a = erin(w); b = erin(tabel(1024)); K.istft(U, T, y, W, a, b); return eruit(y + 2048, L - 1024); }
var HOP = 256;
function trim(y) {
  var W = 240, n = Math.floor(y.length / W), rms = new Float32Array(n), peak = 0;
  for (var i = 0; i < n; i++) { var a = 0; for (var j = i * W; j < (i + 1) * W; j++) a += y[j] * y[j]; rms[i] = Math.sqrt(a / W); if (rms[i] > peak) peak = rms[i]; }
  var th = Math.max(0.003, peak * 0.03), s = 0, e = n - 1;
  while (s < n && rms[s] < th) s++;
  while (e > s && rms[e] < th) e--;
  var out = y.slice(Math.max(0, (s - 4) * W), Math.min(y.length, (e + 13) * W)), f = Math.min(out.length, Math.round(SR * 0.03));
  for (var k = 0; k < f; k++) out[out.length - 1 - k] *= k / f;
  var fi = Math.min(out.length, Math.round(SR * 0.005));
  for (var q = 0; q < fi; q++) out[q] *= q / fi;
  return out;
}

var MC = new MessageChannel(), waiting = null;
MC.port1.onmessage = function () { var w = waiting; waiting = null; if (w) w(); };
function breathe() { return new Promise(function (r) { waiting = r; MC.port2.postMessage(0); }); }
/* hoe sterk de toonvorm telt bij de neutrale toon en bij een derde toon aan het eind, en hoe zacht de neutrale toon is */
var NEUT = 0.75, DRIE = 0.85, LICHT = 0.72, STEMV = '71', queue = Promise.resolve();
var SJ = null, PIX = {}, NST = 3;
var KFIN = 'a o e er ai ei ao ou an en ang eng ong i ii iii ia ie iao iu ian in iang ing iong u ua uo uai ui uan un uang v ve'.split(' '), KINI = 'b p m f d t n l g k h j q x zh ch sh r z c s y w'.split(' ');

async function stemInit(base, arm) {
  BASE = base; var MAN;
  SJ = await fetch(BASE + 'tts/stem4.json?v=' + STEMV).then(function (r) { return r.json(); }); SJ.ph.forEach(function (p, i) { PIX[p] = i; }); NET = SJ.net;
  MAN = await KERN();
  var P = SJ.files.st, keep = {}, total = 0, done = 0, last = 0, cache = await openCache(), at = 0, i = 0; P.forEach(function (p) { keep[leaf(p.u)] = 1; p.o = total; total += p.n; });
  G = K.memory; W0 = K.begin() + 63 & -64; KL0 = W0 + NET.n + 63 & -64; ruimte(KL0);
  var have = await cacheMap(cache, keep), local = P.every(function (p) { return have[leaf(p.u)]; }), doel = new Uint8Array(G.buffer, W0, NET.n);
  var prog = function (n) { done += n; var t = Date.now(); if (t - last > 120) { last = t; post({ type: 'progress', done: done, total: total, local: local }); } };
  /* van je toestel: één voor één, dat houdt het geheugen laag. Van internet: twee tegelijk */
  var loop = async function () { while (i < P.length) { var p = P[i++]; await loadPart(cache, have, p, doel, p.o, prog); } }; await Promise.all(local ? [loop()] : [loop(), loop()]);
  KLP = KL0; sommen(NET); KL0 = KLP; if (!kent(arm, MAN)) snelst(MAN);
  /* de vorige stem pas weg als de nieuwe helemaal binnen is */
  OUD.forEach(function (k) { cache.delete(k); });

  post({ type: 'ready', cached: STORED === P.length, arm: ARM });
}
/* 儿 achter een woord smelt samen met de lettergreep ervoor: 点儿 is diǎr, niet dian-er. De n en de i aan het eind vallen weg doordat dat stuk heel kort is */
var ERH = { an: 'a', ian: 'ia', uan: 'ua', van: 've', ai: 'a', uai: 'ua', en: 'e', ei: 'e', un: 'u', ui: 'u', 'in': 'i', vn: 'v' };
function isErh(p, x) { return p[x] && p[x][0] === PIX.Fer && p[x][1] === 5 && x > 0 && p[x - 1][0] >= PIX.Fa; }
/* tekens zoals 'zh0','ong1' -> klank en toon */
function fonen(q, oz) {
  var o = [[PIX['^'], 0]], pr = '';
  q.forEach(function (k) {
    if (/^[a-z]+0$/.test(k) && KINI.indexOf(k.slice(0, -1)) >= 0) { pr = k.slice(0, -1); o.push([PIX['I' + pr], -1]); return; }
    var m = /^([a-z]+)([1-5])$/.exec(k);
    if (m) {
      var f = m[1], t = +m[2];
      if (f === 'i') f = /^[zcs]$/.test(pr) ? 'ii' : /^(zh|ch|sh|r)$/.test(pr) ? 'iii' : 'i';
      if (/^[jqxy]$/.test(pr) && f === 'u') f = 'v'; if (/^[jqxy]$/.test(pr) && f === 'ue') f = 've'; if (f === 'ue') f = 've';
      if (pr === 'y' && f === 'e') f = 'ie'; if (oz && oz.yw) f = { you: 'iu', wo: 'uo', wei: 'ui', wang: 'uang' }[pr + f] || f;
      if (KFIN.indexOf(f) < 0) { pr = ''; return; }
      if (o[o.length - 1][1] === -1) o[o.length - 1][1] = t; o.push([PIX['F' + f], t]); pr = ''; return;
    }
    o.push([PIX[k === '?' ? '?' : k === '.' || k === '!' ? '.' : ','], 0]); pr = '';
  });
  o = o.filter(function (x) { return x[1] >= 0; }); if (!(oz && oz.eo)) for (var x = 1; x < o.length; x++) if (isErh(o, x)) { var hn = SJ.ph[o[x - 1][0]].slice(1); if (/^I[jqxy]$/.test(SJ.ph[o[x - 2] ? o[x - 2][0] : 0])) hn = { uan: 'van', un: 'vn' }[hn] || hn; if (ERH[hn] && oz && oz.em) o[x - 1][0] = PIX['F' + ERH[hn]]; }
  var e = o[o.length - 1][0]; if (e !== PIX['.'] && e !== PIX['?']) o.push([PIX['.'], 0]); return o;
}
function lin(x, X, Y) { if (x <= X[0]) return Y[0]; for (var i = 1; i < X.length; i++) if (x <= X[i]) return Y[i - 1] + (Y[i] - Y[i - 1]) * (x - X[i - 1]) / (X[i] - X[i - 1]); return Y[Y.length - 1]; }
/* het schoolvoorbeeld van elke toon */
function toonVorm(t, a, eind, vorig, los) { return t === 1 ? los && T1 ? lin(a, [0, 0.2, 0.65, 1], [0.24 - 0.04 * T1, 0.25, 0.24, 0.24 - 0.035 * T1]) : 0.24 : t === 2 ? (T23 ? lin(a, [0, 0.15, 1], [-0.05, -0.04, 0.27]) : lin(a, [0, 0.35, 1], [-0.04, -0.05, 0.25])) : t === 3 ? eind && T23 ? lin(a, [0, 0.3, 0.7, 1], [-0.13, -0.33, -0.34, -0.07]) : lin(a, eind ? [0, 0.35, 0.55, 1] : [0, 0.45, 0.7, 1], eind ? [-0.08, -0.25, -0.21, 0.22] : [-0.06, -0.24, -0.25, -0.2]) : t === 4 ? lin(a, [0, 0.15, 1], [0.30, 0.31, -0.27]) : [-0.05, -0.08, -0.02, 0.1, -0.24, -0.1][vorig] - 0.06 * a; }
/* natuurlijk ritme in een zin: lettergrepen van één woord horen bij elkaar. De laatste van een woord duurt langer, woordjes als 我, 的 en 了 zijn kort. De getallen komen uit vloeiend gesproken Chinees.
   wg = aantal lettergrepen per woord; RT = nagemeten ritme van een vaste zin (een letter per lettergreep) */
function ritme(p, S, wg, rt) {
  var Z = SJ.zr, o = [], w = [], i, k; wg.forEach(function (n) { for (i = 0; i < n; i++) w.push([i, n]); }); if (w.length !== S.length) return null;
  S.forEach(function (x, z) {
    if (rt && rt.length === S.length) { o.push((parseInt(rt[z], 36) - 18) / 12); return; }
    var q = w[z], h = x && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa ? SJ.ph[p[x - 1][0]].slice(1) : '-', f = SJ.ph[p[x][0]].slice(1).replace(/^i+$/, 'i').replace(/^v/, /^[jqxy]$/.test(h) ? 'u' : 'v'), t = p[x][1], a = 0, v = function (g, n) { return Z[g][n] || 0; };
    a = v('t', t) + v('i', h) + v('f', f) + v('p', '' + (q[0] < q[1] - 1 ? Math.min(q[0], 2) : q[1] > 1 ? 3 : 0) + Math.min(q[1], 4)); if (q[1] < 2) a += v('k', (h === '-' ? '' : h) + '_' + f + t); var b = x - (h === '-' ? 1 : 2); if (b <= 0 || p[b][1] === 0 && p[b][0] < PIX.Ib) a += Z.b; o.push(a);
  });
  var m = 0, n = 0; o.forEach(function (v) { m += v; n++; }); m /= n; var u = o.map(function (v) { return Math.max(-0.5, Math.min(0.5, v - m)); });
  /* hulpwoordjes (我, 是, 在, 很 …) krijgen minder nadruk, gewone woorden houden hun toon */
  u.licht = S.map(function (x, z) { var h = x && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa ? SJ.ph[p[x - 1][0]].slice(1) : ''; return w[z][1] < 2 && SJ.zl.indexOf(h + '_' + SJ.ph[p[x][0]].slice(1) + p[x][1]) >= 0; }); return u;
}
/* gelijkmatig tempo: elke lettergreep komt dicht bij de streeftijd, dus geen gehaaste stukjes in een zin en zinnen niet veel sneller dan woorden */
function gelijk(d, p, nst, fa, ib, doel, speed, vrij, wg, rt) {
  var S = [], n = p.length, i; for (i = 0; i < n; i++) if (p[i][0] >= fa) S.push(i);
  var fps = SR / HOP, e0 = lin(S.length - (GEO ? 0 : S.filter(function (x) { return isErh(p, x); }).length), [1, 2, 3, 5, 12], doel) * fps / speed;
  var som = function (x) { var a = 0; for (var k = 0; k < nst; k++) a += d[x * nst + k]; return a; };
  var zet = function (x, w) { var a = som(x), c = 0, v = 0; for (var k = 0; k < nst; k++) { c += d[x * nst + k] * w / a; var m = Math.max(1, Math.round(c) - v); d[x * nst + k] = m; v += m; } };
  /* in een zin: lettergrepen dicht bij elkaar in lengte, en elke komma ongeveer even lang */
  var rm = wg && wg.length > 1 && S.length > 2 && SJ.zr ? ritme(p, S, wg, rt) : null, e1 = lin(S.length, [3, 5, 8, 14], [0.34, 0.31, 0.29, 0.275]) * fps / speed; LUX = {};
  var zin = (S.length > 4 || !!rm) && !RU, ma = zin ? 0.3 : 0.5, mi = zin ? 0.86 : 0.68, mx = zin ? 1.18 : 1.45; if (zin) e0 *= 0.95;
  if (zin) for (i = 1; i < n - 1; i++) if (p[i][0] === PIX[','] && !(vrij && vrij[i])) zet(i, Math.min(0.32, Math.max(0.22, Math.sqrt(som(i) / fps * 0.27))) * fps / speed);
  S.forEach(function (x, z) {
    if (!GEO && isErh(p, x)) return;
    var her = !GEO && isErh(p, x + 1), slot = z === S.length - 1 || her && z === S.length - 2 || p[x + 1 + her][1] === 0 && p[x + 1 + her][0] < ib, nt = p[x][1] === 5, e = e0 * (nt ? SJ.nt || 0.5 : slot && p[x][1] === 3 ? (zin ? 1.15 : 1.22) : slot && S.length > 1 ? (zin ? 1.1 : 1.12) : 1), h = x && p[x - 1][0] >= ib && p[x - 1][0] < fa, a = h ? som(x - 1) : 0, g = a + som(x);
    var w = e * Math.min(nt ? 1.1 : mx, Math.max(nt ? 0.85 : mi, Math.pow(g / e, ma))), a1 = h ? Math.min(a * Math.pow(w / g, 0.4), w * 0.45) : 0; if (DI && h && S.length < 2 && SJ.ph[p[x - 1][0]] === 'Ij') a1 = Math.min(a1, DI); var I = h && SJ.ini && SJ.ini[SJ.ph[p[x - 1][0]]];
    /* b, d, g: korte plof zonder lucht erachter; w en y: strak begin. Lengtes uit echte spraak */
    if (I) { I = I[S.length < 2 ? 0 : S.length < 4 ? 1 : 2]; if (YK !== 1 && SJ.ph[p[x - 1][0]] === 'Iy') I = I.map(function (v) { return v * YK; }); a1 = 0; for (var k = 0; k < nst; k++) { d[(x - 1) * nst + k] = Math.max(1, Math.round(I[k] / Math.pow(speed, 0.4))); a1 += d[(x - 1) * nst + k]; } } else if (h) zet(x - 1, a1);
    if (rm) { var ez = z === S.length - 1 || her && z === S.length - 2; w = e1 * Math.exp((rm[z] > 0 ? 0.75 : 0.85) * rm[z]) * (nt ? 0.94 : 1) * (ez ? (nt ? 1.15 : p[x][1] === 3 ? 1.45 : 1.35) : slot ? 1.25 : 1) * (her ? 1.25 : 1); /* langer klinkt als twee lettergrepen */ w = Math.min(w, (ez ? p[x][1] === 3 ? 0.5 : 0.46 : her ? 0.44 : slot ? 0.4 : 0.365) * fps / speed); if (rm.licht[z] && !slot) LUX[x] = 1; if (h) { a1 = I ? a1 : Math.min(a * Math.pow(Math.min(1, w / g), /* de lucht na p, t, k, q, ch en c blijft duidelijk */ /^I(p|t|k|q|c|ch)$/.test(SJ.ph[p[x - 1][0]]) ? 0.1 : 0.4), w * 0.48); if (!I) zet(x - 1, a1); } }
    if (her) { w = Math.max(w, rm ? 0 : e0 * 0.95) * 1.06; var vk = w - a1, dl = ERD; zet(x, Math.max(3, vk * dl)); zet(x + 1, vk * (1 - dl)); } else zet(x, w - a1);
  });
  return d;
}
/* scherpe medeklinkers. b, d, g: stil voor de plof en een heldere plof. w: begint donker en rond, en gaat dan pas open */
function scherp(M, L, p, d, b, o) {
  for (var x = 1; x < p.length; x++) {
    var m = SJ.ph[p[x][0]], s = b[x], e = b[x + 1], los = p[x - 1][1] === 0 && p[x - 1][0] < PIX.Ib, f, k, v;
    if (m === 'Ig' || m === 'Id' || m === 'Ib') {
      var q = s + d[x * NST], r = q + d[x * NST + 1], h = m === 'Ig' ? o.g : o.bd;
      for (f = los ? Math.max(0, s - 6) : s; f < r; f++) for (k = 0; k < 100; k++) M[k * L + f] += f < q - 1 ? -(los ? o.stil : o.stil / 2) : f < q ? 0 : h * lin(k, [10, 22, 80, 95], [0, 1, 1, 0.3]);
    } else if (m === 'Iw') {
      for (f = los ? Math.max(0, s - 6) : s; f < e; f++) { v = f < s ? 1 : 1 - (f - s + 0.5) / (e - s); for (k = 0; k < 100; k++) M[k * L + f] -= f < s ? o.stil : v * (o.w * lin(k, [16, 30], [0, 1]) + o.wl); }
    }
  }
}
/* glans: ruis tussen de boventonen weghalen. De toonhoogte is precies bekend, dus elke stemtrilling wordt gemengd met de vorige en de volgende */
/* getallen met dubbele precisie in het kladblok */
function dubbel(a) { var o = nieuw(a.length * 2); new Float64Array(G.buffer, o, a.length).set(a); return o; }
/* toonhoogte per beeldje -> per monster (f) en de opgetelde fase (p) */
function toonlijn(lf, n) { var L = lf.length, m = Math.ceil(n / HOP) + 1, E = [], R = []; for (var i = 0; i < m; i++) { var a = lf[Math.min(L - 1, i)], b = lf[Math.min(L - 1, i + 1)]; E.push(110 * Math.exp(a)); R.push(Math.exp((b - a) / HOP)); } var u = { f: nieuw(n), p: nieuw(n) }; K.toon(dubbel(E), dubbel(R), n, u.f, u.p); return u; }
function laag(x, n, f) { var w = 2 * Math.PI * f / SR, c = Math.cos(w), a = Math.sin(w) / Math.SQRT2, d = 1 + a, b0 = (1 - c) / 2 / d, y = nieuw(n); K.laagf(x, n, dubbel([b0, 2 * b0, -2 * c / d, (1 - a) / d]), y); return y; }
/* x maal 10^(g/20), g per beeldje */
/* de opnames waarvan de stem heeft geleerd, missen de hoogste tonen: daardoor klinkt hij dof, als door een telefoon.
   Voorspel ze uit de rest van het klankbeeld, zoals ze in heldere opnames samenhangen, en vul alleen aan wat ontbreekt */
var HNET = null, HO = null, HD = 6, HN = 0.2;
/* de opnames waarvan de stem heeft geleerd, zijn in een kamer gemaakt: er zit galm en wat ruis in, en de stem heeft dat meegeleerd.
   De galm van nu is een zwakke echo van wat net daarvoor klonk. Schat hem per toonhoogte en haal hem eraf. In een pauze is het echt stil */
function droog(M, L, p, b, o) {
  var k, t, i, j, U = new Float32Array(L), max = Math.exp(-2 * o.max);
  /* zachte medeklinkers (h, l, n …) lijken op galm: daar voorzichtig */
  var Z = new Float32Array(L).fill(1); p.forEach(function (q, z) { if (/^I[mnlrhfwy]$/.test(SJ.ph[q[0]])) for (t = b[z]; t < b[z + 1] + 2 && t < L; t++) Z[t] = 0.35; else if (q[0] >= PIX.Ib && q[0] < PIX.Fa) for (t = Math.max(b[z], b[z + 1] - 3); t < b[z + 1] + 2 && t < L; t++) Z[t] = 0.6; });
  var GL = new Float32Array(L * 2), KS = [], sg = o.sg || 0.01, GH = Math.ceil(2.5 * sg), GW = []; for (i = 0; i <= GH; i++) GW.push(Math.exp(-i * i / 2 / sg / sg)); p.forEach(function (q, z) { if (q[0] >= PIX.Fa) KS.push([b[z], Math.min(L, b[z + 1])]); });
  /* tussen de klinkers en aan het begin van een klinker mag het steviger: daar zit de galm van de vorige klank. Verderop in de klinker niet, anders lijkt hai op han */
  var CC = new Float32Array(L).fill(o.cc || o.c); KS.forEach(function (v) { for (t = v[0]; t < v[1]; t++) { var fr = Math.min(1, Math.max(0, (t - v[0] - 7) / 9)); CC[t] = (o.cb || o.c) * (1 - fr) + o.c * fr; } });
  for (k = 0; k < 100; k++) {
    var P = new Float64Array(L), R = 0; for (t = 0; t < L; t++) P[t] = Math.exp(2 * M[k * L + t]);
    for (t = 0; t < L; t++) { if (t >= o.T) R = o.r * R + (1 - o.r) * P[t - o.T]; var g = 1 - CC[t] * Z[t] * R / P[t]; GL[t] = g < 1 ? 0.5 * Math.log(g > max ? g : max) * (Z[t] < 1 ? 0.5 + Z[t] / 2 : 1) : 0; }
    /* binnen een klinker rustig reageren: anders wordt elk schommelingetje een rilling */
    KS.forEach(function (v) { for (t = v[0]; t < v[1]; t++) { var u = 0, z = 0; for (i = Math.max(v[0], t - GH); i <= Math.min(v[1] - 1, t + GH); i++) { var w = GW[i < t ? t - i : i - t]; u += w; z += w * GL[i]; } M[k * L + t] += z / u; GL[t + L] = 1; } });
    for (t = 0; t < L; t++) if (GL[t + L]) GL[t + L] = 0; else M[k * L + t] += GL[t];
  }
  p.forEach(function (q, z) { if (q[1] || q[0] >= PIX.Ib) return; var a = b[z] + (z ? 5 : 0), e = b[z + 1] - (z < p.length - 1 ? 2 : 0); for (t = a; t < e; t++) U[t] = o.stil * Math.min(1, z ? (t - a + 1) / 8 : 1, z < p.length - 1 ? (e - t) / 3 : 1); });
  for (t = 0; t < L; t++) if (U[t]) for (k = 0; k < 100; k++) M[k * L + t] -= U[t];
}
/* een losse klank hoort in één lijn door te klinken. Vul per toonhoogte korte kuilen op (smaller dan 2w beeldjes) tot de laagste van de twee randen, en strijk daarna licht glad */
function vul(M, L, a, e, van, w, sg) {
  var N = e - a, A = new Float32Array(N), C = new Float32Array(N), G = [], h = Math.ceil(2.5 * sg), k, i, j; if (N < 4) return; for (i = 0; i <= h; i++) G.push(Math.exp(-i * i / 2 / sg / sg));
  for (k = 0; k < 100; k++) {
    for (i = 0; i < N; i++) A[i] = M[k * L + a + i];
    for (i = 0; i < N; i++) { var l = -99, r = -99; for (j = Math.max(0, i - w); j <= i; j++) if (A[j] > l) l = A[j]; for (j = Math.min(N - 1, i + w); j >= i; j--) if (A[j] > r) r = A[j]; C[i] = l < r ? l : r; if (i + a <= van && l - 0.8 > C[i]) C[i] = l - 0.8; /* tussen medeklinker en klinker geen gat */ }
    for (i = 0; i < N; i++) { if (i + a < van + 2) { M[k * L + a + i] = C[i]; continue; } var u = 0, z = 0; for (j = -h; j <= h; j++) { var x = i + j; if (x < van - a || x >= N) continue; u += G[j < 0 ? -j : j]; z += G[j < 0 ? -j : j] * C[x]; } M[k * L + a + i] = z / u; }
  }
}
function helder(M, L, H, zd, kr) {
  var KH = H.K, n = KH >> 2, B = n + 1, U = 100 - KH, h = H.c.length, R = ruis(L * U, zd, 1), ma = new Float32Array(L), i, j, k; KLP = KL0;
  if (!HNET) { var los = function (t, s) { return Float32Array.from(atob(t), function (c) { return (c.charCodeAt(0) << 24 >> 24) * s; }); }; HNET = [los(H.a, H.as), los(H.b, H.bs), Float32Array.from(H.c), Float32Array.from(H.d)]; }
  /* invoer: 19 stukjes klank en de sterkte, van vijf beeldjes naast elkaar; aan de randen het eerste en laatste beeldje herhaald */
  var hX = nieuw((L + 4) * B), X = F32.subarray(hX >> 2, (hX >> 2) + (L + 4) * B); for (i = 0; i < L; i++) {
    var m = 0, r = (i + 2) * B; for (j = 0; j < n; j++) m += X[r + j] = (M[(j * 4) * L + i] + M[(j * 4 + 1) * L + i] + M[(j * 4 + 2) * L + i] + M[(j * 4 + 3) * L + i]) / 4;
    ma[i] = m /= n; for (j = 0; j < n; j++) X[r + j] -= m; X[r + n] = Math.min(4, Math.max(-4, m + 5)) * 0.3;
  }
  X.copyWithin(0, 2 * B, 3 * B); X.copyWithin(B, 2 * B, 3 * B); X.copyWithin((L + 2) * B, (L + 1) * B, (L + 2) * B); X.copyWithin((L + 3) * B, (L + 1) * B, (L + 2) * B);
  var g = HNET.map(erin), y = nieuw(L * h), u = nieuw(L * U); K.dicht(hX, L, B, 5 * B, g[0], g[2], h, y); K.gelu(y, L * h); K.dicht(y, L, h, h, g[1], g[3], U, u); var Q = F32.subarray(u >> 2, (u >> 2) + L * U), ho = HO === null ? H.o : HO, rr = H.r.map(function (v) { return HN * v; });
  for (i = 0; i < L; i++) {
    var aan = Math.min(1, Math.max(0, (ma[i] + HD) / 1.5)) * kr; /* niet in (bijna) stille stukjes: daar hoor je het als ruis */ if (!aan) continue;
    /* een sis is van zichzelf al hoog: daar maar half */
    var hi = 0, lo = 0; for (k = 60; k < 76; k++) hi += M[k * L + i] / 16; for (k = 6; k < 30; k++) lo += M[k * L + i] / 24; if (hi > lo) aan *= Math.max(0.5, 1 - (hi - lo) / 2);
    var e0 = 0, e1 = 0; for (k = 30; k < 100; k++) e0 += Math.exp(2 * M[k * L + i]); e1 = e0;
    for (k = 0; k < U; k++) { var ix = (KH + k) * L + i, q = Q[i * U + k] + ma[i] + ho + rr[k] * R[i * U + k] - M[ix]; if (q > 0) { e1 -= Math.exp(2 * M[ix]); M[ix] += q * aan * Math.min(1, (k + 1) / 4); e1 += Math.exp(2 * M[ix]); } }
    /* even sterk als eerst: anders wordt de s, sh en x te scherp */
    if (e1 !== e0) { e1 = Math.log(e0 / e1) / 2; for (k = 30; k < 100; k++) M[k * L + i] += e1; }
  }
}
function sterkte(x, g) { KLP = KL0; var L = g.length, m = Math.ceil(x.length / HOP) + 1, E = [], R = []; for (var i = 0; i < m; i++) { var a = g[Math.min(L - 1, i)], b = g[Math.min(L - 1, i + 1)]; E.push(Math.pow(10, a / 20)); R.push(Math.pow(10, (b - a) / 20 / HOP)); } var o = erin(x); K.maatdb(o, x.length, dubbel(E), dubbel(R)); return eruit(o, x.length); }
var GLF = 1500;
function glans(x, lf, vv, a) {
  KLP = KL0; var n = x.length, q = Math.floor(n / 512) + 2, hx = erin(x), lo = laag(hx, n, GLF), /* alleen de lage tonen: hoger maakt dit het geluid juist ruwer */ V = erin(vv.map(function (v, i) { return ((vv[i - 1] || 0) + v + (vv[i + 1] || 0)) / 3; })), y = nieuw(n);
  K.glansc(hx, lo, toonlijn(lf, n).f, V, vv.length, n, a, q, nieuw(q), nieuw(q), y); return eruit(y, n);
}
/* soms ontbreken de oneven boventonen en lijkt de stem een octaaf hoger, als van iemand anders. Vul ze aan vanuit hun buren */
var OCT = 0, YK = 1, DI = 0, GEO = false, ERD = 0.3, RU = false, T1 = 0.4, T23 = 1, LUX = {};
function octaaf(Q, K) {
  var th = null, hoek = function (q, a, b) { return Math.atan2(q[1][b] * q[0][a] - q[0][b] * q[1][a], q[0][b] * q[0][a] + q[1][b] * q[1][a]); }, wr = function (x) { return Math.atan2(Math.sin(x), Math.cos(x)); }, R = Q.map(function (q) { if (!q) return 9; var o = 0, e = 1e-9; for (var k = 0; k < 10; k += 2) o += Math.hypot(q[0][k], q[1][k]); for (k = 1; k < 10; k += 2) e += Math.hypot(q[0][k], q[1][k]); return o / e; });
  OCT = 0;
  Q.forEach(function (q, m) {
    if (!q) { th = null; return; } var a = 0, b = 0, w = 0, n = 0; for (var j = -4; j <= 4; j++) if (Q[m + j]) { w += R[m + j]; n++; } var g = Math.min(1, Math.max(0, (0.62 - w / n) / 0.22)), k, s, c;
    if (g <= 0) { for (k = 0; k < 9; k++) { s = Math.hypot(q[0][k], q[1][k]) * Math.hypot(q[0][k + 1], q[1][k + 1]); c = hoek(q, k, k + 1); a += s * Math.cos(c); b += s * Math.sin(c); } th = Math.atan2(b, a); return; }
    for (k = 1; k < 11; k += 2) { s = Math.hypot(q[0][k], q[1][k]) * Math.hypot(q[0][k + 2], q[1][k + 2]); c = hoek(q, k, k + 2); a += s * Math.cos(c); b += s * Math.sin(c); }
    var t = Math.atan2(b, a) / 2; if (th !== null && Math.cos(t - th) < 0) t += Math.PI; th = t; OCT++;
    for (k = 0; k + 1 < K; k += 2) {
      var hi = Math.hypot(q[0][k + 1], q[1][k + 1]); if (hi < 1e-9) break; var lo = k ? Math.hypot(q[0][k - 1], q[1][k - 1]) : hi * 0.8, f = k ? Math.atan2(q[1][k - 1], q[0][k - 1]) + t + wr(hoek(q, k - 1, k + 1) - 2 * t) / 2 : Math.atan2(q[1][1], q[0][1]) - t, d = Math.sqrt(lo * hi), h = Math.hypot(q[0][k], q[1][k]);
      q[0][k] = q[0][k] * (1 - g) + g * Math.max(h, d) * Math.cos(f); q[1][k] = q[1][k] * (1 - g) + g * Math.max(h, d) * Math.sin(f);
    }
  });
}
/* vaste stem: haalt het trillen uit klinkers. Elke boventoon wordt opgemeten, het wiebelen ten opzichte van de gewenste toonhoogte eruit gehaald, en weer opgebouwd */
var VT = 4600;
function vast(x, lf, vv) {
  var n = x.length, L = lf.length, H = 120, F = Math.ceil(n / H), KM = 44, SB = KM * 8, i, m, V = new Float32Array(F), KX = 0, VEN = {};
  var op = function (A, t) { var i = Math.min(A.length - 1, Math.floor(t)), j = Math.min(A.length - 1, i + 1); return A[i] + (A[j] - A[i]) * Math.min(1, t - i); };
  KLP = KL0; var hx = erin(x), hp = toonlijn(lf, n).p, hs = nieuw(n), hc = nieuw(n), h1 = nieuw(1200), h2 = nieuw(1200), hr = nieuw(F * KM * 2), hq = nieuw(F * KM * 2), hg = nieuw(F * KM * 2), hm = nieuw(F * KM), hk = nieuw(F), ho = nieuw(n), hn = nieuw(n); K.sincos(hp, n, hs, hc);
  F32.fill(0, hr >> 2, (hr >> 2) + F * KM * 2); F32.fill(0, hk >> 2, (hk >> 2) + F); F32.fill(0, ho >> 2, (hn >> 2) + n);
  var VS = vv.map(function (v, i) { return ((vv[i - 1] || 0) + v + (vv[i + 1] || 0)) / 3; }), kn = [];
  for (m = 0; m < F; m++) {
    var c = m * H, f0 = 110 * Math.exp(op(lf, c / HOP)), w = Math.round(1.5 * SR / f0); V[m] = Math.min(1, Math.max(0, op(VS, c / HOP) * 2 - 0.6)); kn[m] = 0; if (V[m] <= 0 || c - w < 0 || c + w >= n) { V[m] = 0; continue; }
    kn[m] = Math.min(KM, Math.floor(VT / f0)); KX = Math.max(KX, kn[m]); if (!VEN[w]) { VEN[w] = nieuw(2 * w); K.venster(2 * w, 2 / w, VEN[w]); }
    K.meet(hx + (c - w) * 4, VEN[w], hc + (c - w) * 4, hs + (c - w) * 4, 2 * w, kn[m], hr + m * SB, hr + m * SB + KM * 4, h1, h2);
  }
  new Int32Array(G.buffer, hk, F).set(kn); K.wiebel(hr, hk, F, KM, hq);
  if (!SJ.geenvul) octaaf(kn.map(function (k, m) { var o = (hq + m * SB) >> 2; return k ? [F32.subarray(o, o + KM), F32.subarray(o + KM, o + 2 * KM)] : null; }), KM);
  K.glad(hq, hk, F, KM, KX, hm, hg);
  if (VT < 4600) K.terug(hg, hk, F, KM);
  for (m = 0; m + 1 < F; m++) if (kn[m] || kn[m + 1]) { var a = kn[m] ? m * SB : -1, b = kn[m + 1] ? (m + 1) * SB : -1, o4 = m * H * 4; K.bouw(hc + o4, hs + o4, Math.min(n - m * H, H), H, KX, KM, a < 0 ? 0 : hr + a, b < 0 ? 0 : hr + b, a < 0 ? 0 : hg + a, b < 0 ? 0 : hg + b, V[m], V[m + 1], ho + o4, hn + o4); }
  var o = ho >> 2, xx = hx >> 2; for (i = 0; i < n; i++) F32[o + i] = F32[xx + i] - F32[o + i];
  var rl = laag(ho, n, VT * 0.76), y = nieuw(n); K.meng(hn, ho, rl, erin(V), F, H, n, y); return eruit(y, n);
}
/* verschuiven met minder dan een monster: de gewichten staan klaar in een tabel */
function schuifTabel() {
  if (!SNC) { SNC = new Float32Array(1025 * 12); for (var i = 0; i <= 1024; i++) for (var k = -5; k < 7; k++) { var l = i / 1024 - k; SNC[i * 12 + k + 5] = l === 0 ? 1 : Math.sin(Math.PI * l) / (Math.PI * l) * (0.5 + 0.5 * Math.cos(Math.PI * l / 7)); } }
  return SNC;
}
/* vaste toonhoogte: meet hoeveel de stem voor- of achterloopt op de gewenste toonlijn en schuif het geluid daar een fractie op.
   Alleen het wankelen verdwijnt, de klank zelf verandert niet */
function recht(x, lf, vv, kr) {
  var n = x.length, H = 30, F = Math.ceil(n / 120), KM = 14, SB = KM * 8, VEN = {}, m, k, i; KLP = KL0;
  var op = function (A, t) { var i = Math.min(A.length - 1, Math.floor(t)), j = Math.min(A.length - 1, i + 1); return A[i] + (A[j] - A[i]) * Math.min(1, t - i); };
  var uit0 = vv.length; while (uit0 > 0 && !vv[uit0 - 1]) uit0--; uit0 *= HOP;
  if (!DUN) { DUN = { w: new Float32Array(24), C: new Float32Array(KM * 136), g: [1.5, RS].map(function (s) { return Float64Array.from({ length: Math.ceil(2.5 * s) + 1 }, function (_, z) { return Math.exp(-z * z / 2 / s / s); }); }) }; var som = 0; for (i = 0; i < 24; i++) { var z = i - 12; som += DUN.w[i] = (z ? Math.sin(Math.PI * z / 4.4) / (Math.PI * z / 4.4) : 1) * (0.5 + 0.5 * Math.cos(Math.PI * z / 12.5)); } for (i = 0; i < 24; i++) DUN.w[i] /= som; for (k = 0; k < KM; k++) for (i = 0; i < 65; i++) { DUN.C[k * 68 + i] = Math.cos((k + 1) * (i - 32) * 0.025); DUN.C[(KM + k) * 68 + i] = Math.sin((k + 1) * (i - 32) * 0.025); } }
  var hx0 = nieuw(n + 128), hx = hx0 + 256, n4 = n >> 2, hd = nieuw(n4), hp = toonlijn(lf, n).p, ph = nieuw(n4), hs = nieuw(n4), hc = nieuw(n4), h1 = nieuw(400), h2 = nieuw(400), hr = nieuw(F * KM * 2), hk = nieuw(F), d4 = nieuw(F), ven = nieuw(40000), vp = ven;
  F32.fill(0, hx0 >> 2, (hx0 >> 2) + n + 128); F32.set(x, hx >> 2); K.dun(hx, n, erin(DUN.w), hd); for (i = 0; i < n4; i++) F32[(ph >> 2) + i] = F32[(hp >> 2) + i * 4]; K.sincos(ph, n4, hs, hc); F32.fill(0, hr >> 2, (hr >> 2) + F * KM * 2);
  var kn = new Int32Array(F), w0 = new Float64Array(F); for (m = 0; m < F; m++) {
    var c = m * H, f0 = 110 * Math.exp(op(lf, m * 120 / HOP)), w = Math.round(1.5 * SR / 4 / f0); w0[m] = 2 * Math.PI * f0 / SR; if (op(vv, m * 120 / HOP) < 0.6 || c - w < 0 || c + w >= n4) continue;
    if (!VEN[w]) { if (vp + w * 8 > ven + 160000) continue; VEN[w] = vp; vp += w * 8 + 15 & -16; K.venster(2 * w, 2 / w, VEN[w]); } kn[m] = KM;
    K.meet(hd + (c - w) * 4, VEN[w], hc + (c - w) * 4, hs + (c - w) * 4, 2 * w, KM, hr + m * SB, hr + m * SB + KM * 4, h1, h2);
  }
  new Int32Array(G.buffer, hk, F).set(kn); K.draai(hr, hk, F, KM, erin(DUN.C), d4);
  /* optellen per stuk stem; het langzame verloop blijft, want dat hoort bij de melodie */
  var S = new Float64Array(F + 2), a0 = 0, hg = DUN.g.map(dubbel), hP = nieuw(F * 2), hA = nieuw(F * 2), hB = nieuw(F * 2), D8 = new Float64Array(G.buffer), D = F32.subarray(d4 >> 2, (d4 >> 2) + F); while (a0 < F) {
    if (!kn[a0]) { a0++; continue; } var e0 = a0; while (e0 < F && kn[e0]) e0++; var N = e0 - a0, t = 0; for (i = 0; i < N; i++) { if (i) t += D[a0 + i]; D8[(hP >> 3) + i] = t; }
    if (N > 10) { K.gladlijn(hP, N, hg[0], DUN.g[0].length - 1, hA); K.gladlijn(hP, N, hg[1], DUN.g[1].length - 1, hB); for (i = 0; i < N; i++) S[a0 + i] = Math.max(-RK, Math.min(RK, (D8[(hA >> 3) + i] - D8[(hB >> 3) + i]) / w0[a0 + i])) * Math.min(1, i / 10, (N - 1 - i) / 6) * kr; }
    a0 = e0;
  }
  var hy = nieuw(n); K.warp(hx, n, dubbel(S), erin(schuifTabel()), hy); var y = eruit(hy, n);
  /* in de laatste 4 honderdste seconde schiet de stem vaak nog even omhoog: laat hem daar rustig uitdoven */
  for (i = Math.max(0, uit0 - 1700); i < n; i++) y[i] *= i > uit0 - 300 ? 0.04 : 0.52 + 0.48 * Math.cos(Math.PI * (i - uit0 + 1700) / 1400);
  return y;
}
var DUN = null, RUW = null, RB = [900, 2600];
var RS = 24, RK = 25;
/* rustig volume: binnen een klinker rimpelt de sterkte een beetje. Meet die per trilling van de stem en strijk hem glad,
   apart voor laag, midden en hoog. De klank zelf en de overgang naar de medeklinkers blijven zoals ze zijn */
function rustig(x, p, b, lf, kr) {
  var n = x.length, H = 120, F = Math.ceil(n / H) + 1, R = [], i, j, k, m; KLP = KL0; if (!RUW) RUW = Float64Array.from({ length: 31 }, function (_, d) { return Math.exp(-d * d / 288); });
  /* banden: wat er bijkomt tussen de ene en de volgende grens */
  var hx = erin(x), gr = RB.map(function (f) { return laag(hx, n, f); }).concat(hx), bd = gr.map(function (h, z) { return z ? nieuw(n) : h; }), hc = nieuw(n * 2 + 2), hy = nieuw(n), hg = nieuw(F + 1), hE = nieuw(F * 2), hS = nieuw(F * 2), hw = dubbel(RUW), D8 = new Float64Array(G.buffer); F32.fill(0, hy >> 2, (hy >> 2) + n);
  for (k = 1; k < gr.length; k++) for (var A = gr[k] >> 2, B = gr[k - 1] >> 2, C = bd[k] >> 2, i = 0; i < n; i++) F32[C + i] = F32[A + i] - F32[B + i];
  p.forEach(function (q, z) { if (q[0] >= PIX.Fa) { var a = Math.ceil(b[z] * HOP / H), e = Math.min(F - 1, Math.floor(b[z + 1] * HOP / H)); if (e - a > 12) R.push([a, e]); } });
  bd.forEach(function (w) {
    var c = hc >> 3, E = hE >> 3, S = hS >> 3, g = hg >> 2; F32.fill(1, g, g + F + 1); K.kwad(w, n, hc);
    R.forEach(function (r) {
      var N = r[1] - r[0]; for (j = 0; j < N; j++) { var t = (r[0] + j) * H, T = SR / (110 * Math.exp(lf[Math.min(lf.length - 1, Math.floor(t / HOP))])), a = Math.max(0, Math.round(t - T)), e = Math.min(n, Math.round(t + T)); D8[E + j] = e > a ? 10 * Math.log10((D8[c + e] - D8[c + a]) / (e - a) + 1e-12) : -120; }
      /* rechte lijn door de buren: zo blijft het opkomen en uitsterven van de klinker bewaard */
      K.gladlijn(hE, N, hw, 30, hS); for (j = 0; j < N; j++) F32[g + r[0] + j] = Math.pow(10, Math.max(-4, Math.min(3, D8[S + j] - D8[E + j])) * Math.min(1, j / 8, (N - 1 - j) / 5) * kr / 20);
    });
    K.erbij(w, n, hg, hy);
  });
  return eruit(hy, n);
}
/* een klinker blijft even sterk tot het eind, in plaats van vroeg uit te doven */
function sterk(x, p, b) {
  var L = Math.floor(x.length / HOP), e = [], g = new Float32Array(L + 1).fill(0), i, j, nS = p.filter(function (q) { return q[0] >= PIX.Fa; }).length;
  for (i = 0; i <= L; i++) { var s = 1e-9; for (j = Math.max(0, i * HOP - 360); j < Math.min(x.length, i * HOP + 360); j++) s += x[j] * x[j]; e.push(10 * Math.log10(s / 720)); }
  var zl = -1; p.forEach(function (q, z) { if (q[0] >= PIX.Fa && q[1]) zl = z; });
  p.forEach(function (q, z) {
    if (q[0] < PIX.Fa || q[1] === 5) return; var s = b[z], n = b[z + 1 + (!GEO && isErh(p, z + 1))] - s, pk = -99, t = q[1]; for (i = s; i < s + n; i++) pk = Math.max(pk, e[i]);
    for (i = s; i < s + n; i++) { var a = (i - s + 0.5) / n; if (a < 0.2) continue; g[i] = Math.min(nS < 2 ? 9 : 5, Math.max(0, pk + (t === 2 && nS < 2 ? lin(a, [0, 0.84, 1], [-3, -3, -13]) : t === 3 && (z === zl || z === zl - 1 && isErh(p, zl)) ? lin(a, [0, 0.6, 0.72, 0.86, 1], [-6, -7, -5, -5, -13]) : lin(a, [0, 0.65, 1], t === 3 ? [-7, -7, -12] : t === 4 ? [-3, -7, -16] : [-3, -4, -14])) - e[i])); }
  });
  g = g.map(function (v, i) { var a = 0, w = 0; for (var k = -5; k <= 5; k++) { var q = Math.exp(-k * k / 10); a += q * (g[Math.min(L, Math.max(0, i + k))]); w += q; } return a / w; });
  return sterkte(x, g);
}
/* in een zin mag geen lettergreep wegvallen: zachte stukken komen omhoog, ook de lichte woordjes (了 吗 吧 的) */
function hoorbaar(x, p, b, o) {
  var L = Math.floor(x.length / HOP), E = [], g = new Float32Array(L + 1), i, j, z, R = function (s, e) { var a = 1e-9, n = 0; for (var j = Math.max(0, s * HOP); j < Math.min(x.length, e * HOP); j++) { a += x[j] * x[j]; n++; } return 10 * Math.log10(a / Math.max(1, n)); }, T = [];
  p.forEach(function (q, z) { if (q[0] >= PIX.Fa) { var e = R(b[z], b[z + 1]); E.push([z, e]); if (q[1] !== 5) T.push(e); } }); if (E.length < 2 || !T.length) return x; T.sort(function (a, b) { return a - b; }); var md = T[T.length >> 1];
  E.forEach(function (q) { z = q[0]; var nt = p[z][1] === 5 && (GEO || !isErh(p, z)), w = Math.min(o.max, Math.max(0, md - (nt ? o.licht : o.vol) - q[1])), s = z && p[z - 1][0] >= PIX.Ib && p[z - 1][0] < PIX.Fa ? b[z - 1] : b[z]; if (q[1] > md + 3) w = md + 3 - q[1]; for (i = s; i < b[z + 1]; i++) g[i] = w; });
  g = g.map(function (v, i) { var a = 0, w = 0; for (var k = -3; k <= 3; k++) { var q = Math.exp(-k * k / 4); a += q * g[Math.min(L, Math.max(0, i + k))]; w += q; } return a / w; });
  return sterkte(x, g);
}
/* vaste toevalsgetallen per tekst: elke tekst klinkt elke keer hetzelfde, en zo is hij ook nagekeken */
function dobbel(s) { return function () { s = s + 0x6D2B79F5 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function ruis(n, d, k) { var a = new Float32Array(n); for (var i = 0; i < n; i += 2) { var r = Math.sqrt(-2 * Math.log(1 - d())) * k, v = 2 * Math.PI * d(); a[i] = r * Math.cos(v); if (i + 1 < n) a[i + 1] = r * Math.sin(v); } return a; }
function zaad(q) { var h = 2166136261; q = q.join(' '); for (var i = 0; i < q.length; i++) h = Math.imul(h ^ q.charCodeAt(i), 16777619); return h >>> 0; }
/* menselijk maken: een echte stem is nooit precies gelijk. Zonder dit klinkt een lange klinker als een zaagtand
   d: de hoge tonen komen niet meer allemaal tegelijk bij elke stemtrilling, maar verdeeld over een paar ms
   a: hoe hoger, hoe meer adem in plaats van zuivere boventonen;  w: de toonhoogte beweegt een klein beetje, langzaam, vlugger en per trilling (in procenten) */
function golfje(n, f, D, w, o) { var m = Math.ceil(n / SR * f * 2.5) + 6; K.lijn(erin(ruis(m, D, 1)), n, SR / f / 2.5, w, o); }
var SNC = null;
function mens(x, vv, o, zd) {
  var n = x.length, N = 512, H = 128, B = N / 2, i, k, W = new Float32Array(N), ph = new Float32Array(B + 1), A = new Float32Array(B + 1), vast = dobbel(5), tk = [], a = 0, D = dobbel(zd + 1 | 0), fr = Math.floor((n + N) / H) + 1;
  var V = vv.map(function (v, i) { var a = 0; for (var k = -2; k <= 2; k++) a += vv[Math.min(vv.length - 1, Math.max(0, i + k))]; return a / 5; }), op = function (t) { t = Math.max(0, t / HOP); var i = Math.min(V.length - 1, t | 0), j = Math.min(V.length - 1, i + 1); return V[i] + (V[j] - V[i]) * (t - (t | 0)); };
  for (i = 0; i < N; i++) W[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); for (i = 0; i < 120; i++) tk.push(vast() * 2 - 1);
  for (k = 0; k <= B; k++) { var f = k * SR / N, q = f / o.d[1], j = q | 0, tt = (tk[j] + (tk[j + 1] - tk[j]) * (q - j)) * o.d[0] / 1000 * Math.min(1, Math.max(0, (f - o.d[2]) / o.d[2])); a -= 2 * Math.PI * tt * SR / N; ph[k] = a; A[k] = lin(f, o.a[0], o.a[1]); }
  var fw = new Float32Array(fr); for (k = 0; k < fr; k++) { i = k * H + B - N; fw[k] = i < 0 || i >= n ? 0 : Math.max(0, op(i) * 1.25 - 0.25); }
  KLP = KL0; var hx = nieuw(n + 2 * N + H), hy = nieuw(n + 2 * N + H), ha = [fw, W, ph, A, tabel(N)].map(erin); F32.fill(0, hx >> 2, (hy >> 2) + n + 2 * N + H); F32.set(x, (hx >> 2) + N); K.adem(hx, fr, ha[0], ha[1], ha[2], ha[3], ha[4], zd, hy);
  var hg = nieuw(n * 2), uit = nieuw(n); F32.fill(0, hg >> 2, (hg >> 2) + n * 2); golfje(n, 1.5, D, o.w[0], hg); golfje(n, 7, D, o.w[1], hg); golfje(n, 40, D, o.w[2], hg);
  K.schuif(hy, hg, n, N, erin(schuifTabel()), uit);
  return eruit(uit, n);
}
/* tussen twee zinnen een duidelijke pauze. Er komt alleen stilte bij, de klanken zelf blijven precies gelijk */
function pauzes(x, p, b, speed) {
  var W = 120, n = Math.floor(x.length / W), r = new Float32Array(n), pk = 0, i, j, k;
  for (i = 0; i < n; i++) { var a = 0; for (j = i * W; j < i * W + W; j++) a += x[j] * x[j]; r[i] = Math.sqrt(a / W); if (r[i] > pk) pk = r[i]; }
  for (i = p.length - 2; i > 0; i--) {
    if (p[i][0] !== PIX['.'] && p[i][0] !== PIX['?']) continue;
    var s = Math.max(0, Math.floor((b[i] * HOP - 1200) / W)), e = Math.min(n, Math.ceil((b[i + 1] * HOP + 2400) / W)), bs = 0, bl = 0, c = 0;
    for (j = s; j < e; j++) { c = r[j] < pk * 0.03 ? c + 1 : 0; if (c > bl) { bl = c; bs = j - c + 1; } }
    var v = Math.round((SR * 0.42 / speed - bl * W) / 240) * 240, m = Math.round((bs + bl / 2) * W); if (!bl || v < 480) continue;
    var A = x.slice(0, m), B = x.slice(m), y = new Float32Array(x.length + v); for (k = 0; k < 120; k++) { A[m - 1 - k] *= k / 120; B[k] *= k / 120; } y.set(A); y.set(B, m + v); x = y;
  }
  return x;
}
async function stemZeg(id, q, speed, o) {
  o = Object.assign({}, o); var zk = zaad(q), PO = SJ.op && SJ.op[zk.toString(36)]; if (PO) for (var pk in PO) if (o[pk] === undefined) o[pk] = PO[pk]; speed *= o.tm || 1; var DR = o.dr || DRIE, D = dobbel(zk + 7919 * (o.seed === undefined ? SJ.rec[zk.toString(36)] || 0 : o.seed) | 0); 
  /* kort rustpuntje tussen twee woorden die anders in elkaar overlopen, zoals 不冷 | 也不热 */
  var pz = o.pz || SJ.pz && SJ.pz[zk.toString(36)] || [], KP = {}; if (pz.length) { q = q.slice(); pz.slice().sort(function (a, b) { return b - a; }).forEach(function (i) { q.splice(i, 0, ','); }); pz.slice().sort(function (a, b) { return a - b; }).forEach(function (i, n) { KP[fonen(q.slice(0, i + n), o).length - 1] = 1; }); }
  GLF = o.glf || 1500; YK = o.yk || 1; DI = o.di || 0; GEO = !!o.eo; RU = !!o.ru; T23 = o.t23 === undefined ? 1 : o.t23; T1 = o.t1 === undefined ? 0.4 : o.t1; ERD = o.ed || 0.3;
  var p = fonen(q, o), n = p.length, N = n * NST;
  /* rustig spreken: de klinker wordt langer, de medeklinker blijft kort en scherp */
  var syl = p.filter(function (x) { return x[0] >= PIX.Fa; }).length; if (!syl) return new Float32Array(2400);
  var sp = lin(p.filter(function (x) { return x[0] >= PIX.Ib; }).length / 1.8, [1, 2, 3, 5, 12], SJ.tempo) - Math.log(speed), s1 = Math.max(-0.3, Math.min(0.7, sp)), rek = Math.exp(sp - s1), A = netA(p.map(function (x) { return x[0]; }), p.map(function (x) { return x[1]; }), Math.fround(s1));
  var d = Array.from(A.d, function (v, i) { return Math.max(1, Math.round(Math.exp(v + SJ.rit[p[i / NST | 0][0]][i % NST]) * (p[i / NST | 0][0] >= PIX.Fa || p[i / NST | 0][0] < PIX.Ib ? rek : Math.pow(rek, 0.35)))); }); for (var kp in KP) for (var kq = 0; kq < NST; kq++) d[kp * NST + kq] = Math.max(1, Math.round((o.pl || SJ.pl || 14) / NST)); if (SJ.doel) d = gelijk(d, p, NST, PIX.Fa, PIX.Ib, SJ.doel, speed, KP, o.wg, SJ.rt && SJ.rt[zk.toString(36)]); if (o.du) { var dn = -1; p.forEach(function (q, x) { if (q[0] >= PIX.Fa && q[1] > 0 && o.du[++dn]) for (var k = 0; k < NST; k++) d[x * NST + k] = Math.round(d[x * NST + k] * o.du[dn]); }); }
  /* een lettergreep in een woord niet eindeloos uitrekken: dan staat de klank stil en klinkt hij als een robot */
  if (!o.wg && syl > 1 && syl < 5) p.forEach(function (q, x) { if (q[0] < PIX.Fa || !q[1]) return; var a = 0, m = 0, k, h = x && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa; for (k = 0; k < NST; k++) { a += d[x * NST + k]; if (h) m += d[(x - 1) * NST + k]; } var mx = 50 / speed; if (a + m > mx) { var r = Math.max(0.7, (mx + (a + m - mx) * 0.3 - m) / a); for (k = 0; k < NST; k++) d[x * NST + k] = Math.max(1, Math.round(d[x * NST + k] * r)); } });
  /* de neutrale toon duurt wat langer dan in snel gesproken Chinees, zodat een leerling hem goed hoort. De rest van de zin blijft precies gelijk */
  var d0 = d.slice(), NL = o.nl === undefined ? o.wg ? 0.06 : 0.35 : o.nl; p.forEach(function (q, x) { if (q[0] < PIX.Fa || q[1] !== 5 || !GEO && isErh(p, x)) return; var a = 0, m = 0, k; for (k = 0; k < NST; k++) { a += d[x * NST + k]; if (p[x - 1] && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa) m += d[(x - 1) * NST + k]; } var e = Math.round((a + m) * NL); for (k = 0; e > 0; e--, k++) d[x * NST + [1, 2, 1, 0][k % 4] % NST]++; });
  var L0 = d0.reduce(function (a, b) { return a + b; }, 0), extra = function (r0, B, k) { var y = new Float32Array(L * B), n = 0, m = 0; for (var i = 0; i < N; i++) for (var f = 0; f < d[i]; f++, n++) { if (f < d0[i]) { y.set(r0.subarray(m * B, m * B + B), n * B); m++; } else for (var c = 0; c < B; c++) y[n * B + c] = Math.sqrt(-2 * Math.log(1 - DX())) * Math.cos(2 * Math.PI * DX()) * k; } return y; }, DX = (function (a) { return function () { a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })(zk);
  var L = d.reduce(function (a, b) { return a + b; }, 0), H = A.H, CD = A.C, h = new Float32Array(L * H), ps = new Float32Array(L * 3), ix = new Int32Array(L), b = [0], j = 0;
  for (var i = 0; i < N; i++) { for (var k = 0; k < d[i]; k++, j++) { ix[j] = i; h.set(A.h.subarray(i * H, i * H + H), j * H); ps[j * 3] = (k + 0.5) / d[i]; ps[j * 3 + 1] = Math.log1p(d[i]) / 3; } if (i % NST === NST - 1) { var s = b[b.length - 1], m = j - s; for (var f = s; f < j; f++) ps[f * 3 + 2] = (f - s + 0.5) / m; b.push(j); } }
  var u = netB(h, H, ps, L), l = new Float32Array(L), vv = new Float32Array(L); for (i = 0; i < L; i++) { l[i] = u[i * 2]; vv[i] = u[i * 2 + 1] > 0 ? 1 : 0; }
  /* levendige melodie */
  var tM = (function () { var c = new Float32Array(L * (H + 5)); for (var i = 0; i < L; i++) { var r = i * (H + 5); c.set(h.subarray(i * H, i * H + H), r); c.set(ps.subarray(i * 3, i * 3 + 3), r + H); c[r + H + 3] = u[i * 2]; c[r + H + 4] = u[i * 2 + 1]; } return c; })(), lx = extra(ruis(L0, D, SJ.lev), 1, SJ.lev);
  /* één lettergreep heeft geen melodie nodig */
  /* een los woord volgt het schoolvoorbeeld van de toon; de melodie is alleen voor zinnen nodig */
  if (syl > 1 && (syl > 4 || o.mel)) { lx = await melodieN(lx, tM, H + 5, L, id); if (!lx) return null; }
  for (i = 0; i < L; i++) l[i] += lx[i] * (syl < 5 && !o.mel ? 0 : 0.1);
  /* de stem blijft dezelfde man: een vraag of uitroep mag omhoog, maar niet zo hoog dat het iemand anders lijkt */
  var hg = l.slice().sort()[L >> 1] - 0.1; if (hg > 0) for (i = 0; i < L; i++) l[i] -= hg;
  /* in een los woord moet elke toon te herkennen zijn: dichter bij het schoolvoorbeeld dan in een zin */
  var WV = syl > 1 && syl < 5 && o.wv !== 0, ZX = o.zx === undefined ? 0.6 : o.zx;
  /* melodie mengen met het schoolvoorbeeld, dan is de toon duidelijk */
  var mix = o.mix === undefined ? SJ.mix : o.mix, md = l.slice().sort()[L >> 1], Y = new Float32Array(L), W = new Uint8Array(L), X = new Float32Array(L).fill(mix), G = new Float32Array(L).fill(1), S = []; for (i = 0; i < n; i++) if (p[i][0] >= PIX.Fa && p[i][1] > 0) S.push(i);
  S = S.filter(function (x) { return GEO || !isErh(p, x); }); S.forEach(function (x, z) { var a0 = b[x], e0 = b[x + 1 + (!GEO && isErh(p, x + 1))], er = p[x][1] === 5 && p[x][0] === PIX.Fer && x && p[x - 1][0] >= PIX.Fa, eind = z === S.length - 1 || p[x + 1 + (!GEO && isErh(p, x + 1))][1] === 0, vo = z ? p[S[z - 1]][1] : 0; for (var f = a0; f < e0; f++) { Y[f] = toonVorm(p[x][1], Math.min(1, Math.max(0, ((f - a0 + 0.5) / (e0 - a0) - 0.08) / 0.84)), eind, vo, syl < 2); W[f] = 1; if (er) { X[f] = NEUT; Y[f] = [0, 0.22, 0.27, 0.12, -0.28, -0.1][vo]; } else if (p[x][1] === 5) X[f] = Math.max(mix, NEUT); else if (p[x][1] === 1) X[f] = Math.max(mix, syl < 2 ? 0.96 : WV ? 0.94 : 0.5); else if (p[x][1] === 2 && T23) X[f] = Math.max(mix, syl < 2 ? 0.85 : WV ? 0.75 : syl < 4 ? 0.55 : mix); else if (p[x][1] === 4 && WV) X[f] = Math.max(mix, 0.75); else if (p[x][1] === 3) X[f] = Math.max(mix, eind ? DR : Math.max(0.6, o.dz || 0)); if (o.wg && eind && p[x][1] === 3) Y[f] = Math.min(Y[f], -0.08); if (o.wg && p[x][1] !== 5) X[f] = LUX[x] ? X[f] * (WV ? 0.8 : 0.6) : Math.max(X[f], ZX); } if (p[x][1] === 5 && !er) { var hb = x && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa ? b[x - 1] : a0; for (f = hb; f < e0; f++) { G[f] = LICHT; if (f < a0) X[f] = 0.6; } } });
  /* eigen toonlijn voor een lettergreep die anders onduidelijk blijft */
  if (o.tv) for (var tk in o.tv) { var tx = S[tk]; if (tx !== undefined) for (f = b[tx]; f < b[tx + 1]; f++) { X[f] = 1; Y[f] = lin((f - b[tx] + 0.5) / (b[tx + 1] - b[tx]), [0.05, 0.35, 0.65, 0.95], o.tv[tk]); } }
  if (syl < 2 && !o.tv && p[S[0]] && p[S[0]][1] === 1) X.fill(0.96);
  /* losse lettergreep met toon 2 of 3: precies de lijn die de app tekent, vanaf de eerste klank met stem (ook de m, n, l of r doet mee) */
  var t1 = S.length && p[S[0]][1]; if (syl < 2 && T23 && (t1 === 2 || t1 === 3)) {
    var s1 = S[0] && /^I[mnlryw]$/.test(SJ.ph[p[S[0] - 1][0]]) ? b[S[0] - 1] : b[S[0]], s2 = b[S[0] + 1 + (!GEO && isErh(p, S[0] + 1))];
    for (f = 0; f < L; f++) { var ha = Math.min(1, Math.max(0, ((f - s1 + 0.5) / (s2 - s1) - 0.03) / 0.85)); X[f] = 1; W[f] = 1; Y[f] = t1 === 2 ? lin(ha, [0, 0.1, 0.5, 1], [-0.07, -0.06, 0.09, 0.28]) : lin(((f - b[S[0]] + 0.5) / (s2 - b[S[0]]) - 0.03) / 0.85, [-0.25, 0, 0.32, 0.7, 1], [-0.1, -0.14, -0.34, -0.34, -0.05]); } }
  var la = -1; for (i = 0; i < L; i++) if (W[i]) { if (la < 0) for (k = 0; k < i; k++) Y[k] = Y[i]; else for (k = la + 1; k < i; k++) Y[k] = Y[la] + (Y[i] - Y[la]) * (k - la) / (i - la); la = i; } for (k = la + 1; k < L; k++) Y[k] = Y[la];
  /* begin en eind van de toon vasthouden: anders schiet de stem daar even omhoog of omlaag, en dat klinkt wankel */
  if (!GEO && o.rand !== 0) { var r0 = W.indexOf(1), rx = syl < 5 ? 0.92 : 0.65; for (i = 0; i < L; i++) if (!W[i]) X[i] = i > la && la >= 0 ? 1 : Math.max(X[i], i < r0 ? Math.max(rx, 0.8) : rx); }
  /* in een zin zakt de stem langzaam, met bij elke komma een klein nieuw begin. Zo klinkt hij als één geheel. Een vraag zakt minder */
  var DL = new Float32Array(L), hoog = 0.27, diep = -0.34, rg = 1, dal = o.dal === undefined ? SJ.dal : o.dal; if (o.wg && dal && syl > 2) {
    var fr = [], fs = -1; for (i = 0; i <= n; i++) { var st = i === n || p[i][1] === 0 && p[i][0] < PIX.Ib; if (st) { if (fs >= 0) fr.push([b[fs], b[i]]); fs = -1; } else if (fs < 0) fs = i; }
    var vr = p[n - 1][0] === PIX['?'] ? 0.55 : 1, kl = Math.min(1, syl / 7), g0 = fr.length ? fr[0][0] : 0, g1 = fr.length ? fr[fr.length - 1][1] : L, fi = 0; for (i = 0; i < L; i++) { while (fi < fr.length - 1 && i >= fr[fi + 1][0]) fi++; var F0 = fr[fi] || [0, L]; DL[i] = vr * kl * (dal[0] * (0.45 - Math.min(1, Math.max(0, (i - g0) / (g1 - g0)))) + (fr.length > 1 ? dal[1] : dal[1] / 2) * (0.45 - Math.min(1, Math.max(0, (i - F0[0]) / (F0[1] - F0[0]))))); }
    hoog = 0.3; diep = -0.42; rg = dal[2]; }
  var z = Float32Array.from(l, function (v, i) { var q = ((1 - X[i]) * v + X[i] * Y[i]) * rg + DL[i]; return q > hoog ? hoog + 0.1 * Math.tanh((q - hoog) / 0.1) : q < diep ? diep - 0.06 * Math.tanh((diep - q) / 0.06) : q; }), lf = z.map(function (v, i) { var a = 0, w = 0; for (var k = -6; k <= 6; k++) { var q = Math.exp(-k * k / 9); a += q * z[Math.min(L - 1, Math.max(0, i + k))]; w += q; } return a / w; });
  /* de stem blijft aan zolang de klinker duurt */
  S.forEach(function (x) { var ee = b[x + 1 + (!GEO && isErh(p, x + 1))]; for (var f = b[x]; f < b[x] + 0.93 * (ee - b[x]); f++) vv[f] = 1; });
  var C = new Float32Array(L * (CD + 5)); for (i = 0; i < L; i++) { C.set(A.c.subarray(ix[i] * CD, ix[i] * CD + CD), i * (CD + 5)); var r = i * (CD + 5) + CD; C[r] = lf[i] * 3; C[r + 1] = vv[i]; C[r + 2] = ps[i * 3]; C[r + 3] = ps[i * 3 + 1]; C[r + 4] = ps[i * 3 + 2]; }
  /* een losse klank: bijna zonder toeval, dan is hij het gladst */
  var TE = o.temp || (syl < 2 ? 0.15 : SJ.temp), x = extra(ruis(L0 * 100, D, TE), 100, TE), tC = C;
  x = await klankbeeld(x, tC, CD + 5, L, id); if (!x) return null;
  var M = new Float32Array(L * 100); for (i = 0; i < L; i++) for (k = 0; k < 100; k++) M[k * L + i] = x[i * 100 + k] * SJ.sd + SJ.mu[k];
  /* z, c, s en ts: meer hoge ruis dan zh, ch, sh; andersom bij zh, ch, sh */
  if (o.scz) for (var sx = 1; sx < n; sx++) { var sm = SJ.ph[p[sx][0]], sq = /^I(z|c|s|j|q|x)$/.test(sm) ? 1 : /^I(zh|ch|sh|r)$/.test(sm) ? -1 : 0; if (sq) for (var sf = b[sx]; sf < b[sx + 1]; sf++) for (k = 0; k < 100; k++) M[k * L + sf] += o.scz * sq * lin(k, [55, 72, 92], [-0.6, 0, 0.8]); }
  if (o.il) for (var lx1 = 1; lx1 < n; lx1++) if (SJ.ph[p[lx1][0]] === 'Il') for (var lf1 = b[lx1], lg = o.iu || 0; lf1 < b[lx1 + 1] + lg; lf1++) { var lw = Math.min(1, (b[lx1 + 1] + lg - lf1) / ((lg || 0) + 2)); for (k = 0; k < 100; k++) M[k * L + lf1] += lw * (lin(k, [26, 33, 45, 50], [0, -1, -1, 0]) * o.il + lin(k, [47, 53, 68, 80], [0, 1, 1, 0]) * o.il); }
  var DG = o.droog === undefined ? SJ.droog : o.droog; if (DG) droog(M, L, p, b, DG);
  var VU = o.vul === undefined ? SJ.vul : o.vul; if (VU && syl < 2) S.forEach(function (x) { var v0 = x && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa ? b[x - 1] : b[x]; vul(M, L, v0, Math.min(L, b[x + 1 + isErh(p, x + 1)]), b[x], VU[0], VU[1]); });
  if (SJ.scherp && !o.ns) scherp(M, L, p, d, b, SJ.scherp);
  /* klinkers wat helderder: de tonen waar je de klank aan herkent iets sterker */
  HN = o.hn === undefined ? 0.2 : o.hn; HO = o.ho === undefined ? null : o.ho; var PR = o.pr === undefined ? SJ.pr || 0 : o.pr; if (PR) for (i = 0; i < L; i++) { var pa = 0; for (k = -2; k <= 2; k++) pa += vv[Math.min(L - 1, Math.max(0, i + k))] / 5; if (pa) for (k = 34; k < 100; k++) M[k * L + i] += PR * pa * Math.min(1, (k - 33) / 16); }
  if (SJ.hoog && o.hg !== 0) helder(M, L, SJ.hoog, D, o.hg === undefined ? 1 : o.hg);
  /* de kamer van de opnames kleurt de stem: vaste pieken en dalen, alsof je in een doos praat. Trek ze recht */
  var EQ = o.eq === undefined ? SJ.eq : o.eq; if (EQ) for (k = 0; k < 100; k++) if (EQ[k]) for (i = 0; i < L; i++) M[k * L + i] += EQ[k];
  var uit = await stemgeluid(M, L, id); if (!uit) return null; await breathe(); if (id <= CANCEL) return null; /* zinnen: zachte behandeling, anders vervagen medeklinkers. Losse klanken en woorden: trillen helemaal weg */
  if (SJ.recht && o.recht !== 0) uit = recht(uit, lf, vv, o.recht || SJ.recht); if (o.rs) { RS = o.rs; RK = o.rk; }
  /* het beven van de boventonen eruit, maar alleen waar de klinker aangehouden wordt: het begin bepaalt welke medeklinker je hoort en blijft zoals het is */
  var VS = o.vs === undefined ? SJ.vs : o.vs; if (VS) { var vg = new Float32Array(L); S.forEach(function (x) { for (var f = b[x]; f < b[x + 1]; f++) vg[f] = vv[f] * Math.min(1, Math.max(0, (f - b[x] - VS[0]) / VS[1])); }); VT = VS[2] || 4600; uit = vast(uit, lf, vg); VT = 4600; }
  uit = o.kaal || SJ.kaal && o.kaal !== 0 ? S.length < 5 ? sterk(glans(uit, lf, vv, SJ.glans), p, b) : glans(uit, lf, vv, SJ.glans) : SJ.vast && S.length < 5 ? sterk(vast(uit, lf, vv), p, b) : SJ.glans ? glans(uit, lf, vv, SJ.glans) : uit;
  /* alleen toon 1: die is zo vlak dat hij zonder extra beweging en adem als een robot klinkt */
  var na = o.nat !== undefined ? o.nat : SJ.nat1 && T1 && S.length && !WV && S.every(function (x) { return p[x][1] === 1; }) ? SJ.nat1 : SJ.nat; if (na) { var ks = new Float32Array(L); /* het begin van een klinker verraadt de medeklinker ervoor: dat blijft zoals het is */ p.forEach(function (q, z) { if (q[0] >= PIX.Fa) for (var f = b[z]; f < b[z + 1]; f++) ks[f] = vv[f] * Math.min(1, Math.max(0, (f - b[z] - na.v[0] * (z && p[z - 1][0] >= PIX.Ib && p[z - 1][0] < PIX.Fa)) / na.v[1])); }); uit = mens(uit, ks, na, (zk ^ 77) + 101 * (o.nz || 0) | 0); }
  if (SJ.rust && o.rust !== 0) uit = rustig(uit, p, b, lf, o.rust || SJ.rust);
  /* de neutrale toon is lichter: zachter dan de rest */
  G = G.map(function (v, i) { var a = 0; for (var k = -2; k <= 2; k++) a += G[Math.min(L - 1, Math.max(0, i + k))]; return a / 5; });
  if (G.some(function (v) { return v !== 1; })) { KLP = KL0; var hu = erin(uit); K.maat(hu, uit.length, erin(G), L); uit = eruit(hu, uit.length); } return pauzes(SJ.hoor ? hoorbaar(uit, p, b, o.wg && SJ.hoorz || SJ.hoor) : uit, p, b, speed);
}
self.onmessage = function (e) {
  var m = e.data || {};
  if (m.t) hulpBericht(m);
  else if (m.type === 'init') stemInit(m.base, m.arm).then(function () { if (m.hulp) hulpStart(); }).catch(function (x) { post({ type: 'error', message: String(x && x.message || x) }); });
  else if (m.type === 'cancel') { CANCEL = Math.max(CANCEL, m.upto || 0); wek(); }
  else if (m.type === 'alleen') { ALLEEN = true; if (HULP) HULP.weg(); }
  else if (m.type === 'synth') queue = queue.then(async function () { try { SAMEN = m.samen !== false; var y = m.id <= CANCEL ? null : await stemZeg(m.id, m.q, m.speed || 1, m.o); if (!y) { post({ type: 'audio', id: m.id, stopped: true }); return; } y = trim(y); post({ type: 'audio', id: m.id, pcm: y, sr: SR, oct: OCT }, [y.buffer]); } catch (x) { post({ type: 'audio', id: m.id, error: String(x && x.message || x) }); } });
};
