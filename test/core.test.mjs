import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../src/core.js';
import { buildChart, toText } from '../src/chart.js';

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
