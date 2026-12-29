import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../src/core.js';
import { buildChart, toChordPro, toText } from '../src/chart.js';

const vocab = JSON.parse(readFileSync(new URL('../models/vocab.json', import.meta.url)));

test('chord names parse and print', () => {
  assert.deepEqual(C.parseChord('F#m7'), { r: 6, q: 'm7' });
  assert.deepEqual(C.parseChord('D/F#'), { r: 2, q: '', bass: 6 });
  assert.equal(C.parseChord('hello'), null);
  assert.equal(C.chordName({ r: 10, q: 'm' }, 0, true), 'Bbm');
});

test('lyrics parsing understands tags and ad-libs', () => {
  const l = C.parseLyrics('[Chorus: big]\nHold on (hold on)\n\n[Guitar Solo]');
  assert.deepEqual(l.map(x => x.type), ['section', 'line', 'blank', 'section']);
  assert.equal(l[0].name, 'Chorus');
  assert.deepEqual(l[1].words.map(w => w.p), [false, false, true, true]);
  assert.deepEqual(C.normWord('24/7'), ['twenty', 'four', 'seven']);
});

test('beat tracker finds a steady tempo', () => {
  const sr = 22050, x = new Float32Array(sr * 40);
  for (let t = 0.3; t < 39; t += 0.5) for (let i = 0; i < 1500; i++) x[Math.round(t * sr) + i] += Math.sin(i * 0.3) * Math.exp(-i / 250);
  const b = C.trackBeats(x);
  assert.ok(Math.abs(b.bpm - 120) < 0.5, `bpm ${b.bpm}`);
  assert.ok(b.steady);
});

test('alignment finds words, and skips a line that is never sung', () => {
  const seg = C.makeSegmenter(vocab), V = vocab.length, T = 400, lp = new Float32Array(T * V).fill(-16);
  for (let t = 0; t < T; t++) lp[t * V + V - 1] = -0.01;
  const say = (word, at) => seg(word).forEach((id, k) => { const t = Math.round(at / 0.04) + k * 2; lp[t * V + id] = -0.01; lp[t * V + V - 1] = -9; });
  say('hello', 2); say('world', 3); say('goodbye', 10);
  const line = s => s.split(' ').map(w => ({ s: w, p: false }));
  const r = C.align(lp, T, V, [line('hello world'), line('nobody ever sang these particular words'), line('goodbye')], seg);
  assert.ok(Math.abs(r[0].words[0].t - 2) < 0.1 && Math.abs(r[0].words[1].t - 3) < 0.1);
  assert.ok(r[1].skipped);
  assert.ok(Math.abs(r[2].words[0].t - 10) < 0.1);
});

test('chart puts a chord over the word sung on its beat', () => {
  const beats = Array.from({ length: 16 }, (_, i) => i * 0.5), w = (t, end) => ({ t, end });
  const chart = buildChart({ items: C.parseLyrics('one two three'), times: [{ conf: -1, words: [w(0, 0.4), w(2.02, 2.4), w(3, 3.4)] }], chords: [{ t: 0, end: 2, r: 7, q: '' }, { t: 2, end: 8, r: 0, q: '' }], beats, meter: 4, phase: 0, dur: 8 });
  const txt = toText({ chart, title: 'T', meter: 4 }, c => C.chordName(c));
  assert.match(txt, /^G +C\none two three$/m);
});

const steady = n => Array.from({ length: n }, (_, i) => i * 0.5);

test('edits to lines and to instrumental bars survive a re-time', () => {
  const w = (t, end) => ({ t, end }), o = { items: C.parseLyrics('one two\nthree four'), chords: [{ t: 0, end: 4, r: 2, q: '' }, { t: 4, end: 16, r: 7, q: '' }], beats: steady(32), meter: 4, phase: 0, dur: 16 };
  const times = d => [{ conf: -1, words: [w(8 + d, 8.4 + d), w(9 + d, 9.4 + d)] }, { conf: -1, words: [w(10 + d, 10.4 + d), w(11 + d, 11.4 + d)] }];
  const a = buildChart({ ...o, times: times(0) }), bars = a.find(b => b.type === 'bars'), line = a.find(b => b.type === 'line');
  bars.bars[0].chords[0].c = { r: 6, q: 'm7' }; bars.bars[0].edited = true;
  line.chords[0].c = { r: 9, q: 'm' }; line.edited = true;
  const b = buildChart({ ...o, times: times(0.1), old: a });
  assert.equal(C.chordName(b.find(x => x.type === 'bars').bars[0].chords[0].c), 'F#m7');
  assert.equal(C.chordName(b.find(x => x.type === 'line').chords[0].c), 'Am');
});

test('tapping a line with nothing to sing does not drag the next line', () => {
  const seg = C.makeSegmenter(vocab), V = vocab.length, T = 700, lp = new Float32Array(T * V).fill(-16);
  for (let t = 0; t < T; t++) lp[t * V + V - 1] = -0.01;
  seg('hello').forEach((id, k) => { const t = 500 + k * 2; lp[t * V + id] = -0.01; lp[t * V + V - 1] = -9; });
  const r = C.align(lp, T, V, [[{ s: '♪', p: false }], [{ s: 'hello', p: false }]], seg, [{ line: 0, t: 15 }]);
  assert.ok(Math.abs(r[1].words[0].t - 20) < 0.1, `hello at ${r[1].words[0].t}`);
});

test('taps move a line to where the person tapped', () => {
  const lines = [[{ s: 'hello', p: false }, { s: 'there', p: false }]], blank = [{ conf: -8, skipped: true, words: [{ t: null }, { t: null }] }];
  const r = C.finishTimes(lines, blank, [{ line: 0, t: 5 }], 20);
  assert.equal(r[0].words[0].t, 5); assert.ok(r[0].words[1].t > 5 && r[0].words[1].t < 6.5);
});

test('downbeat and chords in 3/4, and in 6/8 as two beats to the bar', () => {
  for (const [meter, phase] of [[3, 1], [2, 1]]) {
    const n = 48, beats = steady(n), T = Math.ceil(n * 0.5 / C.FRAME), p = new Float32Array(T * 170).fill(0.0001), roots = [7, 2, 4, 0];
    for (let f = 0; f < T; f++) { const bar = Math.floor((Math.floor(f * C.FRAME / 0.5) - phase) / meter); p[f * 170 + roots[((bar % 4) + 4) % 4] * 14 + 1] = 0.95; }
    const d = C.findDownbeat(p, T, beats, n * 0.5, [meter]); assert.equal(d.phase, phase);
    const c = C.decodeChords(p, T, beats, n * 0.5, { meter, phase }); assert.deepEqual(c.slice(1, 5).map(x => C.chordName(x)), ['G', 'D', 'E', 'C']);
  }
});

test('names survive a parse round trip, and ChordPro puts chords in the words', () => {
  for (const s of ['Bbm7', 'Ebmaj7', 'Absus4', 'Gb7', 'C#m', 'Ddim']) { const c = C.parseChord(s); assert.equal(C.chordName(c, 0, s[1] === 'b'), s); assert.equal(C.chordName({ ...c, r: (c.r + 5) % 12 }, -5, s[1] === 'b'), s); }
  const chart = [{ type: 'section', name: 'Verse' }, { type: 'line', words: ['one', 'two'], chords: [{ slot: 0, t: 0, c: { r: 7, q: '' } }, { slot: 3, t: 1, c: { r: 0, q: '' } }] }];
  assert.match(toChordPro({ chart, title: 'T', meter: 6 }, c => C.chordName(c)), /\{time: 6\/8\}[\s\S]*\{comment: Verse\}\n\[G\]one two \[C\]/);
});

test('ordinary words are not mistaken for headings, and tags alone still give a chart', () => {
  assert.deepEqual(C.parseLyrics('Break\nChorus\nHook:').map(x => x.type), ['line', 'section', 'section']);
  const c = buildChart({ items: C.parseLyrics('[Verse]\n[Chorus]'), times: null, chords: [{ t: 0, end: 16, r: 0, q: '' }], beats: steady(32), meter: 4, phase: 0, dur: 16 });
  assert.deepEqual(c.map(b => b.type), ['section', 'bars']);
});
