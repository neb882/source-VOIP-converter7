/* Steam's packets read out of a recording (tests/packets/): the takes here are
 * the app's own renders on the game's voice queue, of a source made below, so
 * every packet in them is known. No recording is used; what the method does on
 * the owner's is in tests/REFERENCE_2026.md, finding 33.
 *
 *   node tests/packets.verify.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DROP, FRAME24, STEP, STEPS_PRIOR, framesAfter, readChances, fitPackets, bestReads, WAITS } from './packets/recover.mjs';
import { recoverTake, render, clockOf, compare, votesNear, sizesOf, wavSamples } from './packets/take.mjs';

const require = createRequire(import.meta.url);
const { loadEngine } = require('./lib/engine.cjs');
const { speechLike } = require('./lib/signals.cjs');
const engine = loadEngine({ codec: await import('../opus-codec.mjs') });
const Sender = globalThis.TF2SteamSender;

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
}

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Phrases of low-passed noise and of speech-like sound, 1.2 to 5 s long, with pauses that close Steam's gate.
const rate = 48000;
function makeSource() {
  const parts = [], random = mulberry32(5);
  const quiet = (s) => parts.push(new Float32Array(Math.round(s * rate)));
  const noise = (s, level) => {
    const x = new Float32Array(Math.round(s * rate));
    let a = 0, b = 0;
    for (let i = 0; i < x.length; i++) { a += 0.35 * (random() * 2 - 1 - a); b += 0.35 * (a - b); x[i] = level * b * (0.65 + 0.35 * Math.sin(2 * Math.PI * 2.3 * i / rate)); }
    parts.push(x);
  };
  quiet(0.5);
  for (const [kind, seconds, pause] of [['n', 3.1, 0.9], ['s', 4.2, 1.1], ['n', 1.3, 0.8], ['n', 2.2, 1.3], ['s', 5, 0.9], ['n', 1.2, 0.85], ['n', 2.7, 1.2]]) {
    if (kind === 'n') noise(seconds, 0.5); else parts.push(speechLike(seconds, rate, -20));
    quiet(pause);
  }
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => { out.set(p, at); return at + p.length; }, 0);
  return out;
}
const source = makeSource(), options = { volume: 0.15 };
const messagesOf = (log) => log.filter((m) => m.start !== undefined).map((m) => ({ start: m.start, frames: m.last - m.first + 1 }));
const noisy = (x, db, seed) => { const r = mulberry32(seed), g = 10 ** (db / 20) * Math.sqrt(12), y = x.slice(); for (let i = 0; i < y.length; i++) y[i] += g * (r() - 0.5); return y; };

console.log('\n[Packets] The rules the reading rests on, held to the sender model');
{
  const n = [0, 0, 0];
  let reads = 0;
  for (let seed = 1; seed <= 20; seed++) { const c = Sender.createClock({ seed }); for (let i = 0; i < 4000; i++) { const s = c.next().samples / STEP; if (s) { n[s - 1]++; reads++; } } }
  check('the prices of a packet of 1, 2 and 3 steps are the sender\'s own shares, to 0.02', STEPS_PRIOR.every((p, i) => Math.abs(Math.exp(p) - n[i] / reads) < 0.02), n.map((v) => (v / reads).toFixed(4)).join(', '));
  const chances = readChances(Sender);
  let worst = 0;
  for (let t = 0; t < WAITS; t++) { let sum = 0; for (let i = 0; i < 3 * WAITS; i++) sum += Math.exp(chances.chance[t * 3 * WAITS + i]); worst = Math.max(worst, Math.abs(sum - 1)); }
  check('what a read says of the next adds up to 1 for every wait', worst < 1e-9, worst.toExponential(1));
  // The frame counts a packet can end at, against the messages of many draws.
  let all = 0, off = 0;
  const frames = new Set();
  for (let K = 1; K < 400; K++) frames.add(framesAfter(2400, K));
  for (let seed = 1; seed <= 6; seed++) {
    const clock = Sender.createClock({ seed }), s = Sender.createSender({ clock, lead: clock.lead, gate: false }), loud = new Int16Array(24000).fill(9000);
    let sent = 0;
    const got = [];
    for (let i = 0; i < 10; i++) got.push(...s.push(loud));
    for (const m of got) if (m.start !== undefined) { sent += m.last - m.first + 1; all++; if (!frames.has(sent)) off++; }
  }
  check('every message of the sender ends at a frame count the rule allows, and the rule rules out a third of them', all > 500 && off === 0 && frames.size < 0.66 * framesAfter(2400, 399), `${all} messages, ${off} off; ${frames.size} of ${framesAfter(2400, 399)} counts`);
}

console.log('\n[Packets] Takes made by the app on the game\'s queue');
const takes = [];
for (const seed of [3, 11]) {
  const log = [], game = await render(engine, source, rate, { ...options, timeline: 'game', fps: 300, bufferMs: 100, seed }, (o) => o, log);
  const messages = messagesOf(log), lead = Sender.createClock({ seed }).lead;
  const r = await recoverTake({ engine, take: noisy(game.samples, -60, seed), source, rate, options });
  takes.push({ seed, lead, messages, game, r });
  const off = Math.min(Math.abs(r.lead - lead), STEP - Math.abs(r.lead - lead));
  check(`seed ${seed}: the capture's phase is found to about the grid's step of 10`, off <= 10, `${r.lead} for ${lead}`);
  check(`seed ${seed}: most phrases give it on their own, to 20 samples`, votesNear(r.votes, r.lead) >= Math.ceil(0.6 * r.votes.length) && r.votes.length >= 5, `${votesNear(r.votes, r.lead)} of ${r.votes.length}: ${r.votes.join(' ')}`);
  const good = r.phrases.filter((p) => p.trusted), c = compare(good, messages);
  check(`seed ${seed}: at least 5 of the 7 phrases are trusted`, good.length >= 5 && r.phrases.length === 7, r.phrases.map((p) => `${p.fit.toFixed(1)}/${p.over.toFixed(1)}`).join(' '));
  check(`seed ${seed}: the trusted phrases' frame edges are on the packets' own grid`, c.grid >= 0.99 && c.edges > 600, `${(100 * c.grid).toFixed(1)}% of ${c.edges} edges`);
  check(`seed ${seed}: at least 95% of their edges are told right, packet's end or not`, c.right >= 0.95, `${(100 * c.right).toFixed(1)}% right, ${(100 * c.foundShare).toFixed(1)}% of the ends found, ${(100 * c.falseShare).toFixed(1)}% of the others taken for one`);
  const n = sizesOf(good), sum = n.reduce((a, b) => a + b, 0);
  check(`seed ${seed}: later packets of 3 frames are the most common, as in the sender`, sum > 100 && n[2] / sum > 0.45, n.join(', '));
}
check('the two takes\' phases differ, so neither is the reading\'s own habit', Math.abs(takes[0].lead - takes[1].lead) > 40 && takes[0].r.lead !== takes[1].r.lead, `${takes[0].r.lead} and ${takes[1].r.lead}`);

console.log('\n[Packets] What must not be read as packets');
{
  // The same sound on the file's own timing drops nothing: there is nothing to read.
  const plain = await render(engine, source, rate, { ...options, timeline: 'source', seed: 3 });
  const r = await recoverTake({ engine, take: noisy(plain.samples, -60, 3), source, rate, options });
  check('a take with no dropped samples has no trusted phrase: no packets explain each one as well or better', r.phrases.length >= 5 && r.phrases.every((p) => !p.trusted && p.over < 0.5), r.phrases.map((p) => p.over.toFixed(1)).join(' '));
}
{
  // The decoder on a table made by hand: a delay that falls by one dropped sample at each packet's end and nowhere else.
  const frames = 60, bins = frames * 48, table = new Array(bins).fill(null), ends = [];
  for (let K = 2, i = 0; framesAfter(2400, K) < frames; K += i++ % 4 === 2 ? 1 : 2) ends.push(framesAfter(2400, K));
  let at = 500;                                  // delays are whole numbers of a fifth of a dropped sample
  for (let f = 0; f < frames; f++) {
    if (ends.includes(f)) at -= 5;
    const score = new Float64Array(29).fill(-40);
    score[14] = 0;
    table[f * 48] = { m0: at, score };
  }
  const chances = readChances(Sender), b = bestReads(table, 0, frames, 2400, chances);
  check('a table with a step at each packet\'s end gives exactly those ends', ends.length > 15 && b.ends.join(' ') === ends.join(' ') && b.jumps.length === 0, b.ends.join(' '));
  check('and one dropped sample is one 44,100 Hz sample at 48,000 Hz', Math.abs(DROP - 48000 / 44100) < 1e-12 && Math.abs((b.delay[59] - b.delay[0]) + ends.length * DROP) < 1e-9, `${(b.delay[59] - b.delay[0]).toFixed(3)} over ${ends.length} packets`);
  // The same with 40 dropped samples' worth of sound missing at frame 30, as where the queue skips.
  const gap = table.map((row, i) => (row && i >= 30 * 48 ? { ...row, m0: row.m0 - 200 } : row)), g = bestReads(gap, 0, frames, 2400, chances);
  check('a missing piece is reported where it is, and the ends are the same', g.jumps.join() === '30' && g.ends.join(' ') === ends.join(' '), `missing at ${g.jumps.join(' ')}`);
  check('a vote just under 750 is near a phase just over 0', votesNear([745, 5, 20, 40, 380], 2) === 3);
  const quick = fitPackets(table, 0, frames, 2400);
  check('the quick fit counts every frame of it and its running score ends at its score', quick.measured === frames && quick.upTo[frames] === quick.score, quick.score.toFixed(2));
}

console.log('\n[Packets] The recovered packets, sent again by the app\'s sender');
{
  const { r } = takes[0], good = r.phrases.filter((p) => p.trusted), log = [];
  await render(engine, source, rate, { ...options, timeline: 'source' }, (o) => ({ ...o, lead: r.lead, clock: clockOf(r) }), log);
  const again = messagesOf(log), c = compare(good, again, 1);
  check('a render driven by them sends the same packets on the same grid', c.grid > 0.98 && c.right > 0.99, `${(100 * c.grid).toFixed(1)}% of ${c.edges} edges on the grid, ${(100 * c.right).toFixed(1)}% the same`);
}

console.log('\n[Packets] The command');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf2ve-packets-'));
  try {
    const wav = (x, bits) => {
      const bytes = bits / 8, b = Buffer.alloc(44 + x.length * bytes);
      b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * bytes, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
      b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * bytes, 28); b.writeUInt16LE(bytes, 32); b.writeUInt16LE(bits, 34); b.write('data', 36); b.writeUInt32LE(x.length * bytes, 40);
      for (let i = 0; i < x.length; i++) { const v = Math.max(-1, Math.min(1 - 1 / 2 ** (bits - 1), x[i])) * 2 ** (bits - 1); b.writeIntLE(Math.round(v), 44 + i * bytes, bytes); }
      return b;
    };
    const back = wavSamples(new Uint8Array(wav(source.subarray(0, 48000 * 2), 24)));
    let worst = 0;
    for (let i = 0; i < back.samples.length; i++) worst = Math.max(worst, Math.abs(back.samples[i] - source[i]));
    check('a WAV of 24 bits is read to its last step', back.rate === rate && back.samples.length === 96000 && worst <= 2 ** -23, worst.toExponential(1));
    fs.writeFileSync(path.join(dir, 'take.wav'), wav(noisy(takes[0].game.samples, -60, 3), 24));
    fs.writeFileSync(path.join(dir, 'source.wav'), wav(source, 16));
    const run = (...a) => execFileSync(process.execPath, [fileURLToPath(new URL('./packets/run.mjs', import.meta.url)), ...a], { encoding: 'utf8' });
    const out = run('--take', path.join(dir, 'take.wav'), '--source', path.join(dir, 'source.wav'), '--volume', '0.15', '--tsv', path.join(dir, 'p.tsv'));
    const packets = takes[0].r.phrases.reduce((a, p) => a + p.ends.length, 0);
    const phase = Number(/phase: (\d+) of 750/.exec(out)?.[1]), rows = fs.readFileSync(path.join(dir, 'p.tsv'), 'utf8').trim().split('\n');
    check('it prints the phase and writes a row a packet', Math.abs(phase - takes[0].lead) <= 10 && Math.abs(rows.length - 1 - packets) <= 0.03 * packets, `phase ${phase}, ${rows.length - 1} rows for ${packets} packets`);
    const starts = rows.slice(1).map((l) => l.split('\t')).filter((c) => c[2] === '1').map((c) => Number(c[3])), true0 = takes[0].r.phrases.map((p) => p.start / 24000);
    check('each phrase\'s first row starts where the phrase does, in seconds of the source', starts.length === true0.length && starts.every((v, i) => Math.abs(v - true0[i]) < 0.032), starts.join(' '));
    const slow = wav(source.subarray(0, 4800), 16);
    slow.writeUInt32LE(44100, 24);
    fs.writeFileSync(path.join(dir, 'slow.wav'), slow);
    const refused = spawnSync(process.execPath, [fileURLToPath(new URL('./packets/run.mjs', import.meta.url)), '--take', path.join(dir, 'slow.wav'), '--source', path.join(dir, 'source.wav')], { encoding: 'utf8' });
    check('a recording at another rate than 48,000 Hz is refused', refused.status === 2 && /must be at 48,000 Hz/.test(refused.stderr));
    check('it names no file', !out.includes(dir) && !out.includes('take.wav'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
