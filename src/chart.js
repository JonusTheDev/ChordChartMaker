// Turns timed chords + timed lyrics into a chart, and the chart into text. No DOM.
import { chordName } from './core.js';
const same = (a, b) => a && b && a.r === b.r && a.q === b.q && a.bass === b.bass && a.txt === b.txt;
const INST = /intro|instr|solo|break|interlude|outro|drop|build|riff|ending|end\b|fade|jam/i;
let uid = 1; export const nid = () => uid++; export const bumpId = n => { uid = Math.max(uid, n + 1); };

export function barLines(beats, meter, phase) { const o = []; for (let i = phase % meter; i < beats.length; i += meter) o.push(i); return o; }

export function buildChart({ items, times, chords, beats, meter, phase, dur, old }) {
  if (!items.some(i => i.type === 'line')) items = []; // only [tags], or nothing: a bar-by-bar chart
  // merge repeats, drop "no chord" stretches from the list of changes
  const ch = []; for (const c of chords) { if (c.r < 0) continue; const l = ch[ch.length - 1]; if (l && same(l, c) && c.t - l.end < 0.01) l.end = c.end; else ch.push({ ...c }); }
  const at = t => { let r = null; for (const c of ch) if (c.t <= t + 0.05) r = c; else break; return r; };
  const per = t => { let i = beats.findIndex(b => b > t); if (i < 1) i = 1; return beats.length > 1 ? beats[Math.min(i, beats.length - 1)] - beats[Math.min(i, beats.length - 1) - 1] : 0.5; };
  const bars = barLines(beats, meter, phase).map((b, i, a) => ({ t: beats[b], e: i + 1 < a.length ? beats[a[i + 1]] : Math.min(dur, beats[b] + per(beats[b]) * meter) }));
  const mk = (c, extra = {}) => ({ id: nid(), c: { r: c.r, q: c.q }, alt: c.alt || [], conf: c.conf ?? 1, t: c.t, ...extra });
  const lines = []; let li = 0;
  for (const it of items) if (it.type === 'line') { const r = times && times[li]; const ok = r && r.words.some(w => w.t !== null); lines.push({ li, words: it.words.map(w => w.s), tm: ok ? r.words : null, conf: r ? r.conf : -8, skipped: !ok, tapped: !!(r && r.tapped), chords: [] }); li++; }
  const live = lines.filter(l => l.tm), flat = []; for (const l of live) l.tm.forEach((w, k) => flat.push({ l, k, s: w.t, e: w.end }));
  // instrumental stretches
  const gaps = []; const gap = (a, b, key, min) => { const p = per(a), bs = bars.filter(x => x.t >= a - 0.5 * p && x.e <= b + 0.6 * p); if (bs.length >= min) gaps.push({ key, bs, a: bs[0].t, b: bs[bs.length - 1].e }); };
  if (live.length) { gap(0, live[0].tm[0].t, 'start', 1); for (let i = 1; i < live.length; i++) { const p = live[i - 1].tm; gap(p[p.length - 1].end, live[i].tm[0].t, live[i].li, 2); } const z = live[live.length - 1].tm; gap(z[z.length - 1].end + 0.3, dur, 'end', 2); }
  else gap(0, dur, 'all', 1);
  const barRow = g => { const o = []; let any = false; for (const b of g.bs) { const cs = []; const a = at(b.t + 0.05); if (a && a.end > b.t + 0.1) { cs.push(mk(a, { t: b.t })); } for (const c of ch) if (c.t > b.t + 0.1 && c.t < b.e - 0.1) cs.push(mk(c)); const m = myBar(b.t); if (cs.length || m) any = true; o.push(m || { t: b.t, chords: cs }); } const blank = b => !b.chords.length && !b.edited; while (o.length && blank(o[o.length - 1])) o.pop(); while (o.length && blank(o[0])) o.shift(); return any ? o : null; };
  // place each change over a word. slot 2k = on word k, 2k+1 = in the space after word k
  for (const c of ch) {
    if (gaps.some(g => c.t >= g.a - 0.1 && c.t < g.b - 0.1) || !flat.length) continue;
    const b = per(c.t); let best = null, bd = 9; for (const w of flat) { const d = w.s - c.t; if (d >= -0.5 * b && d <= 0.5 * b) { const cost = d < 0 ? -d : d * 1.15; if (cost < bd) { bd = cost; best = w; } } }
    if (best) { best.l.chords.push(mk(c, { slot: 2 * best.k })); continue; }
    let pi = -1; for (let i = 0; i < flat.length && flat[i].s < c.t; i++) pi = i; const p = flat[pi], n = flat[pi + 1];
    if (n && (!p || p.l !== n.l) && n.s - c.t <= 1.05 * b) n.l.chords.push(mk(c, { slot: 0 })); else if (p) p.l.chords.push(mk(c, { slot: 2 * p.k + 1 })); else if (n) n.l.chords.push(mk(c, { slot: 0 }));
  }
  for (const l of live) { // one chord may sit on a word; later ones move into the space after it
    l.chords.sort((a, b) => a.t - b.t); const used = new Set(); l.chords.forEach(c => { while (used.has(c.slot) && c.slot % 2 === 0) c.slot++; used.add(c.slot); }); }
  for (const l of live) l.chords = l.chords.filter((c, i, a) => !i || !same(c.c, a[i - 1].c));
  const out = [], gmap = new Map(gaps.map(g => [g.key, g])); let hold = [], first = true, fresh = true; let n = 0;
  const inst = g => { const b = barRow(g); if (b) out.push({ type: 'bars', id: nid(), bars: b }); return !!b; };
  const flush = (g, dflt) => { if (g) { const k = hold.findIndex(h => INST.test(h.name)); if (k >= 0) { out.push(...hold.slice(0, k + 1)); inst(g); out.push(...hold.slice(k + 1)); } else { const i = out.length; if (inst(g)) out.splice(i, 0, { type: 'section', id: nid(), name: dflt, auto: true }); out.push(...hold); } } else out.push(...hold); if (hold.length || g) fresh = true; hold = []; };
  const mine = (old || []).filter(b => b.type === 'bars').flatMap(b => b.bars).filter(b => b.edited), myBar = t => mine.find(b => Math.abs(b.t - t) < 0.1);
  const keep = new Map((old || []).filter(b => b.type === 'line' && b.edited).map(b => [b.li, b]));
  for (const it of items) {
    if (it.type === 'section') { hold.push({ type: 'section', id: nid(), name: it.name }); continue; } if (it.type === 'blank') { if (!hold.length) hold.push({ type: 'gap', id: nid(), name: '' }); continue; }
    const l = lines[n++]; flush(first && l.tm ? gmap.get('start') : gmap.get(l.li), first ? 'Intro' : 'Instrumental'); if (l.tm) first = false;
    const lead = l.tm && l.chords.length && l.chords[0].t - l.tm[0].t <= 1.1 * per(l.tm[0].t); // words before the first downbeat are a pickup: no chord over them
    if (l.tm && !lead && (fresh || !l.chords.length) && !l.chords.some(c => c.slot === 0)) { const a = at(l.tm[0].t + 0.05); if (a && a.end > l.tm[0].t) { if (l.chords.length && same(l.chords[0].c, a)) l.chords.shift(); l.chords.unshift(mk(a, { slot: 0, t: l.tm[0].t })); } }
    if (l.tm) fresh = false; const k = keep.get(l.li), same_ = k && k.words.join(' ') === l.words.join(' ');
    out.push({ type: 'line', id: nid(), li: l.li, words: l.words, tm: l.tm, chords: same_ ? k.chords : l.chords, edited: !!same_, flag: l.tapped ? '' : l.skipped ? 'unheard' : l.conf < -6.1 ? 'unsure' : '' });
  }
  flush(gmap.get('end') || gmap.get('all'), gmap.get('all') ? 'Song' : 'Outro');
  // tidy: blank gaps next to section headings are redundant
  return out.filter((b, i) => !(b.type === 'gap' && (i === 0 || i === out.length - 1 || out[i + 1].type === 'section' || out[i - 1].type === 'section' || out[i + 1].type === 'gap')));
}

export function slotsOf(b) { const m = new Map(); for (const c of [...b.chords].sort((x, y) => x.slot - y.slot || x.t - y.t)) { if (!m.has(c.slot)) m.set(c.slot, []); m.get(c.slot).push(c); } return m; }
export function toText(p, name) {
  const o = []; head(p).forEach(l => o.push(l)); o.push('');
  for (const b of p.chart) {
    if (b.type === 'gap') o.push(''); else if (b.type === 'section') { if (o[o.length - 1] !== '') o.push(''); o.push(`[${b.name}]`); }
    else if (b.type === 'bars') for (let i = 0; i < b.bars.length; i += 4) o.push('| ' + b.bars.slice(i, i + 4).map(x => x.chords.map(c => name(c.c)).join(' ') || '-').join(' | ') + ' |');
    else {
      let u = '', d = ''; const m = slotsOf(b);
      b.words.forEach((w, k) => { const on = m.get(2 * k), af = m.get(2 * k + 1); if (on) { const min = u.trimEnd().length ? u.trimEnd().length + 1 : 0; const col = Math.max(d.length, min); d = d.padEnd(col); u = u.padEnd(col) + on.map(c => name(c.c)).join(' '); } d += w + ' '; if (af) { const col = Math.max(d.length, u.trimEnd().length + 1); const s = af.map(c => name(c.c)).join(' '); u = u.padEnd(col) + s; if (k < b.words.length - 1) d = d.padEnd(col + s.length + 1); } });
      if (u.trim()) o.push(u.trimEnd()); o.push(d.trimEnd());
    }
  }
  return o.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
const head = p => [p.title || 'Untitled', [p.artist, p.keyText && 'Key: ' + p.keyText, p.capo ? 'Capo ' + p.capo : '', p.bpm ? Math.round(p.bpm) + ' BPM' : '', p.meter === 4 ? '4/4' : p.meter === 3 ? '3/4' : '6/8'].filter(Boolean).join('   ')];
export function toChordPro(p, name) {
  const o = [`{title: ${p.title || 'Untitled'}}`]; if (p.artist) o.push(`{artist: ${p.artist}}`); if (p.keyShape) o.push(`{key: ${p.keyShape}}`); if (p.capo) o.push(`{capo: ${p.capo}}`); if (p.bpm) o.push(`{tempo: ${Math.round(p.bpm)}}`); o.push(`{time: ${p.meter === 4 ? '4/4' : p.meter === 3 ? '3/4' : '6/8'}}`, '');
  for (const b of p.chart) {
    if (b.type === 'gap') o.push(''); else if (b.type === 'section') o.push('', `{comment: ${b.name}}`);
    else if (b.type === 'bars') for (let i = 0; i < b.bars.length; i += 4) o.push('| ' + b.bars.slice(i, i + 4).map(x => x.chords.map(c => `[${name(c.c)}]`).join(' ') || '-').join(' | ') + ' |');
    else { const m = slotsOf(b); o.push(b.words.map((w, k) => (m.get(2 * k) || []).map(c => `[${name(c.c)}]`).join('') + w + (m.has(2 * k + 1) ? ' ' + m.get(2 * k + 1).map(c => `[${name(c.c)}]`).join(' ') : '')).join(' ')); }
  }
  return o.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}
const EASY = new Set(['C', 'A', 'G', 'E', 'D', 'Am', 'Em', 'Dm', 'E7', 'A7', 'D7', 'G7', 'C7', 'B7', 'Am7', 'Em7', 'Dm7', 'Cmaj7', 'Fmaj7', 'Gmaj7', 'Dmaj7', 'Amaj7', 'Dsus4', 'Asus4', 'Esus4', 'Dsus2', 'Asus2', 'Gsus4', 'Csus2']);
export function capoScores(chords, shift) { return Array.from({ length: 8 }, (_, k) => { let e = 0, t = 0; for (const c of chords) if (c.r >= 0) { const d = c.end - c.t; t += d; if (EASY.has(chordName(c, shift - k))) e += d; } return t ? e / t - k * 0.012 : 0; }); }
