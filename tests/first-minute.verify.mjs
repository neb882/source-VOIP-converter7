/* The page's first minute (W4-02), without the page: the sample clip
 * (sample-clip.js) and the level finder's arithmetic (mic-level.js), then the
 * two through the engine. The page itself is in tests/browser.verify.js.
 *
 *   node tests/first-minute.verify.mjs
 */
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { loadEngine, sourceRoot } = require('./lib/engine.cjs');
const root = sourceRoot();   // TF2_DIR, or the repository
const Sample = require(path.join(root, 'sample-clip.js')), Level = require(path.join(root, 'mic-level.js'));
const engine = loadEngine({ codec: await import(pathToFileURL(path.join(root, 'opus-codec.mjs')).href), root });

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
}
const db = (v) => 20 * Math.log10(v);
const near = (a, b, by) => Math.abs(a - b) <= by;

console.log('\n[First minute] The sample clip');
const clip = Sample.make(), x = clip.samples;
{
  const again = Sample.make().samples, hash = (v) => crypto.createHash('sha256').update(new Uint8Array(v.buffer)).digest('hex');
  check('it is the same clip every time', hash(x) === hash(again));
  check('9.6 s at 48,000 Hz, every sample a number', clip.rate === 48000 && x.length === 460800 && x.every(Number.isFinite), `${x.length / clip.rate} s`);
  const peak = (from, to) => { let p = 0; for (let i = Math.round(from * clip.rate); i < Math.round(to * clip.rate); i++) p = Math.max(p, Math.abs(x[i])); return p; };
  check('the tune and the sung line both peak at -12 dBFS', near(db(peak(0, 5.4)), Sample.PEAK_DBFS, 0.01) && near(db(peak(6.2, 9.6)), Sample.PEAK_DBFS, 0.01));
  check('the pause of 1.2 s between them is silent, for longer than the gate holds', peak(5.1, 6.3) === 0 && peak(5.05, 5.1) > 0 && peak(6.3, 6.35) > 0);
  let jump = 0;
  for (let i = 1; i < x.length; i++) jump = Math.max(jump, Math.abs(x[i] - x[i - 1]));
  check('no click: the last sample is quiet and no step is over a third of the peak', Math.abs(x[x.length - 1]) < 1e-3 && jump < 0.33 * 10 ** (Sample.PEAK_DBFS / 20), `largest step ${db(jump).toFixed(1)} dBFS`);
  // Pitch: the strongest frequency within a semitone of each note, against the note.
  const toneAt = (from, seconds, f) => { let re = 0, im = 0; const a = Math.round(from * clip.rate), n = Math.round(seconds * clip.rate); for (let i = 0; i < n; i++) { const w = x[a + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)), p = 2 * Math.PI * f * i / clip.rate; re += w * Math.cos(p); im += w * Math.sin(p); } return Math.hypot(re, im); };
  const cents = (from, seconds, note) => { let best = 0, at = 0; for (let c = -95; c <= 95; c += 5) { const v = toneAt(from, seconds, 440 * 2 ** ((note - 69) / 12 + c / 1200)); if (v > best) { best = v; at = c; } } return at; };
  const off = [[0, 69], [1, 72], [2, 74], [3, 76], [6, 72], [8, 67], [11, 69], [14, 64]].map(([i, note]) => cents(i * 0.3 + 0.04, 0.26, note));
  check('the strings are in tune, to 15 cents', off.every((c) => Math.abs(c) <= 15), off.join(', '));
  const sung = [[6.5, 57], [7.05, 60], [7.5, 62], [7.95, 60], [8.6, 57]].map(([t, note]) => cents(t, 0.3, note));
  check('and so is the voice', sung.every((c) => Math.abs(c) <= 15), sung.join(', '));
}

console.log('\n[First minute] The level finder\'s arithmetic');
{
  check('peaks: a half is -6.02 dBFS, silence has none', near(Level.peakDbfs(Float32Array.of(0.1, -0.5, 0.2)), -6.0206, 1e-4) && Level.peakDbfs(new Float32Array(5)) === -Infinity);
  const y = Level.atPeak(Float32Array.of(0.1, -0.5, 0.2), -12);
  check('a sound brought to -12 dBFS peaks there, in a copy', near(Level.peakDbfs(y), -12, 1e-4) && near(y[0] / y[1], -0.2, 1e-6));
  check('a part is scaled by the whole\'s peak, not its own', near(Level.atPeak(Float32Array.of(0.25), -6.0206, 0.5)[0], 0.25, 1e-6));
  check('silence stays silence', Level.atPeak(new Float32Array(3), -6).every((v) => v === 0));
  const rate = 100, long = Float32Array.from({ length: 10000 }, (_, i) => i), piece = Level.PIECE_SECONDS * rate, part = Level.excerpt(long, rate);
  const n = Level.PIECES, from = Array.from({ length: n }, (_, i) => part[i * piece]), step = (10000 - piece) / (n - 1);
  check('a long sound gives eight pieces of 4 s, evenly spread from its start to its end', n === 8 && piece === 400 && part.length === n * piece && from.every((v, i) => Math.abs(v - i * step) <= 0.5) && from.every((v, i) => part[(i + 1) * piece - 1] === v + piece - 1) && part[n * piece - 1] === 9999, from.join(' '));
  // 60 s with 1 s of sound where no evenly spread piece falls, and a second quiet stretch that has nothing to be moved to.
  const sparse = new Float32Array(60 * rate);
  sparse.fill(0.5, 13 * rate, 14 * rate);
  sparse.fill(0.06, 24 * rate, 28 * rate);
  sparse[29 * rate] = 0.5;
  const kept = Level.excerpt(sparse, rate), has = (i, v) => kept.subarray(i * piece, (i + 1) * piece).filter((x) => Math.abs(x - v) < 1e-6).length;
  check('a piece on a quiet spot is moved to the sound of its own eighth, and one within 20 dB of it stays', kept.length === n * piece && has(1, 0.5) === rate && has(3, 0.5) === 0 && has(3, 0.06) === piece && has(5, 0) === piece, Array.from({ length: n }, (_, i) => piece - has(i, 0)).join(' '));
  const edge = new Float32Array(60 * rate);
  edge[7.5 * rate] = edge[60 * rate - 1] = 1;
  edge[52 * rate - 1] = 0.9;
  check('a moved piece stays inside its eighth and the sound', Level.excerpt(edge, rate).length === n * piece && Level.excerpt(edge, rate)[piece] === 1);
  const short = long.subarray(0, n * piece);
  check('one of up to 32 s is taken whole, as a copy', Level.excerpt(short, rate).length === short.length && Level.excerpt(short, rate).buffer !== short.buffer);
  const c = Level.count({ samples: Float32Array.of(1, -0.99, 0.5, 0), frames: 50, gatedFrames: 5 });
  check('clipped and unsent are counted in percent', c.clipped === 50 && c.unsent === 10);
  check('against the volume the render has', Level.count({ samples: Float32Array.of(0.5, 0.2), volume: 0.5, frames: 1, gatedFrames: 0 }).clipped === 50);
  const row = (dbfs, clipped, unsent) => ({ dbfs, clipped, unsent });
  check('the level where little clips and little is lost is chosen', Level.choose([row(-3, 10, 20), row(-9, 1, 20), row(-15, 0, 23), row(-21, 0, 60)]).dbfs === -9);
  check('the sound\'s own pauses, which no level sends, change nothing', Level.choose([row(-3, 10, 70), row(-9, 1, 70), row(-15, 0, 73)]).dbfs === -9);
  check('a percent clipped weighs as much as a percent not sent', Level.choose([row(-3, 6, 20), row(-9, 0, 25)]).dbfs === -9 && Level.choose([row(-3, 4, 20), row(-9, 0, 25)]).dbfs === -3);
  check('levels more than half a percent apart are not as good as each other', Level.choose([row(-9, 0.7, 20), row(-12, 0, 20)]).dbfs === -12);
  check('of levels as good as each other the loudest is chosen', Level.choose([row(-15, 0, 20), row(-12, 0.2, 20), row(-9, 0.4, 20), row(-6, 3, 20)]).dbfs === -9);
  check('no level is chosen where there is none, or where none gets through the gate', Level.choose([]) === null && Level.choose([row(-3, 0, 100), row(-9, 0, 100)]) === null
    && Level.choose([row(-3, 0, 99), row(-9, 0, 100)]).dbfs === -3);
  const low = { samples: Float32Array.of(0.4, 0.4, 0.4, 0.4), frames: 1, gatedFrames: 0 };
  check('what clips at the microphone is counted, with the capture\'s gain, though the render stays under the clip', Level.count({ ...low, played: Float32Array.of(0.3, 0.2, 0.1, 0), micGain: 4 }).clipped === 25
    && Level.count({ ...low, played: Float32Array.of(0.3, 0.2, 0.1, 0) }).clipped === 0 && Level.count({ ...low, played: Float32Array.of(1, 1, 0, 0) }).clipped === 0 && Level.count({ ...low, played: Float32Array.of(1.02, 0, 0, 0) }).clipped === 25);
  check('what clips in both places is counted once', Level.count({ samples: Float32Array.of(1, 1, 0, 0), frames: 1, gatedFrames: 0, played: Float32Array.of(1.5, 0, 0, 0) }).clipped === 50);
  check('a level over full scale is never suggested, however good its counts', Level.choose([row(6, 0, 20), row(-3, 2, 20), row(-9, 5, 20)]).dbfs === -3 && Level.choose([row(6, 0, 20), row(-3, 0, 100)]) === null);
  check('a sample 3% under the ceiling is not counted as clipped', Level.count({ samples: Float32Array.of(0.97, 0.981), frames: 1, gatedFrames: 0 }).clipped === 50);
}

console.log('\n[First minute] Both through the engine');
{
  const at = async (samples, options = {}) => {
    const r = await engine.audio.process({ sampleRate: clip.rate, length: samples.length, numberOfChannels: 1, getChannelData: () => samples }, { codec: 'steam', timeline: 'source', ...options });
    const v = new DataView(await r.blob.arrayBuffer()), out = new Float32Array((v.byteLength - 44) / 2);
    for (let i = 0; i < out.length; i++) out[i] = v.getInt16(44 + i * 2, true) / 32768;
    return { ...Level.count({ samples: out, frames: r.codecInfo.frames, gatedFrames: r.codecInfo.gatedFrames }), spurts: r.codecInfo.spurts, frames: r.codecInfo.frames, gated: r.codecInfo.gatedFrames };
  };
  const own = await at(x);
  check('the clip is two phrases through Steam\'s gate, and its render clips a little', own.spurts === 2 && own.clipped > 1 && own.clipped < 10, `${own.spurts} phrases, ${own.clipped.toFixed(1)}% clipped, ${own.unsent.toFixed(1)}% not sent`);
  const loud = await at(Level.atPeak(x, -3)), quiet = await at(Level.atPeak(x, -24)), silent = await at(Level.atPeak(x, -60));
  check('louder clips more and quieter loses more', loud.clipped > 2 * own.clipped && quiet.unsent > 2 * own.unsent && quiet.clipped < 0.5, `${loud.clipped.toFixed(1)}% clipped at -3 dBFS, ${quiet.unsent.toFixed(1)}% not sent at -24`);
  check('at -60 dBFS the gate sends nothing, which is what the page\'s line rests on', silent.gated === silent.frames && silent.frames > 0, `${silent.gated} of ${silent.frames} frames`);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
