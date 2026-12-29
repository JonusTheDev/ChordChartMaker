# Third-party notices

Chord Chart Maker's own code is MIT licensed (see `LICENSE`). It includes these works, which keep their own licenses.

| What | Used for | License | Changes made here |
|---|---|---|---|
| [BTC](https://github.com/jayg996/BTC-ISMIR19), Jonggwon Park et al. | Hearing chords (`models/btc.onnx.gz`) | MIT, `licenses/BTC.txt` | Converted to ONNX with `tools/convert_btc.py`, weights reduced to 8 bits |
| [Spleeter](https://github.com/deezer/spleeter), Deezer | Isolating the voice (`models/voc.onnx.gz`) | MIT, `licenses/Spleeter.txt` | From the ONNX conversion by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), weights reduced to 8 bits |
| [stt_en_conformer_ctc_small](https://huggingface.co/nvidia/stt_en_conformer_ctc_small), NVIDIA NeMo | Timing the lyrics (`models/asr.onnx.gz`, `models/vocab.json`) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | From the 8-bit ONNX conversion by sherpa-onnx, one further tensor reduced to 8 bits, vocabulary stored as JSON |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime), Microsoft | Running the models in the browser | MIT, `licenses/ONNX-Runtime.txt`. It includes other open source work: `static/onnxruntime-notices.txt` | None |

Two of the models were converted to ONNX by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), Apache 2.0, `licenses/sherpa-onnx.txt`.

The chord-model preparation (feature settings and overlapping windows) was informed by [ChordWave](https://github.com/ichinaski/chordwave), MIT, `licenses/ChordWave.txt`.
