// Builds the website (dist/web) and the single-file offline app (dist/Chord Chart Maker.html).
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const read = p => readFileSync(new URL(p, import.meta.url));
const text = p => read(p).toString('utf8');
const out = new URL('dist/', import.meta.url).pathname, web = out + 'web/';
rmSync(out, { recursive: true, force: true }); mkdirSync(web + 'm', { recursive: true });

// Workers have to be classic scripts: Chrome refuses module workers made from a blob on file://.
// ONNX Runtime reads import.meta.url, so it is swapped for the worker's own address.
const bundle = async f => {
  const r = await build({ entryPoints: [new URL('src/' + f, import.meta.url).pathname], bundle: true, minify: true, write: false, format: 'iife', target: 'es2022', charset: 'ascii', define: { 'import.meta.url': '__u' }, banner: { js: 'var __u=self.location.href;' } });
  return r.outputFiles[0].text.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
};
const fill = (html, map) => Object.entries(map).reduce((h, [k, v]) => { const m = `/*${k}*/`; if (!h.includes(m)) throw new Error('missing ' + m); return h.replace(m, () => v); }, html);
const esc = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').trim().replaceAll('\n\n', '<br><br>');

const html = text('src/index.html'), app = await bundle('app.js'), worker = await bundle('worker.js');
const vocab = text('models/vocab.json').replaceAll('<', '\\u003c');
const licenses = ['BTC', 'Spleeter', 'ONNX-Runtime', 'ChordWave'].map(n => `<b>${n}</b><br><br>${esc(text(`licenses/${n}.txt`))}`).join('<br><br>');
const blobs = {
  wasm: gzipSync(read('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'), { level: 9 }),
  btc: read('models/btc.onnx.gz'), voc: read('models/voc.onnx.gz'), asr: read('models/asr.onnx.gz'),
};

// One file, everything inside.
writeFileSync(out + 'Chord Chart Maker.html', fill(html, {
  LICENSES: licenses, VOCAB: vocab, WORKER: worker, APP: app,
  BLOBS: Object.entries(blobs).map(([n, d]) => `<script type="text/plain" id="b-${n}">${d.toString('base64')}</script>`).join('\n'),
}));

// Website: small page, models as separate files with content-hashed names so browsers can keep them.
const put = (name, ext, data) => { const f = `m/${name}.${createHash('sha256').update(data).digest('hex').slice(0, 10)}.${ext}`; writeFileSync(web + f, data); return '/' + f; };
const files = Object.fromEntries(Object.entries(blobs).map(([n, d]) => ['b-' + n, { url: put(n, 'bin', d), bytes: d.length }]));
const swap = (h, a, b) => { if (!h.includes(a)) throw new Error('missing ' + a); return h.replace(a, () => b); };
let page = html;
page = swap(page, '<html lang="en">', '<html lang="en" data-web="1">');
page = swap(page, '<link rel="icon" href="data:,">', '<link rel="icon" href="/icon.svg" type="image/svg+xml">');
page = swap(page, 'Everything runs inside this file. No song or lyric leaves the computer, and it works offline.', 'Everything runs in your browser. Your song and lyrics are never uploaded.');
page = swap(page, '<script type="text/plain" id="b-worker">/*WORKER*/</script>', `<script type="application/json" id="b-files" data-worker="${put('worker', 'js', worker)}">${JSON.stringify(files)}</script>`);
page = swap(page, '<script>/*APP*/</script>', `<script src="${put('app', 'js', app)}"></script>`);
writeFileSync(web + 'index.html', fill(page, { LICENSES: licenses, VOCAB: vocab, BLOBS: '' }));
cpSync(new URL('static/', import.meta.url).pathname, web, { recursive: true });

for (const f of [out + 'Chord Chart Maker.html', ...Object.values(files).map(f => web + f.url.slice(1))]) console.log((statSync(f).size / 1e6).toFixed(1).padStart(6), 'MB', f.slice(out.length));
