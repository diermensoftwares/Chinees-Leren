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
function vol(x, T, l, y) { var q = nieuw(l.k), p = nieuw(l.m * 2); K.d16(x, T, l.k, W0 + l.w, l.v ? W0 + l.v : 0, W0 + l.s, W0 + l.b, l.m, y, q, p); KLP = q; return y; }
/* één laag: x wordt ter plekke bijgewerkt. e = het tijdstip van de ruisstap */
function laagje(x, T, L, e) {
  var k0 = KLP, d = L.d, h = nieuw(T * d); K.dw(x, T, d, W0 + L.dw, W0 + L.db, L.K, L.D, h); K.ln(h, T, d, W0 + L.nw, W0 + L.nb, 1e-5);
  if (L.c) { var c = nieuw(L.c.m); vol(e, 1, L.c, c); K.ada(h, T, d, c); }
  var a = nieuw(T * L.a.m); vol(h, T, L.a, a); K.gelu(a, T * L.a.m); vol(a, T, L.b, h); K.res(x, h, T, d, W0 + L.g); KLP = k0;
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
/* één ruisstap: van de melodie (m) of van het klankbeeld (c) */
function netS(N, x, a, c, b, t, L) {
  KLP = KL0; var n = N.nf, e = nieuw(n * 2), i, fr = W0 + N.fr >> 2; for (i = 0; i < n; i++) { var v = Math.fround(t * F32[fr + i]); F32[(e >> 2) + i] = Math.sin(v); F32[(e >> 2) + n + i] = Math.cos(v); }
  var g = vol(e, 1, N.t0, nieuw(N.t0.m)); K.gelu(g, N.t0.m); var u = vol(g, 1, N.t2, nieuw(N.t2.m)), h = vol(naast(x, a, c, b, L), L, N.i, nieuw(L * N.i.m));
  N.L.forEach(function (l) { laagje(h, L, l, u); }); K.ln(h, L, N.i.m, W0 + N.nw, W0 + N.nb, 1e-5); return eruit(vol(h, L, N.o, nieuw(L * N.o.m)), L * N.o.m);
}
/* klankbeeld M [100][L] -> per beeldje 513 sterktes (log) en 513 fases */
function netV(M, L) {
  KLP = KL0; var N = NET.v, d = 512, x = nieuw(L * d), r = nieuw(700), i, j, k, B = 32, w = 0;
  for (i = 0; i < L; i++) { for (k = 0; k < 7; k++) { j = i + k - 3; for (w = 0; w < 100; w++) F32[(r >> 2) + k * 100 + w] = j < 0 || j >= L ? 0 : M[w * L + j]; } K.df(r, 1, 700, W0 + N.e, W0 + N.eb, d, x + i * d * 4); }
  K.ln(x, L, d, W0 + N.nw, W0 + N.nb, 1e-6);
  N.L.forEach(function (l) { var k0 = KLP, h = nieuw(L * d), a = nieuw(B * l.a.m); K.dw(x, L, d, W0 + l.dw, W0 + l.db, 7, 1, h); K.ln(h, L, d, W0 + l.nw, W0 + l.nb, 1e-6); for (i = 0; i < L; i += B) { var m = Math.min(B, L - i), z = h + i * d * 4; vol(z, m, l.a, a); K.gelu(a, m * l.a.m); vol(a, m, l.b, z); } K.res(x, h, L, d, W0 + l.g); KLP = k0; });
  K.ln(x, L, d, W0 + N.fw, W0 + N.fb, 1e-6); return eruit(vol(x, L, N.o, nieuw(L * N.o.m)), L * N.o.m);
}
var FFT_N = 1024, HOP = 256;
var rev = null, cosT = null, sinT = null, WIN = null;
function prepFFT() {
  var n = FFT_N, bits = Math.log2(n);
  rev = new Uint32Array(n);
  for (var i = 0; i < n; i++) { var r = 0, x = i; for (var b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  cosT = new Float64Array(n / 2); sinT = new Float64Array(n / 2);
  for (var k = 0; k < n / 2; k++) { cosT[k] = Math.cos(2 * Math.PI * k / n); sinT[k] = Math.sin(2 * Math.PI * k / n); }
  WIN = new Float64Array(n);
  for (var j = 0; j < n; j++) WIN[j] = 0.5 - 0.5 * Math.cos(2 * Math.PI * j / n);
}
function ifft(re, im) {
  var n = FFT_N, i, j;
  for (i = 0; i < n; i++) { j = rev[i]; if (j > i) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (var size = 2; size <= n; size <<= 1) {
    var half = size >> 1, step = n / size;
    for (i = 0; i < n; i += size) {
      for (j = 0; j < half; j++) {
        var k = j * step, wr = cosT[k], wi = sinT[k];
        var a = i + j, b = a + half;
        var xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
  for (i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function istft(U, T) {
  if (!rev) prepFFT();
  var n = FFT_N, bins = 513, L = n + HOP * (T - 1);
  var out = new Float64Array(L), ws = new Float64Array(L);
  var re = new Float64Array(n), im = new Float64Array(n);
  for (var t = 0; t < T; t++) {
    for (var f = 0, o = t * 1026; f < bins; f++) { var m = Math.min(100, Math.exp(U[o + f])), a = U[o + 513 + f]; re[f] = m * Math.cos(a); im[f] = m * Math.sin(a); }
    im[0] = 0; im[bins - 1] = 0;
    for (var g = 1; g < bins - 1; g++) { re[n - g] = re[g]; im[n - g] = -im[g]; }
    ifft(re, im);
    var off = t * HOP;
    for (var s = 0; s < n; s++) { var w = WIN[s]; out[off + s] += re[s] * w; ws[off + s] += w * w; }
  }
  var start = n / 2, len = L - n;
  var y = new Float32Array(len);
  for (var q = 0; q < len; q++) { var d = ws[start + q]; y[q] = d > 1e-8 ? out[start + q] / d : 0; }
  return y;
}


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
var NEUT = 0.75, DRIE = 0.85, LICHT = 0.72, STEMV = '24', queue = Promise.resolve();
var SJ = null, PIX = {}, NST = 3;
var KFIN = 'a o e er ai ei ao ou an en ang eng ong i ii iii ia ie iao iu ian in iang ing iong u ua uo uai ui uan un uang v ve'.split(' '), KINI = 'b p m f d t n l g k h j q x zh ch sh r z c s y w'.split(' ');

async function stemInit(base) {
  BASE = base; var kern = async function (n) { var r = await fetch(BASE + 'tts/' + n + '?v=1'); if (!r.ok) throw new Error('motor ' + r.status); return (await WebAssembly.instantiate(await r.arrayBuffer(), {})).instance.exports; };
  SJ = await fetch(BASE + 'tts/stem4.json?v=' + STEMV).then(function (r) { return r.json(); }); SJ.ph.forEach(function (p, i) { PIX[p] = i; }); NET = SJ.net;
  /* de snelle motor als dit toestel die aankan, anders de gewone */
  try { K = await kern('ks.wasm'); } catch (e) { K = await kern('kg.wasm'); }
  var P = SJ.files.st, keep = {}, total = 0, done = 0, last = 0, cache = await openCache(), at = 0, i = 0; P.forEach(function (p) { keep[leaf(p.u)] = 1; p.o = total; total += p.n; });
  G = K.memory; W0 = K.begin() + 63 & -64; KL0 = W0 + NET.n + 63 & -64; ruimte(KL0);
  var have = await cacheMap(cache, keep), local = P.every(function (p) { return have[leaf(p.u)]; }), doel = new Uint8Array(G.buffer, W0, NET.n);
  var prog = function (n) { done += n; var t = Date.now(); if (t - last > 120) { last = t; post({ type: 'progress', done: done, total: total, local: local }); } };
  /* van je toestel: één voor één, dat houdt het geheugen laag. Van internet: twee tegelijk */
  var loop = async function () { while (i < P.length) { var p = P[i++]; await loadPart(cache, have, p, doel, p.o, prog); } }; await Promise.all(local ? [loop()] : [loop(), loop()]);
  /* de vorige stem pas weg als de nieuwe helemaal binnen is */
  OUD.forEach(function (k) { cache.delete(k); });

  post({ type: 'ready', cached: STORED === P.length });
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
function toonVorm(t, a, eind, vorig) { return t === 1 ? 0.24 : t === 2 ? lin(a, [0, 0.35, 1], [-0.04, -0.05, 0.25]) : t === 3 ? lin(a, eind ? [0, 0.35, 0.55, 1] : [0, 0.45, 0.7, 1], eind ? [-0.08, -0.25, -0.21, 0.22] : [-0.06, -0.24, -0.25, -0.2]) : t === 4 ? lin(a, [0, 0.15, 1], [0.30, 0.31, -0.27]) : [-0.05, -0.08, -0.02, 0.1, -0.24, -0.1][vorig] - 0.06 * a; }
/* gelijkmatig tempo: elke lettergreep komt dicht bij de streeftijd, dus geen gehaaste stukjes in een zin en zinnen niet veel sneller dan woorden */
function gelijk(d, p, nst, fa, ib, doel, speed) {
  var S = [], n = p.length, i; for (i = 0; i < n; i++) if (p[i][0] >= fa) S.push(i);
  var fps = SR / HOP, e0 = lin(S.length - (GEO ? 0 : S.filter(function (x) { return isErh(p, x); }).length), [1, 2, 3, 5, 12], doel) * fps / speed;
  var som = function (x) { var a = 0; for (var k = 0; k < nst; k++) a += d[x * nst + k]; return a; };
  var zet = function (x, w) { var a = som(x), c = 0, v = 0; for (var k = 0; k < nst; k++) { c += d[x * nst + k] * w / a; var m = Math.max(1, Math.round(c) - v); d[x * nst + k] = m; v += m; } };
  S.forEach(function (x, z) {
    if (!GEO && isErh(p, x)) return;
    var her = !GEO && isErh(p, x + 1), slot = z === S.length - 1 || her && z === S.length - 2 || p[x + 1 + her][1] === 0 && p[x + 1 + her][0] < ib, nt = p[x][1] === 5, e = e0 * (nt ? SJ.nt || 0.5 : slot && p[x][1] === 3 ? 1.22 : slot && S.length > 1 ? 1.12 : 1), h = x && p[x - 1][0] >= ib && p[x - 1][0] < fa, a = h ? som(x - 1) : 0, g = a + som(x);
    var w = e * Math.min(nt ? 1.1 : 1.45, Math.max(nt ? 0.85 : 0.68, Math.sqrt(g / e))), a1 = h ? Math.min(a * Math.pow(w / g, 0.4), w * 0.45) : 0; if (DI && h && S.length < 2 && SJ.ph[p[x - 1][0]] === 'Ij') a1 = Math.min(a1, DI); var I = h && SJ.ini && SJ.ini[SJ.ph[p[x - 1][0]]];
    /* b, d, g: korte plof zonder lucht erachter; w en y: strak begin. Lengtes uit echte spraak */
    if (I) { I = I[S.length < 2 ? 0 : S.length < 4 ? 1 : 2]; if (YK !== 1 && SJ.ph[p[x - 1][0]] === 'Iy') I = I.map(function (v) { return v * YK; }); a1 = 0; for (var k = 0; k < nst; k++) { d[(x - 1) * nst + k] = Math.max(1, Math.round(I[k] / Math.pow(speed, 0.4))); a1 += d[(x - 1) * nst + k]; } } else if (h) zet(x - 1, a1);
    if (her) { w = Math.max(w, e0 * 0.95) * 1.06; var vk = w - a1, dl = ERD; zet(x, Math.max(3, vk * dl)); zet(x + 1, vk * (1 - dl)); } else zet(x, w - a1);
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
function laag(x, f) { var w = 2 * Math.PI * f / SR, c = Math.cos(w), a = Math.sin(w) / Math.SQRT2, d = 1 + a, b0 = (1 - c) / 2 / d, b1 = 2 * b0, a1 = -2 * c / d, a2 = (1 - a) / d; for (var k = 0; k < 2; k++) { var y = new Float32Array(x.length), p = 0, q = 0, u = 0, v = 0; for (var i = 0; i < x.length; i++) { var o = b0 * x[i] + b1 * p + b0 * q - a1 * u - a2 * v; q = p; p = x[i]; v = u; u = o; y[i] = o; } y.reverse(); x = y; } return x; }
var GLF = 1500;
function glans(x, lf, vv, a) {
  var n = x.length, L = lf.length, /* alleen de lage tonen: hoger maakt dit het geluid juist ruwer */ lo = laag(x, GLF), y = new Float32Array(n), B = 512, K = Math.floor(n / B) + 2, D = new Float32Array(K), C = new Float32Array(K), V = vv.map(function (v, i) { return ((vv[i - 1] || 0) + v + (vv[i + 1] || 0)) / 3; });
  var op = function (A, t) { var i = Math.min(A.length - 1, Math.floor(t)), j = Math.min(A.length - 1, i + 1); return A[i] + (A[j] - A[i]) * Math.min(1, t - i); }, k, i, T0 = function (t) { return SR / (110 * Math.exp(op(lf, t / HOP))); };
  for (k = 0; k < K; k++) {
    var c = Math.min(n - 1, k * B), T = T0(c), s = c - 360, e = c + 360, m = Math.ceil(T * 1.1) + 2; if (s - m < 0 || e + m >= n || op(V, c / HOP) < 0.5) continue; var ww = 1e-9, b = -1; for (i = s; i < e; i++) ww += lo[i] * lo[i];
    for (var r = -5; r <= 5; r++) { var d = Math.round(T * (1 + r / 100)), wq = 0, qq = 1e-9; for (i = s; i < e; i++) { var q = lo[i - d]; wq += lo[i] * q; qq += q * q; } wq /= Math.sqrt(ww * qq); if (wq > b) { b = wq; D[k] = r / 100; } } C[k] = Math.max(0, b);
  }
  for (i = 0; i < n; i++) {
    var co = op(C, i / B), A = a * op(V, i / HOP) * Math.min(1, Math.max(0, (co - 0.5) / 0.35)); if (A < 0.01) { y[i] = x[i]; continue; }
    var P = T0(i) * (1 + op(D, i / B)), l = Math.max(0, i - P), h = Math.min(n - 1, i + P); y[i] = (lo[i] + A * (op(lo, l) + op(lo, h))) / (1 + 2 * A * Math.min(1, co)) + x[i] - lo[i];
  }
  return y;
}
/* soms ontbreken de oneven boventonen en lijkt de stem een octaaf hoger, als van iemand anders. Vul ze aan vanuit hun buren */
var OCT = 0, YK = 1, DI = 0, GEO = false, ERD = 0.3;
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
function vast(x, lf, vv) {
  var n = x.length, L = lf.length, H = 120, F = Math.ceil(n / H), KM = 44, TP = 2 * Math.PI, i, j, k, m, ph = new Float64Array(n), V = new Float32Array(F), R = [], a = 0;
  var op = function (A, t) { var i = Math.min(A.length - 1, Math.floor(t)), j = Math.min(A.length - 1, i + 1); return A[i] + (A[j] - A[i]) * Math.min(1, t - i); };
  for (i = 0; i < n; i++) { a += TP * 110 * Math.exp(op(lf, i / HOP)) / SR; ph[i] = a; }
  var VS = vv.map(function (v, i) { return ((vv[i - 1] || 0) + v + (vv[i + 1] || 0)) / 3; });
  for (m = 0; m < F; m++) {
    var c = m * H, f0 = 110 * Math.exp(op(lf, c / HOP)), w = Math.round(1.5 * SR / f0); V[m] = Math.min(1, Math.max(0, op(VS, c / HOP) * 2 - 0.6)); if (V[m] <= 0 || c - w < 0 || c + w >= n) { V[m] = 0; R.push(null); continue; }
    var K = Math.min(KM, Math.floor(4600 / f0)), N = 2 * w, ur = new Float64Array(N), ui = new Float64Array(N), pr = new Float64Array(N), pi = new Float64Array(N), re = new Float64Array(KM), im = new Float64Array(KM), p0 = ph[c];
    for (j = 0; j < N; j++) { var q = c - w + j, h = (0.5 - 0.5 * Math.cos(TP * (j + 0.5) / N)) * 2 / w; ur[j] = Math.cos(ph[q]); ui[j] = -Math.sin(ph[q]); pr[j] = x[q] * h; }
    for (k = 0; k < K; k++) { var sr = 0, si = 0; for (j = 0; j < N; j++) { var t = pr[j] * ur[j] - pi[j] * ui[j]; pi[j] = pr[j] * ui[j] + pi[j] * ur[j]; pr[j] = t; sr += t; si += pi[j]; } re[k] = sr; im[k] = si; }
    R.push([re, im, K]);
  }
  /* het wiebelen volgen */
  var D = new Float64Array(F), Q = [];
  for (m = 0; m < F; m++) {
    if (!R[m]) { Q.push(null); continue; } if (m && R[m - 1]) {
      var A = R[m], B = R[m - 1], zr = [], zi = [], best = -1e9, bd = 0, sc = function (d) { var s = 0; for (var k = 0; k < zr.length; k++) s += zr[k] * Math.cos((k + 1) * d) + zi[k] * Math.sin((k + 1) * d); return s; };
      for (k = 0; k < Math.min(14, A[2], B[2]); k++) { var g = 1 / Math.sqrt(1e-9 + Math.hypot(A[0][k], A[1][k]) * Math.hypot(B[0][k], B[1][k])); zr.push((A[0][k] * B[0][k] + A[1][k] * B[1][k]) * g); zi.push((A[1][k] * B[0][k] - A[0][k] * B[1][k]) * g); }
      for (j = -12; j <= 12; j++) { var v = sc(j * 0.03); if (v > best) { best = v; bd = j * 0.03; } } var e1 = sc(bd - 0.015), e2 = sc(bd + 0.015), dn = e1 + e2 - 2 * best; if (dn < 0) bd += 0.0075 * (e1 - e2) / dn; D[m] = D[m - 1] + bd;
    }
    var X = R[m], qr = new Float64Array(KM), qi = new Float64Array(KM); for (k = 0; k < X[2]; k++) { var C = Math.cos((k + 1) * D[m]), S = Math.sin((k + 1) * D[m]); qr[k] = X[0][k] * C + X[1][k] * S; qi[k] = X[1][k] * C - X[0][k] * S; } Q.push([qr, qi]);
  }
  if (!SJ.geenvul) octaaf(Q, KM);
  var P = Q.map(function (q, m) {
    if (!q) return null; var ar = new Float64Array(KM), ai = new Float64Array(KM), am = new Float64Array(KM), s = 0;
    for (var j = -5; j <= 5; j++) { var u = Q[m + j]; if (!u) continue; var g = Math.exp(-j * j / 12); s += g; for (var k = 0; k < KM; k++) { ar[k] += u[0][k] * g; ai[k] += u[1][k] * g; am[k] += Math.hypot(u[0][k], u[1][k]) * g; } }
    for (k = 0; k < KM; k++) { var h = Math.hypot(ar[k], ai[k]) || 1e-9, z = am[k] / h, y = Math.min(z, k < 12 ? 2 : 1.3) / s; ar[k] *= y; ai[k] *= y; } return [ar, ai];
  });
  var oud = new Float32Array(n), nw = new Float32Array(n);
  for (m = 0; m + 1 < F; m++) {
    if (!R[m] && !R[m + 1]) continue; var a0 = R[m], a1 = R[m + 1], b0 = P[m], b1 = P[m + 1];
    for (i = m * H; i < Math.min(n, (m + 1) * H); i++) {
      var y1 = (i - m * H) / H, y0 = 1 - y1, cr = Math.cos(ph[i]), ci = Math.sin(ph[i]), er = 1, ei = 0, o = 0, u = 0; y0 *= V[m]; y1 *= V[m + 1];
      for (k = 0; k < KM; k++) { var tt = er * cr - ei * ci; ei = er * ci + ei * cr; er = tt; if (a0) { o += y0 * (a0[0][k] * er - a0[1][k] * ei); u += y0 * (b0[0][k] * er - b0[1][k] * ei); } if (a1) { o += y1 * (a1[0][k] * er - a1[1][k] * ei); u += y1 * (b1[0][k] * er - b1[1][k] * ei); } }
      oud[i] = o; nw[i] = u;
    }
  }
  var rest = x.map(function (v, i) { return v - oud[i]; }), rl = laag(rest, 3500);
  return x.map(function (v, i) { return nw[i] + rest[i] - 0.85 * op(V, i / H) * rl[i]; });
}
/* een klinker blijft even sterk tot het eind, in plaats van vroeg uit te doven */
function sterk(x, p, b) {
  var L = Math.floor(x.length / HOP), e = [], g = new Float32Array(L + 1).fill(0), i, j, nS = p.filter(function (q) { return q[0] >= PIX.Fa; }).length;
  for (i = 0; i <= L; i++) { var s = 1e-9; for (j = Math.max(0, i * HOP - 360); j < Math.min(x.length, i * HOP + 360); j++) s += x[j] * x[j]; e.push(10 * Math.log10(s / 720)); }
  p.forEach(function (q, z) {
    if (q[0] < PIX.Fa || q[1] === 5) return; var s = b[z], n = b[z + 1 + (!GEO && isErh(p, z + 1))] - s, pk = -99, t = q[1]; for (i = s; i < s + n; i++) pk = Math.max(pk, e[i]);
    for (i = s; i < s + n; i++) { var a = (i - s + 0.5) / n; if (a < 0.2) continue; g[i] = Math.min(nS < 2 ? 9 : 5, Math.max(0, pk + lin(a, [0, 0.65, 1], t === 3 ? [-7, -7, -12] : t === 4 ? [-3, -7, -16] : [-3, -4, -14]) - e[i])); }
  });
  g = g.map(function (v, i) { var a = 0, w = 0; for (var k = -5; k <= 5; k++) { var q = Math.exp(-k * k / 10); a += q * (g[Math.min(L, Math.max(0, i + k))]); w += q; } return a / w; });
  return x.map(function (v, i) { var t = i / HOP, a = Math.min(L, t | 0), c = Math.min(L, a + 1); return v * Math.pow(10, (g[a] + (g[c] - g[a]) * (t - a)) / 20); });
}
/* in een zin mag geen lettergreep wegvallen: zachte stukken komen omhoog, ook de lichte woordjes (了 吗 吧 的) */
function hoorbaar(x, p, b, o) {
  var L = Math.floor(x.length / HOP), E = [], g = new Float32Array(L + 1), i, j, z, R = function (s, e) { var a = 1e-9, n = 0; for (var j = Math.max(0, s * HOP); j < Math.min(x.length, e * HOP); j++) { a += x[j] * x[j]; n++; } return 10 * Math.log10(a / Math.max(1, n)); }, T = [];
  p.forEach(function (q, z) { if (q[0] >= PIX.Fa) { var e = R(b[z], b[z + 1]); E.push([z, e]); if (q[1] !== 5) T.push(e); } }); if (E.length < 2 || !T.length) return x; T.sort(function (a, b) { return a - b; }); var md = T[T.length >> 1];
  E.forEach(function (q) { z = q[0]; var nt = p[z][1] === 5 && (GEO || !isErh(p, z)), w = Math.min(o.max, Math.max(0, md - (nt ? o.licht : o.vol) - q[1])), s = z && p[z - 1][0] >= PIX.Ib && p[z - 1][0] < PIX.Fa ? b[z - 1] : b[z]; if (q[1] > md + 3) w = md + 3 - q[1]; for (i = s; i < b[z + 1]; i++) g[i] = w; });
  g = g.map(function (v, i) { var a = 0, w = 0; for (var k = -3; k <= 3; k++) { var q = Math.exp(-k * k / 4); a += q * g[Math.min(L, Math.max(0, i + k))]; w += q; } return a / w; });
  return x.map(function (v, i) { var t = i / HOP, a = Math.min(L, t | 0), c = Math.min(L, a + 1); return v * Math.pow(10, (g[a] + (g[c] - g[a]) * (t - a)) / 20); });
}
/* vaste toevalsgetallen per tekst: elke tekst klinkt elke keer hetzelfde, en zo is hij ook nagekeken */
function dobbel(s) { return function () { s = s + 0x6D2B79F5 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function ruis(n, d, k) { var a = new Float32Array(n); for (var i = 0; i < n; i += 2) { var r = Math.sqrt(-2 * Math.log(1 - d())) * k, v = 2 * Math.PI * d(); a[i] = r * Math.cos(v); if (i + 1 < n) a[i + 1] = r * Math.sin(v); } return a; }
function zaad(q) { var h = 2166136261; q = q.join(' '); for (var i = 0; i < q.length; i++) h = Math.imul(h ^ q.charCodeAt(i), 16777619); return h >>> 0; }
/* menselijk maken: een echte stem is nooit precies gelijk. Zonder dit klinkt een lange klinker als een zaagtand
   d: de hoge tonen komen niet meer allemaal tegelijk bij elke stemtrilling, maar verdeeld over een paar ms
   a: hoe hoger, hoe meer adem in plaats van zuivere boventonen;  w: de toonhoogte beweegt een klein beetje, langzaam, vlugger en per trilling (in procenten) */
function golfje(n, f, D) { var m = Math.ceil(n / SR * f * 2.5) + 6, g = ruis(m, D, 1), y = new Float32Array(n), z = SR / f / 2.5; for (var i = 0; i < n; i++) { var x = 1 + i / z, k = x | 0, t = x - k, a = g[k - 1], b = g[k], c = g[k + 1], d = g[k + 2]; y[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))); } return y; }
var SNC = null;
function mens(x, vv, o, D) {
  var n = x.length, N = 512, H = 128, B = N / 2, oud = FFT_N, i, k, s, W = new Float64Array(N), X = new Float32Array(n + 2 * N), y = new Float64Array(n + 2 * N), re = new Float64Array(N), im = new Float64Array(N), ph = new Float64Array(B + 1), A = new Float64Array(B + 1), vast = dobbel(5), tk = [], a = 0;
  var V = vv.map(function (v, i) { var a = 0; for (var k = -2; k <= 2; k++) a += vv[Math.min(vv.length - 1, Math.max(0, i + k))]; return a / 5; }), op = function (t) { t = Math.max(0, t / HOP); var i = Math.min(V.length - 1, t | 0), j = Math.min(V.length - 1, i + 1); return V[i] + (V[j] - V[i]) * (t - (t | 0)); };
  X.set(x, N); for (i = 0; i < N; i++) W[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); for (i = 0; i < 120; i++) tk.push(vast() * 2 - 1);
  for (k = 0; k <= B; k++) { var fr = k * SR / N, q = fr / o.d[1], j = q | 0, tt = (tk[j] + (tk[j + 1] - tk[j]) * (q - j)) * o.d[0] / 1000 * Math.min(1, Math.max(0, (fr - o.d[2]) / o.d[2])); a -= 2 * Math.PI * tt * SR / N; ph[k] = a; A[k] = lin(fr, o.a[0], o.a[1]); }
  FFT_N = N; prepFFT();
  for (s = 0; s + N <= X.length; s += H) {
    var v = op(s + B - N), fw = s + B - N < 0 || s + B - N >= n ? 0 : Math.max(0, v * 1.25 - 0.25);
    if (fw <= 0) { for (i = 0; i < N; i++) y[s + i] += X[s + i] * W[i] * W[i] / 2; continue; }
    for (i = 0; i < N; i++) { re[i] = X[s + i] * W[i]; im[i] = 0; } ifft(re, im);
    for (k = 1; k < B; k++) { var r = re[k], u = -im[k], p = ph[k] * fw, c = Math.cos(p), z = Math.sin(p), al = A[k] * fw, be = Math.sqrt(1 - al * al), g = Math.hypot(r, u) * al * 1.5, h = 2 * Math.PI * D(), R = be * (r * c - u * z) + g * Math.cos(h), I = be * (r * z + u * c) + g * Math.sin(h); re[k] = R * N; im[k] = I * N; re[N - k] = R * N; im[N - k] = -I * N; }
    re[0] *= N; im[0] = 0; re[B] *= N; im[B] = 0; ifft(re, im); for (i = 0; i < N; i++) y[s + i] += re[i] * W[i] / 2;
  }
  FFT_N = oud; prepFFT();
  var g1 = golfje(n, 1.5, D), g2 = golfje(n, 7, D), g3 = golfje(n, 40, D), uit = new Float32Array(n), P = 0;
  /* verschuiven met minder dan een monster: de gewichten staan klaar in een tabel */
  if (!SNC) { SNC = new Float32Array(1025 * 12); for (i = 0; i <= 1024; i++) for (k = -5; k < 7; k++) { var l = i / 1024 - k; SNC[i * 12 + k + 5] = l === 0 ? 1 : Math.sin(Math.PI * l) / (Math.PI * l) * (0.5 + 0.5 * Math.cos(Math.PI * l / 7)); } }
  for (i = 0; i < n; i++) { P += (o.w[0] * g1[i] + o.w[1] * g2[i] + o.w[2] * g3[i]) / 100 - P * 0.0001; var t = N + i + P, b = Math.floor(t) - 5, e = Math.round((t - b - 5) * 1024) * 12, som = 0; for (k = 0; k < 12; k++) som += SNC[e + k] * y[b + k]; uit[i] = som; }
  return uit;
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
  GLF = o.glf || 1500; YK = o.yk || 1; DI = o.di || 0; GEO = !!o.eo; ERD = o.ed || 0.3;
  var p = fonen(q, o), n = p.length, N = n * NST;
  /* rustig spreken: de klinker wordt langer, de medeklinker blijft kort en scherp */
  var syl = p.filter(function (x) { return x[0] >= PIX.Fa; }).length; if (!syl) return new Float32Array(2400);
  var sp = lin(p.filter(function (x) { return x[0] >= PIX.Ib; }).length / 1.8, [1, 2, 3, 5, 12], SJ.tempo) - Math.log(speed), s1 = Math.max(-0.3, Math.min(0.7, sp)), rek = Math.exp(sp - s1), A = netA(p.map(function (x) { return x[0]; }), p.map(function (x) { return x[1]; }), Math.fround(s1));
  var d = Array.from(A.d, function (v, i) { return Math.max(1, Math.round(Math.exp(v + SJ.rit[p[i / NST | 0][0]][i % NST]) * (p[i / NST | 0][0] >= PIX.Fa || p[i / NST | 0][0] < PIX.Ib ? rek : Math.pow(rek, 0.35)))); }); for (var kp in KP) for (var kq = 0; kq < NST; kq++) d[kp * NST + kq] = Math.max(1, Math.round((o.pl || SJ.pl || 14) / NST)); if (SJ.doel) d = gelijk(d, p, NST, PIX.Fa, PIX.Ib, SJ.doel, speed); if (o.du) { var dn = -1; p.forEach(function (q, x) { if (q[0] >= PIX.Fa && q[1] > 0 && o.du[++dn]) for (var k = 0; k < NST; k++) d[x * NST + k] = Math.round(d[x * NST + k] * o.du[dn]); }); }
  /* de neutrale toon duurt wat langer dan in snel gesproken Chinees, zodat een leerling hem goed hoort. De rest van de zin blijft precies gelijk */
  var d0 = d.slice(), NL = o.nl === undefined ? 0.35 : o.nl; p.forEach(function (q, x) { if (q[0] < PIX.Fa || q[1] !== 5 || !GEO && isErh(p, x)) return; var a = 0, m = 0, k; for (k = 0; k < NST; k++) { a += d[x * NST + k]; if (p[x - 1] && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa) m += d[(x - 1) * NST + k]; } var e = Math.round((a + m) * NL); for (k = 0; e > 0; e--, k++) d[x * NST + [1, 2, 1, 0][k % 4] % NST]++; });
  var L0 = d0.reduce(function (a, b) { return a + b; }, 0), extra = function (r0, B, k) { var y = new Float32Array(L * B), n = 0, m = 0; for (var i = 0; i < N; i++) for (var f = 0; f < d[i]; f++, n++) { if (f < d0[i]) { y.set(r0.subarray(m * B, m * B + B), n * B); m++; } else for (var c = 0; c < B; c++) y[n * B + c] = Math.sqrt(-2 * Math.log(1 - DX())) * Math.cos(2 * Math.PI * DX()) * k; } return y; }, DX = (function (a) { return function () { a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })(zk);
  var L = d.reduce(function (a, b) { return a + b; }, 0), H = A.H, CD = A.C, h = new Float32Array(L * H), ps = new Float32Array(L * 3), ix = new Int32Array(L), b = [0], j = 0;
  for (var i = 0; i < N; i++) { for (var k = 0; k < d[i]; k++, j++) { ix[j] = i; h.set(A.h.subarray(i * H, i * H + H), j * H); ps[j * 3] = (k + 0.5) / d[i]; ps[j * 3 + 1] = Math.log1p(d[i]) / 3; } if (i % NST === NST - 1) { var s = b[b.length - 1], m = j - s; for (var f = s; f < j; f++) ps[f * 3 + 2] = (f - s + 0.5) / m; b.push(j); } }
  var u = netB(h, H, ps, L), l = new Float32Array(L), vv = new Float32Array(L); for (i = 0; i < L; i++) { l[i] = u[i * 2]; vv[i] = u[i * 2 + 1] > 0 ? 1 : 0; }
  /* levendige melodie */
  var tM = (function () { var c = new Float32Array(L * (H + 5)); for (var i = 0; i < L; i++) { var r = i * (H + 5); c.set(h.subarray(i * H, i * H + H), r); c.set(ps.subarray(i * 3, i * 3 + 3), r + H); c[r + H + 3] = u[i * 2]; c[r + H + 4] = u[i * 2 + 1]; } return c; })(), lx = extra(ruis(L0, D, SJ.lev), 1, SJ.lev);
  for (k = 0; k < 6; k++) { var w0 = netS(NET.m, lx, 1, tM, H + 5, k / 6, L); lx = lx.map(function (v, i) { return v + w0[i] / 6; }); }
  for (i = 0; i < L; i++) l[i] += lx[i] * (syl < 2 ? 0 : 0.1);
  /* de stem blijft dezelfde man: een vraag of uitroep mag omhoog, maar niet zo hoog dat het iemand anders lijkt */
  var hg = l.slice().sort()[L >> 1] - 0.1; if (hg > 0) for (i = 0; i < L; i++) l[i] -= hg;
  /* melodie mengen met het schoolvoorbeeld, dan is de toon duidelijk */
  var mix = o.mix === undefined ? SJ.mix : o.mix, md = l.slice().sort()[L >> 1], Y = new Float32Array(L), W = new Uint8Array(L), X = new Float32Array(L).fill(mix), G = new Float32Array(L).fill(1), S = []; for (i = 0; i < n; i++) if (p[i][0] >= PIX.Fa && p[i][1] > 0) S.push(i);
  S = S.filter(function (x) { return GEO || !isErh(p, x); }); S.forEach(function (x, z) { var a0 = b[x], e0 = b[x + 1 + (!GEO && isErh(p, x + 1))], er = p[x][1] === 5 && p[x][0] === PIX.Fer && x && p[x - 1][0] >= PIX.Fa, eind = z === S.length - 1 || p[x + 1 + (!GEO && isErh(p, x + 1))][1] === 0, vo = z ? p[S[z - 1]][1] : 0; for (var f = a0; f < e0; f++) { Y[f] = toonVorm(p[x][1], Math.min(1, Math.max(0, ((f - a0 + 0.5) / (e0 - a0) - 0.08) / 0.84)), eind, vo); W[f] = 1; if (er) { X[f] = NEUT; Y[f] = [0, 0.22, 0.27, 0.12, -0.28, -0.1][vo]; } else if (p[x][1] === 5) X[f] = Math.max(mix, NEUT); else if (p[x][1] === 1) X[f] = Math.max(mix, syl < 2 ? 0.96 : 0.5); else if (p[x][1] === 3) X[f] = Math.max(mix, eind ? DR : Math.max(0.6, o.dz || 0)); } if (p[x][1] === 5 && !er) { var hb = x && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa ? b[x - 1] : a0; for (f = hb; f < e0; f++) { G[f] = LICHT; if (f < a0) X[f] = 0.6; } } });
  /* eigen toonlijn voor een lettergreep die anders onduidelijk blijft */
  if (o.tv) for (var tk in o.tv) { var tx = S[tk]; if (tx !== undefined) for (f = b[tx]; f < b[tx + 1]; f++) { X[f] = 1; Y[f] = lin((f - b[tx] + 0.5) / (b[tx + 1] - b[tx]), [0.05, 0.35, 0.65, 0.95], o.tv[tk]); } }
  if (syl < 2 && !o.tv && p[S[0]] && p[S[0]][1] === 1) X.fill(0.96);
  var la = -1; for (i = 0; i < L; i++) if (W[i]) { if (la < 0) for (k = 0; k < i; k++) Y[k] = Y[i]; else for (k = la + 1; k < i; k++) Y[k] = Y[la] + (Y[i] - Y[la]) * (k - la) / (i - la); la = i; } for (k = la + 1; k < L; k++) Y[k] = Y[la];
  var z = Float32Array.from(l, function (v, i) { var q = (1 - X[i]) * v + X[i] * Y[i]; return q > 0.27 ? 0.27 + 0.1 * Math.tanh((q - 0.27) / 0.1) : q < -0.34 ? -0.34 - 0.06 * Math.tanh((-0.34 - q) / 0.06) : q; }), lf = z.map(function (v, i) { var a = 0, w = 0; for (var k = -6; k <= 6; k++) { var q = Math.exp(-k * k / 9); a += q * z[Math.min(L - 1, Math.max(0, i + k))]; w += q; } return a / w; });
  /* de stem blijft aan zolang de klinker duurt */
  S.forEach(function (x) { var ee = b[x + 1 + (!GEO && isErh(p, x + 1))]; for (var f = b[x]; f < b[x] + 0.93 * (ee - b[x]); f++) vv[f] = 1; });
  var C = new Float32Array(L * (CD + 5)); for (i = 0; i < L; i++) { C.set(A.c.subarray(ix[i] * CD, ix[i] * CD + CD), i * (CD + 5)); var r = i * (CD + 5) + CD; C[r] = lf[i] * 3; C[r + 1] = vv[i]; C[r + 2] = ps[i * 3]; C[r + 3] = ps[i * 3 + 1]; C[r + 4] = ps[i * 3 + 2]; }
  var x = extra(ruis(L0 * 100, D, o.temp || SJ.temp), 100, o.temp || SJ.temp), st = o.steps || (syl > 4 ? 8 : SJ.steps), tC = C;
  var vo = null; for (k = 0; k < st; k++) { if (id <= CANCEL) return null; var v = netS(NET.c, x, 100, tC, CD + 5, k / st, L); for (i = 0; i < x.length; i++) x[i] += (vo ? 1.5 * v[i] - 0.5 * vo[i] : v[i]) / st; vo = v; await breathe(); }
  var M = new Float32Array(L * 100); for (i = 0; i < L; i++) for (k = 0; k < 100; k++) M[k * L + i] = x[i * 100 + k] * SJ.sd + SJ.mu[k];
  /* z, c, s en ts: meer hoge ruis dan zh, ch, sh; andersom bij zh, ch, sh */
  if (o.scz) for (var sx = 1; sx < n; sx++) { var sm = SJ.ph[p[sx][0]], sq = /^I(z|c|s|j|q|x)$/.test(sm) ? 1 : /^I(zh|ch|sh|r)$/.test(sm) ? -1 : 0; if (sq) for (var sf = b[sx]; sf < b[sx + 1]; sf++) for (k = 0; k < 100; k++) M[k * L + sf] += o.scz * sq * lin(k, [55, 72, 92], [-0.6, 0, 0.8]); }
  if (o.il) for (var lx1 = 1; lx1 < n; lx1++) if (SJ.ph[p[lx1][0]] === 'Il') for (var lf1 = b[lx1], lg = o.iu || 0; lf1 < b[lx1 + 1] + lg; lf1++) { var lw = Math.min(1, (b[lx1 + 1] + lg - lf1) / ((lg || 0) + 2)); for (k = 0; k < 100; k++) M[k * L + lf1] += lw * (lin(k, [26, 33, 45, 50], [0, -1, -1, 0]) * o.il + lin(k, [47, 53, 68, 80], [0, 1, 1, 0]) * o.il); }
  if (SJ.scherp && !o.ns) scherp(M, L, p, d, b, SJ.scherp);
  var uit = istft(netV(M, L), L); await breathe(); /* zinnen: zachte behandeling, anders vervagen medeklinkers. Losse klanken en woorden: trillen helemaal weg */
  uit = o.kaal ? sterk(glans(uit, lf, vv, SJ.glans), p, b) : SJ.vast && S.length < 5 ? sterk(vast(uit, lf, vv), p, b) : SJ.glans ? glans(uit, lf, vv, SJ.glans) : uit;
  var na = o.nat === undefined ? SJ.nat : o.nat; if (na) { var ks = new Float32Array(L); /* het begin van een klinker verraadt de medeklinker ervoor: dat blijft zoals het is */ p.forEach(function (q, z) { if (q[0] >= PIX.Fa) for (var f = b[z]; f < b[z + 1]; f++) ks[f] = vv[f] * Math.min(1, Math.max(0, (f - b[z] - na.v[0] * (z && p[z - 1][0] >= PIX.Ib && p[z - 1][0] < PIX.Fa)) / na.v[1])); }); uit = mens(uit, ks, na, dobbel((zk ^ 77) + 101 * (o.nz || 0) | 0)); }
  /* de neutrale toon is lichter: zachter dan de rest */
  G = G.map(function (v, i) { var a = 0; for (var k = -2; k <= 2; k++) a += G[Math.min(L - 1, Math.max(0, i + k))]; return a / 5; });
  for (i = 0; i < uit.length; i++) { var q0 = i / HOP, q1 = Math.min(L - 1, q0 | 0), q2 = Math.min(L - 1, q1 + 1); uit[i] *= G[q1] + (G[q2] - G[q1]) * (q0 - q1); } return pauzes(SJ.hoor ? hoorbaar(uit, p, b, SJ.hoor) : uit, p, b, speed);
}
self.onmessage = function (e) {
  var m = e.data || {};
  if (m.type === 'init') stemInit(m.base).catch(function (x) { post({ type: 'error', message: String(x && x.message || x) }); });
  else if (m.type === 'cancel') CANCEL = Math.max(CANCEL, m.upto || 0);
  else if (m.type === 'synth') queue = queue.then(async function () { try { var y = m.id <= CANCEL ? null : await stemZeg(m.id, m.q, m.speed || 1, m.o); if (!y) { post({ type: 'audio', id: m.id, stopped: true }); return; } y = trim(y); post({ type: 'audio', id: m.id, pcm: y, sr: SR, oct: OCT }, [y.buffer]); } catch (x) { post({ type: 'audio', id: m.id, error: String(x && x.message || x) }); } });
};
