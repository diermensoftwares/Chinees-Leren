/* de stem van de app: tekens -> duur en melodie -> klankbeeld -> geluid. Zelf getraind, alles draait op je eigen toestel */
/* ZipVoice (distill, int8) + Vocos op onnxruntime-web, in een eigen worker */
var BASE = '', ORT = null, SR = 24000;
var CACHE_NAME = 'hsk-stem-v1', CANCEL = 0, STORED = 0;

function post(m, t) { try { self.postMessage(m, t || []); } catch (e) {} }
async function openCache() { try { if (self.caches) return await caches.open(CACHE_NAME); } catch (e) {} return null; }
function leaf(u) { return String(u).split('?')[0].split('/').pop(); }

/* wat al op dit apparaat staat, op bestandsnaam: na een nieuwe versie van de pagina blijft het model bruikbaar */
async function cacheMap(cache, keep) {
  var m = {};
  if (!cache) return m;
  try {
    var ks = await cache.keys();
    for (var i = 0; i < ks.length; i++) { var n = leaf(ks[i].url); if (keep[n] && !m[n]) m[n] = ks[i]; else cache.delete(ks[i]); }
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
  if (cache) { try { await cache.put(BASE + p.u, new Response(out.slice(off, off + p.n), { headers: { 'Content-Type': 'application/octet-stream' } })); STORED++; } catch (e) {} }
}

async function loadModel(cache, have, parts, onBytes) {
  var tot = 0, jobs = parts.map(function (p) { var j = { p: p, o: tot }; tot += p.n; return j; }), out = new Uint8Array(tot), i = 0;
  async function run() { while (i < jobs.length) { var j = jobs[i++]; await loadPart(cache, have, j.p, out, j.o, onBytes); } }
  await Promise.all([run(), run(), run(), run()]);
  return out;
}

/* de rekenmotor vraagt standaard 4 GB geheugenruimte in één keer; oudere iPhones en iPads weigeren dat. Vraag wat nodig is, en zo nodig minder */
function zuinig(max, min) {
  var M = WebAssembly.Memory; if (!M) return;
  WebAssembly.Memory = function (o) { var m = Math.min(max, o.maximum || max); for (;;) { try { return new M({ initial: o.initial, maximum: m, shared: !!o.shared }); } catch (e) { if (m >> 1 < min) throw e; m >>= 1; } } };
  WebAssembly.Memory.prototype = M.prototype;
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

function istft(mag, cx, sy, bins, T) {
  if (!rev) prepFFT();
  var n = FFT_N, L = n + HOP * (T - 1);
  var out = new Float64Array(L), ws = new Float64Array(L);
  var re = new Float64Array(n), im = new Float64Array(n);
  for (var t = 0; t < T; t++) {
    for (var f = 0; f < bins; f++) {
      var idx = f * T + t, m = mag[idx];
      re[f] = m * cx[idx]; im[f] = m * sy[idx];
    }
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
var NEUT = 0.75, DRIE = 0.85, LICHT = 0.62, STEMV = '5', queue = Promise.resolve();
var SA = null, SB = null, SC = null, SV = null, SM = null, SJ = null, PIX = {}, NST = 3, KN = ['sa', 'sb', 'sm', 'sc', 'sv'];
var KFIN = 'a o e er ai ei ao ou an en ang eng ong i ii iii ia ie iao iu ian in iang ing iong u ua uo uai ui uan un uang v ve'.split(' '), KINI = 'b p m f d t n l g k h j q x zh ch sh r z c s y w'.split(' ');

async function stemInit(base) {
  BASE = base; zuinig(16384, 2048); importScripts(BASE + 'tts/ort.wasm.min.js?v=2'); ORT = self.ort;
  ORT.env.wasm.wasmPaths = BASE + 'tts/'; ORT.env.wasm.numThreads = 1; ORT.env.wasm.proxy = false;
  SJ = await fetch(BASE + 'tts/stem4.json?v=' + STEMV).then(function (r) { return r.json(); }); SJ.ph.forEach(function (p, i) { PIX[p] = i; });
  var keep = {}, total = 0, done = 0, last = 0, cache = await openCache(); KN.forEach(function (k) { SJ.files[k].forEach(function (p) { keep[leaf(p.u)] = 1; total += p.n; }); });
  var have = await cacheMap(cache, keep), local = Object.keys(have).length === Object.keys(keep).length;
  var prog = function (n) { done += n; var t = Date.now(); if (t - last > 120) { last = t; post({ type: 'progress', done: done, total: total, local: local }); } };
  var opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }, b = await Promise.all(KN.map(function (k) { return loadModel(cache, have, SJ.files[k], prog); }));
  post({ type: 'progress', done: total, total: total, stage: 'start', local: local });
  SA = await ORT.InferenceSession.create(b[0], opt); SB = await ORT.InferenceSession.create(b[1], opt); SM = await ORT.InferenceSession.create(b[2], opt); SC = await ORT.InferenceSession.create(b[3], opt); SV = await ORT.InferenceSession.create(b[4], opt);
  post({ type: 'ready', cached: STORED === Object.keys(keep).length });
}
/* tekens zoals 'zh0','ong1' -> klank en toon */
function fonen(q) {
  var o = [[PIX['^'], 0]], pr = '';
  q.forEach(function (k) {
    if (/^[a-z]+0$/.test(k) && KINI.indexOf(k.slice(0, -1)) >= 0) { pr = k.slice(0, -1); o.push([PIX['I' + pr], -1]); return; }
    var m = /^([a-z]+)([1-5])$/.exec(k);
    if (m) {
      var f = m[1], t = +m[2];
      if (f === 'i') f = /^[zcs]$/.test(pr) ? 'ii' : /^(zh|ch|sh|r)$/.test(pr) ? 'iii' : 'i';
      if (/^[jqxy]$/.test(pr) && f === 'u') f = 'v'; if (/^[jqxy]$/.test(pr) && f === 'ue') f = 've'; if (f === 'ue') f = 've';
      if (KFIN.indexOf(f) < 0) { pr = ''; return; }
      if (o[o.length - 1][1] === -1) o[o.length - 1][1] = t; o.push([PIX['F' + f], t]); pr = ''; return;
    }
    o.push([PIX[k === '?' ? '?' : k === '.' || k === '!' ? '.' : ','], 0]); pr = '';
  });
  o = o.filter(function (x) { return x[1] >= 0; });
  var e = o[o.length - 1][0]; if (e !== PIX['.'] && e !== PIX['?']) o.push([PIX['.'], 0]); return o;
}
function lin(x, X, Y) { if (x <= X[0]) return Y[0]; for (var i = 1; i < X.length; i++) if (x <= X[i]) return Y[i - 1] + (Y[i] - Y[i - 1]) * (x - X[i - 1]) / (X[i] - X[i - 1]); return Y[Y.length - 1]; }
/* het schoolvoorbeeld van elke toon */
function toonVorm(t, a, eind, vorig) { return t === 1 ? 0.24 : t === 2 ? lin(a, [0, 0.35, 1], [-0.04, -0.05, 0.25]) : t === 3 ? lin(a, eind ? [0, 0.35, 0.55, 1] : [0, 0.45, 0.7, 1], eind ? [-0.12, -0.34, -0.29, 0.2] : [-0.08, -0.33, -0.34, -0.27]) : t === 4 ? lin(a, [0, 0.15, 1], [0.30, 0.31, -0.27]) : [-0.05, -0.08, -0.02, 0.1, -0.24, -0.1][vorig] - 0.06 * a; }
/* gelijkmatig tempo: elke lettergreep komt dicht bij de streeftijd, dus geen gehaaste stukjes in een zin en zinnen niet veel sneller dan woorden */
function gelijk(d, p, nst, fa, ib, doel, speed) {
  var S = [], n = p.length, i; for (i = 0; i < n; i++) if (p[i][0] >= fa) S.push(i);
  var fps = SR / HOP, e0 = lin(S.length, [1, 2, 3, 5, 12], doel) * fps / speed;
  var som = function (x) { var a = 0; for (var k = 0; k < nst; k++) a += d[x * nst + k]; return a; };
  var zet = function (x, w) { var a = som(x), c = 0, v = 0; for (var k = 0; k < nst; k++) { c += d[x * nst + k] * w / a; var m = Math.max(1, Math.round(c) - v); d[x * nst + k] = m; v += m; } };
  S.forEach(function (x, z) {
    var slot = z === S.length - 1 || p[x + 1][1] === 0 && p[x + 1][0] < ib, nt = p[x][1] === 5, e = e0 * (nt ? 0.5 : slot && p[x][1] === 3 ? 1.22 : slot && S.length > 1 ? 1.12 : 1), h = x && p[x - 1][0] >= ib && p[x - 1][0] < fa, a = h ? som(x - 1) : 0, g = a + som(x);
    var w = e * Math.min(nt ? 1.1 : 1.45, Math.max(nt ? 0.85 : 0.68, Math.sqrt(g / e))), a1 = h ? Math.min(a * Math.pow(w / g, 0.4), w * 0.45) : 0; if (h) zet(x - 1, a1); zet(x, w - a1);
  });
  return d;
}
/* glans: ruis tussen de boventonen weghalen. De toonhoogte is precies bekend, dus elke stemtrilling wordt gemengd met de vorige en de volgende */
function laag(x, f) { var w = 2 * Math.PI * f / SR, c = Math.cos(w), a = Math.sin(w) / Math.SQRT2, d = 1 + a, b0 = (1 - c) / 2 / d, b1 = 2 * b0, a1 = -2 * c / d, a2 = (1 - a) / d; for (var k = 0; k < 2; k++) { var y = new Float32Array(x.length), p = 0, q = 0, u = 0, v = 0; for (var i = 0; i < x.length; i++) { var o = b0 * x[i] + b1 * p + b0 * q - a1 * u - a2 * v; q = p; p = x[i]; v = u; u = o; y[i] = o; } y.reverse(); x = y; } return x; }
function glans(x, lf, vv, a) {
  var n = x.length, L = lf.length, lo = laag(x, 4500), y = new Float32Array(n), B = 512, K = Math.floor(n / B) + 2, D = new Float32Array(K), C = new Float32Array(K), V = vv.map(function (v, i) { return ((vv[i - 1] || 0) + v + (vv[i + 1] || 0)) / 3; });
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
/* vaste toevalsgetallen per tekst: elke tekst klinkt elke keer hetzelfde, en zo is hij ook nagekeken */
function dobbel(s) { return function () { s = s + 0x6D2B79F5 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function ruis(n, d, k) { var a = new Float32Array(n); for (var i = 0; i < n; i += 2) { var r = Math.sqrt(-2 * Math.log(1 - d())) * k, v = 2 * Math.PI * d(); a[i] = r * Math.cos(v); if (i + 1 < n) a[i + 1] = r * Math.sin(v); } return a; }
function zaad(q) { var h = 2166136261; q = q.join(' '); for (var i = 0; i < q.length; i++) h = Math.imul(h ^ q.charCodeAt(i), 16777619); return h >>> 0; }
async function stemZeg(id, q, speed, o) {
  o = o || {}; var zk = zaad(q), D = dobbel(zk + 7919 * (o.seed === undefined ? SJ.rec[zk.toString(36)] || 0 : o.seed) | 0); var T = ORT.Tensor, p = fonen(q), n = p.length, N = n * NST, i64 = function (k) { return new T('int64', BigInt64Array.from(p.map(function (x) { return BigInt(x[k]); })), [1, n]); };
  /* rustig spreken: de klinker wordt langer, de medeklinker blijft kort en scherp */
  var syl = p.filter(function (x) { return x[0] >= PIX.Fa; }).length; if (!syl) return new Float32Array(2400);
  var sp = lin(p.filter(function (x) { return x[0] >= PIX.Ib; }).length / 1.8, [1, 2, 3, 5, 12], SJ.tempo) - Math.log(speed), s1 = Math.max(-0.3, Math.min(0.7, sp)), rek = Math.exp(sp - s1), A = await SA.run({ p: i64(0), t: i64(1), sp: new T('float32', Float32Array.from([s1]), [1]) });
  var d = Array.from(A.d.data, function (v, i) { return Math.max(1, Math.round(Math.exp(v + SJ.rit[p[i / NST | 0][0]][i % NST]) * (p[i / NST | 0][0] >= PIX.Fa || p[i / NST | 0][0] < PIX.Ib ? rek : Math.pow(rek, 0.35)))); }); if (SJ.doel) d = gelijk(d, p, NST, PIX.Fa, PIX.Ib, SJ.doel, speed); var L = d.reduce(function (a, b) { return a + b; }, 0), H = A.h.dims[2], CD = A.c.dims[2], h = new Float32Array(L * H), ps = new Float32Array(L * 3), ix = new Int32Array(L), b = [0], j = 0;
  for (var i = 0; i < N; i++) { for (var k = 0; k < d[i]; k++, j++) { ix[j] = i; h.set(A.h.data.subarray(i * H, i * H + H), j * H); ps[j * 3] = (k + 0.5) / d[i]; ps[j * 3 + 1] = Math.log1p(d[i]) / 3; } if (i % NST === NST - 1) { var s = b[b.length - 1], m = j - s; for (var f = s; f < j; f++) ps[f * 3 + 2] = (f - s + 0.5) / m; b.push(j); } }
  var u = (await SB.run({ h: new T('float32', h, [1, L, H]), ps: new T('float32', ps, [1, L, 3]) })).u.data, l = new Float32Array(L), vv = new Float32Array(L); for (i = 0; i < L; i++) { l[i] = u[i * 2]; vv[i] = u[i * 2 + 1] > 0 ? 1 : 0; }
  /* levendige melodie */
  var tM = new T('float32', (function () { var c = new Float32Array(L * (H + 5)); for (var i = 0; i < L; i++) { var r = i * (H + 5); c.set(h.subarray(i * H, i * H + H), r); c.set(ps.subarray(i * 3, i * 3 + 3), r + H); c[r + H + 3] = u[i * 2]; c[r + H + 4] = u[i * 2 + 1]; } return c; })(), [1, L, H + 5]), lx = ruis(L, D, SJ.lev);
  for (k = 0; k < 6; k++) { var w0 = (await SM.run({ x: new T('float32', lx, [1, L, 1]), c: tM, t: new T('float32', Float32Array.from([k / 6]), [1]) })).v.data; lx = lx.map(function (v, i) { return v + w0[i] / 6; }); }
  for (i = 0; i < L; i++) l[i] += lx[i] * 0.1;
  /* melodie mengen met het schoolvoorbeeld, dan is de toon duidelijk */
  var mix = o.mix === undefined ? SJ.mix : o.mix, md = l.slice().sort()[L >> 1], Y = new Float32Array(L), W = new Uint8Array(L), X = new Float32Array(L).fill(mix), G = new Float32Array(L).fill(1), S = []; for (i = 0; i < n; i++) if (p[i][0] >= PIX.Fa && p[i][1] > 0) S.push(i);
  S.forEach(function (x, z) { var a0 = b[x], e0 = b[x + 1], er = p[x][1] === 5 && p[x][0] === PIX.Fer && x && p[x - 1][0] >= PIX.Fa, eind = z === S.length - 1 || p[x + 1][1] === 0, vo = z ? p[S[z - 1]][1] : 0; for (var f = a0; f < e0; f++) { Y[f] = toonVorm(p[x][1], Math.min(1, Math.max(0, ((f - a0 + 0.5) / (e0 - a0) - 0.08) / 0.84)), eind, vo); W[f] = 1; if (er) { X[f] = NEUT; Y[f] = [0, 0.22, 0.27, 0.12, -0.28, -0.1][vo]; } else if (p[x][1] === 5) X[f] = Math.max(mix, NEUT); else if (p[x][1] === 3 && eind) { X[f] = Math.max(mix, DRIE); vv[f] = 1; } } if (p[x][1] === 5 && !er) { var hb = x && p[x - 1][0] >= PIX.Ib && p[x - 1][0] < PIX.Fa ? b[x - 1] : a0; for (f = hb; f < e0; f++) { G[f] = LICHT; if (f < a0) X[f] = 0.6; } } });
  var la = -1; for (i = 0; i < L; i++) if (W[i]) { if (la < 0) for (k = 0; k < i; k++) Y[k] = Y[i]; else for (k = la + 1; k < i; k++) Y[k] = Y[la] + (Y[i] - Y[la]) * (k - la) / (i - la); la = i; } for (k = la + 1; k < L; k++) Y[k] = Y[la];
  var z = Float32Array.from(l, function (v, i) { return (1 - X[i]) * v + X[i] * Y[i]; }), lf = z.map(function (v, i) { return 0.25 * z[Math.max(0, i - 1)] + 0.5 * v + 0.25 * z[Math.min(L - 1, i + 1)]; });
  var C = new Float32Array(L * (CD + 5)); for (i = 0; i < L; i++) { C.set(A.c.data.subarray(ix[i] * CD, ix[i] * CD + CD), i * (CD + 5)); var r = i * (CD + 5) + CD; C[r] = lf[i] * 3; C[r + 1] = vv[i]; C[r + 2] = ps[i * 3]; C[r + 3] = ps[i * 3 + 1]; C[r + 4] = ps[i * 3 + 2]; }
  var x = ruis(L * 100, D, o.temp || SJ.temp), st = o.steps || SJ.steps, tC = new T('float32', C, [1, L, CD + 5]);
  var vo = null; for (k = 0; k < st; k++) { if (id <= CANCEL) return null; var v = (await SC.run({ x: new T('float32', x, [1, L, 100]), c: tC, t: new T('float32', Float32Array.from([k / st]), [1]) })).v.data; for (i = 0; i < x.length; i++) x[i] += (vo ? 1.5 * v[i] - 0.5 * vo[i] : v[i]) / st; vo = v; await breathe(); }
  var M = new Float32Array(L * 100); for (i = 0; i < L; i++) for (k = 0; k < 100; k++) M[k * L + i] = x[i * 100 + k] * SJ.sd + SJ.mu[k];
  var R = await SV.run({ mels: new T('float32', M, [1, 100, L]) }); var uit = istft(R.mag.data, R.x.data, R.y.data, 513, L); if (SJ.glans) uit = glans(uit, lf, vv, SJ.glans);
  /* de neutrale toon is lichter: zachter dan de rest */
  G = G.map(function (v, i) { var a = 0; for (var k = -2; k <= 2; k++) a += G[Math.min(L - 1, Math.max(0, i + k))]; return a / 5; });
  for (i = 0; i < uit.length; i++) { var q0 = i / HOP, q1 = Math.min(L - 1, q0 | 0), q2 = Math.min(L - 1, q1 + 1); uit[i] *= G[q1] + (G[q2] - G[q1]) * (q0 - q1); } return uit;
}
self.onmessage = function (e) {
  var m = e.data || {};
  if (m.type === 'init') stemInit(m.base).catch(function (x) { post({ type: 'error', message: String(x && x.message || x) }); });
  else if (m.type === 'cancel') CANCEL = Math.max(CANCEL, m.upto || 0);
  else if (m.type === 'synth') queue = queue.then(async function () { try { var y = m.id <= CANCEL ? null : await stemZeg(m.id, m.q, m.speed || 1, m.o); if (!y) { post({ type: 'audio', id: m.id, stopped: true }); return; } y = trim(y); post({ type: 'audio', id: m.id, pcm: y, sr: SR }, [y.buffer]); } catch (x) { post({ type: 'audio', id: m.id, error: String(x && x.message || x) }); } });
};
