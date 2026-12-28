import * as C from './core.js';
import * as ort from 'onnxruntime-web/wasm';
const sess = {}; let models = {}, seg = null;
async function model(n) { if (!sess[n]) { sess[n] = await ort.InferenceSession.create(models[n], { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }); delete models[n]; } return sess[n]; }
const J = {
  init(d) { ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false; ort.env.logLevel = 'error'; ort.env.wasm.wasmBinary = d.wasm; models = d.models; seg = C.makeSegmenter(d.vocab); return {}; },
  beats({ m }) { const x = C.resample(m, 44100, 22050), b = C.trackBeats(x); return { x, bpm: b.bpm, beats: b.beats, steady: b.steady, env: b.env, fps: b.fps, off: b.off, tuning: C.estimateTuning(x) }; },
  async chords({ x, tuning }, id) {
    const s = await model('btc'), { T, feats } = C.cqtFeatures(x, tuning), W = 108, B = 144, p = new Float32Array(T * 170);
    for (let a = 0; ; a += 54) { const buf = new Float32Array(W * B), v = Math.min(W, T - a); buf.set(feats.subarray(a * B, (a + v) * B)); const o = (await s.run({ features: new ort.Tensor('float32', buf, [1, W, B]) })).probs.data, last = a + W >= T, k0 = a ? 27 : 0, k1 = last ? v : 81; p.set(o.subarray(k0 * 170, k1 * 170), (a + k0) * 170); postMessage({ id, prog: Math.min(1, (a + 54) / T) }); if (last) break; }
    return { T, probs: p };
  },
  async vocal({ L, R }) { const s = await model('voc'), { mag, sp } = C.vocalSpec(L, R); const y = (await s.run({ x: new ort.Tensor('float32', mag, [2, 1, 512, 1024]) })).y.data; return { out: C.vocalSynth(mag, sp, y) }; },
  speechFeats({ x }) { return C.fbank(C.resample(x, 44100, 16000)); },
  async speech({ f, T }) { // f: T x 80 raw log-mel; normalised per window
    const s = await model('asr'), B = 80, a = new Float32Array(T * B);
    for (let b = 0; b < B; b++) { let m = 0, v = 0; for (let t = 0; t < T; t++) m += f[t * B + b]; m /= T; for (let t = 0; t < T; t++) v += (f[t * B + b] - m) ** 2; v = Math.sqrt(v / T) + 1e-5; for (let t = 0; t < T; t++) a[b * T + t] = (f[t * B + b] - m) / v; }
    const o = await s.run({ audio_signal: new ort.Tensor('float32', a, [1, B, T]), length: new ort.Tensor('int64', BigInt64Array.from([BigInt(T)]), [1]) }, ['logprobs']); return { lp: new Float32Array(o.logprobs.data), n: o.logprobs.dims[1] };
  },
  align({ lp, T, lines, anchors, dur }) { return { times: C.finishTimes(lines, C.align(lp, T, 1025, lines, seg, anchors), anchors, dur) }; },
};
onmessage = async e => { const { id, job, d } = e.data; try { const r = await J[job](d, id), tr = Object.values(r).filter(v => v && v.buffer instanceof ArrayBuffer).map(v => v.buffer); postMessage({ id, r }, tr); } catch (x) { postMessage({ id, err: String(x && x.message || x) }); } };
