# Steam's packets out of a recording

A SourceTV demo holds Steam's voice packets. A recording of the game's sound does not, but it holds their mark: the
game leaves out one 44,100 Hz sample of every packet it plays (read; finding 24 of
[REFERENCE_2026.md](../REFERENCE_2026.md)). At each packet's start the voice comes 1.09 samples earlier against its
source, at 48,000 Hz. The tool here finds those steps and so says which 20 ms frames came in one packet. Finding 33
holds the figures.

```sh
node tests/packets/run.mjs --take recording.wav --source played.wav --volume 0.15 --tsv packets.tsv
```

- **The recording** is lossless, at 48,000 Hz, with one voice in it. MP3 is not good enough (inferred: it moves sound
  by more than a sample).
- **The source** is the file that was played into Steam's microphone, at its own rate.
- **The settings** are those of the game the recording was made in: `--volume`, `--max-gain`, `--voice-scale` and
  `--avg-gain` are its `volume`, `voice_maxgain`, `voice_scale` and `voice_avggain`.
- Both files are WAV of 16 or 24 bits. `ffmpeg -i take.flac take.wav` makes one.

It prints:

- **The capture's phase:** where Steam's 31.25 ms capture steps lie against the source, 0 to 749 samples at
  24,000 Hz, with how many phrases give the same number by themselves. If few more agree than chance gives, the
  recording does not carry the packets and nothing below that line means anything.
- **The sizes of the packets** after each phrase's first, over the phrases it trusts.
- **A row for each phrase:** when it starts, its frames, how many of them could be measured, its packets, the pieces
  that are missing (the queue skipped, or the sound is ambiguous), and the two figures the trust rests on.

`--tsv` writes a row for each packet. Nothing is sent anywhere.

## When not to believe it

A phrase is trusted when the packets explain its sound well (`fit` of −5 or more) and better than no packets do
(`over none` of 1 or more). Both limits are chosen, on two recordings whose packets are known. What fails them:

- **A steady tone.** Its sound repeats, so many delays fit it alike.
- **A sweep and very quiet sound**, for the most part.
- **A phrase the recording does not hold**, or one with another sound over it.

It does not say when Steam closed a phrase. That falls in silence, where a recording shows nothing, and it is what
decides whether the next phrase starts early (finding 33).

## The files

| File | What it is |
| --- | --- |
| `recover.mjs` | the reading itself: the delay's track, the score of each delay, the best packets |
| `take.mjs` | the runs of the app's own render and sender round it: the phase, the phrases, and a clock that sends recovered packets again |
| `run.mjs` | the command |
| `../packets.verify.mjs` | the suite, on takes the app makes of a source generated in the test |
