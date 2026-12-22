/* Steam's packets out of a recording of the game's sound.
 *
 *   node tests/packets/run.mjs --take <recording.wav> --source <what was played.wav>
 *        [--volume 1] [--max-gain 10] [--voice-scale 1] [--avg-gain 0.5] [--tsv packets.tsv]
 *
 * The recording: lossless, 48,000 Hz, one voice, no other sound over it that
 * matters; the source: the file that was played into Steam's microphone, at
 * its own rate. WAV of 16 or 24 bits (ffmpeg -i take.flac take.wav makes one).
 * It prints the phase of Steam's capture steps with each phrase's own vote,
 * the shares of the packets' sizes, and each phrase; --tsv writes a row a
 * packet. Nothing is sent anywhere. tests/packets/README.md says what the
 * figures are worth and when they are worth nothing (steady tones). */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { recoverTake, wavSamples, votesNear, sizesOf } from './take.mjs';

const require = createRequire(import.meta.url);
const { loadEngine } = require('../lib/engine.cjs');
const arg = (name, fallback = null) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const takeFile = arg('--take'), sourceFile = arg('--source');
if (!takeFile || !sourceFile) {
  console.error('node tests/packets/run.mjs --take <recording.wav> --source <source.wav> [--volume 1] [--max-gain 10] [--voice-scale 1] [--avg-gain 0.5] [--tsv packets.tsv]');
  process.exit(2);
}
const read = (file, what) => { const w = wavSamples(new Uint8Array(fs.readFileSync(file))); if (what === 'take' && w.rate !== 48000) { console.error('The recording must be at 48,000 Hz.'); process.exit(2); } return w; };
const take = read(takeFile, 'take'), source = read(sourceFile, 'source');
const number = (name, d) => { const v = Number(arg(name, d)); if (!Number.isFinite(v)) { console.error(`${name} takes a number`); process.exit(2); } return v; };
const options = { volume: number('--volume', 1), maxGain: number('--max-gain', 10), voiceScale: number('--voice-scale', 1), avgGain: number('--avg-gain', 0.5) };
const engine = loadEngine({ codec: await import('../../opus-codec.mjs') });
const r = await recoverTake({ engine, take: take.samples, source: source.samples, rate: source.rate, options });

const near = votesNear(r.votes, r.lead);
console.log(`The capture's phase: ${r.lead} of 750 samples at 24 kHz. ${near} of ${r.votes.length} phrases put it within 20 samples of that on their own (by chance ${(r.votes.length * 50 / 750).toFixed(1)}).`);
const sizes = sizesOf(r.phrases.filter((p) => p.trusted)), n = sizes.reduce((a, b) => a + b, 0);
console.log(`Later packets heard whole in the ${r.phrases.filter((p) => p.trusted).length} trusted phrases: ${n}. Of 1, 2, 3, 4 and 5 frames: ${sizes.map((v) => `${(100 * v / Math.max(1, n)).toFixed(1)}%`).join(', ')}`);
console.log('\nphrase  starts s  frames  measured  packets  pieces missing    fit  over none  trusted');
r.phrases.forEach((p, i) => console.log(`${String(i + 1).padStart(6)}  ${(p.start / 24000).toFixed(3).padStart(8)}  ${String(p.frames).padStart(6)}  ${String(p.measured).padStart(8)}  ${String(p.ends.length).padStart(7)}  ${String(p.jumps.length).padStart(14)}  ${(p.measured ? p.fit.toFixed(1) : '-').padStart(5)}  ${(p.measured ? p.over.toFixed(1) : '-').padStart(9)}  ${p.trusted ? 'yes' : 'no'}`));
console.log('\nfit: how well the packets explain the sound. over none: how much better than no packets do. A phrase that is not trusted is a steady tone, or sound the take does not hold.');
const tsv = arg('--tsv');
if (tsv) {
  const rows = ['phrase\ttrusted\tpacket\tstart_s\tframes\tmeasured'];
  r.phrases.forEach((p, i) => { let from = 0; p.ends.forEach((e, k) => { let m = 0; for (let f = from; f < e; f++) m += p.known[f] ? 1 : 0; rows.push(`${i + 1}\t${p.trusted ? 1 : 0}\t${k + 1}\t${((p.start + from * 480) / 24000).toFixed(4)}\t${e - from}\t${m}`); from = e; }); });
  fs.writeFileSync(tsv, `${rows.join('\n')}\n`);
}
