/* How Steam packs voice, counted in SourceTV demos: how many 20 ms frames each
 * message holds, how many ticks lie between messages, the silence records and
 * the frames lost before the server.
 *
 *   node tests/demovoice/packet-stats.mjs <demo> [<demo> ...] [--each] [--model] [--fps 294] [--json]
 *
 * It reads packet numbers only. Nothing is decoded to sound and nothing is
 * written, and what it prints holds no SteamID, player's or server's name or
 * file name: demos are numbered in the order given. So it can be run on
 * anyone's demo and its figures quoted.
 *
 * What is counted, for each speaker of Steam voice at 24,000 Hz:
 *   - an opening: a message with sound that follows an end marker, or the first
 *     one, or one more than OPEN_TICKS after the last (its end marker was lost);
 *   - a later message: any other with sound;
 *   - a gap: the ticks from one message with sound to the next later one;
 *   - lost frames: numbers skipped between a message and the next later one.
 * SourceTV writes several messages on one tick at some servers' settings, so a
 * gap says when it wrote a message, not when the player's packet came. The
 * last lines say how many gaps are 0, and how many are even.
 *
 * --model holds the order of the later messages' sizes to the app's own sender
 * (steam-sender.js) on three of its clock's settings: each run of three
 * messages is counted, and the distance is half the summed difference of the
 * shares, 0 where the two agree and 1 where they share no run. The sender is
 * given phrases as long as the demo's own with pauses between them, its gate
 * on: the sizes after an opening and at a phrase's end are not those of
 * unbroken sound, so a sender that never pauses is no measure for a player who
 * does. Two figures say what a distance is worth: the sender's own draws, each
 * from the rest (the least a distance can be read as), and the same messages
 * in a shuffled order (what the shares alone give). --fps is the frame rate the
 * sender's game runs at, which its clock follows; the default is the owner's. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const D = require('../../demo.js'), Sender = require('../../steam-sender.js');
const OPEN_TICKS = 40;          // 0.6 s: longer than any hold leaves a phrase without a message
const LOST_MAX = 200;           // a larger skip is a new count, not a loss

// One speaker's counts from demo.js's packets.
export function speakerStats(speaker) {
  const messages = new Map(), out = { openings: [], later: [], phrases: [], gaps: [], silences: [], lost: 0, lossRuns: 0 };
  for (const p of speaker.packets) {
    if (p.kind === 'silence') { out.silences.push(p.samples); continue; }
    let m = messages.get(p.m);
    if (!m) messages.set(p.m, m = { tick: p.tick, frames: 0, first: null, last: null, end: false });
    if (p.kind === 'opus') { m.frames++; if (m.first === null) m.first = p.seq; m.last = p.seq; }
    if (p.kind === 'end') m.end = true;
  }
  let open = true, prev = null;
  for (const m of messages.values()) {
    if (!m.frames) { if (m.end) open = true; continue; }
    if (open || m.tick - prev.tick > OPEN_TICKS) { out.openings.push(m.frames); out.phrases.push(0); }
    else {
      out.later.push(m.frames); out.phrases[out.phrases.length - 1]++;
      out.gaps.push(m.tick - prev.tick);
      const skipped = (m.first - prev.last - 1) & 0xffff;
      if (skipped && skipped < LOST_MAX) { out.lost += skipped; out.lossRuns++; }
    }
    open = m.end; prev = m;
  }
  return out;
}

export function demoStats(parsed) {
  return parsed.speakers.filter((s) => s.codec === 'steam' && s.rate === 24000).map(speakerStats);
}

export function pool(list) {
  const all = { speakers: list.length, openings: [], later: [], phrases: [], gaps: [], silences: [], lost: 0, lossRuns: 0 };
  for (const s of list) {
    for (const k of ['openings', 'later', 'phrases', 'gaps', 'silences']) all[k].push(...s[k]);
    all.lost += s.lost; all.lossRuns += s.lossRuns;
  }
  return all;
}

const counts = (values) => {
  const m = new Map();
  for (const v of values) m.set(v, (m.get(v) || 0) + 1);
  return [...m].sort((a, b) => a[0] - b[0]);
};
const shares = (values) => counts(values).map(([v, n]) => `${v}: ${(100 * n / values.length).toFixed(1)}%`).join(', ') || 'none';

export function report(all) {
  const sum = (v) => v.reduce((a, b) => a + b, 0), frames = sum(all.openings) + sum(all.later);
  return [
    `${all.speakers} speaker${all.speakers === 1 ? '' : 's'}, ${all.openings.length} openings, ${all.later.length} later messages, ${frames} frames`,
    `  frames in an opening:       ${shares(all.openings)}`,
    `  frames in a later message:  ${shares(all.later)}`,
    `  ticks to a later message:   ${shares(all.gaps)}`,
    `  silence records, samples:   ${counts(all.silences).map(([v, n]) => `${v}: ${n}`).join(', ') || 'none'}`,
    `  frames lost on the way:     ${all.lost} of ${frames + all.lost}, in ${all.lossRuns} runs`,
    ...(all.gaps.length ? [`  gaps of 0 ticks:            ${(100 * all.gaps.filter((g) => g === 0).length / all.gaps.length).toFixed(1)}%; even gaps ${(100 * all.gaps.filter((g) => g % 2 === 0).length / all.gaps.length).toFixed(1)}%`] : [])
  ].join('\n');
}

// The later messages the app's sender makes of phrases of so many later
// messages each, with pauses between them that close its gate.
const MESSAGE = 1332, HOLD = 9600;      // samples at 24 kHz: a later message's mean length, and the gate's hold after a phrase
export function modelMessages(clockOptions, phrases, seed = 1) {
  const clock = Sender.createClock({ seed, ...clockOptions }), sender = Sender.createSender({ seed, clock, lead: clock.lead }), later = [];
  let open = true, r = seed >>> 0;
  const random = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const take = (messages) => {
    for (const m of messages) {
      if (m.start !== undefined) { if (!open) later.push(m.last - m.first + 1); open = false; }
      if (m.end) open = true;
    }
  };
  for (const n of phrases) {
    take(sender.push(new Int16Array(Math.max(480, n * MESSAGE - HOLD)).fill(9000)));
    take(sender.push(new Int16Array(HOLD + Math.round(12000 + 24000 * random()))));
  }
  take(sender.finish());
  return later;
}

export function triples(lists) {
  const m = new Map();
  let n = 0;
  for (const v of lists) for (let i = 2; i < v.length; i++) { const k = `${v[i - 2]} ${v[i - 1]} ${v[i]}`; m.set(k, (m.get(k) || 0) + 1); n++; }
  return { m, n };
}
export function distance(a, b) {
  if (!a.n || !b.n) return NaN;
  let d = 0;
  for (const k of new Set([...a.m.keys(), ...b.m.keys()])) d += Math.abs((a.m.get(k) || 0) / a.n - (b.m.get(k) || 0) / b.n);
  return d / 2;
}
export function shuffled(values, seed = 9) {
  const v = values.slice();
  for (let i = v.length - 1, r = seed; i > 0; i--) { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; const j = Math.floor(r / 2 ** 32 * (i + 1)); [v[i], v[j]] = [v[j], v[i]]; }
  return v;
}
export const CLOCKS = [['the default clock (10 ms capture packets, late 0 to 9 ms)', {}], ['10 ms packets, late 0 to 20 ms', { late: 20 }], ['20 ms packets, late 0 to 20 ms', { packet: 20, late: 20 }]];

// How far the order of the sizes is from the sender's: { clocks: [distance to
// each of CLOCKS], own: [each draw of the default clock from the others],
// shuffled, nearest: [how many of the speakers with LONG messages or more are
// nearest to each clock], long }.
const DRAWS = 12, LONG = 300;
export function orderAgainstModel(list, { draws = DRAWS, fps } = {}) {
  const real = list.map((s) => s.later), all = triples(real);
  const runs = CLOCKS.map(([, o]) => Array.from({ length: draws }, (_, d) => list.map((s, i) => modelMessages(fps ? { ...o, fps } : o, s.phrases, 1 + d * list.length + i))));
  const pools = runs.map((r) => triples(r.flat()));
  const own = runs[0].map((r, d) => distance(triples(r), triples(runs[0].filter((_, k) => k !== d).flat())));
  const long = list.flatMap((s, i) => (s.later.length >= LONG ? [i] : [])), nearest = CLOCKS.map(() => 0);
  for (const i of long) {
    const mine = triples([real[i]]), d = runs.map((r) => distance(mine, triples(r.map((lists) => lists[i]))));
    nearest[d.indexOf(Math.min(...d))]++;
  }
  return { clocks: pools.map((t) => distance(all, t)), own, shuffled: distance(triples(real.map((v) => shuffled(v))), pools[0]), nearest, long: long.length, shares: runs[0].flat(2) };
}

function modelReport(list, fps) {
  const o = orderAgainstModel(list, { fps }), mean = o.own.reduce((a, b) => a + b, 0) / o.own.length;
  const lines = [`Order of the later messages, distance from the sender given phrases of these lengths${fps ? `, its game at ${fps} frames a second` : ''} (0 the same, 1 nothing in common):`,
    ...CLOCKS.map(([name], i) => `  ${o.clocks[i].toFixed(3)}  ${name}`),
    `  ${mean.toFixed(3)}  the default clock's own draws, each from the others (${Math.min(...o.own).toFixed(3)} to ${Math.max(...o.own).toFixed(3)})`,
    `  ${o.shuffled.toFixed(3)}  the same messages, shuffled, from the default clock`,
    `  the sender's own shares:    ${shares(o.shares)}`];
  if (o.long > 1) lines.push(`  of ${o.long} speakers with ${LONG} messages or more, nearest to each clock in turn: ${o.nearest.join(', ')}`);
  return lines.join('\n');
}

const FLAGS = ['--each', '--model', '--fps', '--json'];
function main(argv) {
  const at = argv.indexOf('--fps'), fps = at < 0 ? undefined : Number(argv[at + 1]);
  const files = argv.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1)), unknown = argv.some((a) => a.startsWith('--') && !FLAGS.includes(a)), each = argv.includes('--each'), json = argv.includes('--json'), model = argv.includes('--model');
  if (!files.length || unknown || (at >= 0 && !(fps >= 10 && fps <= 1000))) { console.error('node tests/demovoice/packet-stats.mjs <demo> [<demo> ...] [--each] [--model] [--fps 10 to 1000] [--json]'); return 2; }
  const list = [], perDemo = [];
  let bad = 0;
  files.forEach((file, i) => {
    let stats;
    // The reason only: a parser's or the file system's message can hold a path.
    try { stats = demoStats(D.parse(new Uint8Array(fs.readFileSync(file)))); } catch (error) { bad++; perDemo.push({ demo: i + 1, unread: error.code || 'not a demo this reader knows' }); return; }
    list.push(...stats); perDemo.push({ demo: i + 1, ...pool(stats) });
  });
  if (json) { console.log(JSON.stringify({ demos: files.length, unread: bad, all: pool(list), ...(each ? { each: perDemo } : {}) })); return bad === files.length ? 1 : 0; }
  if (each) for (const d of perDemo) console.log(`Demo ${d.demo}: ${d.unread ? `not read (${d.unread})` : d.speakers ? report(d) : 'no Steam voice at 24,000 Hz'}\n`);
  console.log(`${files.length} demo${files.length === 1 ? '' : 's'}, ${files.length - bad} read, ${perDemo.filter((d) => d.speakers).length} with Steam voice at 24,000 Hz`);
  console.log(report(pool(list)));
  if (model && list.some((s) => s.later.length > 2)) console.log(`\n${modelReport(list, fps)}`);
  return bad === files.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
