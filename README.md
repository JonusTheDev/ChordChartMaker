# Chord Chart Maker

Turn a song and its lyrics into a guitar chord chart, with the chords written over the words.

**[Download the app](https://github.com/JonusTheDev/ChordChartMaker/releases/latest/download/Chord-Chart-Maker.html)** (one 39 MB file). Save it, then open it in Chrome or Edge. Nothing to install, and it works offline.

A website version is coming soon at chordchartmaker.jonusparrish.com.

Everything runs in your browser. The song is never uploaded, and there is no account and no server.

```
[Verse]
G              D
First line of the song
        Em           C
Second line of the song
```

## What it does

- Takes a WAV, MP3 or other audio file, plus the lyrics. `[Verse]` and `[Chorus]` tags are understood.
- Finds the chords, key, tempo and bar lines, and times each word against the singing.
- Lets you fix things quickly: click a chord to change it, drag it to another word, copy one chorus to the others, undo anything.
- Transposes, suggests a capo, and plays the song with the current word highlighted.
- Prints, saves a PDF, copies plain text, and exports ChordPro.
- With no lyrics, makes a bar-by-bar chart.

If a line's timing is wrong, press **Tap along** and tap as each line starts. The words around your taps line up again.

## How well it works

Expect a strong first draft, not a finished chart.

- **Lyric timing:** on 20 English songs from [JamendoLyrics](https://github.com/f90/jamendolyrics), 84% of words landed within 0.3 seconds, averaged per song. Most songs did well. The hardest got 26%. Heavy or unusual vocals are the weak spot, and doubtful lines are flagged.
- **Chords:** on six computer-generated songs with known chords, every root note was right, and 75 to 100% of the time the full chord was right with 7ths included. Accuracy on real recordings has not been measured.
- **Speed:** about 40 seconds for a full song on one CPU core. It uses up to four.

Lyric timing works on English only.

## Build it yourself

Needs Node 20 or later.

```
npm install
npm test
npm run build
```

- `dist/web/` is the website. Any static host works. `npx wrangler deploy` puts it on Cloudflare once you change the name and address in `wrangler.jsonc`.
- `dist/Chord Chart Maker.html` is the whole app in one 39 MB file that works offline. Open it in Chrome or Edge.

## How it works

1. **Chords.** A constant-Q spectrum goes through the BTC chord model. A beat-level Viterbi pass picks the chords, and a second pass leans toward the song's key when the model is torn.
2. **Beat.** A beat tracker finds the tempo. The bar line goes where the most chord changes land.
3. **Lyrics.** Spleeter isolates the voice, and a small speech model scores every 40 ms of it. Since the words are already known, a forced alignment only has to work out when each one is sung. Lines that are never sung can be skipped, and taps act as fixed points.
4. **Chart.** Each chord change goes over the word sung on its beat, or into the gap beside it.

| File | Holds |
|---|---|
| `src/core.js` | Signal processing, beat tracking, chord decoding, lyric alignment |
| `src/chart.js` | Placing chords over words, text and ChordPro export |
| `src/worker.js` | Runs the models in background workers |
| `src/app.js`, `src/index.html` | The interface |
| `tools/` | Scripts that converted and compressed the models |

## Contributing

Issues and pull requests are welcome. The most useful reports say what the chart should have been. Please don't attach songs you don't have the rights to share.

Good places to start: lyric timing in other languages, better 7th chords, and tests on real recordings with known chords.

## License and credits

MIT, see `LICENSE`. The included models have their own licenses and need credit if you reuse them: see `THIRD_PARTY_NOTICES.md`.

Made by Jonus Parrish with Claude.
