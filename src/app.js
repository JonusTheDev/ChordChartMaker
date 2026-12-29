import * as C from './core.js';
import { buildChart, slotsOf, toText, toChordPro, capoScores, nid, bumpId } from './chart.js';
const $ = s => document.querySelector(s), el = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [n, v] of Object.entries(a)) if (n === 'class') e.className = v; else if (n.startsWith('on')) e.addEventListener(n.slice(2), v); else if (v === true) e.setAttribute(n, ''); else if (v !== false && v != null) e.setAttribute(n, v); e.append(...k.filter(x => x != null)); return e; };
let P = null, A = null, undo = [], redo = [], file = null, sel = null, tap = null;   // P: project (saved). A: analysis kept in memory only.
const audio = $('#audio');

// ---------- engine: unpack embedded models, run a small pool of workers ----------
const E = { pool: null, starting: null, had: false, run: 0, q: [], n: 0, cb: new Map() };
const WEB = document.documentElement.dataset.web; // set in the website build: models are separate files
let got = 0; const parts_ = new Map(); let onBytes = () => {};
async function fetchModel(id) { const m = JSON.parse($('#b-files').textContent)[id], r = await fetch(m.url); if (!r.ok || !r.body) throw new Error('The app could not finish downloading. Check your connection and try again.'); const rd = r.body.getReader(), o = []; for (;;) { const { done, value } = await rd.read(); if (done) break; o.push(value); got += value.length; onBytes(got); } return new Uint8Array(await new Response(new Blob(o).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
const grab = id => { if (!parts_.has(id)) { const p = (WEB ? fetchModel(id) : unpack(id)); parts_.set(id, p); p.catch(() => parts_.delete(id)); } return parts_.get(id); };
const IDS = ['b-wasm', 'b-btc', 'b-voc', 'b-asr'];
async function unpack(id) { const s = document.getElementById(id).textContent.trim(), n = s.length, CH = 4 * 262144, parts = []; if (Uint8Array.fromBase64) parts.push(Uint8Array.fromBase64(s)); else for (let i = 0; i < n; i += CH) { const b = atob(s.slice(i, i + CH)), u = new Uint8Array(b.length); for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k); parts.push(u); if (i % (CH * 8) === 0) await new Promise(r => setTimeout(r)); } return new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
class Cancelled extends Error {}
// Full pool: several workers holding the models. Lite pool: one small worker, enough to re-time lyrics after a tap-along.
async function startPool(full) {
  stopPool(); const pool = [];
  try {
    const [wasm, btc, voc, asr] = full ? await Promise.all(IDS.map(grab)) : [];
    const vocab = JSON.parse($('#b-vocab').textContent), url = WEB ? $('#b-files').dataset.worker : URL.createObjectURL(new Blob([$('#b-worker').textContent], { type: 'text/javascript' })), hw = navigator.hardwareConcurrency || 4, N = !full ? 1 : hw >= 8 ? 4 : hw >= 6 ? 3 : hw >= 4 ? 2 : 1;
    for (let i = 0; i < N; i++) { const w = new Worker(url); w.busy = true; w.onmessage = e => { const { id, r, err, prog } = e.data, c = E.cb.get(id); if (!c) return; if (prog !== undefined) { c.prog && c.prog(prog); return; } E.cb.delete(id); w.busy = false; err ? c.no(new Error(err)) : c.ok(r); pump(); }; w.onerror = e => { e.preventDefault(); for (const [k, c] of E.cb) if (c.w === w) { E.cb.delete(k); c.no(new Error('The analysis engine could not start. Check your connection and try again.')); } }; pool.push(w); }
    E.starting = pool;
    await Promise.all(pool.map(w => new Promise((ok, no) => { const id = ++E.n; E.cb.set(id, { ok, no, w }); w.postMessage({ id, job: 'init', d: full ? { wasm: wasm.slice(), models: { btc: btc.slice(), voc: voc.slice(), asr: asr.slice() }, vocab } : { vocab } }); })));
    E.pool = pool; E.starting = null; if (full) { parts_.clear(); got = 0; E.had = true; }
  } catch (e) {
    pool.forEach(w => w.terminate()); E.starting = null; if (e instanceof Cancelled) throw e; got = 0; parts_.clear();
    throw e instanceof TypeError ? new Error('The app could not finish downloading. Check your connection and try again.') : e;
  }
}
function stopPool() { for (const w of [...(E.pool || []), ...(E.starting || [])]) w.terminate(); E.pool = E.starting = null; const waiting = [...E.q.map(j => j.c), ...E.cb.values()]; E.q = []; E.cb.clear(); waiting.forEach(c => c.no(new Cancelled('Cancelled'))); }
function pump() { for (const w of E.pool || []) { if (w.busy) continue; const j = E.q.shift(); if (!j) return; w.busy = true; j.c.w = w; E.cb.set(j.id, j.c); w.postMessage({ id: j.id, job: j.job, d: j.d }, j.tr); } }
const run = (job, d, tr = [], prog) => new Promise((ok, no) => { E.q.push({ id: ++E.n, job, d, tr, c: { ok, no, prog } }); pump(); });

// ---------- analysis ----------
const STEPS = { ...(WEB ? { load: 'Getting the app ready (a one-time download)' } : {}), read: 'Reading the song', chords: 'Hearing the chords and the beat', voice: 'Isolating the voice', words: 'Timing the lyrics' };
function progress(k, f) { const li = $(`#steps li[data-k=${k}]`); if (!li) return; li.className = f >= 1 ? 'done' : 'on'; const now = $('#stepnow'), t = li.querySelector('span').textContent; if (f < 1 && now.textContent !== t) now.textContent = t; li.querySelector('i').style.width = Math.round(Math.min(1, f) * 100) + '%'; }
async function analyse(f, lyrics, title, artist, runId) {
  const items = C.parseLyrics(lyrics), lines = items.filter(i => i.type === 'line').map(i => i.words), sung = lines.length > 0;
  $('#steps').replaceChildren(...Object.entries(STEPS).filter(([k]) => (k === 'load' ? !E.had : sung || k === 'read' || k === 'chords')).map(([k, t]) => el('li', { 'data-k': k }, el('span', {}, t), el('b', {}, el('i')))));
  show('work'); const t0 = performance.now(); progress('read', 0.1);
  const bytes = await f.arrayBuffer(); let buf; try { buf = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes); } catch { throw new Error('This file could not be read as audio. Try a WAV or MP3 export of the song.'); }
  if (buf.duration < 5) throw new Error('That recording is under five seconds long. Choose the full song.');
  if (buf.duration > 900) throw new Error('That recording is over 15 minutes long. Choose a single song.');
progress('read', 0.5); if (runId !== E.run) throw new Cancelled('Cancelled'); if (WEB) { const tot = Object.values(JSON.parse($('#b-files').textContent)).reduce((a, m) => a + m.bytes, 0); onBytes = b => progress('load', Math.min(0.98, b / tot)); onBytes(got); }
  await startPool(true); if (runId !== E.run) { stopPool(); throw new Cancelled('Cancelled'); } progress('load', 1); const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, n = L.length, dur = buf.duration, m = new Float32Array(n); let pk = 0; for (let i = 0; i < n; i++) { m[i] = (L[i] + R[i]) / 2; const a = Math.abs(m[i]); if (a > pk) pk = a; } if (pk < 1e-4) throw new Error('This file is silent.');
  progress('read', 1); progress('chords', 0.05);
  const bt = await run('beats', { m }, [m.buffer]); progress('chords', 0.2); const cp = run('chords', { x: bt.x, tuning: bt.tuning }, [], p => progress('chords', 0.2 + 0.79 * p)).then(r => { progress('chords', 1); return r; }); cp.catch(() => {});
  let lp = null, LT = 0;
  if (sung) {
    const seg = 512 * 1024, sl = seg + 3072, S = Math.ceil((n / 1024 + 1) / 512), v = new Float32Array(n); let done = 0; progress('voice', 0.02);
    const cut = (x, s) => { const o = new Float32Array(sl), a = s * seg - 2048, b = Math.max(0, a), e = Math.min(n, a + sl); if (e > b) o.set(x.subarray(b, e), b - a); return o; };
    await Promise.all(Array.from({ length: S }, async (_, s) => { const l = cut(L, s), r = cut(R, s), { out } = await run('vocal', { L: l, R: r }, [l.buffer, r.buffer]); const a = s * seg - 2048; for (let i = Math.max(0, -a); i < sl && a + i < n; i++) v[a + i] += out[i]; progress('voice', ++done / S); }));
    progress('words', 0.03); const { T, feats } = await run('speechFeats', { x: v }, [v.buffer]); LT = Math.ceil(T / 4) + 1; lp = new Float32Array(LT * 1025).fill(-20); for (let t = 0; t < LT; t++) lp[t * 1025 + 1024] = 0;
    const W = 3000, O = 500, H = W - 2 * O, st = []; for (let s = 0; ; s += H) { st.push(s); if (s + W >= T) break; } let d2 = 0;
    await Promise.all(st.map(async s => { const len = Math.min(W, T - s), last = s + W >= T, f2 = feats.slice(s * 80, (s + len) * 80); const r = await run('speech', { f: f2, T: len }, [f2.buffer]); const a = s ? O / 4 : 0, b = last ? r.n : (W - O) / 4; for (let t = a; t < b && s / 4 + t < LT; t++) lp.set(r.lp.subarray(t * 1025, (t + 1) * 1025), (s / 4 + t) * 1025); progress('words', 0.05 + 0.85 * ++d2 / st.length); }));
  }
  const cr = await cp; A = { probs: cr.probs, T: cr.T, lp, LT, lines };
  const db = C.findDownbeat(cr.probs, cr.T, bt.beats, dur, [4, 3]);
  P = { v: 1, title, artist, lyrics, dur, bpm: bt.bpm, beats: bt.beats, meter: db.meter, phase: db.phase, tuning: bt.tuning, mode: 'rich', shift: 0, capo: 0, size: 1, anchors: [], times: null, chords: [], chart: [] };
  if (sung) await retime(); progress('words', 1); redecode(); const ln = P.chart.filter(b => b.type === 'line'); P.cols = ln.length > 28 && ln.filter(b => b.words.join(' ').length > 42).length < ln.length * 0.1 ? 2 : 1; undo = []; redo = []; P.took = Math.round((performance.now() - t0) / 1000);
}
const items = () => C.parseLyrics(P.lyrics);
async function retime() {
  const lines = items().filter(i => i.type === 'line').map(i => i.words);
  if (A && A.lp) { if (!E.pool) await startPool(false); P.times = (await run('align', { lp: A.lp, T: A.LT, lines, anchors: P.anchors, dur: P.dur })).times.map(r => ({ conf: r.conf, skipped: r.skipped, tapped: r.tapped, words: r.words.map(w => ({ t: w.t, end: w.end })) })); }
  else { const base = lines.map((l, i) => { const o = P.times && P.times[i]; return P.anchors.some(a => a.line === i) || !o ? { conf: -8, skipped: true, words: l.map(() => ({ t: null, end: null })) } : { conf: o.conf, skipped: o.skipped, words: o.words }; }); P.times = C.finishTimes(lines, base, P.anchors, P.dur); }
}
const perBar = () => P.meter === 6 ? 2 : P.meter; // 6/8 is felt, and tracked, as two beats to the bar
function redecode() { const d = C.decodeWithKey(A.probs, A.T, P.beats, P.dur, { mode: P.mode, meter: perBar(), phase: P.phase }); P.chords = d.chords; P.key = d.key; rebuild(false); }
function rebuild(keep = true) { P.chart = buildChart({ items: items(), times: P.times, chords: P.chords, beats: P.beats, meter: perBar(), phase: P.phase, dur: P.dur, old: keep ? P.chart : null }); }

// ---------- history ----------
const snap = () => JSON.stringify(P);
function change(fn, msg) { undo.push(snap()); if (undo.length > 60) undo.shift(); redo = []; fn(); render(); if (msg) toast(msg, true); }
function back(a, b) { if (!a.length) return; b.push(snap()); P = JSON.parse(a.pop()); closePop(); render(); }
let tt; function toast(m, u) { const t = $('#toast'); t.replaceChildren(m, u ? el('button', { onclick: () => { back(undo, redo); t.hidden = true; } }, 'Undo') : ''); t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, 6000); }
const save = () => { try { localStorage.setItem('chordchart.last', JSON.stringify(P)); } catch { /* private window or full: the chart still works */ } };

// ---------- names ----------
const disp = () => P.shift - P.capo, shapeKey = () => ({ r: ((P.key.r + disp()) % 12 + 12) % 12, minor: P.key.minor }), soundKey = () => ({ r: ((P.key.r + P.shift) % 12 + 12) % 12, minor: P.key.minor });
const keyName = k => (C.useFlats(k) ? C.NOTE_F : C.NOTE_S)[k.r] + (k.minor ? 'm' : '');
const name = c => { const f = C.useFlats(shapeKey()); let s = C.chordName(c, disp(), f); if (c.bass !== undefined) s += '/' + (f ? C.NOTE_F : C.NOTE_S)[((c.bass + disp()) % 12 + 12) % 12]; return s; };
const pretty = s => s.replace(/([A-G])#/g, '$1♯').replace(/([A-G])b/g, '$1♭');
const parse = s => { const c = C.parseChord(s.replace(/♯/g, '#').replace(/♭/g, 'b')); if (!c) return null; const u = x => ((x - disp()) % 12 + 12) % 12; c.r = u(c.r); if (c.bass !== undefined) c.bass = u(c.bass); return c; };
const exportable = () => ({ ...P, keyText: keyName(soundKey()), keyShape: keyName(shapeKey()) });

// ---------- render ----------
function show(v) { document.body.dataset.view = v; for (const s of ['start', 'work', 'edit']) $('#' + s).hidden = s !== v; window.scrollTo(0, 0); }
function chip(c, bi) { return el('button', { class: 'ch' + (c.conf < 0.3 ? ' low' : ''), 'data-id': c.id, title: c.conf < 0.3 ? 'Not sure about this one. Click for other options.' : 'Click to change, drag to move' }, pretty(name(c.c))); }
function render() {
  $('#ttl').value = P.title; $('#art').value = P.artist || ''; const k = keyName(soundKey());
  $('#meta').replaceChildren(...[`Key of ${pretty(k)}`, P.capo ? `Capo ${P.capo}, play ${pretty(keyName(shapeKey()))} shapes` : null, `${Math.round(P.bpm)} BPM`, P.meter === 4 ? '4/4' : P.meter === 3 ? '3/4' : '6/8'].filter(Boolean).map(t => el('span', {}, t)));
  $('#keyv').textContent = pretty(k); $('#capo').value = P.capo; $('#mode').value = P.mode; $('#meter').value = P.meter; $('#bpmv').textContent = Math.round(P.bpm) + ' BPM';
  for (const e of document.querySelectorAll('.needsong')) e.disabled = !A;
  const sc = capoScores(P.chords, P.shift), bi = sc.indexOf(Math.max(...sc)), cur = sc[P.capo] || 0, tip = $('#capotip'); if (bi !== P.capo && sc[bi] > cur + 0.15) { tip.hidden = false; tip.textContent = bi ? `Capo ${bi} gives easier shapes` : 'No capo gives easier shapes'; tip.onclick = () => change(() => P.capo = bi); } else tip.hidden = true;
  const sheet = $('#sheet'); sheet.style.setProperty('--fs', P.size); $('#cols').value = P.cols || 1; sheet.dataset.cols = P.cols || 1;
  const bases = P.chart.filter(b => b.type === 'section').map(b => base(b.name));
  sheet.replaceChildren(...P.chart.map((b, bi) => {
    if (b.type === 'gap') return el('div', { class: 'gap' });
    if (b.type === 'section') return el('h3', {}, b.name, bases.filter(x => x === base(b.name)).length > 1 && linesOf(bi).length ? el('button', { class: 'mini', onclick: () => copySection(bi) }, `Copy these chords to every ${base(b.name)}`) : null);
    if (b.type === 'bars') return el('div', { class: 'bars', 'data-b': bi }, ...b.bars.map((x, i) => el('span', { class: 'bar', 'data-t': x.t, 'data-bar': i }, ...(x.chords.length ? x.chords.map(c => chip(c)) : [el('span', { class: 'rest' }, '–')]))));
    const m = slotsOf(b), row = el('div', { class: 'line' + (b.flag ? ' flag' : ''), 'data-b': bi });
    row.append(el('span', { class: 'gut' }, b.tm ? el('button', { class: 'mini', title: 'Play from here', 'aria-label': 'Play from this line', onclick: () => playAt(b.tm[0].t - 0.4) }, '▶') : null));
    b.words.forEach((w, k) => { row.append(el('span', { class: 'w', 'data-slot': 2 * k, 'data-t': b.tm ? b.tm[k].t : null, 'data-e': b.tm ? b.tm[k].end : null }, el('span', { class: 'cs' }, ...(m.get(2 * k) || []).map(c => chip(c))), el('span', { class: 't' }, w))); if (m.has(2 * k + 1)) row.append(el('span', { class: 'w sp', 'data-slot': 2 * k + 1 }, el('span', { class: 'cs' }, ...m.get(2 * k + 1).map(c => chip(c))), el('span', { class: 't' }, '\u00a0'))); });
    if (b.flag) row.append(el('button', { class: 'pill', onclick: () => startTap(b.li) }, b.flag === 'unheard' ? "Couldn't hear this line. Tap it in" : 'Check timing')); return row;
  }));
  const fl = P.chart.filter(b => b.flag); $('#flags').hidden = !fl.length; if (fl.length) $('#flagt').textContent = fl.length === 1 ? '1 line has uncertain timing.' : `${fl.length} lines have uncertain timing.`; $('#flagn').textContent = fl.length === 1 ? 'Tap it in' : 'Tap them in';
  $('#tapall').hidden = !P.chart.some(b => b.type === 'line'); $('#undo').disabled = !undo.length; $('#redo').disabled = !redo.length; words = null; save();
}
const base = n => n.replace(/\s*\d+$/, '').trim();
const linesOf = i => { const o = []; for (let k = i + 1; k < P.chart.length && P.chart[k].type !== 'section'; k++) if (P.chart[k].type === 'line') o.push(P.chart[k]); return o; };
function copySection(i) { const src = linesOf(i), nm = base(P.chart[i].name); let n = 0; change(() => P.chart.forEach((b, k) => { if (k === i || b.type !== 'section' || base(b.name) !== nm) return; linesOf(k).forEach((l, j) => { const s = src[j]; if (!s) return; l.chords = s.chords.map(c => { const slot = Math.min(c.slot, 2 * l.words.length - 1), w = l.tm && l.tm[slot >> 1]; return { ...c, c: { ...c.c }, id: nid(), slot, t: w ? w.t : c.t }; }); l.edited = true; }); n++; })); toast(`Copied to ${n} other ${n === 1 ? nm : nm + ' sections'}.`, true); }

// ---------- chord editing ----------
const find = id => { for (const b of P.chart) { if (b.type === 'line') { const c = b.chords.find(c => c.id == id); if (c) return { b, c, list: b.chords }; } if (b.type === 'bars') for (const x of b.bars) { const c = x.chords.find(c => c.id == id); if (c) return { b, c, list: x.chords, bar: x }; } } return null; };
const focusChord = id => { const e = id && document.querySelector(`#sheet [data-id="${id}"]`); if (e) e.focus({ preventScroll: true }); };
function closePop() { $('#pop').hidden = true; sel = null; document.querySelectorAll('.sel').forEach(e => e.classList.remove('sel')); }
const diatonic = () => { const k = P.key, s = k.minor ? [[0, 'm'], [3, ''], [5, 'm'], [7, 'm'], [7, ''], [8, ''], [10, '']] : [[0, ''], [2, 'm'], [4, 'm'], [5, ''], [7, ''], [9, 'm']]; return s.map(([d, q]) => ({ r: (k.r + d) % 12, q })); };
function openPop(target, ctx) { // ctx: {id} to change a chord, or {b, slot} to add one
  closePop(); const f = ctx.id ? find(ctx.id) : null; if (ctx.id && !f) return; sel = ctx; target.classList.add('sel'); const pop = $('#pop'), old = f ? name(f.c.c) : '';
  const count = f ? all().filter(c => name(c.c) === old).length : 0, every = el('input', { type: 'checkbox', id: 'every' });
  const set = c => { let at = ctx.id; change(() => { if (f) { const list = every.checked ? all().filter(x => name(x.c) === old) : [find(ctx.id).c]; for (const x of list) { x.c = { ...c }; x.conf = 1; } P.chart.forEach(b => (b.type === 'bars' ? b.bars : [b]).forEach(x => { if (x.chords && x.chords.some(c => list.includes(c))) x.edited = true; })); } else { const b = P.chart[ctx.b], w = b.tm && b.tm[ctx.slot >> 1]; b.chords.push({ id: at = nid(), c: { ...c }, alt: [], conf: 1, slot: ctx.slot, t: w ? w.t : null }); b.edited = true; } }); closePop(); focusChord(at); };
  const inp = el('input', { type: 'text', value: pretty(old), placeholder: 'Chord, e.g. Am7', 'aria-label': 'Chord', autocomplete: 'off', spellcheck: 'false' }), bad = el('p', { class: 'bad', hidden: true }, 'That isn’t a chord name. Try G, F♯m7 or D/F♯.');
  const opt = (h, l) => { const seen = new Set([old]), u = l.filter(c => { const n = name(c); if (seen.has(n)) return false; seen.add(n); return true; }); return u.length ? [el('small', {}, h), el('div', { class: 'opts' }, ...u.map(c => el('button', { onclick: () => set(c) }, pretty(name(c)))))] : []; };
  const mv = d => { const c = find(ctx.id).c, b = find(ctx.id).b, mx = 2 * b.words.length - 1, s = Math.max(0, Math.min(mx, c.slot + d)); if (s === c.slot) return; change(() => { const q = find(ctx.id); q.c.slot = s; const w = b.tm && b.tm[s >> 1]; if (w) q.c.t = s % 2 ? w.end : w.t; q.b.edited = true; }); const e = document.querySelector(`[data-id="${ctx.id}"]`); if (e) openPop(e, ctx); };
  pop.replaceChildren(el('form', { onsubmit: e => { e.preventDefault(); const c = parse(inp.value); if (c) set(c); else bad.hidden = false; } }, inp, el('button', { class: 'pri' }, f ? 'Change' : 'Add')), bad,
    ...(count > 1 ? [el('label', { class: 'chk' }, every, `Change all ${count} ${pretty(old)} chords`)] : []), ...(f ? opt('It could also be', f.c.alt || []) : []), ...opt('In this key', diatonic()),
    ...(f ? [el('div', { class: 'acts' }, f.b.type === 'line' ? el('button', { onclick: () => mv(-1), 'aria-label': 'Move left' }, '← Move') : null, f.b.type === 'line' ? el('button', { onclick: () => mv(1), 'aria-label': 'Move right' }, 'Move →') : null, el('button', { class: 'del', onclick: () => { const cs = all(), k = cs.indexOf(find(ctx.id).c), next = cs[k + 1] || cs[k - 1]; change(() => { const q = find(ctx.id); q.list.splice(q.list.indexOf(q.c), 1); (q.bar || q.b).edited = true; }); closePop(); focusChord(next && next.id); } }, 'Remove'))] : []));
  pop.hidden = false; const r = target.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight; pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + scrollX + 'px'; pop.style.top = (r.bottom + h + 8 > innerHeight - 70 && r.top > h + 60 ? r.top - h - 6 : r.bottom + 6) + scrollY + 'px'; if (matchMedia('(pointer:fine)').matches) { inp.focus({ preventScroll: true }); inp.select(); }
}
const all = () => P.chart.flatMap(b => b.type === 'line' ? b.chords : b.type === 'bars' ? b.bars.flatMap(x => x.chords) : []);
let drag = null; const sheet = $('#sheet');
sheet.addEventListener('pointerdown', e => { const c = e.target.closest('.ch'); if (c && c.closest('.line')) { drag = { id: c.dataset.id, x: e.clientX, y: e.clientY, el: c, on: false, pid: e.pointerId }; } });
addEventListener('pointermove', e => { if (!drag) return; if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) { drag.on = true; closePop(); drag.g = drag.el.cloneNode(true); drag.g.classList.add('ghost'); document.body.append(drag.g); document.body.classList.add('dragging'); } if (drag.on) { drag.g.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); const w = document.elementFromPoint(e.clientX, e.clientY)?.closest('.w'); drag.w = w; if (w) w.classList.add('drop'); } });
const dropEnd = ok => { if (!drag) return; const d = drag; drag = null; document.body.classList.remove('dragging'); document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); if (!d.on) return; d.g.remove(); drag0 = Date.now(); if (ok && d.w) { const bi = +d.w.closest('.line').dataset.b, slot = +d.w.dataset.slot; change(() => { const f = find(d.id), b = P.chart[bi]; f.list.splice(f.list.indexOf(f.c), 1); f.b.edited = b.edited = true; f.c.slot = slot; const w = b.tm && b.tm[slot >> 1]; if (w) f.c.t = w.t; b.chords.push(f.c); }); } };
let drag0 = 0; addEventListener('pointerup', () => dropEnd(true)); addEventListener('pointercancel', () => dropEnd(false));
sheet.addEventListener('click', e => { if (Date.now() - drag0 < 250) return; const c = e.target.closest('.ch'); if (c) { openPop(c, { id: c.dataset.id }); return; } const w = e.target.closest('.w'); if (w) openPop(w, { b: +w.closest('.line').dataset.b, slot: +w.dataset.slot }); });
document.addEventListener('pointerdown', e => { if (!$('#pop').hidden && !e.target.closest('#pop') && !e.target.closest('#sheet .ch') && !e.target.closest('#sheet .w')) closePop(); });

// ---------- playback ----------
const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; let words = null, last = [];
function playAt(t) { if (!audio.src) { toast('Add the song file to play it back.'); return; } audio.currentTime = Math.max(0, t); audio.play(); }
function tick() { requestAnimationFrame(tick); if (!P || document.body.dataset.view !== 'edit') return; const t = audio.currentTime; $('#seek').value = t; $('#now').textContent = `${mmss(t)} / ${mmss(P.dur)}`; $('#play').textContent = audio.paused ? '▶' : '❚❚'; $('#play').setAttribute('aria-label', audio.paused ? 'Play' : 'Pause'); if (audio.paused && !tap) return;
  if (!words) words = [...sheet.querySelectorAll('.w[data-t],.bar[data-t]')].map(e => ({ e, t: +e.dataset.t })).sort((a, b) => a.t - b.t); let i = -1; for (let k = 0; k < words.length && words[k].t <= t + 0.05; k++) i = k; const cur = i >= 0 && t - words[i].t < 5 ? [words[i].e] : [];
  if (cur[0] !== last[0]) { last.forEach(e => e.classList.remove('now')); cur.forEach(e => { e.classList.add('now'); const r = e.getBoundingClientRect(); if (r.bottom > innerHeight - 130 || r.top < 110) window.scrollTo({ top: scrollY + r.top - innerHeight * 0.35, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }); last = cur; } }
requestAnimationFrame(tick);
$('#play').onclick = () => audio.src ? (audio.paused ? audio.play() : audio.pause()) : $('#addsong').click(); $('#seek').oninput = e => audio.currentTime = +e.target.value; $('#rate').onchange = e => { audio.preservesPitch = true; audio.playbackRate = +e.target.value; };

// ---------- tap-along ----------
function startTap(li) { if (!audio.src) { toast('Add the song file first, then tap along.'); return; } closePop(); $('#toast').hidden = true; const L = P.chart.filter(b => b.type === 'line'); tap = { L, i: Math.max(0, L.findIndex(b => b.li === li)), marks: [] }; const pv = L[tap.i - 1], s = pv && pv.tm ? pv.tm[0].t - 1 : tap.i ? Math.max(0, (L.slice(0, tap.i).reverse().find(b => b.tm)?.tm[0].t || 0) - 1) : 0; audio.currentTime = Math.max(0, s); audio.play(); $('#tap').hidden = false; drawTap(); $('#tapgo').focus(); }
function drawTap() { const { L, i, marks } = tap, t = k => L[k] ? L[k].words.join(' ') : ''; $('#tapprev').textContent = i ? t(i - 1) : ''; $('#tapcur').textContent = t(i) || 'That was the last line.'; $('#tapnext').textContent = t(i + 1); $('#tapgo').disabled = i >= L.length; $('#tapdone').textContent = marks.length ? `Use ${marks.length} ${marks.length === 1 ? 'tap' : 'taps'}` : 'Cancel'; $('#tapback').disabled = !marks.length; }
function doTap() { if (!tap || tap.i >= tap.L.length || audio.paused) return; tap.marks.push({ line: tap.L[tap.i].li, t: Math.max(0, audio.currentTime - 0.12 * audio.playbackRate) }); tap.i++; drawTap(); }
async function endTap() { const m = tap.marks; tap = null; $('#tap').hidden = true; audio.pause(); if (!m.length) return; undo.push(snap()); redo = []; const set = new Map(P.anchors.map(a => [a.line, a])); m.forEach(a => set.set(a.line, a)); let l = [...set.values()].sort((a, b) => a.line - b.line); const nw = new Set(m.map(a => a.line)); l = l.filter(a => nw.has(a.line) || m.every(q => q.line < a.line ? q.t < a.t : q.t > a.t)); P.anchors = l; toast('Lining the words up to your taps…'); try { await retime(); rebuild(); render(); toast('Timing updated.', true); } catch (e) { P = JSON.parse(undo.pop()); render(); toast('Those taps could not be used: ' + e.message); } }
$('#tapgo').onpointerdown = e => { e.preventDefault(); doTap(); }; $('#tapgo').onclick = e => { if (e.detail === 0) doTap(); }; $('#tapback').onclick = () => { const m = tap.marks.pop(); if (m) { tap.i--; audio.currentTime = Math.max(0, m.t - 3); } drawTap(); $('#tapgo').focus(); }; $('#tapdone').onclick = endTap; $('#tapall').onclick = () => startTap(P.chart.find(b => b.type === 'line')?.li); $('#flagn').onclick = () => { const b = P.chart.find(b => b.flag); startTap(b.li); };
addEventListener('keydown', e => { const typing = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox'; if (tap) { if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) doTap(); } else if (e.key === 'Escape') { tap.marks = []; endTap(); } else if (e.key === 'Backspace') { e.preventDefault(); $('#tapback').click(); } return; } if (e.key === 'Escape') closePop(); if (document.body.dataset.view !== 'edit' || typing) return; if (e.code === 'Space' && !e.target.closest('button')) { e.preventDefault(); $('#play').click(); } if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? back(redo, undo) : back(undo, redo); } if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); back(redo, undo); } });

// ---------- controls ----------
$('#ttl').onchange = e => change(() => P.title = e.target.value.trim()); $('#art').onchange = e => change(() => P.artist = e.target.value.trim());
$('#kd').onclick = () => change(() => P.shift = P.shift <= -11 ? 0 : P.shift - 1); $('#ku').onclick = () => change(() => P.shift = P.shift >= 11 ? 0 : P.shift + 1); $('#capo').onchange = e => change(() => P.capo = +e.target.value);
const edited = () => P.chart.some(b => b.edited || (b.bars && b.bars.some(x => x.edited))), redo_ = fn => { const had = edited(); change(() => { fn(); redecode(); }); toast(had ? 'Chart rebuilt from the song. Your chord edits were replaced.' : 'Chart rebuilt from the song.', true); };
const regrid = () => { const d = C.findDownbeat(A.probs, A.T, P.beats, P.dur, [perBar()]); P.phase = d.phase; };
$('#mode').onchange = e => redo_(() => P.mode = e.target.value); $('#meter').onchange = e => redo_(() => { P.meter = +e.target.value; regrid(); });
$('#half').onclick = () => redo_(() => { P.beats = P.beats.filter((_, i) => i % 2 === P.phase % 2); P.bpm /= 2; regrid(); }); $('#dbl').onclick = () => redo_(() => { P.beats = P.beats.flatMap((b, i, a) => i + 1 < a.length ? [b, (b + a[i + 1]) / 2] : [b]); P.bpm *= 2; regrid(); }); $('#shiftb').onclick = () => redo_(() => P.phase = (P.phase + 1) % perBar());
$('#cols').onchange = e => change(() => P.cols = +e.target.value); $('#undo').onclick = () => back(undo, redo); $('#redo').onclick = () => back(redo, undo); $('#sm').onclick = () => { P.size = Math.max(0.7, P.size - 0.1); render(); }; $('#bg').onclick = () => { P.size = Math.min(1.6, P.size + 0.1); render(); };
const fname = () => (P.title || 'chord chart').replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'chord chart';
function download(n, text, type) { const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: n }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4); }
$('#print').onclick = () => { closePop(); const t = document.title; document.title = fname() + ' - chords'; window.print(); document.title = t; }; $('#copy').onclick = async () => { const t = toText(exportable(), name); try { await navigator.clipboard.writeText(t); } catch { const a = el('textarea', {}, t); document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); } toast('Copied. Paste it with a fixed-width font so the chords stay lined up.'); };
$('#save').onchange = e => { const v = e.target.value; e.target.value = ''; if (v === 'txt') download(fname() + '.txt', toText(exportable(), name), 'text/plain'); if (v === 'cho') download(fname() + '.cho', toChordPro(exportable(), name), 'text/plain'); if (v === 'json') download(fname() + '.chart.json', JSON.stringify(P), 'application/json'); };
$('#new').onclick = () => { tap = null; $('#tap').hidden = true; stopPool(); audio.pause(); closePop(); setFile(null); for (const i of ['#title', '#artist', '#lyrics']) $(i).value = ''; show('start'); offerLast(); };

// ---------- start ----------
function setFile(f) { file = f; $('#fname').textContent = f ? f.name : ''; $('#drop').classList.toggle('has', !!f); $('#go').disabled = !f; if (f && !$('#title').value) $('#title').value = f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim(); }
const warm = () => { if (WEB) IDS.forEach(i => grab(i).catch(() => {})); };
const take = f => { if (!f) return; if (/\.json$/i.test(f.name)) return openProject(f); setFile(f); warm(); };
$('#file').onchange = e => { take(e.target.files[0]); e.target.value = ''; }; for (const n of ['dragover', 'dragenter']) addEventListener(n, e => { e.preventDefault(); $('#drop').classList.add('over'); }); addEventListener('dragleave', e => { if (!e.relatedTarget) $('#drop').classList.remove('over'); }); addEventListener('drop', e => { e.preventDefault(); $('#drop').classList.remove('over'); if (document.body.dataset.view === 'start') take(e.dataTransfer.files[0]); });
const setAudio = f => { if (audio.src) URL.revokeObjectURL(audio.src); audio.src = f ? URL.createObjectURL(f) : ''; if (!f) audio.removeAttribute('src'); $('#addsong').hidden = !!f; $('#seek').max = P.dur; };
$('#addsongf').onchange = e => { const f = e.target.files[0]; if (f) setAudio(f); }; $('#addsong').onclick = () => $('#addsongf').click();
$('#cancel').onclick = () => { E.run++; stopPool(); show('start'); };
$('#go').onclick = async () => { $('#err').hidden = true; const id = ++E.run; try { await analyse(file, $('#lyrics').value, $('#title').value.trim(), $('#artist').value.trim(), id); if (id !== E.run) return; stopPool(); setAudio(file); show('edit'); render(); } catch (e) { if (e instanceof Cancelled || id !== E.run) return; stopPool(); console.error(e); show('start'); $('#err').hidden = false; $('#err').textContent = e.message; } };
const valid = p => p && p.v === 1 && ['chart', 'beats', 'chords', 'anchors'].every(k => Array.isArray(p[k])) && p.key && Number.isFinite(p.key.r) && ['dur', 'bpm', 'meter', 'phase', 'shift', 'capo'].every(k => Number.isFinite(p[k])) && typeof p.lyrics === 'string';
function load(p) { if (!valid(p)) throw new Error('bad'); try { open_(p); } catch (e) { P = null; show('start'); throw e; } }
function open_(p) { P = p; A = null; undo = []; redo = []; let m = 0; all().concat(P.chart).forEach(c => m = Math.max(m, c.id || 0)); bumpId(m); setAudio(null); show('edit'); render(); }
async function openProject(f) { try { load(JSON.parse(await f.text())); } catch { $('#err').hidden = false; $('#err').textContent = 'That isn’t a saved chart from this app.'; } }
function offerLast() { let s = null; try { s = JSON.parse(localStorage.getItem('chordchart.last')); } catch { s = null; } const b = $('#lastb'); b.hidden = !s; if (s) { b.textContent = `Reopen “${s.title || 'Untitled'}”`; b.onclick = () => { try { load(s); } catch { b.hidden = true; } }; } }
$('#about').onclick = () => $('#aboutd').showModal(); $('#aboutx').onclick = () => $('#aboutd').close(); offerLast(); show('start');
if (location.hash === '#debug') window.__app = { get P() { return P; }, get A() { return A; }, text: () => toText(exportable(), name), cho: () => toChordPro(exportable(), name) };
