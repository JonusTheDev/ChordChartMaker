// Pure signal-processing and music logic. No DOM, no network. Runs in a worker or in Node.
export const NOTE_S = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
export const NOTE_F = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];

// ---------- FFT ----------
const _fft = new Map();
export function getFFT(n) {
  if (_fft.has(n)) return _fft.get(n);
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n);
  const bits = Math.log2(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  const f = (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const h = size >> 1, st = n / size;
      for (let i = 0; i < n; i += size) for (let k = 0, t = 0; k < h; k++, t += st) {
        const a = i + k, b = a + h, wr = cos[t], wi = -sin[t];
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  };
  _fft.set(n, f); return f;
}
export const hann = n => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));

// ---------- Resampling (windowed sinc) ----------
export function resample(x, from, to) {
  if (from === to) return x;
  const ratio = to / from, cut = Math.min(1, ratio) * 0.95, Z = 16, half = Math.ceil(Z / cut);
  const n = Math.floor(x.length * ratio), out = new Float32Array(n), RES = 512;
  const tab = new Float64Array((half + 1) * RES + 2);
  for (let i = 0; i < tab.length; i++) { const t = i / RES; const a = Math.PI * t * cut; const w = t >= half ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * t / half); tab[i] = (i ? Math.sin(a) / a : 1) * cut * w; }
  for (let i = 0; i < n; i++) {
    const c = i / ratio, c0 = Math.floor(c); let s = 0;
    const a = Math.max(0, c0 - half + 1), b = Math.min(x.length - 1, c0 + half);
    for (let j = a; j <= b; j++) { const p = Math.abs(j - c) * RES, q = p | 0; s += x[j] * (tab[q] + (tab[q + 1] - tab[q]) * (p - q)); }
    out[i] = s;
  }
  return out;
}

// ---------- Tuning ----------
// Offset from A440 in semitones, -0.5..0.5, from spectral peaks.
export function estimateTuning(x, sr = 22050) {
  const N = 8192, fft = getFFT(N), w = hann(N), re = new Float64Array(N), im = new Float64Array(N), mag = new Float64Array(N / 2);
  const hist = new Float64Array(100), step = Math.max(N, Math.floor(x.length / 300));
  for (let s = 0; s + N < x.length; s += step) {
    for (let i = 0; i < N; i++) { re[i] = x[s + i] * w[i]; im[i] = 0; }
    fft(re, im); let mx = 0;
    for (let k = 0; k < N / 2; k++) { mag[k] = Math.hypot(re[k], im[k]); if (mag[k] > mx) mx = mag[k]; }
    if (mx < 1e-3) continue;
    for (let k = Math.ceil(150 * N / sr); k < 1500 * N / sr; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > 0.08 * mx) {
      const a = Math.log(mag[k - 1] + 1e-9), b = Math.log(mag[k]), c = Math.log(mag[k + 1] + 1e-9);
      const f = (k + 0.5 * (a - c) / (a - 2 * b + c)) * sr / N, m = 69 + 12 * Math.log2(f / 440);
      hist[((Math.round((m - Math.round(m) + 0.5) * 100) % 100) + 100) % 100] += mag[k] / mx;
    }
  }
  let best = 0, bi = 50;
  for (let i = 0; i < 100; i++) { let s = 0; for (let d = -5; d <= 5; d++) s += hist[(i + d + 100) % 100] * (6 - Math.abs(d)); if (s > best) { best = s; bi = i; } }
  return (bi - 50) / 100;
}

// ---------- Constant-Q features for the chord model ----------
export const HOP = 2048, BINS = 144, FRAME = HOP / 22050;
export function cqtFeatures(x, tuning = 0) {
  const sr = 22050, bpo = 24, T = 1 + Math.floor(x.length / HOP), out = new Float32Array(T * BINS);
  const al = (2 ** (2 / bpo) - 1) / (2 ** (2 / bpo) + 1), Q = 1 / al, f0 = 32.70319566257483 * 2 ** (tuning / 12);
  for (let o = 0; o < 6; o++) {
    const lens = [], fr = [];
    for (let k = 0; k < bpo; k++) { const f = f0 * 2 ** ((o * bpo + k) / bpo); fr.push(f); lens.push(Q * sr / f); }
    const N = 2 ** Math.ceil(Math.log2(lens[0])), fft = getFFT(N), filt = [];
    for (let k = 0; k < bpo; k++) {
      const a = Math.floor(-lens[k] / 2), n = Math.floor(lens[k] / 2) - a, re = new Float64Array(N), im = new Float64Array(N); let l1 = 0;
      for (let i = 0; i < n; i++) l1 += 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
      const g = Math.sqrt(lens[k]) / (N * l1);
      for (let i = 0; i < n; i++) { const w = (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)) * g, ph = 2 * Math.PI * fr[k] * (a + i) / sr, p = N / 2 + a + i; re[p] = w * Math.cos(ph); im[p] = w * Math.sin(ph); }
      fft(re, im); let mx = 0; for (let m = 0; m <= N / 2; m++) mx = Math.max(mx, Math.hypot(re[m], im[m]));
      const b = [], r = [], q = []; for (let m = 0; m <= N / 2; m++) if (Math.hypot(re[m], im[m]) > 1e-3 * mx) { b.push(m); r.push(re[m]); q.push(im[m]); }
      filt.push([Int32Array.from(b), Float64Array.from(r), Float64Array.from(q)]);
    }
    const re = new Float64Array(N), im = new Float64Array(N);
    // two frames per FFT: even frame in re, odd frame in im
    for (let t = 0; t < T; t += 2) {
      const s1 = t * HOP - N / 2, s2 = s1 + HOP;
      for (let i = 0; i < N; i++) { const a = s1 + i, b = s2 + i; re[i] = a >= 0 && a < x.length ? x[a] : 0; im[i] = b >= 0 && b < x.length ? x[b] : 0; }
      fft(re, im);
      for (let k = 0; k < bpo; k++) {
        const [b, r, q] = filt[k]; let ar = 0, ai = 0, br = 0, bi = 0;
        for (let j = 0; j < b.length; j++) {
          const m = b[j], n = (N - m) % N, X1r = (re[m] + re[n]) / 2, X1i = (im[m] - im[n]) / 2, X2r = (im[m] + im[n]) / 2, X2i = (re[n] - re[m]) / 2;
          ar += r[j] * X1r + q[j] * X1i; ai += r[j] * X1i - q[j] * X1r; br += r[j] * X2r + q[j] * X2i; bi += r[j] * X2i - q[j] * X2r;
        }
        out[t * BINS + o * bpo + k] = (Math.log(Math.hypot(ar, ai) + 1e-6) + 2.2279878897355596) / 1.7191329394436938;
        if (t + 1 < T) out[(t + 1) * BINS + o * bpo + k] = (Math.log(Math.hypot(br, bi) + 1e-6) + 2.2279878897355596) / 1.7191329394436938;
      }
    }
  }
  return { T, feats: out };
}

// ---------- Beats ----------
export function trackBeats(x, sr = 22050) {
  const N = 1024, H = 256, w = hann(N), fft = getFFT(N), T = Math.floor((x.length - N) / H), fps = sr / H;
  const B = 40, edges = Array.from({ length: B + 2 }, (_, i) => { const m = 2595 * Math.log10(1 + 30 / 700) + i * (2595 * Math.log10(1 + 10000 / 700) - 2595 * Math.log10(1 + 30 / 700)) / (B + 1); return 700 * (10 ** (m / 2595) - 1) * N / sr; });
  let prev = [new Float32Array(B), new Float32Array(B)]; const env = new Float32Array(Math.max(1, T)), re = new Float64Array(N), im = new Float64Array(N);
  for (let t = 0; t < T; t++) {
    for (let i = 0; i < N; i++) { re[i] = x[t * H + i] * w[i]; im[i] = 0; } fft(re, im);
    const cur = new Float32Array(B); let fl = 0;
    for (let b = 0; b < B; b++) { let s = 0; for (let k = Math.max(1, Math.floor(edges[b])); k <= edges[b + 2]; k++) { const u = k < edges[b + 1] ? (k - edges[b]) / (edges[b + 1] - edges[b]) : (edges[b + 2] - k) / (edges[b + 2] - edges[b + 1]); if (u > 0) s += u * (re[k] * re[k] + im[k] * im[k]); } cur[b] = Math.log(1 + 100 * s); fl += Math.max(0, cur[b] - prev[0][b]); }
    env[t] = fl / B; prev = [prev[1], cur];
  }
  // local normalisation
  const R = Math.round(fps * 1.5), pre = new Float64Array(T + 1); for (let i = 0; i < T; i++) pre[i + 1] = pre[i] + env[i];
  const e = new Float32Array(T); let sd = 0; for (let i = 0; i < T; i++) { const a = Math.max(0, i - R), b = Math.min(T, i + R); e[i] = Math.max(0, env[i] - (pre[b] - pre[a]) / (b - a)); sd += e[i] * e[i]; } sd = Math.sqrt(sd / T) || 1; for (let i = 0; i < T; i++) e[i] /= sd;
  // tempo by autocorrelation with harmonic support and a gentle prior near 105 BPM
  const ac = lag => { const a = Math.floor(lag), f = lag - a; let s = 0; for (let i = a + 1; i < T; i++) s += e[i] * (e[i - a] * (1 - f) + e[i - a - 1] * f); return s / T; };
  let best = -1, bpm = 100;
  const sc = b => { const L = 60 * fps / b; return (ac(L) + 0.5 * ac(2 * L) + 0.25 * ac(4 * L)) * Math.exp(-0.5 * (Math.log2(b / 105) / 0.6) ** 2); };
  for (let b = 55; b < 200; b *= 1.01) { const s = sc(b); if (s > best) { best = s; bpm = b; } }
  for (let d = 0.02, i = 0; i < 6; i++, d /= 2) for (const c of [bpm * (1 - d / 2), bpm * (1 + d / 2)]) { const s = sc(c); if (s > best) { best = s; bpm = c; } }
  const beats = beatsAt(e, fps, bpm, N / 2 / sr);
  return { bpm: beats.bpm, beats: beats.beats, steady: beats.steady, env: e, fps, off: N / 2 / sr };
}
export function beatsAt(e, fps, bpm, off) {
  const T = e.length, P = 60 * fps / bpm, D = new Float64Array(T), bk = new Int32Array(T).fill(-1), sm = new Float32Array(T);
  for (let i = 0; i < T; i++) { let s = 0; for (let d = -3; d <= 3; d++) if (e[i + d] !== undefined) s += e[i + d] * Math.exp(-d * d / 4); sm[i] = s; }
  for (let i = 0; i < T; i++) { let b = 0, bj = -1; for (let j = Math.max(0, Math.round(i - 2 * P)); j <= i - P / 2; j++) { const s = D[j] - 100 * Math.log((i - j) / P) ** 2; if (s > b) { b = s; bj = j; } } D[i] = sm[i] + b; bk[i] = bj; }
  let i = T - 1, m = -1; for (let k = Math.max(0, Math.round(T - 2 * P)); k < T; k++) if (D[k] > m) { m = D[k]; i = k; }
  let bt = []; while (i >= 0) { bt.push(i / fps + off); i = bk[i]; } bt.reverse();
  // Songs made to a click: replace the wobbly track with a straight line when it fits.
  let steady = false; const n = bt.length;
  if (n > 16) {
    const p0 = 60 / bpm; let bestI = 0, bp = p0, ph = bt[0];
    for (let k = -60; k <= 60; k++) { const p = p0 * (1 + k * 0.0005); const bins = new Float64Array(32); for (const t of bt) bins[Math.floor(((t / p) % 1) * 32)]++; let mi = 0, mv = 0; for (let q = 0; q < 32; q++) { const v = bins[q] + bins[(q + 1) % 32] + bins[(q + 31) % 32]; if (v > mv) { mv = v; mi = q; } } if (mv > bestI) { bestI = mv; bp = p; ph = (mi + 0.5) / 32 * p; } }
    for (let it = 0; it < 8; it++) { let sx = 0, sy = 0, sxx = 0, sxy = 0, c = 0; for (const t of bt) { const k = Math.round((t - ph) / bp), r = t - ph - k * bp; if (Math.abs(r) < 0.18 * bp) { sx += k; sy += t; sxx += k * k; sxy += k * t; c++; } } if (c < 8) break; const de = c * sxx - sx * sx; bp = (c * sxy - sx * sy) / de; ph = (sy - bp * sx) / c; bestI = c; }
    if (bestI / n > 0.8) { steady = true; const dur = T / fps + off; const g = []; for (let t = ph - Math.floor(ph / bp) * bp; t < dur; t += bp) g.push(t); bt = g; bpm = 60 / bp; }
  }
  if (!steady) { const p = 60 / bpm; while (bt.length && bt[0] > p) bt.unshift(bt[0] - p); while (bt.length && bt[bt.length - 1] < T / fps - p) bt.push(bt[bt.length - 1] + p); }
  return { beats: bt, bpm, steady };
}

// ---------- Chords ----------
export const QUAL = ['m', '', 'dim', 'aug', 'm6', '6', 'm7', 'm(maj7)', 'maj7', '7', 'dim7', 'm7b5', 'sus2', 'sus4'];
const FOLD = { simple: { m: 'm', '': '', dim: 'dim', aug: '', m6: 'm', 6: '', m7: 'm', 'm(maj7)': 'm', maj7: '', 7: '', dim7: 'dim', m7b5: 'dim', sus2: '', sus4: '' },
  rich: { m: 'm', '': '', dim: 'dim', aug: 'aug', m6: 'm', 6: '', m7: 'm7', 'm(maj7)': 'm', maj7: 'maj7', 7: '7', dim7: 'dim', m7b5: 'dim', sus2: 'sus2', sus4: 'sus4' } };
const PCS = { m: [0, 3, 7], '': [0, 4, 7], dim: [0, 3, 6], aug: [0, 4, 8], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], 7: [0, 4, 7, 10], sus2: [0, 2, 7], sus4: [0, 5, 7] };
export function stateTable(mode) {
  const st = [], idx = new Map(), map = new Int32Array(170).fill(-1);
  for (let c = 0; c < 168; c++) { const r = Math.floor(c / 14), q = FOLD[mode][QUAL[c % 14]], k = r + ':' + q; if (!idx.has(k)) { idx.set(k, st.length); st.push({ r, q }); } map[c] = idx.get(k); }
  map[169] = st.length; st.push({ r: -1, q: 'N' }); return { st, map };
}
// Mean class probability per beat slot, folded into the chosen vocabulary.
export function beatProbs(probs, T, beats, dur, map, S) {
  const n = beats.length, out = new Float64Array(n * S);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, Math.min(T - 1, Math.round(beats[i] / FRAME))), b = Math.max(a + 1, Math.min(T, Math.round((i + 1 < n ? beats[i + 1] : dur) / FRAME)));
    for (let f = a; f < b; f++) for (let c = 0; c < 170; c++) if (map[c] >= 0) out[i * S + map[c]] += probs[f * 170 + c] / (b - a);
  }
  return out;
}
// Downbeat phase: the one that puts the most harmonic change on beat one.
export function findDownbeat(probs, T, beats, dur, meters = [4]) {
  const { st, map } = stateTable('simple'), S = st.length, P = beatProbs(probs, T, beats, dur, map, S), n = beats.length, ch = new Float64Array(n);
  for (let i = 1; i < n; i++) { let d = 0; for (let s = 0; s < S; s++) d += Math.abs(P[i * S + s] - P[(i - 1) * S + s]); ch[i] = d / 2; }
  const all = ch.reduce((a, b) => a + b, 0) / n || 1; let r = null;
  for (const m of meters) { let best = null; for (let p = 0; p < m; p++) { let s = 0, c = 0; for (let i = p; i < n; i += m) { s += ch[i]; c++; } s /= (c || 1) * all; if (!best || s > best.score) best = { meter: m, phase: p, score: s }; } if (!r || (best.score > 1.6 && best.score > r.score * 0.95)) r = best; } // 4/4 unless another meter is clearly better
  return r;
}
export function decodeChords(probs, T, beats, dur, { mode = 'rich', meter = 4, phase = 0, key = null, kw = 1 } = {}) {
  const { st, map } = stateTable(mode), S = st.length, n = beats.length; if (!n) return [];
  const P = beatProbs(probs, T, beats, dur, map, S), E = P.map(p => Math.log(Math.max(1e-6, p)));
  for (let i = 0; i < n; i++) E[i * S + S - 1] -= 1.5;
  if (key) { // second pass: when the model is torn, lean toward chords that belong to the key
    const M = key.minor ? (key.r + 3) % 12 : key.r, maj = new Set([0, 5, 7].map(d => (M + d) % 12)), min = new Set([2, 4, 9].map(d => (M + d) % 12)); if (key.minor) maj.add((key.r + 7) % 12);
    const pen = st.map(({ r, q }) => { if (r < 0) return 0; const f = q[0] === 'm' && q !== 'maj7' ? 'm' : q === 'dim' ? 'd' : 'M'; if (f === 'M' ? maj.has(r) : f === 'm' ? min.has(r) : r === (M + 11) % 12) return 0; return (f === 'M' && min.has(r)) || (f === 'm' && maj.has(r)) ? 1.1 * kw : 0.6 * kw; });
    for (let i = 0; i < n; i++) for (let s = 0; s < S; s++) E[i * S + s] -= pen[s];
  }
  const half = meter === 4 ? 2 : meter === 2 ? 1 : -1; let D = E.slice(0, S), bk = new Int16Array(n * S);
  for (let i = 1; i < n; i++) {
    const b = (((i - phase) % meter) + meter) % meter, cost = b === 0 ? 1.2 : b === half ? 2.4 : 4.5; let m = 0; for (let s = 1; s < S; s++) if (D[s] > D[m]) m = s;
    const N = new Float64Array(S); for (let s = 0; s < S; s++) { const sw = D[m] - cost; if (D[s] >= sw) { N[s] = D[s]; bk[i * S + s] = s; } else { N[s] = sw; bk[i * S + s] = m; } N[s] += E[i * S + s]; } D = N;
  }
  let s = 0; for (let k = 1; k < S; k++) if (D[k] > D[s]) s = k; const path = new Int16Array(n); for (let i = n - 1; i >= 0; i--) { path[i] = s; s = bk[i * S + s]; }
  const out = [];
  for (let a = 0; a < n;) {
    let b = a; while (b < n && path[b] === path[a]) b++;
    const m = new Float64Array(S); for (let i = a; i < b; i++) for (let k = 0; k < S; k++) m[k] += P[i * S + k] / (b - a);
    const alt = [...m.keys()].filter(k => k !== path[a] && k !== S - 1).sort((x, y) => m[y] - m[x]).slice(0, 3).map(k => st[k]);
    out.push({ t: beats[a], end: b < n ? beats[b] : dur, beat: a, beats: b - a, r: st[path[a]].r, q: st[path[a]].q, conf: m[path[a]], alt }); a = b;
  }
  // G to G7 to G is usually the model wavering, not the player: keep the longer reading unless both are clear
  const fam = q => q[0] === 'm' && q !== 'maj7' ? 'm' : q === '' || q === '7' || q === 'maj7' ? 'M' : q;
  for (let i = 1; i < out.length; i++) { const a = out[i - 1], b = out[i]; if (a.r === b.r && a.r >= 0 && fam(a.q) === fam(b.q) && !(a.conf > 0.6 && b.conf > 0.6)) { const w = a.beats * a.conf >= b.beats * b.conf ? a : b; out.splice(i - 1, 2, { ...a, q: w.q, conf: w.conf, alt: w.alt, end: b.end, beats: a.beats + b.beats }); i--; } }
  return out;
}
const KM = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], Km = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export function estimateKey(chords) {
  const w = new Float64Array(12); let tot = 0; for (const c of chords) if (c.r >= 0) { const d = c.end - c.t; tot += d; for (const p of PCS[c.q] || [0, 4, 7]) w[(c.r + p) % 12] += d; w[c.r] += d * 0.5; }
  if (!tot) return { r: 0, minor: false };
  const cor = (a, b) => { const ma = a.reduce((x, y) => x + y) / 12, mb = b.reduce((x, y) => x + y) / 12; let n = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return n / Math.sqrt(da * db || 1); };
  let best = -9, k = null;
  for (let r = 0; r < 12; r++) for (const minor of [false, true]) { const pr = Array.from({ length: 12 }, (_, i) => (minor ? Km : KM)[(i - r + 12) % 12]); let t = 0; for (const c of chords) if (c.r === r && /^m(?!aj)/.test(c.q) === minor && c.q !== 'dim') t += c.end - c.t; const s = cor(Array.from(w), pr) + 0.35 * t / tot; if (s > best) { best = s; k = { r, minor }; } }
  return k;
}
export function decodeWithKey(probs, T, beats, dur, o) { const key = estimateKey(decodeChords(probs, T, beats, dur, { ...o, mode: 'simple' })), chords = decodeChords(probs, T, beats, dur, { ...o, key }); return { chords, key: estimateKey(chords) }; }
export const useFlats = k => [5, 10, 3, 8, 1].includes(k.minor ? (k.r + 3) % 12 : k.r);
export function chordName(c, shift = 0, flats = false) { if (c.txt) return c.txt; if (c.r < 0) return 'N.C.'; return (flats ? NOTE_F : NOTE_S)[(((c.r + shift) % 12) + 12) % 12] + c.q; }
export function parseChord(s) { const m = /^\s*([A-Ga-g])([#b♯♭]?)([^/]*)(?:\/([A-Ga-g])([#b♯♭]?))?\s*$/.exec(s); if (!m) return null; const pc = (l, a) => ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[l.toUpperCase()] + (/[#♯]/.test(a) ? 1 : a ? -1 : 0) + 12) % 12; const q = m[3].trim(); if (!/^[a-zA-Z0-9#b()+°ø-]*$/.test(q)) return null; const o = { r: pc(m[1], m[2]), q: q.replace(/^(min|-)(?!or)/, 'm').replace(/^M7$/, 'maj7').replace(/^maj$/, '') }; if (m[4]) o.bass = pc(m[4], m[5]); return o; }

// ---------- Speech features (Kaldi-style log mel, 80 bands) ----------
export function fbank(x, sr = 16000) {
  const W = 400, H = 160, N = 512, B = 80, T = Math.floor((x.length + H / 2) / H), out = new Float32Array(T * B), fft = getFFT(N), re = new Float64Array(N), im = new Float64Array(N);
  const win = Float64Array.from({ length: W }, (_, i) => (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (W - 1))) ** 0.85), mel = f => 1127 * Math.log(1 + f / 700), lo = mel(20), hi = mel(sr / 2), dm = (hi - lo) / (B + 1);
  const fb = []; for (let b = 0; b < B; b++) { const l = lo + b * dm, c = l + dm, r = c + dm, a = []; for (let k = 0; k < N / 2; k++) { const m = mel(k * sr / N); if (m > l && m < r) a.push([k, m <= c ? (m - l) / dm : (r - m) / dm]); } fb.push(a); }
  const L = x.length, at = i => { while (i < 0 || i >= L) i = i < 0 ? -i - 1 : 2 * L - 1 - i; return x[i] * 32768; }, f = new Float64Array(W);
  for (let t = 0; t < T; t++) {
    const s = t * H + H / 2 - W / 2; let mean = 0; for (let i = 0; i < W; i++) { f[i] = at(s + i); mean += f[i]; } mean /= W;
    for (let i = 0; i < W; i++) f[i] -= mean; for (let i = W - 1; i > 0; i--) f[i] -= 0.97 * f[i - 1]; f[0] -= 0.97 * f[0];
    re.fill(0); im.fill(0); for (let i = 0; i < W; i++) re[i] = f[i] * win[i]; fft(re, im);
    for (let b = 0; b < B; b++) { let e = 0; for (const [k, w] of fb[b]) e += w * (re[k] * re[k] + im[k] * im[k]); out[t * B + b] = Math.log(Math.max(e, 1.1920929e-7)); }
  }
  return { T, feats: out };
}

// ---------- Vocal separation framing ----------
export const VN = 4096, VH = 1024, VT = 512;
export function vocalSpec(L, R) { // L,R: slice of VT*VH+VN-VH samples; returns magnitudes and spectra
  const w = hann(VN), fft = getFFT(VN), K = 1024, mag = new Float32Array(2 * VT * K), sp = new Float32Array(4 * VT * K), re = new Float64Array(VN), im = new Float64Array(VN);
  for (let t = 0; t < VT; t++) {
    for (let i = 0; i < VN; i++) { const j = t * VH + i; re[i] = L[j] * w[i]; im[i] = R[j] * w[i]; } fft(re, im);
    for (let k = 0; k < K; k++) { const n = (VN - k) % VN, a = (re[k] + re[n]) / 2, b = (im[k] - im[n]) / 2, c = (im[k] + im[n]) / 2, d = (re[n] - re[k]) / 2, p = t * K + k; sp[p * 4] = a; sp[p * 4 + 1] = b; sp[p * 4 + 2] = c; sp[p * 4 + 3] = d; mag[p] = Math.hypot(a, b); mag[VT * K + p] = Math.hypot(c, d); }
  }
  return { mag, sp };
}
export function vocalSynth(mag, sp, y) {
  const w = hann(VN), fft = getFFT(VN), K = 1024, out = new Float32Array(VT * VH + VN - VH), re = new Float64Array(VN), im = new Float64Array(VN);
  for (let t = 0; t < VT; t++) {
    re.fill(0); im.fill(0);
    for (let k = 1; k < K; k++) { const p = t * K + k, q = VT * K + p, m1 = Math.min(1, y[p] / (mag[p] + 1e-6)), m2 = Math.min(1, y[q] / (mag[q] + 1e-6)), a = (sp[p * 4] * m1 + sp[p * 4 + 2] * m2) / 2, b = (sp[p * 4 + 1] * m1 + sp[p * 4 + 3] * m2) / 2; re[k] = a; im[k] = -b; re[VN - k] = a; im[VN - k] = b; }
    fft(re, im); for (let i = 0; i < VN; i++) out[t * VH + i] += re[i] * w[i] / VN / 1.5;
  }
  return out;
}

// ---------- Lyrics ----------
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TENS = ',,twenty,thirty,forty,fifty,sixty,seventy,eighty,ninety'.split(',');
function numWords(n) { n = +n; if (n < 20) return ONES[n]; if (n < 100) return TENS[n / 10 | 0] + (n % 10 ? ' ' + ONES[n % 10] : ''); if (n < 1000) return ONES[n / 100 | 0] + ' hundred' + (n % 100 ? ' ' + numWords(n % 100) : ''); if (n >= 1100 && n < 2000) return numWords(n / 100 | 0) + (n % 100 ? ' ' + (n % 100 < 10 ? 'oh ' : '') + numWords(n % 100) : ' hundred'); if (n < 1e6) return numWords(n / 1000 | 0) + ' thousand' + (n % 1000 ? ' ' + numWords(n % 1000) : ''); return ''; }
export const normWord = w => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’‘`´]/g, "'").replace(/&/g, ' and ').replace(/\d+/g, d => ' ' + numWords(d) + ' ').replace(/[^a-z' ]+/g, ' ').replace(/(^|\s)'+|'+(?=\s|$)/g, ' ').trim().split(/\s+/).filter(Boolean);
export function parseLyrics(text) {
  const out = []; let paren = 0;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    let l = raw.trim(); if (!l) { out.push({ type: 'blank' }); continue; }
    const h = /^\[([^\]]*)\]?$/.exec(l) || /^((?:verse|chorus|pre-?chorus|post-?chorus|bridge|intro|outro)(?:\s*\d+)?)\s*:?$/i.exec(l) || /^((?:hook|refrain|interlude|break|instrumental|solo|tag)(?:\s*\d+)?)\s*:$/i.exec(l);
    if (h) { let n = h[1].split(/[:|–—,]| - /)[0].trim(); if (n) { if (n === n.toLowerCase() || n === n.toUpperCase()) n = n.toLowerCase().replace(/(^|[\s-])\w/g, c => c.toUpperCase()); out.push({ type: 'section', name: n.slice(0, 40) }); } paren = 0; continue; }
    l = l.replace(/\[[^\]]*\]/g, ' ').replace(/\*+/g, '').trim(); if (!l) continue;
    const words = []; for (const w of l.split(/\s+/)) { const op = (w.match(/\(/g) || []).length, cl = (w.match(/\)/g) || []).length; paren += op; words.push({ s: w, p: paren > 0 }); paren = Math.max(0, paren - cl); }
    paren = 0; out.push({ type: 'line', words });
  }
  return out;
}

// ---------- Forced alignment ----------
export function makeSegmenter(vocab) { // fewest-pieces split into the speech model's word pieces
  const id = new Map(vocab.map((s, i) => [s, i]));
  return w => { const s = '\u2581' + w, n = s.length, c = new Int32Array(n + 1).fill(99), b = new Int32Array(n + 1); c[0] = 0; for (let i = 1; i <= n; i++) for (let j = Math.max(0, i - 14); j < i; j++) if (c[j] < 99 && id.has(s.slice(j, i)) && c[j] + 1 < c[i]) { c[i] = c[j] + 1; b[i] = j; } if (c[n] >= 99) return []; const o = []; for (let i = n; i > 0; i = b[i]) o.unshift(id.get(s.slice(b[i], i))); return o; };
}
/* lines: [[{s,p}]]; lp: Float32Array T*V log-probs at 40 ms; anchors: [{line,t}] line start times the person tapped.
   A line or a (parenthesised) group may be skipped at a cost, so lyrics that are never sung do not drag the rest. */
export function align(lp, T, V, lines, seg, anchors = [], opt = {}) {
  const G = opt.garbage ?? -4, SK = opt.skip ?? 12, SKP = opt.skipParen ?? 6, FR = 0.04, BL = V - 1, tol = opt.tol ?? 0.6;
  const kind = [-1], tok = [BL], own = [-1], lineOf = [-1], words = [], gapBefore = [], spans = []; let lastGap = 0;
  lines.forEach((ln, li) => {
    gapBefore.push(lastGap); const g0 = lastGap; let pg = -1;
    ln.forEach((w, wi) => {
      const W = { line: li, w: wi, first: -1, last: -1 }, id = words.length; words.push(W); if (w.p && pg < 0) pg = lastGap; if (!w.p && pg >= 0) { spans.push([pg, lastGap, SKP]); pg = -1; }
      for (const nw of normWord(w.s)) { const ts = seg(nw); ts.forEach((x, k) => { kind.push(1); tok.push(x); own.push(id); lineOf.push(li); const end = k === ts.length - 1; kind.push(end ? -1 : 0); tok.push(BL); own.push(id); lineOf.push(li); if (end) lastGap = kind.length - 1; }); }
    });
    if (pg >= 0 && pg !== g0 && lastGap !== pg) spans.push([pg, lastGap, SKP]);
    if (lastGap !== g0) spans.push([g0, lastGap, ln.every(w => w.p) ? SKP : SK * (lastGap - g0) / 2]);
  });
  const N = kind.length, inc = Array.from({ length: N }, () => null); for (const [a, b, c] of spans) if (a !== b) (inc[b] = inc[b] || []).push([a, c]);
  const incS = []; inc.forEach((x, i) => { if (x) incS.push(i); });
  const lo = new Int32Array(T), hi = new Int32Array(T).fill(N - 1);
  for (const { line, t } of anchors) { if (line < 0 || line >= lines.length || (gapBefore[line + 1] ?? lastGap) === gapBefore[line]) continue; /* nothing singable to pin */ const a = Math.max(0, Math.round((t - tol) / FR)), b = Math.round((t + tol) / FR), g = gapBefore[line]; for (let f = 0; f < Math.min(T, a); f++) hi[f] = Math.min(hi[f], g); if (kind.length > g + 1) for (let f = b; f < T; f++) lo[f] = Math.max(lo[f], g + 1); }
  let D = new Float64Array(N).fill(-1e9), nD = new Float64Array(N); const B = new Uint8Array(T * N), can = new Uint8Array(N); for (let j = 2; j < N; j++) can[j] = kind[j] === 1 && kind[j - 2] === 1 && tok[j] !== tok[j - 2] ? 1 : 0;
  // direct token-to-token across a word boundary passes the gap state, which may be skipped when tokens differ
  for (let t = 0; t < T; t++) {
    const o = t * V, bl = lp[o + BL]; let mx = -1e9; for (let v = 0; v < V; v++) if (lp[o + v] > mx) mx = lp[o + v]; const gap = Math.max(bl, mx + G);
    if (t === 0) { nD.fill(-1e9); nD[0] = gap; if (N > 1) nD[1] = lp[o + tok[1]]; }
    else for (let j = 0; j < N; j++) {
      if (j < lo[t] || j > hi[t]) { nD[j] = -1e9; continue; }
      let b = D[j], k = 0; if (j > 0 && D[j - 1] > b) { b = D[j - 1]; k = 1; } if (can[j] && D[j - 2] > b) { b = D[j - 2]; k = 2; }
      const q = inc[j]; if (q) for (let i = 0; i < q.length; i++) { const s = D[q[i][0]] - q[i][1]; if (s > b) { b = s; k = 3 + i; } }
      B[t * N + j] = k; nD[j] = b + (kind[j] === -1 ? gap : kind[j] === 0 ? bl : lp[o + tok[j]]);
    }
    const x = D; D = nD; nD = x;
  }
  let j = N - 1; for (const c of [N - 1, N - 2]) if (c >= 0 && D[c] > D[j]) j = c; const sum = new Float64Array(words.length), cnt = new Int32Array(words.length);
  for (let t = T - 1; t >= 0; t--) { if (kind[j] === 1) { const w = words[own[j]]; if (w.last < 0) w.last = t; w.first = t; sum[own[j]] += lp[t * V + tok[j]]; cnt[own[j]]++; } const k = B[t * N + j]; j = k === 0 ? j : k < 3 ? j - k : inc[j][k - 3][0]; }
  const res = lines.map(l => ({ conf: 0, skipped: true, words: l.map(() => ({ t: null, end: null, c: null })) }));
  words.forEach((w, i) => { if (w.first >= 0) { const r = res[w.line]; r.skipped = false; r.words[w.w] = { t: w.first * FR, end: (w.last + 1) * FR, c: sum[i] / cnt[i] }; } });
  res.forEach(r => { const c = r.words.filter(w => w.c !== null).map(w => Math.max(-8, w.c)); r.conf = c.length ? c.reduce((a, b) => a + b, 0) / c.length : -8; });
  return res;
}
const syl = w => Math.max(1, (w.toLowerCase().replace(/e\b/, '').match(/[aeiouy]+/g) || []).length);
/* Turn raw alignment into usable times: fill unaligned words, spread a line evenly by syllable when only its start is known. */
export function finishTimes(lines, al, anchors, dur) {
  const an = new Map(anchors.map(a => [a.line, a.t])), out = al.map((r, i) => ({ ...r, words: r.words.map(w => ({ ...w })), tapped: an.has(i) }));
  const nextStart = i => { for (let k = i + 1; k < out.length; k++) { if (an.has(k)) return an.get(k); const w = out[k].words.find(w => w.t !== null); if (w && !(out[k].conf < -3.5)) return w.t; } return dur; };
  out.forEach((r, i) => {
    const L = lines[i]; if (!L.length) return; const known = r.words.filter(w => w.t !== null).length;
    if (r.tapped && (known < L.length * 0.5 || r.conf < -3.5)) { const s = an.get(i), S = L.reduce((a, w) => a + syl(w.s), 0), e = Math.min(nextStart(i) - 0.1, s + S * 0.32 + 0.3); let c = 0; L.forEach((w, k) => { const n = syl(w.s); r.words[k] = { t: s + (e - s) * c / S, end: s + (e - s) * (c + n) / S, c: null }; c += n; }); r.skipped = false; r.spread = true; return; }
    if (!known) return;
    for (let k = 0; k < L.length; k++) if (r.words[k].t === null) { let a = k - 1, b = k; while (b < L.length && r.words[b].t === null) b++; const A = a >= 0 ? r.words[a].end : (b < L.length ? r.words[b].t - 0.25 * (b - k) : 0), Z = b < L.length ? r.words[b].t : A + 0.3 * (b - k), n = b - k; for (let q = 0; q < n; q++) r.words[k + q] = { t: A + (Z - A) * q / n, end: A + (Z - A) * (q + 1) / n, c: null }; k = b - 1; }
    // a stray word or two flung across a long gap belongs with the rest of its line
    const W = r.words, n = L.length; for (let k = 1; k < n; k++) { const g = W[k].t - W[k - 1].end; if (g < 4) continue; if (n - k <= 2 && k > n - k) for (let q = k; q < n; q++) W[q] = { t: W[q - 1].end + 0.05, end: W[q - 1].end + 0.35, c: null }; else if (k <= 2 && n - k > k && !r.tapped) for (let q = k - 1; q >= 0; q--) W[q] = { t: W[q + 1].t - 0.3, end: W[q + 1].t - 0.03, c: null }; }
  });
  return out;
}
