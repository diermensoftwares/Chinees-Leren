/* luistert naar uitspraak: per lettergreep de beginklank, eindklank en toon. Draait op het toestel zelf, er gaat niets weg.
   Model: k2-fsa sherpa-onnx, kws zipformer wenetspeech 3.3M (Apache-2.0) */
'use strict';
var BASE = '', TOK = {}, NAAM = [], V = 0, D = 320, KL = null;
function post(m, t) { self.postMessage(m, t || []); }

/* ---------- geluid naar 80 mel-banden (zoals kaldi), in de rekenmotor ---------- */
function melTabel() {
  var W = new Float32Array(400), T = new Float32Array(512), M = new Int32Array(160), G = [], i; for (i = 0; i < 400; i++) W[i] = Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * i / 399), 0.85); for (i = 0; i < 256; i++) { T[i] = Math.cos(2 * Math.PI * i / 512); T[256 + i] = Math.sin(2 * Math.PI * i / 512); }
  var mel = function (f) { return 1127 * Math.log(1 + f / 700); }, lo = mel(20), hi = mel(7600), d = (hi - lo) / 81;
  for (var b = 0; b < 80; b++) { var L = lo + b * d, C = L + d, R = C + d, n = 0; for (var k = 0; k < 256; k++) { var m = mel(k * 31.25); if (m > L && m < R) { if (!n++) M[b * 2] = k; G.push(m <= C ? (m - L) / (C - L) : (R - m) / (R - C)); } } M[b * 2 + 1] = n; }
  return [W, T, M, new Float32Array(G)];
}
/* beeldje t tot en met t+n-1 van x (N monsters); aan de randen gespiegeld */
function band(x, N, t, F, o, n) {
  var st = 160 * t + 80 - 200, len = 160 * (n - 1) + 400, h = M.MX >> 2, i, k; if (st >= 0 && st + len <= N) M.f.set(x.subarray(st, st + len), h);
  else for (i = 0; i < len; i++) { k = st + i; while (k < 0 || k >= N) k = k < 0 ? -k - 1 : 2 * N - 1 - k; M.f[h + i] = x[k]; }
  M.x.mel(M.MX, n, M.MT[0], M.MT[1], M.MT[2], M.MT[3], M.MO); F.set(M.f.subarray(M.MO >> 2, (M.MO >> 2) + n * 80), o);
}

/* ---------- model ---------- */
/* één keer downloaden, daarna uit de opslag van je browser */
var OPSLAG = 'hsk-oor-v3';
async function haal(u) {
  var c = null, h; try { c = self.caches ? await caches.open(OPSLAG) : null;
    /* staat de hele app al op dit toestel, dan niet nog een keer apart bewaren */
    h = c && await caches.match(BASE + u); if (h) { h = new Uint8Array(await h.arrayBuffer()); c.delete(u); KL(h.length); return h; }
    h = c && await c.match(u); if (h) { h = new Uint8Array(await h.arrayBuffer()); KL(h.length); return h; } } catch (e) { c = null; }
  for (var tr = 0; ; tr++) {
    var got = 0;
    try {
      var r = await fetch(BASE + u); if (!r.ok) throw new Error('download ' + u + ' ' + r.status); var P = [], o;
      if (r.body && r.body.getReader) { var rd = r.body.getReader(); for (;;) { var x = await rd.read(); if (x.done) break; P.push(x.value); got += x.value.length; KL(x.value.length); } o = new Uint8Array(got); var k = 0; P.forEach(function (q) { o.set(q, k); k += q.length; }); }
      else { o = new Uint8Array(await r.arrayBuffer()); got = o.length; KL(got); }
      if (c) c.put(u, new Response(o.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } })).catch(function () {});
      return o;
    } catch (e) { KL(-got); if (tr >= 2) throw e; await new Promise(function (z) { setTimeout(z, 800 * (tr + 1)); }); }
  }
}
/* eigen kleine rekenmotor: het model staat uitgeschreven als een lijst rekenstappen */
var M = null, SIMD = [0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 30, 1, 28, 0, 65, 0, 253, 15, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 186, 1, 26, 11],
  /* kent dit toestel ook de extra snelle opdracht (relaxed SIMD)? */
  SNEL = [0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 20, 1, 18, 0, 65, 0, 253, 15, 65, 0, 253, 15, 65, 0, 253, 15, 253, 147, 2, 26, 11], BL = 128;
async function motor(code, b) {
  var h = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + new DataView(b.buffer, b.byteOffset).getUint32(4, true)))), o = 8 + new DataView(b.buffer, b.byteOffset).getUint32(4, true);
  var x = (await WebAssembly.instantiate(code, {})).instance.exports, B = (x.begin() + 63) & -64, top = B, ruim = function (n) { var r = top; top = r + n + 63 & -64; return r; }, VS = V + 7 & -8, mt = melTabel();
  ruim(h.ruimte + h.vast); var P = ruim(h.prog * 4), W = ruim(VS * D), WS = ruim(VS * 4), SO = ruim(VS * 4), PO = ruim(VS * 4), BI = ruim(VS * 4), E = ruim(BL * D * 4), DD = ruim(BL * D * 4), O = ruim(BL * VS * 4), MX = ruim((160 * 45 + 400) * 4), MO = ruim(46 * 80 * 4), MT = mt.map(function (a) { return ruim(a.length * 4); });
  if (top > x.memory.buffer.byteLength) x.memory.grow(Math.ceil((top - x.memory.buffer.byteLength) / 65536));
  var u = new Uint8Array(x.memory.buffer), f = new Float32Array(x.memory.buffer), g = new Int8Array(x.memory.buffer), k = h.deel, i;
  var vl = function (n, len) { return new Float32Array(b.slice(o + k[n], o + k[n] + len * 4).buffer); }, i8 = function (n, len) { return new Int8Array(b.buffer, b.byteOffset + o + k[n], len); };
  u.set(b.subarray(o + k.vast, o + k.vast + h.vast), B + h.ruimte); u.set(b.subarray(o + k.prog, o + k.prog + h.prog * 4), P); f.set(vl('jb', V), BI >> 2); mt.forEach(function (a, n) { u.set(new Uint8Array(a.buffer), MT[n]); });
  /* gewichten per teken achter elkaar; moet het in 7 bits, dan gaan tekens met grote gewichten op halve schaal */
  var jw = i8('jw', D * V), c, v, m; for (c = 0; c < V; c++) { m = 0; for (i = 0; i < D; i++) m = Math.max(m, Math.abs(jw[i * V + c])); v = h.m7 && m > 64 ? 2 : 1; f[(WS >> 2) + c] = h.js * v; for (i = 0; i < D; i++) g[W + c * D + i] = Math.round(jw[i * V + c] / v); } x.som(W, D, V, SO, PO);
  return { h: h, x: x, u: u, f: f, B: B, P: P, VS: VS, W: W, WS: WS, SO: SO, PO: h.m7 ? PO : 0, BI: BI, E: E, DD: DD, O: O, MX: MX, MO: MO, MT: MT, emb: i8('emb', V * D), cw: vl('dcw', D * 8), dw: i8('dw', D * D), db: vl('db', D) };
}
function begin() { return new Uint8Array(M.h.st1 - M.h.st0); }
/* 45 frames erin, 8 frames eruit; st = wat het model van daarvoor onthoudt */
function stap(F, st) {
  var m = M, h = m.h, B = m.B, tt; tt = performance.now(); m.u.set(st, B + h.st0); m.f.set(F, (B + h.x) >> 2); m.x.loop(B, m.P); tt = performance.now() - tt; m.tijd = m.tijd ? m.tijd * 0.8 + tt * 0.2 : tt;
  for (var i = 0; i < h.st.length; i++) { var s = h.st[i]; m.u.copyWithin(B + s[0], B + s[1], B + s[1] + s[2]); } st.set(m.u.subarray(B + h.st0, B + h.st1)); return m.f.slice((B + h.uit) >> 2, ((B + h.uit) >> 2) + 8 * D);
}
/* de vorige twee tekens als getallenrij */
function vorige(a, b) {
  var h = new Float32Array(D), o = new Float32Array(M.db), i, k, w = M.cw, s = M.h.es;
  for (i = 0; i < D; i++) { var g = (i >> 2) * 4, v = 0; for (k = 0; k < 4; k++) v += w[i * 8 + k * 2] * M.emb[a * D + g + k] + w[i * 8 + k * 2 + 1] * M.emb[b * D + g + k]; h[i] = v > 0 ? v * s * M.h.ds : 0; }
  for (i = 0; i < D; i++) { v = h[i]; if (v) for (k = 0; k < D; k++) o[k] += v * M.dw[i * D + k]; } return o;
}
function zelftest() { var r = stap(new Float32Array(3600).fill(-8), begin()), t = M.h.test; for (var i = 0; i < t.length; i++) if (!(Math.abs(r[i * 97] - t[i]) < 0.08)) return false; return true; }
async function init(m) {
  if (typeof WebAssembly !== 'object') throw new Error('geen WebAssembly');
  BASE = m.base; var got = 0, TOT = 3880000, last = 0; KL = function (n) { got += n; var p = Math.min(99, Math.round(got / TOT * 100)); if (p !== last) { last = p; post({ t: 'laad', p: p }); } };
  if (self.caches) ['hsk-oor-v1', 'hsk-oor-v2'].forEach(function (n) { caches.delete(n).catch(function () {}); });
  var kan = function (b) { try { return WebAssembly.validate(new Uint8Array(b)); } catch (e) { return false; } }, K = m.gewoon || !kan(SIMD) ? 'og' : kan(SNEL) ? 'or' : 'os';
  var L = await Promise.all([haal('ut/h7.wasm'), haal('ut/' + K + '.wasm'), haal('ut/l3.wasm'), haal('ut/l4.wasm'), haal('ut/tok.json')]);
  NAAM = JSON.parse(new TextDecoder().decode(L[4])); LO = losLaad(L[2]); LO2 = losLaad(L[3]); V = NAAM.length; NAAM.forEach(function (n, i) { TOK[n] = i; });
  /* snelle versie als dit toestel die goed uitrekent, anders de gewone */
  var ok = false; if (K !== 'og') try { M = await motor(L[1], L[0]); ok = zelftest(); } catch (e) {}
  if (!ok) { M = await motor(K === 'og' ? L[1] : await haal('ut/og.wasm'), L[0]); if (!zelftest()) throw new Error('zelftest'); } M.snel = ok; if (ok && !kent(m.man, K === 'or' ? [0, 2, 3, 4] : [0, 4])) snelst(K === 'or' ? [0, 2, 3, 4] : [0, 4]);
}
/* al eens gemeten: alleen nakijken of het antwoord klopt */
function kent(a, man) { if (man.indexOf(a) < 0) return false; var F = new Float32Array(3600), i, u, v; for (i = 0; i < 3600; i++) F[i] = Math.sin(i * i) * 4 - 6; M.x.kies(0); u = stap(F, begin()); M.x.kies(a); v = stap(F, begin()); if (!u.every(function (q, k) { return q === v[k]; })) return false; M.man = a; M.tijd = 0; return true; }
/* er zijn meer manieren van vermenigvuldigen (zie motor-stem/mat.h). Alleen wat op dit toestel precies hetzelfde antwoord geeft telt mee; daarvan de snelste */
function snelst(man) {
  var F = new Float32Array(3600), goed, tel = [0, 0, 0, 0, 0], i, r; for (i = 0; i < 3600; i++) F[i] = Math.sin(i * i) * 4 - 6;
  man = man.filter(function (a) { M.x.kies(a); var u = stap(F, begin()); if (!goed) goed = u; return u.every(function (v, i) { return v === goed[i]; }); });
  if (man.length > 2 && man[1] !== 4) man.shift();
  /* hoe vaak lukt het in een paar milliseconden: zo maakt een grove klok niet uit. De eerste ronde is om warm te lopen */
  if (man.length > 1) for (r = 0; r < 3; r++) man.forEach(function (a) { M.x.kies(a); var t0 = performance.now(), t, k = 0; do { stap(F, begin()); k++; t = performance.now() - t0; } while (t < 12); if (r) tel[a] = Math.max(tel[a], k / t); });
  M.x.kies(M.man = man.reduce(function (b, a) { return tel[a] > tel[b] ? a : b; }, man[0])); M.tijd = 0;
}
/* regie: vooruit rekenen gebeurt in kleine stukjes, zodat het meeluisteren voorgaat; praat je door, dan stopt het */
var AD = null, WEGMEE = { stop: true };
function pauze(R) { if (R.stop) throw WEGMEE; if (R.snel) return null; if (!AD) { AD = { c: new MessageChannel(), w: [] }; AD.c.port1.onmessage = function () { AD.w.shift()(); }; } return new Promise(function (y) { AD.w.push(y); AD.c.port2.postMessage(0); }).then(function () { if (R.stop) throw WEGMEE; }); }
function encBegin(x) { var p = new Float32Array(x.length + 12800); p.set(x, 4800); var N = p.length, T = Math.floor((N + 80) / 160), n = Math.max(0, Math.floor((T - 45) / 32) + 1); return { p: p, F: new Float32Array(3600), st: begin(), n: n, i: 0, E: new Float32Array(n * 8 * D), T: n * 8 }; }
function encStap(q) { var i = q.i++, a = i ? 13 : 0; if (i) q.F.copyWithin(0, 32 * 80); band(q.p, q.p.length, i * 32 + a, q.F, a * 80, 45 - a); q.E.set(stap(q.F, q.st), i * 8 * D); }
function encode(x) { var q = encBegin(x); while (q.i < q.n) encStap(q); return { E: q.E, T: q.T }; }
/* al = een eerdere berekening waarvan de eerste n monsters hetzelfde zijn: dat stuk hoeft niet opnieuw */
async function encodeer(x, R, al, n) {
  var q = encBegin(x), B = al === true ? [] : null, i = 0; if (al && !B) { while (i < al.B.length && i < q.n && (i * 32 + 45) * 160 + 200 < 4800 + n) i++; if (i) { q.i = i; q.st.set(al.B[i - 1][0]); q.F.set(al.B[i - 1][1]); q.E.set(al.E.subarray(0, i * 8 * D)); } }
  while (q.i < q.n) { encStap(q); if (B) B.push([q.st.slice(), q.F.slice()]); if (R) await pauze(R); } return { E: q.E, T: q.T, B: B };
}
/* kansen (log) voor een lijst van [voorgaande twee tekens, van frame, tot frame] */
var DC = new Map(), sleutel = function (a, b) { return a * 512 + b; };
function rijen(enc, w) {
  /* w = [[doel, plek in doel, frame, sleutel]] */
  var i, k, n, eo = M.E >> 2, dd = M.DD >> 2, oo = M.O >> 2;
  for (k = 0; k < w.length; k += BL) { n = Math.min(BL, w.length - k); for (i = 0; i < n; i++) { var q = w[k + i], d = DC.get(q[3]); if (!d) DC.set(q[3], d = vorige(q[3] >> 9, q[3] & 511)); M.f.set(enc.E.subarray(q[2] * D, (q[2] + 1) * D), eo + i * D); M.f.set(d, dd + i * D); } M.x.koppel(M.E, M.DD, M.W, M.WS, M.BI, M.SO, M.PO, M.O, n, D, V, M.VS); for (i = 0; i < n; i++) w[k + i][0].set(M.f.subarray(oo + i * M.VS, oo + i * M.VS + V), w[k + i][1]); }
}
function kansen(enc, vraag) {
  var w = [], uit = vraag.map(function (q) { var L = new Float32Array((q[3] - q[2]) * V), k = sleutel(q[0], q[1]); for (var t = q[2]; t < q[3]; t++) w.push([L, (t - q[2]) * V, t, k]); return { a: q[2], b: q[3], L: L }; }); rijen(enc, w); return uit;
}
var NUL = -1e9, plus = function (a, b) { if (a < b) { var t = a; a = b; b = t; } return b < NUL / 2 ? a : a + Math.log1p(Math.exp(b - a)); };
/* de som over alle uitlijningen, vooruit en achteruit; wat al uitgerekend is blijft in enc.C */
function lijn(enc, y) {
  var n = y.length, T = enc.T, x = [0, 0].concat(y), J = [], w = [], C = enc.C || (enc.C = new Map()), s, t, v; for (s = 0; s <= n; s++) { var k = sleutel(x[s], x[s + 1]), c = C.get(k); if (!c) { C.set(k, c = { a: 0, b: T, L: new Float32Array(T * V) }); for (t = 0; t < T; t++) w.push([c.L, t * V, t, k]); } J.push(c); } rijen(enc, w);
  var S = n + 1, A = new Float64Array((T + 1) * S).fill(NUL), Z = new Float64Array((T + 1) * S).fill(NUL); A[0] = 0; Z[T * S + n] = 0;
  for (t = 0; t < T; t++) for (s = 0; s < S; s++) { v = A[t * S + s] + J[s].L[t * V]; if (s) v = plus(v, A[t * S + s - 1] + J[s - 1].L[t * V + y[s - 1]]); A[(t + 1) * S + s] = v; }
  for (t = T - 1; t >= 0; t--) for (s = 0; s < S; s++) { v = Z[(t + 1) * S + s] + J[s].L[t * V]; if (s < n) v = plus(v, Z[(t + 1) * S + s + 1] + J[s].L[t * V + y[s]]); Z[t * S + s] = v; }
  return { y: y, J: J, A: A, Z: Z, S: S, T: T, sc: A[T * S + n] };
}
/* wanneer teken u klinkt: verwachte frame, en het venster waarin alles gebeurt */
function plek(b, u) { var w = 0, m = 0; for (var t = 0; t < b.T; t++) { var p = Math.exp(b.A[t * b.S + u] + b.J[u].L[t * V + b.y[u]] + b.Z[(t + 1) * b.S + u + 1] - b.sc); w += p; m += p * t; } return w ? m / w : 0; }
function venster(b, u) {
  var n = b.y.length, a = 0, e = b.T, t, s, p;
  for (t = 0; t < b.T; t++) { p = 0; for (s = u + 1; s <= n; s++) p += Math.exp(b.A[t * b.S + s] + b.Z[t * b.S + s] - b.sc); if (p > 1e-5) break; a = t; }
  if (u + 3 <= n) for (t = b.T; t > a; t--) { p = 0; for (s = 0; s < u + 3; s++) p += Math.exp(b.A[t * b.S + s] + b.Z[t * b.S + s] - b.sc); if (p > 1e-5) break; e = t; }
  return [Math.max(0, a - 3), Math.min(b.T, e + 3)];
}
/* als hier iets klinkt, hoe vaak is dat dan een van deze tekens? Laag als je iets heel anders zegt */
function klinkt(b, u) { if (b.kl && b.kl[u]) return b.kl[u]; var g = new Float64Array(V), z = 0, t, k; for (t = 0; t < b.T; t++) { var a = b.A[t * b.S + u] - b.sc, o = t * V, q = Math.exp(Math.min(50, a)); if (q < 1e-30) continue; for (k = 1; k < V; k++) { var e = q * Math.exp(b.J[u].L[o + k]); z += e; g[k] += e; } } b.kl = b.kl || {}; return b.kl[u] = { g: g, z: z }; }
function echt(b, u, K) { var q = klinkt(b, u), s = 0; for (var k in K) s += q.g[k]; return q.z ? s / q.z : 0; }
/* score als teken u iets anders was; lo..hi = de plekken die in dit stuk mee kunnen doen */
function wissel(b, u, q, w, J1, J2, lo, hi) {
  var S = b.S, a = new Float64Array(S).fill(NUL), c = new Float64Array(S).fill(NUL), t, s, z; for (s = lo; s <= u; s++) a[s] = b.A[w[0] * S + s];
  for (t = w[0]; t < w[1]; t++) { for (s = lo; s <= hi; s++) { var G = s === u + 1 ? J1 : s === u + 2 ? J2 : b.J[s], v = t < G.a || t >= G.b ? NUL : a[s] + G.L[(t - G.a) * V]; if (s > lo) { var H = s - 1 === u + 1 ? J1 : s - 1 === u + 2 ? J2 : b.J[s - 1]; if (t >= H.a && t < H.b) v = plus(v, a[s - 1] + H.L[(t - H.a) * V + (s - 1 === u ? q : b.y[s - 1])]); } c[s] = v; } z = a; a = c; c = z; }
  var o = NUL; for (s = lo; s <= hi; s++) o = plus(o, a[s] + b.Z[w[1] * S + s]); return o;
}
/* van wanneer tot wanneer kun je op plek s zijn? */
function bezet(b, s, w) { var a = w[1], e = w[0]; for (var t = w[0]; t <= w[1]; t++) if (b.A[t * b.S + s] + b.Z[t * b.S + s] - b.sc > KANS) { if (t < a) a = t; e = t + 1; } return a >= e ? [w[0], w[1]] : [Math.max(w[0], a - RAND), Math.min(w[1], e + RAND)]; }
/* hoe ver buiten het waarschijnlijke nog wordt meegerekend: ruim genoeg om de scores gelijk te houden */
var KANS = -9, RAND = 2, MEE = -35, WEG = 16, HOU = 2;
function varianten(enc, b, u, Q) {
  var n = b.y.length, w = venster(b, u), v = [], S = b.S, lo = 0, hi = S - 1, p = u ? b.y[u - 1] : 0, r = bezet(b, u + 1, w), r2 = u + 2 <= n ? bezet(b, u + 2, w) : r;
  while (lo < u && b.A[w[0] * S + lo] + b.Z[w[0] * S + lo] - b.sc < MEE) lo++; while (hi > Math.min(n, u + 2) && b.A[w[1] * S + hi] + b.Z[w[1] * S + hi] - b.sc < MEE) hi--;
  Q.forEach(function (q) { if (q === b.y[u]) return; v.push([p, q, r[0], r[1]]); if (u + 2 <= n) v.push([q, b.y[u + 1], r2[0], r2[1]]); });
  var J = kansen(enc, v), k = 0; return Q.map(function (q) { if (q === b.y[u]) return b.sc; var a = J[k++], c = u + 2 <= n ? J[k++] : null; return wissel(b, u, q, w, a, c, lo, hi); });
}
/* snelle voorselectie: welke tekens passen op die plek ongeveer? Wat hopeloos ver achterligt hoeft niet precies uitgerekend te worden, behalve de eerste (hou) */
function past(b, u, q) { var m = NUL; for (var t = 0; t < b.T; t++) { var v = b.A[t * b.S + u] + b.J[u].L[t * V + q] + b.Z[(t + 1) * b.S + u + 1]; if (v > m) m = v; } return m; }
function beste(b, u, C, k, zelf, hou) { var g = past(b, u, zelf), L = C.map(function (q) { var m = past(b, u, q); if (m > g) g = m; return [m, q]; }).sort(function (x, y) { return y[0] - x[0]; }); return L.slice(0, k).filter(function (x, i) { return i < hou || x[0] > g - WEG; }).map(function (x) { return x[1]; }); }

/* ---------- klanken ---------- */
var INI = ['zh', 'ch', 'sh'].concat('bpmfdtnlgkhjqxrzcsyw'.split('')), MK = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', 'ü': 'ǖǘǚǜ' };
function teken(f, t) { if (t === 5) return f; var i = f.indexOf('a'); if (i < 0) i = f.indexOf('e'); if (i < 0) i = f.indexOf('ou'); if (i < 0) for (var k = 0; k < f.length; k++) if (MK[f[k]]) i = k; return f.slice(0, i) + MK[f[i]][t - 1] + f.slice(i + 1); }
var FT = null;
function eind() { if (FT) return FT; FT = {}; 'a o e i u ü ai ei ao ou an en ang eng ong er ia ie iao iu ian in iang ing iong ua uo uai ui uan un uang ue üe'.split(' ').forEach(function (f) { [1, 2, 3, 4, 5].forEach(function (t) { var k = TOK[teken(f, t)]; if (k !== undefined) FT[k] = [f, t]; }); }); return FT; }
/* W = [{i, f, T:[goede tonen], opt}] */
async function oordeel(enc, W, R) {
  eind(); var nul = enc.nul === undefined ? 0.3 : enc.nul, y, plaats, kies = W.map(function (w) { var kan = function (t) { return TOK[teken(w.f, t)] !== undefined; }, T = w.T.filter(kan), zonder = !T.length; if (zonder) T = [1, 2, 3, 4, 5].filter(kan); return { i: TOK[w.i] === undefined ? '' : w.i, f: w.f, f2: w.f2, f3: w.f3, t: T[0], T: T, opt: w.opt, zt: zonder, uit: !T.length, vast: !T.length }; });
  var bouw = function () { y = []; plaats = []; kies.forEach(function (k) { if (k.uit) { plaats.push(null); return; } var p = {}; if (k.i) { p.i = y.length; y.push(TOK[k.i]); } p.f = y.length; y.push(TOK[teken(k.f, k.t)]); plaats.push(p); }); };
  bouw(); if (!y.length) return null; var b = lijn(enc, y), z, q;
  /* 儿 mag los klinken of wegvallen */
  for (z = 0; z < kies.length; z++) if (kies[z].opt && !kies[z].vast && y.length > 2) { kies[z].uit = true; bouw(); var c = lijn(enc, y); if (c.sc > b.sc) b = c; else { kies[z].uit = false; bouw(); } }
  /* waar meer tonen goed zijn: neem de best passende */
  for (z = 0; z < kies.length; z++) if (!kies[z].uit && kies[z].T.length > 1) { var k = kies[z], X, C = k.T.filter(function (t) { return TOK[teken(k.f, t)] !== undefined; }), X = varianten(enc, b, plaats[z].f, C.map(function (t) { return TOK[teken(k.f, t)]; })), m = 0; X.forEach(function (r, i) { if (r > X[m]) m = i; }); if (C[m] !== k.t) { k.t = C[m]; bouw(); b = lijn(enc, y); } if (R) await pauze(R); }
  /* twee uitspraken goed, zoals 谁 shéi en shuí: neem de best passende */
  for (z = 0; z < kies.length; z++) if (kies[z].f2 && !kies[z].uit) { var kf = kies[z], AF = [kf.f, kf.f2].concat(kf.f3 || []).filter(function (f) { return TOK[teken(f, kf.t)] !== undefined; }); W[z].fk = null; if (AF.length < 2) continue; kf.alle = AF; var X2 = varianten(enc, b, plaats[z].f, AF.map(function (f) { return TOK[teken(f, kf.t)]; })), b2 = 0; X2.forEach(function (v, i) { if (v > X2[b2]) b2 = i; }); if (b2) { kf.f1 = kf.f; kf.f = W[z].fk = AF[b2]; bouw(); b = lijn(enc, y); } }
  var uit = [], X;
  for (z = 0; z < kies.length; z++) {
    if (R) await pauze(R); k = kies[z]; if (k.uit) { uit.push(null); continue; } var p = plaats[z], o = {}, zelf, Q, G, Gi, Xi;
    if (k.i) { zelf = TOK[k.i]; Q = beste(b, p.i, INI.map(function (i) { return TOK[i]; }).filter(function (x) { return x !== zelf; }), 6, zelf, HOU); G = [zelf].concat(Q); Gi = G; Xi = varianten(enc, b, p.i, G); o.i = deel(Xi, G.map(function (x) { return NAAM[x]; }), 1); }
    zelf = TOK[teken(k.f, k.t)]; Q = Object.keys(FT).map(Number).filter(function (x) { return FT[x][1] === k.t && x !== zelf && !(k.f2 && (k.alle || []).indexOf(FT[x][0]) >= 0); }); Q = beste(b, p.f, Q, 6, zelf, HOU); var TT = beste(b, p.f, [1, 2, 3, 4].filter(function (t) { return t !== k.t && TOK[teken(k.f, t)] !== undefined; }).map(function (t) { return TOK[teken(k.f, t)]; }), 4, zelf, HOU);
    G = [zelf].concat(Q, TT); X = varianten(enc, b, p.f, G); o.f = deel([X[0]].concat(X.slice(1, 1 + Q.length)), [k.f].concat(Q.map(function (x) { return FT[x][0]; })), 1);
    var TL = [k.t].concat(TT.map(function (x) { return FT[x][1]; })), TR = [X[0]].concat(X.slice(1 + Q.length)); o.t = deel(TR, TL, 0); o.t.p = TL.reduce(function (s, t, i) { return s + (k.T.indexOf(t) >= 0 ? o.t.d[i] : 0); }, 0);
    /* klinkt de eindklank anders, weeg de beginklank dan ook met die gehoorde eindklank (en andersom): zo krijgt niet de verkeerde klank de schuld */
    if (k.i && o.f.b !== k.f) {
      var y2 = y.slice(), n0 = NAAM[Gi[0]], bf = o.f.b, S, Si = {}, Sf = {}, tel = function (H, n, v) { H[n] = H[n] === undefined ? v : plus(H[n], v); }, som = function (H, z) { var N = Object.keys(H).filter(function (n) { return n !== z; }); N.unshift(z); return deel(N.map(function (n) { return H[n]; }), N, 1); }; y2[p.f] = TOK[teken(bf, k.t)];
      var b2 = lijn(enc, y2), G2 = [Gi[0]].concat(beste(b2, p.i, INI.map(function (i) { return TOK[i]; }).filter(function (x) { return x !== Gi[0]; }), 6, Gi[0], HOU)), X2i = varianten(enc, b2, p.i, G2);
      Gi.forEach(function (g, j) { tel(Si, NAAM[g], Xi[j]); tel(Sf, k.f, Xi[j]); }); G2.forEach(function (g, j) { tel(Si, NAAM[g], X2i[j]); tel(Sf, bf, X2i[j]); }); Q.forEach(function (x, j) { if (FT[x][0] !== bf) tel(Sf, FT[x][0], X[1 + j]); });
      /* het cijfer blijft op het eerste, strenge oordeel staan (po) */
      var pi = o.i.p, pf = o.f.p; o.i = som(Si, n0); o.f = som(Sf, k.f); o.i.po = pi; o.f.po = pf;
    }
    var KK = {}; if (k.i) { KK[TOK[k.i]] = 1; o.ri = echt(b, p.i, KK); } KK = {}; [1, 2, 3, 4, 5].forEach(function (t) { var q = TOK[teken(k.f, t)]; if (q !== undefined) KK[q] = 1; }); o.rf = echt(b, p.f, KK); if (k.i && o.i.b !== k.i) { var y3 = y.slice(); y3[p.i] = TOK[o.i.b]; o.rfo = o.rf; o.rf = Math.max(o.rf, echt(lijn(enc, y3), p.f, KK)); }
    /* en hoe vaak is het de klank waar het op leek? */
    if (k.i) { KK = {}; KK[TOK[o.i.b !== k.i ? o.i.b : o.i.a]] = 1; o.qi = echt(b, p.i, KK); } KK = {}; var an = o.f.b !== k.f ? o.f.b : o.f.a; if (an) [1, 2, 3, 4, 5].forEach(function (t) { var q = TOK[teken(an, t)]; if (q !== undefined) KK[q] = 1; }); o.qf = echt(b, p.f, KK);
    o.a = plek(b, k.i ? p.i : p.f) * 0.04 - nul; o.b = plek(b, p.f) * 0.04 - nul; if (k.zt) o.zt = true; if (k.f1) ['a', 'b'].forEach(function (n) { if (o.f[n] === k.f) o.f[n] = k.f1; }); uit.push(o);
  }
  return { sc: b.sc, n: y.length, L: uit };
}
function deel(R, N) { var m = 0, z = 0; R.forEach(function (r, i) { if (r > R[m]) m = i; }); var d = R.map(function (r) { var e = Math.exp(r - R[m]); z += e; return e; }).map(function (e) { return e / z; }); var a = -1; d.forEach(function (q, i) { if (i && (a < 0 || q > d[a])) a = i; }); return { p: d[0], b: N[m], a: a < 0 ? null : N[a], d: d }; }
/* wat er zonder voorkennis te horen is */
function hoor(enc) {
  var y = [0, 0], o = [], sc = 0, nul = enc.nul === undefined ? 0.3 : enc.nul, L = new Float32Array(V); for (var t = 0; t < enc.T; t++) { rijen(enc, [[L, 0, t, sleutel(y[y.length - 2], y[y.length - 1])]]); var k = 0, i; for (i = 1; i < V; i++) if (L[i] > L[k]) k = i; sc += L[k]; if (k > 2) { y.push(k); o.push([NAAM[k], +(t * 0.04 - nul).toFixed(2)]); } }
  return { o: o, sc: sc };
}
/* toonhoogte om de 10 ms: autocorrelatie met een doorlopend pad */
function toonhoogte(x) {
  var H = 160, N = 640, T = Math.max(0, Math.floor((x.length - N) / H)), lo = 32, hi = 230, C = [], t, l, i, pk = 0;
  var y = new Float32Array(x.length), a = 0; for (i = 0; i < x.length; i++) { a += (x[i] - a) * 0.35; y[i] = a; }
  for (t = 0; t < T; t++) { var e = 0; for (i = 0; i < N; i++) e += y[t * H + i] * y[t * H + i]; if (e > pk) pk = e; }
  for (t = 0; t < T; t++) {
    var o = t * H, e0 = 0, K = []; for (i = 0; i < N - hi; i++) e0 += y[o + i] * y[o + i]; var tot = e0 * N / (N - hi);
    if (tot < pk * 0.004 || e0 < 1e-7) { C.push(K); continue; }
    var r = new Float32Array(hi + 2), Q = new Float64Array(hi + 4), e1 = 0; for (i = 0; i < N - hi; i++) e1 += y[o + lo - 1 + i] * y[o + lo - 1 + i];
    M.f.set(y.subarray(o, o + N + 4), M.MX >> 2); M.x.lijkt(M.MX, N - hi, lo - 1, hi, M.MO); for (l = lo - 1; l <= hi; l++) Q[l] = M.f[(M.MO >> 2) + l];
    for (l = lo - 1; l <= hi; l++) { r[l] = Q[l] / Math.sqrt(e0 * e1 + 1e-12); e1 += y[o + l + N - hi] * y[o + l + N - hi] - y[o + l] * y[o + l]; }
    for (l = lo; l < hi; l++) if (r[l] > 0.45 && r[l] >= r[l - 1] && r[l] > r[l + 1]) { var d = r[l - 1] - 2 * r[l] + r[l + 1], q = d ? l + 0.5 * (r[l - 1] - r[l + 1]) / d : l; K.push([16000 / q, r[l] - 0.0006 * l, NUL, -1]); }
    K.sort(function (u, v) { return v[1] - u[1]; }); C.push(K.slice(0, 6));
  }
  var uit = new Float32Array(T), vorig = null;
  for (t = 0; t < T; t++) { C[t].forEach(function (k) { k[2] = k[1]; if (vorig) C[vorig[0]].forEach(function (v, j) { var g = v[2] + k[1] - 3 * Math.abs(Math.log2(k[0] / v[0])) / Math.max(1, (t - vorig[0]) / 3); if (g > k[2]) { k[2] = g; k[3] = j; k[4] = vorig[0]; } }); }); if (C[t].length) vorig = [t]; else if (vorig && t - vorig[0] > 25) vorig = null; }
  for (t = T - 1; t >= 0; t--) { if (!C[t].length || uit[t]) continue; var j = 0; C[t].forEach(function (k, i) { if (k[2] > C[t][j][2]) j = i; }); var tt = t; while (tt >= 0) { var kk = C[tt][j]; if (uit[tt]) break; uit[tt] = kk[0]; if (kk[3] < 0) break; j = kk[3]; tt = kk[4]; } }
  return uit;
}
/* ---------- live meeluisteren ---------- */
/* van de microfoon naar 16 kHz, met filter tegen vouwen; werkt stukje voor stukje */
function Omzet(sr) { this.v = sr / 16000; this.c = Math.min(1, 16000 / sr) * 0.94; this.h = Math.ceil(14 / this.c); this.b = new Float32Array(this.h); this.p = this.h; this.K = new Map(); }
Omzet.prototype.neem = function (x) {
  if (this.v === 1) return x; var b = new Float32Array(this.b.length + x.length); b.set(this.b); b.set(x, this.b.length); var o = [], h = this.h, c = this.c, p = this.p;
  while (p + h < b.length) { /* het filter hangt alleen af van de plek tussen twee monsters: die komt steeds terug, dus één keer uitrekenen */
    var i0 = Math.max(0, Math.ceil(p - h)), n = Math.floor(p + h) - i0 + 1, z = Math.round((p - i0) * 1e6) * 1024 + n, G = this.K.get(z), s = 0, i; if (!G) { G = new Float64Array(n + 1); for (i = 0; i < n; i++) { var d = i0 + i - p, q = d * c, k = (q === 0 ? 1 : Math.sin(Math.PI * q) / (Math.PI * q)) * (0.5 + 0.5 * Math.cos(Math.PI * d / (h + 1))); G[i] = k; G[n] += k; } if (this.K.size < 2000) this.K.set(z, G); }
    for (i = 0; i < n; i++) s += b[i0 + i] * G[i]; o.push(s / G[n]); p += this.v; }
  var weg = Math.max(0, Math.floor(p) - h - 1); this.b = b.slice(weg); this.p = p - weg; return new Float32Array(o);
};
var LV = null;
function lvBegin(m) { eind(); if (LV && LV.vo) LV.vo.R.stop = true; LV = { id: m.id, W: m.W, los: m.los, deel: !!m.deel, punt: m.punt || null, kort: m.W.length === 1 ? 0.6 : m.W.length === 2 ? 0.85 : 0, S: new Stem(), EN: new Stem(true), om: new Omzet(m.sr), x: new Float32Array(16000 * 8), n: 4800, r: new Float32Array(16000 * 8), E: new Float32Array(200 * D), F: new Float32Array(80 * 45), t: 0, vast: 0, st: begin(), T: 0, y: [0, 0], o: [], pk: 0.012, g: 1, vo: null, kk: 0 }; }
var ruimer = function (a, n) { if (n <= a.length) return a; var b = new Float32Array(Math.max(n, a.length * 2)); b.set(a); return b; };
/* alle volle stukken tot n doorrekenen; wat eruit komt blijft bewaard voor het oordeel */
function lvReken(L, n) {
  var nieuw = false, l = new Float32Array(V), i, k; for (;;) {
    /* pas als er genoeg is voor een heel stuk: dan gaat het in een keer */
    if (160 * (L.t + 44) + 280 > n) return nieuw; band(L.x, n, L.t + L.vast, L.F, L.vast * 80, 45 - L.vast);
    var e = stap(L.F, L.st), c = { E: e }; L.F.copyWithin(0, 32 * 80); L.vast = 13; L.t += 32; L.E = ruimer(L.E, (L.T + 8) * D); L.E.set(e, L.T * D);
    for (i = 0; i < 8; i++, L.T++) { rijen(c, [[l, 0, i, sleutel(L.y[L.y.length - 2], L.y[L.y.length - 1])]]); var b = 0; for (k = 1; k < V; k++) if (l[k] > l[b]) b = k; if (b > 2) { L.y.push(b); L.o.push([b, L.T]); } } nieuw = true;
  }
}
function lvStuk(m) {
  var L = LV, x = L.om.neem(m.x), i, q; if (!x.length) return; L.x = ruimer(L.x, L.n + x.length + 8800); L.r = ruimer(L.r, L.n + x.length);
  for (i = 0; i < x.length; i++) { var a = Math.abs(x[i]); if (a > L.pk) L.pk += (a - L.pk) * 0.05; } L.g = Math.min(30, Math.max(1, 0.35 / L.pk));
  for (i = 0; i < x.length; i++) { L.r[L.n + i] = x[i]; L.x[L.n + i] = x[i] * L.g; } L.n += x.length; L.EN.neem(x);
  L.S.neem(x); var W = L.W.length, ver = L.deel || L.o.length && volg(L).n >= W * 0.6; if (!L.klaar && L.S.f.length > 50 && (L.kort || ver && L.S.f.length >= L.kk + 3)) { L.kk = L.S.f.length; q = L.S.kijk(W > 1 ? 12 : 8); }
  if (L.kort && !L.klaar) { if (q && q.praat >= 0.1 && q.stil >= (L.o.length ? (L.W.length === 2 && !L.deel && volg(L).n < 2 ? 2 : L.kort) : 1.2)) { L.klaar = true; post({ t: 'stil', id: L.id }); } }
  /* een los stukje dat het model niet opmerkte: dan telt dat er duidelijk iets klonk */
  if (L.deel && !L.klaar && q && !(L.o.length && volg(L).n) && q.praat >= 0.12 && q.dB >= 14 && q.stil >= 0.6) { L.klaar = true; post({ t: 'stil', id: L.id }); }
  if (L.snel) return; var nieuw = lvReken(L, L.n), s, rust;
  /* even stil? Dan het laatste stukje alvast doorrekenen. Is alles al goed herkend, dan hoeft de volle stilte niet afgewacht te worden */
  if (L.vo && !lvVers(L, q)) { L.vo.R.stop = true; L.vo = null; }
  if (q && !L.los && !L.klaar && !L.vo && q.praat >= 0.1 && q.stil >= 0.12 && (W < 3 ? true : ver)) lvVooruit(L, true, q);
  if (q && L.vo && L.vo.af && q.stil >= L.vo.na && !L.klaar) { L.klaar = true; s = L.vo.af; post({ t: 'live', id: L.id, M: s.M, reach: s.reach, n: s.n, rust: q.stil, na: q.stil, iets: true, los: false }); post({ t: 'stil', id: L.id }); return; }
  if (nieuw) { s = volg(L); rust = L.T * 0.04 - (L.o.length ? L.o[L.o.length - 1][1] * 0.04 : 0); post({ t: 'live', id: L.id, M: s.M, reach: s.reach, n: s.n, rust: +rust.toFixed(2), na: +((L.T - s.t) * 0.04).toFixed(2), iets: L.o.length > 0, los: !!L.los }); }
  /* klinkt het af? Dan nu al beginnen met het oordeel, nog voor de opname stopt */
  if (!L.vo && (L.los ? q && q.praat >= 0.1 && q.stil >= 0.35 : nieuw && s.n >= L.W.length * 0.5 && rust >= (s.reach >= L.W.length ? 0.3 : 0.6))) lvVooruit(L, false, q);
}
function lvVooruit(L, vroeg, q) { var R = { stop: false, snel: false }, A = lvAlles(L), e; L.vo = { n: L.o.length, tot: L.n, R: R, p: null }; if (A.x.length < 1600) { L.vo = null; return; } e = L.los ? null : lvEnc(L, A);
  if (!e && vroeg) { L.vo = null; return; }
  if (e) { var s = volg({ W: L.W, o: L.o.concat(e.bij), deel: L.deel }); L.vo.max = L.o.length + e.bij.length; if (!s.n && vroeg) { L.vo = null; L.kk += 10; return; } /* hoe kort mag de stilte zijn? alles goed: 0,3 s (één lettergreep 0,4 s: een derde toon zakt halverwege even weg); een zin die bijna helemaal klopt en af is: 0,35 s; en als het om je heen stil is: een kort woord waarvan alle lettergrepen gezegd zijn 0,55 s, een zin die zo goed als af is 1,3 s */
    var n = L.W.length, g = s.M.filter(function (v) { return v >= 2; }).length; L.vo.na = s.reach >= n && g === n ? (n > 1 ? 0.2 : 0.28) : n > 3 && s.reach >= n && s.M[n - 1] >= 2 && g >= n * 0.75 && s.n >= n * 0.75 ? 0.27 : !q || q.dB < 14 ? 0 : n > 1 && n < 4 && s.n >= n ? 0.42 : n > 3 && s.n >= n && s.reach >= n - 2 ? 0.5 : n > 3 && s.n >= n * 0.85 ? 1.3 : 0; /* een stuk opnieuw: precies het gevraagde stuk gezegd */ if (L.deel && !L.vo.na && L.punt && s.n <= L.punt[1] - L.punt[0] + 1 && s.M.every(function (v, k) { return k < L.punt[0] || k > L.punt[1] || v >= 2; })) L.vo.na = 0.35; /* een ander stuk, en alles wat je zei hoort bij de zin */ if (L.deel && (!L.vo.na || L.vo.na > 0.6) && g > 0 && g >= s.n) L.vo.na = 0.6; if (L.vo.na) L.vo.af = s; }
  L.vo.p = beoordeel(A.x, A.klip ? null : e, L.W, L.los, A.ru, L.W.length < 3, R, L.deel && s && s.n < L.W.length * 0.7).then(function (o) { return [A, o]; }, function () { return null; }); }
/* is er na het vooruit rekenen niets meer gezegd? */
function lvVers(L, q) { var v = L.vo; if (v.max === undefined) return v.n === L.o.length; if (q === undefined) return L.o.length <= v.max; /* te veel lawaai om stilte te horen: dan telt alleen wat er herkend is */ if (!q) return v.n === L.o.length; return L.o.length <= v.max && 4800 + (L.S.f.length - q.stil * 100) * 160 <= v.tot; }
function lvGeldig(L) { var v = L.vo; if (!v) return false; if (v.max !== undefined) return lvVers(L, L.S.kijk(L.W.length > 1 ? 12 : 8)); if (v.n !== L.o.length) return false; if (!L.los) return true; var q = L.S.kijk(8); return !!q && 4800 + (L.S.f.length - q.stil * 100) * 160 <= v.tot; }
/* de berekening van tijdens het praten hergebruiken: alleen het staartje erbij. Lukt dat niet (het geluid stond toen heel anders), dan opnieuw */
function lvEnc(L, A) {
  var v = L.g / A.g; if (v > 2 || v < 0.05) return null; var K = { x: L.x, n: L.n, E: L.E.slice(0, L.T * D), F: L.F.slice(), t: L.t, vast: L.vast, st: L.st.slice(), T: L.T, y: L.y.slice(), o: [] }; lvReken(K, L.n + 8000);
  var a = Math.max(0, Math.round((A.a - 4800) / 640)), b = Math.min(K.T, Math.ceil((A.z + 8000) / 640)); return { E: K.E.slice(a * D, b * D), T: b - a, nul: (A.a - a * 640) / 16000, bij: K.o };
}
/* gehoorde lettergrepen naast de zin leggen: waar ben je, en hoe ging het tot nu toe */
/* zo schrijft het model de lichte woordjes (了 的 候); zie UDOFH in de app */
var DOF = ['e', 'ei', 'ai', 'en', 'er', 'ui', 'iao', 'ao', 'ou', 'uo', 'ie', 'iang'];
function volg(L) {
  var H = [], i = '', W = L.W, n = W.length, m, a, b; L.o.forEach(function (q) { var f = FT[q[0]]; if (f) { H.push([i, f[0], f[1], q[1]]); i = ''; } else i = NAAM[q[0]]; }); m = H.length;
  var kl = function (w, h) { var ii = w.i === h[0], ff = w.f === h[1] || w.f2 === h[1] || w.f3 && DOF.indexOf(h[1]) >= 0; if (ii && ff) return w.T.indexOf(h[2]) >= 0 || h[2] === 5 ? 3 : 2; if (ff || ii) return 1; return 0; }, PT = [-0.7, 0.5, 1.6, 2], S = [], best = [0, 0, 0];
  for (a = 0; a <= n; a++) { S.push([]); for (b = 0; b <= m; b++) S[a].push(a === 0 ? [0, 0] : b === 0 ? [L.deel ? 0 : S[a - 1][0][0] - (W[a - 1].opt ? 0 : 0.5), 1] : null); }
  for (a = 1; a <= n; a++) for (b = 1; b <= m; b++) { var q = kl(W[a - 1], H[b - 1]), d = S[a - 1][b - 1][0] + PT[q], u = S[a - 1][b][0] - (W[a - 1].opt ? 0 : 0.5), v = S[a][b - 1][0] - 0.3, z = d >= u && d >= v ? [d, 4 + q] : u >= v ? [u, 1] : [v, 2]; S[a][b] = z; if (z[0] >= best[0] && z[1] >= 4) best = [z[0], a, b]; }
  var M = W.map(function () { return 0; }), reach = best[1], tl = best[2] ? H[best[2] - 1][3] : 0; a = best[1]; b = best[2]; while (a > 0 && b > 0) { z = S[a][b]; if (z[1] >= 4) { M[a - 1] = z[1] - 4; a--; b--; } else if (z[1] === 1) a--; else b--; }
  while (reach < n && W[reach].opt) { M[reach] = 3; reach++; } return { M: M, reach: reach, n: m, t: tl };
}
/* waar klinkt er iets? sterkte per 10 ms ten opzichte van de stilte eromheen */
function Stem(kaal) { this.kaal = kaal; this.f = []; this.m = []; this.a = 0; this.b = 0; this.e = 0; this.n = 0; }
Stem.prototype.neem = function (x) { for (var i = 0; i < x.length; i++) { this.b = 0.96 * (this.b + x[i] - this.a); this.a = x[i]; this.e += this.b * this.b; if (++this.n === 160) { this.f.push(this.kaal ? this.e / 160 : Math.max(-75, 10 * Math.log10(this.e / 160 + 1e-9))); this.e = this.n = 0; } } };
/* de grens tussen achtergrond en stem ligt waar de twee groepen het duidelijkst uit elkaar vallen; jouw stem is het sterkste stuk, wat daarna veel zachter klinkt telt niet meer */
function grens(f) { var H = new Float64Array(100), n = f.length, som = 0, w = 0, s = 0, b = -1, t = 0, i; f.forEach(function (v) { H[Math.min(99, Math.max(0, Math.round(v + 80)))]++; }); for (i = 0; i < 100; i++) som += i * H[i]; for (i = 0; i < 99; i++) { w += H[i]; s += i * H[i]; if (!w || w === n) continue; var d = s / w - (som - s) / (n - w), v = w * (n - w) * d * d; if (v > b) { b = v; t = i; } } return t - 79.5; }
Stem.prototype.kijk = function (zakt) {
  var u = this.f, n = u.length; if (n < 30) return null; /* alleen de laatste drie waarden kunnen nog veranderen */
  var f = this.m, w = [], i, j, v; f.length = Math.max(0, f.length - 3); for (i = f.length; i < n; i++) { w.length = 0; for (j = Math.max(0, i - 3); j < Math.min(n, i + 4); j++) { v = u[j]; var z = w.length; while (z && w[z - 1] > v) { w[z] = w[z - 1]; z--; } w[z] = v; } f.push(w[w.length >> 1]); }
  var s = Float64Array.from(f).sort(), laag = s[Math.floor(n * 0.12)], hoog = s[Math.max(0, n - 6)]; if (hoog - laag < 6.5) return null;
  var gr = Math.max(laag + Math.max(4.5, 0.35 * (hoog - laag)), Math.min(grens(f), hoog - 6)), stuk = function (g) { var R = [], a = -1; for (var i = 0; i <= n; i++) { var op = i < n && f[i] > g; if (op && a < 0) a = i; else if (!op && a >= 0) { if (R.length && a - R[R.length - 1][1] < 12) R[R.length - 1][1] = i; else R.push([a, i]); a = -1; } } return R.filter(function (q) { return q[1] - q[0] >= 6; }); };
  var R = stuk(gr); if (!R.length) return null; var som = function (q) { var t = 0; for (var i = q[0]; i < q[1]; i++) t += f[i] - gr; return t; }, H = R.reduce(function (p, q) { return som(q) > som(p) ? q : p; }), L = f.slice(H[0], H[1]).sort(function (a, b) { return b - a; })[Math.floor((H[1] - H[0]) * 0.25)];
  var P = stuk(Math.max(gr, L - (zakt || 8))), k = R.indexOf(H), C = H.slice(), q; if (!P.length) return null; for (q = k - 1; q >= 0 && C[0] - R[q][1] <= 45; q--) C[0] = R[q][0]; for (q = k + 1; q < R.length && R[q][0] - C[1] <= 45; q++) C[1] = R[q][1];
  return { H: H, C: C, L: L, /* hoeveel harder dan de achtergrond */ dB: L - laag, f: f, stil: (n - P[P.length - 1][1]) / 100, praat: P.reduce(function (t, q) { return t + q[1] - q[0]; }, 0) / 100 };
};
/* hoeveel harder dan de omgeving is de stem (dB)? van a tot b (in stukjes van 10 ms) praat je zelf */
function rumoer(f, a, b) { var i = [], o = []; f.forEach(function (v, k) { if (k >= a && k < b) i.push(v); else if (k < a - 25 || k > b + 25) o.push(v); }); if (i.length < 5) return null; var s = function (x, d) { x.sort(function (p, q) { return p - q; }); return x[Math.floor((x.length - 1) * d)]; }; return Math.round(s(i, 0.75) - (o.length < 15 ? s(f.slice(), 0.08) + 4 : s(o, 0.7))); }
/* extra oor voor losse klanken: geoefend op losse lettergrepen van zo'n honderd stemmen; zegt welke begin- en eindklank het was */
var LO = null, LO2 = null;
function losLaad(b) {
  var n = new DataView(b.buffer, b.byteOffset).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))), o = 4 + n, G = {};
  Object.keys(h.d).forEach(function (k) { var a = h.d[k][0], s = h.d[k][1], N = s.reduce(function (x, y) { return x * y; }, 1); if (s.length === 1) { G[k] = new Float32Array(b.slice(o + a, o + a + N * 4).buffer); return; } var q = new Int8Array(b.buffer, b.byteOffset + o + a, N), z = a + N + (4 - N % 4) % 4, R = new Float32Array(b.slice(o + z, o + z + s[0] * 4).buffer), f = new Float32Array(N), m = N / s[0]; for (var i = 0; i < N; i++) f[i] = q[i] * R[Math.floor(i / m)]; G[k] = f; });
  return { IN: h.in, FIN: h.fin, g: G, H: h.d['a.weight'][1][0], TM: 48 };
}
function losOor(E, T) {
  /* twee oren, een in stilte en een in rumoer geoefend: wat ze samen vinden telt */
  var a = een(LO, E, T), b = een(LO2, E, T); return a.map(function (p, q) { var s = 0, o = p.map(function (v, i) { v = Math.sqrt(v * b[q][i]); s += v; return v; }); return o.map(function (v) { return v / s; }); });
}
function een(LO, E, T) {
  var g = LO.g, H = LO.H, TM = LO.TM, t, i, k, v; T = Math.min(T, TM); var h = new Float32Array(TM * H), c = new Float32Array(TM * H), aw = g['a.weight'], ab = g['a.bias'], cw = g['c.weight'], cb = g['c.bias'];
  var som = function (a, i, b, j, n) { var p = 0, q = 0, r = 0, s = 0, e = i + (n & -4), z = i + n; for (; i < e; i += 4, j += 4) { p += a[i] * b[j]; q += a[i + 1] * b[j + 1]; r += a[i + 2] * b[j + 2]; s += a[i + 3] * b[j + 3]; } for (; i < z; i++, j++) p += a[i] * b[j]; return p + q + r + s; };
  /* de drie lagen van het filter elk achter elkaar in het geheugen: dat leest veel sneller */
  var C3 = LO.C3 || (LO.C3 = [0, 1, 2].map(function (d) { var o = new Float32Array(H * H); for (var i = 0; i < o.length; i++) o[i] = cw[i * 3 + d]; return o; }));
  for (t = 0; t < Math.min(TM, T + 1); t++) for (i = 0; i < H; i++) { v = ab[i]; if (t < T) v += som(aw, i * D, E, t * D, D); h[t * H + i] = v > 0 ? v : 0; }
  for (t = 0; t < T; t++) for (i = 0; i < H; i++) { v = cb[i]; for (var d = -1; d < 2; d++) { var u = t + d; if (u >= 0 && u < TM) v += som(C3[d + 1], i * H, h, u * H, H); } c[t * H + i] = h[t * H + i] + (v > 0 ? v : 0); }
  var zacht = function (a) { var m = Math.max.apply(null, a), z = 0; a = a.map(function (x) { x = Math.exp(x - m); z += x; return x; }); return a.map(function (x) { return x / z; }); };
  return ['i', 'f'].map(function (kop, q) {
    var a = []; for (t = 0; t < T; t++) { v = g['q.bias'][q]; for (k = 0; k < H; k++) v += g['q.weight'][q * H + k] * c[t * H + k]; a.push(v); } a = zacht(a);
    var s = new Float32Array(H); for (t = 0; t < T; t++) for (k = 0; k < H; k++) s[k] += a[t] * c[t * H + k];
    var L = q ? LO.FIN : LO.IN, w = g[kop + '.weight'], b = g[kop + '.bias'], o = []; for (i = 0; i < L.length; i++) { v = b[i]; for (k = 0; k < H; k++) v += w[i * H + k] * s[k]; o.push(v); } return zacht(o);
  });
}
/* bij r hoor je geruis en stem tegelijk, bij zh, ch en sh eerst geruis zonder stem. Waar als het duidelijk het eerste is */
function zeef(x, f, hoog) { var w = 2 * Math.PI * f / 16000, c = Math.cos(w), a = Math.sin(w) / Math.SQRT2, d = 1 + a, b1 = (hoog ? -1 : 1) * (1 + (hoog ? c : -c)) / d, b0 = Math.abs(b1) / 2, a1 = -2 * c / d, a2 = (1 - a) / d, k, i; for (k = 0; k < 2; k++) { var y = new Float32Array(x.length), p = 0, q = 0, u = 0, v = 0; for (i = 0; i < x.length; i++) { var o = b0 * x[i] + b1 * p + b0 * q - a1 * u - a2 * v; q = p; p = x[i]; v = u; u = o; y[i] = o; } y.reverse(); x = y; } return x; }
function metStem(x) {
  var A = zeef(zeef(x, 90, true), 700), B = zeef(x, 2200, true), n = Math.floor((x.length - 480) / 80), kr = function (y) { var o = [], i, j; for (i = 0; i < n; i++) { var e = 0; for (j = 0; j < 480; j++) e += y[i * 80 + j] * y[i * 80 + j]; o.push(e / 480); } return o; }; if (n < 20) return false;
  var a = kr(A), h = kr(B), t = kr(x), vl = t.slice().sort(function (p, q) { return p - q; })[Math.floor(n * 0.08)], top = function (v) { return Math.max.apply(null, v); }, am = top(a) * 0.025, hm = Math.max(top(h) * 0.0063, 4 * Math.max(vl, top(t) * 1e-5)), k = 0, r = 0, s, g = 0, j, ha = 0, aa = 0; if (vl > top(t) * 0.000316) return false;
  for (; k < n && r < 10; k++) r = a[k] > am ? r + 1 : 0; if (r < 10) return false; k -= 10; s = k; for (j = k - 1; j >= 0 && g < 4; j--) if (h[j] > hm) { s = j; g = 0; } else g++; for (j = k; j < Math.min(n, k + 12); j++) { ha += h[j]; aa += a[j]; } return (k - s) * 5 < 45 && ha > aa * 0.04;
}
/* klinkt de stem meteen mee, dan was het eerder een r dan een zh, ch of sh. Andere klanken blijven even streng */
function rStem(p, y, i) {
  if (i !== 'r') return; var R = LO.IN.indexOf('r'), Z = ['zh', 'ch', 'sh'].map(function (c) { return LO.IN.indexOf(c); }), z = Z.reduce(function (s, k) { return s + p[k]; }, 0); if (z < 0.05 || !metStem(y)) return;
  var n = (p[R] + z) * p[R] * 8 / (p[R] * 8 + z), q = (p[R] + z - n) / z; p[R] = n; Z.forEach(function (k) { p[k] *= q; });
}
/* de klank achter de schrijfwijze: yan is ian, wei is ui, ju is jü */
var KY = { i: 'i', a: 'ia', e: 'ie', ao: 'iao', ou: 'iu', an: 'ian', in: 'in', ing: 'ing', ang: 'iang', ong: 'iong', o: 'io', u: 'ü', ue: 'üe', un: 'ün', uan: 'üan' }, KW = { u: 'u', a: 'ua', o: 'uo', ai: 'uai', ei: 'ui', an: 'uan', en: 'un', ang: 'uang', eng: 'ueng' };
function klank(i, f) { if (i === 'y') return KY[f] || f; if (i === 'w') return KW[f] || f; if ('jqx'.indexOf(i) >= 0 && i && f[0] === 'u' && ['u', 'ue', 'un', 'uan'].indexOf(f) >= 0) return 'ü' + f.slice(1); if (f === 'i') { if (['zh', 'ch', 'sh', 'r'].indexOf(i) >= 0) return '-r'; if (['z', 'c', 's'].indexOf(i) >= 0) return '-i'; } return f; }
function uitsnede(x) { var S = new Stem(); S.neem(x); var k = S.kijk(), y = x; if (k) { var b = k.H; y = x.slice(Math.max(0, b[0] * 160 - 3200), Math.min(x.length, b[1] * 160 + 2400)); } if (y.length > 30000) y = y.slice(0, 30000); var m = 0; for (var i = 0; i < y.length; i++) m = Math.max(m, Math.abs(y[i])); if (m > 0) y = y.map(function (v) { return v * 0.45 / m; }); return { y: y, k: !!k }; }
/* twee oordelen: het extra oor (n) en het gewone model, dat een klank beter hoort als hij ook dubbel staat (t) */
async function losse(x, W, R) {
  var u = uitsnede(x), w = W[0], y = u.y; if (!u.k) return { h: [], o: null, y: y }; var e = await encodeer(y, R, true), P = losOor(e.E, e.T), o = {}, h = [], z = new Float32Array(2 * y.length + 1600); z.set(y); z.set(y, y.length + 1600); rStem(P[0], y, w.i);
  if (R) await pauze(R); var A = await oordeel(e, W, R), B = await oordeel(await encodeer(z, R, e, y.length + 1600), W.concat(W), R); A = A && A.L[0]; B = B ? B.L.filter(Boolean) : [];
  [['i', w.i, LO.IN], ['f', klank(w.i, w.f), LO.FIN]].forEach(function (q, n) {
    var p = P[n], at = q[2].indexOf(q[1]), b = 0, a = -1, c = q[0], i; for (i = 1; i < p.length; i++) if (p[i] > p[b]) b = i; for (i = 0; i < p.length; i++) if (i !== at && (a < 0 || p[i] > p[a])) a = i; h.push(q[2][b]); if (!n && !w.i) return;
    var t = Math.max(A && A[c] ? A[c].p : 0, B.length ? B.reduce(function (s, v) { return s + (v[c] ? v[c].p : 0); }, 0) / B.length : 0); o[c] = { n: at < 0 ? t : p[at], t: t, b: q[2][b], a: q[2][a], w: q[1] };
  });
  return { h: h, o: { L: [o] }, y: y };
}
/* hoeveel steekt je stem boven de omgeving uit, over de hele opname */
function lvRu(L) {
  /* de sterkte per 10 ms is tijdens het praten al opgeteld; hier alleen nog de versterking erbij */
  var St = new Stem(), ru = null, g2 = L.g * L.g; St.f = L.EN.f.map(function (e) { return Math.max(-75, 10 * Math.log10(e * g2 + 1e-9)); }); if (L.W.length < 3) { var k = St.kijk(12); ru = k ? rumoer(k.f, k.C[0], k.C[1]) : St.f.length > 60 ? 4 : null; } else if (L.o.length) ru = rumoer(St.f, Math.floor(L.o[0][1] * 4) - 50, Math.floor(L.o[L.o.length - 1][1] * 4) - 20); return ru;
}
/* klaar: de hele opname nog één keer in zijn geheel beoordelen, zonder iets weg te knippen waar spraak zit */
/* te hard of te dichtbij gesproken: de toppen zijn afgekapt. Trek ze weer rond, met de helling van vlak ervoor en erna */
function toppen(x) {
  var n = x.length, m = 0, i, t = 0, j, k; for (i = 0; i < n; i++) m = Math.max(m, Math.abs(x[i])); if (m < 0.85) return false; var g = m * 0.94; for (i = 0; i < n; i++) if (Math.abs(x[i]) > g) t++; if (t < n * 0.01) return false;
  for (i = 2; i < n - 3; i++) { if (Math.abs(x[i]) <= g) continue; for (j = i; j < n - 3 && x[j] * x[i] > 0 && Math.abs(x[j]) > g; j++); var a = i - 1, b = j, w = b - a; if (w > 2 && w < 60) { var p = x[a], q = x[b], h = x[i] > 0 ? 1 : -1, u = h * Math.min(3 * m, Math.max(0, h * (x[a] - x[a - 1]) * w)), v = h * Math.max(-3 * m, Math.min(0, h * (x[b + 1] - x[b]) * w)); for (k = 1; k < w; k++) { var s = k / w, z = (2 * s * s * s - 3 * s * s + 1) * p + (s * s * s - 2 * s * s + s) * u + (3 * s * s - 2 * s * s * s) * q + (s * s * s - s * s) * v; if (Math.abs(z) > Math.abs(x[a + k])) x[a + k] = z; } } i = j; }
  return true;
}
function lvAlles(L) {
  var a = 4800, z = L.n, i; if (L.o.length) { a = Math.max(a, L.o[0][1] * 640 - 32000); if (!L.snel) z = Math.min(z, Math.floor(L.o[L.o.length - 1][1] * 640) + 48000); }
  var x = L.r.slice(a, z), m = 0; for (i = 0; i < x.length; i++) m += x[i]; m /= x.length || 1; var klip = toppen(x); var S = new Float32Array(Math.ceil(x.length / 16)); for (i = 0; i < x.length; i++) { x[i] -= m; var q = Math.abs(x[i]); if (q > S[i >> 4]) S[i >> 4] = q; }
  var P = S.slice().sort(), pk = P[Math.floor(P.length * 0.985)] || 0, laag = P[Math.floor(P.length * 0.1)] || 0, g = pk > 0 ? Math.min(60, 0.45 / pk) : 1; for (i = 0; i < x.length; i++) { q = x[i] * g; x[i] = q > 0.98 ? 0.98 : q < -0.98 ? -0.98 : q; }
  return { x: x, pk: pk, laag: laag, ru: lvRu(L), a: a, z: z, g: g, klip: klip };
}
/* rumoer raakt elke lezing op een andere plek: bied dezelfde opname nog eens anders aan en houd per klank de duidelijkste. Korte woorden altijd (dubbel achter elkaar), zinnen alleen bij rumoer en als het toestel het vlot kan */
function sneller(x, v) { var n = Math.floor(x.length / v) - 1, y = new Float32Array(Math.max(0, n)); for (var i = 0; i < n; i++) { var p = i * v, k = p | 0, f = p - k; y[i] = x[k] * (1 - f) + x[k + 1] * f; } return y; }
async function nogeens(x, W, o, ru, ms, R) {
  var n = W.length, X = [], neem = function (L) { L.forEach(function (q, k) { var a = o.L[k % n]; if (!q) return; if (!a) { o.L[k % n] = q; return; } ['i', 'f', 't'].forEach(function (c) { if (a[c] && q[c] && q[c].p > a[c].p) a[c] = q[c]; }); ['ri', 'rf', 'qi', 'qf'].forEach(function (c) { if (q[c] > a[c]) a[c] = q[c]; }); }); };
  /* klinkt alles al duidelijk goed, dan kan een tweede lezing er niets meer aan veranderen */
  if (o.L.every(function (q) { return !q || q.f.p >= 0.9 && q.rf >= 0.5 && (!q.i || q.i.p >= 0.9 && q.ri >= 0.5) && (!q.t || q.t.p >= 0.9); })) return;
  if (n < 3) {
    var S = new Stem(); S.neem(x); var k = S.kijk(12), y = k ? x.slice(Math.max(0, k.C[0] * 160 - 3200), Math.min(x.length, k.C[1] * 160 + 3200)) : x; if (y.length > 64000) return; var z = new Float32Array(2 * y.length + 1600); z.set(y); z.set(y, y.length + 1600); var d = await oordeel(await encodeer(z, R), W.concat(W), R); if (!d) return;
    /* het gemiddelde van de twee helften */var A = d.L.slice(0, n), B = d.L.slice(n); neem(A.map(function (a, k) { var b = B[k]; if (!a || !b) return a || b; ['i', 'f', 't'].forEach(function (c) { if (a[c] && b[c]) { var g = (a[c].p + b[c].p) / 2; a[c] = b[c].p > a[c].p ? b[c] : a[c]; a[c].p = g; } }); ['ri', 'rf', 'qi', 'qf'].forEach(function (c) { a[c] = (a[c] + b[c]) / 2; }); return a; })); return;
  }
  /* het model hakt het geluid in stukjes van 0,3 s; valt een klank ongelukkig op zo'n grens, dan hoort het hem slecht. Nog eens, maar dan verschoven */
  var s = new Float32Array(x.length + 2560); s.set(x, 2560); if (ms > 1000) return; if (ru === null || ru >= 14) { /* alleen als er iets is dat anders fout gerekend zou worden */ if (o.L.every(function (q, k) { return !q || q.f.p >= 0.7 && (q.rf >= 0.25 || W[k].f3 && q.ri >= 0.25) && (!q.i || q.i.p >= 0.7 && q.ri >= 0.25) && (!q.t || q.t.p >= 0.5); })) return; X.push(s); } else { X.push(sneller(x, 1.07)); if (ru < 10 && ms < 600) X.push(s); }
  for (var i = 0; i < X.length; i++) { var q = await oordeel(await encodeer(X[i], R), W, R); if (q) neem(q.L); }
}
/* het hele oordeel over één opname. enc = al uitgerekend tijdens het praten (of niets) */
async function beoordeel(x, enc, W, los, ru, f0, R, kort) {
  if (DC.size > 4000) DC.clear(); if (R) await pauze(R);
  if (los) { var s = await losse(x, W, R); return { hoor: s.h, o: s.o, f0: toonhoogte(s.y) }; }
  var t0 = performance.now(); if (!enc) enc = await encodeer(x, R); var t1 = performance.now(), h = hoor(enc); if (kort) return { hoor: h.o, hs: h.sc, o: null, f0: null, ms: [] }; if (R) await pauze(R); if (!h.o.length && W.length === 1) { var u0 = uitsnede(x); if (u0.k) { var e0 = await encodeer(u0.y, R); h.o = losOor(e0.E, e0.T).map(function (p, n) { var b = 0; for (var i = 1; i < p.length; i++) if (p[i] > p[b]) b = i; return [(n ? LO.FIN : LO.IN)[b], 0, p[b]]; }).filter(function (q) { return q[0]; }); if (!h.o.some(function (q) { return q[2] >= 0.5; })) h.o = []; } } var t2 = performance.now(), o = h.o.length ? await oordeel(enc, W, R) : null, t3 = performance.now();
  /* zoveel kost nog een lezing op dit toestel */
  if (o && W.length === 1 && o.L[0]) { var u = uitsnede(x); if (u.k) { var e2 = await encodeer(u.y, R), P = losOor(e2.E, e2.T); rStem(P[0], u.y, W[0].i); o.L[0].oor = [['i', W[0].i, LO.IN], ['f', klank(W[0].i, W[0].fk || W[0].f), LO.FIN]].map(function (q, n) { var p = P[n], at = q[2].indexOf(q[1]); if (n && W[0].f2) { var a2 = q[2].indexOf(klank(W[0].i, W[0].fk ? W[0].f : W[0].f2)); if (a2 >= 0 && at >= 0) { p = Array.from(p); p[at] += p[a2]; p[a2] = 0; } } var b = 0, a = -1, i; for (i = 1; i < p.length; i++) if (p[i] > p[b]) b = i; for (i = 0; i < p.length; i++) if (i !== at && (a < 0 || p[i] > p[a])) a = i; return at < 0 || !n && !W[0].i ? null : { n: p[at], b: q[2][b], a: q[2][a], w: q[1] }; }); } }
  if (o) await nogeens(x, W, o, ru, enc.T / 8 * (M.tijd || 0) + t3 - t2, R); if (R) await pauze(R);
  return { hoor: h.o, hs: h.sc, o: o, f0: f0 ? toonhoogte(x) : null, ms: [t1 - t0, t2 - t1, performance.now() - t2].map(Math.round) };
}
var rij = Promise.resolve();
self.onmessage = function (e) {
  var m = e.data; if (LV && (m.t === 'weg' && (!m.id || m.id === LV.id) || m.t === 'eind' && LV.id === m.van)) { if (m.t === 'weg' || LV.los) LV.snel = true; } rij = rij.then(async function () {
    try {
      if (m.t === 'init') { await init(m); post({ t: 'klaar', man: M.man }); return; }
      if (m.t === 'live') { lvBegin(m); return; }
      if (m.t === 'stuk') { if (LV && LV.id === m.id) lvStuk(m); return; }
      if (m.t === 'weg') { if (m.id && LV && LV.id !== m.id) return; if (LV && LV.vo) LV.vo.R.stop = true; LV = null; return; }
      if (m.t === 'oordeel') { post(Object.assign({ t: 'oordeel', id: m.id, x: null, pk: 0, laag: 0, ru: null }, await beoordeel(m.x, null, m.W, m.los, null, m.f0))); return; }
      if (m.t === 'eind') {
        var L = LV, A, k = null; if (!L || L.id !== m.van) { post({ t: 'oordeel', id: m.id, hoor: [], o: null }); return; } LV = null;
        if (lvGeldig(L)) { L.vo.R.snel = true; k = await L.vo.p; if (k) k[0].ru = lvRu(L); } else if (L.vo) L.vo.R.stop = true;
        if (!k) { A = lvAlles(L); if (A.x.length < 1600) { post({ t: 'oordeel', id: m.id, hoor: [], o: null }); return; } k = [A, await beoordeel(A.x, L.los || A.klip ? null : lvEnc(L, A), L.W, L.los, A.ru, m.f0, null, L.deel && volg(L).n < L.W.length * 0.7)]; }
        A = k[0]; if (m.f0 && !k[1].f0) k[1].f0 = toonhoogte(A.x); post(Object.assign({ t: 'oordeel', id: m.id, x: A.x, pk: A.pk, laag: A.laag, ru: A.ru }, k[1]));
      }
      if (m.t === 'f0') post({ t: 'f0', id: m.id, f0: toonhoogte(m.x) });
    } catch (x) { post({ t: 'fout', id: m.id, wat: m.t, msg: String(x && x.message || x) }); }
  });
};
