/* A take and its source in, Steam's packets out: the runs of the app's own
 * render and sender that tests/packets/recover.mjs needs round it.
 *
 *   recoverTake({ engine, take, source, rate, options }) ->
 *     { lead, votes, phrases: [{ start, preroll, frames, ends, reads, jumps, known, score, measured }], ... }
 *   clockOf(result) -> a clock for createSender that makes the recovered packets
 *   withSender(change, run): runs with every sender made through `change`
 *
 * Times are 24 kHz samples of the source unless a name says otherwise. */
import { RATE, STEP, FRAME24, PARAMS, trackDelay, products, binScores, scoreTable, fitPackets, bestReads, readChances, framesAfter } from './recover.mjs';

const BIN24 = 10;                 // the grid of scoreTable, in 24 kHz samples
// Opus at 24 kHz gives the sound 156 samples late, so a frame's first decoded sample, where a packet's
// step falls, is the sound 156 before its input's.
export const EDGE = 156;

export function wavSamples(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 12, rate = 0, channels = 1, bits = 16;
  while (at + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]), size = v.getUint32(at + 4, true);
    if (id === 'fmt ') { channels = v.getUint16(at + 10, true); rate = v.getUint32(at + 12, true); bits = v.getUint16(at + 22, true); }
    if (id === 'data') {
      const n = Math.floor(Math.min(size, bytes.byteLength - at - 8) / (channels * bits / 8)), x = new Float32Array(n), step = channels * bits / 8;
      if (bits !== 16 && bits !== 24) throw new Error(`a WAV of ${bits} bits is not read here`);
      for (let i = 0, o = at + 8; i < n; i++, o += step) x[i] = bits === 16 ? v.getInt16(o, true) / 32768 : ((v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getInt8(o + 2) << 16)) / 8388608);
      return { samples: x, rate, channels };
    }
    at += 8 + size + (size & 1);
  }
  throw new Error('no data in the WAV');
}

const buffer = (x, rate) => ({ sampleRate: rate, length: x.length, numberOfChannels: 1, getChannelData: () => x });

// Every sender made while `run` runs is made from change(opts) and, when `log` is given, its messages are kept there.
export async function withSender(change, run, log = null) {
  const S = globalThis.TF2SteamSender, make = S.createSender;
  S.createSender = (opts) => {
    const s = make(change(opts || {}));
    if (!log) return s;
    const keep = (m) => { if (Array.isArray(m)) for (const x of m) log.push(x); return m; };
    return { ...s, push: (x) => keep(s.push(x)), finish: () => keep(s.finish()) };
  };
  try { return await run(); } finally { S.createSender = make; }
}

export async function render(engine, x, rate, options, change = (o) => o, log = null) {
  const r = await withSender(change, () => engine.audio.process(buffer(x, rate), { codec: 'steam', deviceRate: RATE, ...options }), log);
  return { samples: wavSamples(new Uint8Array(await r.blob.arrayBuffer())).samples, info: r.codecInfo };
}

/* The reads that make these phrases' packets, as a clock for createSender (with
 * the take's lead). Each read ends at its packet's end and is made its own wait
 * later. They go on past a phrase's end, where the sender's own 0.4 s hold
 * closes it: Steam's clock for the hold moves in steps (1/16 s at the default
 * uptime), and hold is where on those steps the take began, in seconds, the one
 * thing here a recording does not show. Between phrases, reads of one and two
 * steps lead up to the next phrase's first. */
export function clockOf({ lead, phrases }, { hold = 0, wait = 29 } = {}) {
  const list = [];                            // [end, in steps from the lead's first zero; wait, ms]
  let at = 0;
  const fill = (to) => { while (at < to) { at = Math.min(to, at + (list.length % 4 < 3 ? 2 : 1)); list.push([at, wait]); } };
  phrases.forEach((p, i) => {
    const first = Math.round((p.start + p.preroll + lead) / STEP), next = phrases[i + 1];
    const stop = next ? Math.round((next.start + next.preroll + lead) / STEP) : Infinity;
    if (first < at) return;
    fill(first);
    let K = 0;
    for (const r of p.reads) {
      while (framesAfter(p.preroll, K) < r.end) K++;
      const end = first + K;
      if (end >= stop) break;
      if (end <= at) continue;
      while (end - at > 3) { at += 2; list.push([at, wait]); }
      at = end;
      list.push([at, r.wait]);
    }
  });
  let i = 0, last = 0, time = 0;
  return { next() {
    const [end, w] = i < list.length ? list[i] : [last + (i % 4 < 3 ? 2 : 1), wait];
    i++;
    const samples = (end - last) * STEP;
    last = end;
    time = Math.max(time, end * STEP / 24000 + w / 1000);
    return { time: time + hold, since: time, samples };
  } };
}

const binOf = (start) => Math.round((start - EDGE) / BIN24);
// The phases tried, 10 apart: those that put a frame's edge on a bin's (750 j - 2400 - phase - 156 a multiple of 10).
const phaseAt = (i) => 4 + BIN24 * i;

// A phrase's packets are to be trusted when the sound fits them (fit: ln units a frame, 0 the free
// delay's own) and fits them better than a delay that drops nothing (over). Both limits are chosen, on
// Set D's two recordings, whose packets are known.
export const FIT_LEAST = -5, OVER_LEAST = 1;

// The take's score against one reference render.
function scored(take, ref, params) {
  const track = trackDelay(take, ref), P = products(take, ref, track), B = binScores(P, params);
  return { track, B, table: scoreTable(B) };
}

/* The phase of the capture's steps: for each phrase of the model's own sender,
 * every start near its own; the phase whose phrases add up highest. What one
 * phrase can take from a phase is capped: a steady tone fits a wrong place far
 * better than the right one (its delay is ambiguous), and uncapped one such
 * phrase outvotes ten good ones. */
const MOST = 50;
export function findLead(table, spurts, params = PARAMS) {
  const phases = STEP / BIN24, total = new Float64Array(phases), each = [];
  for (const s of spurts) {
    if (s.preroll !== 2400 || s.frames < 30) continue;
    const mine = new Float64Array(phases).fill(-Infinity);
    for (let i = 0; i < phases; i++) {
      const near = Math.round((s.start + 2400 + phaseAt(i)) / STEP);
      for (let j = near - 1; j <= near + 1; j++) {
        const start = j * STEP - 2400 - phaseAt(i);
        const r = fitPackets(table, binOf(start), s.frames, 2400, params);
        if (r.measured > 20) mine[i] = Math.max(mine[i], r.score);
      }
    }
    if (mine.some((v) => v === -Infinity)) continue;
    const top = Math.max(...mine);
    each.push(phaseAt(mine.indexOf(top)));
    for (let i = 0; i < phases; i++) total[i] += Math.max(-MOST, mine[i] - top);
  }
  let best = 0;
  for (let i = 0; i < phases; i++) if (total[i] > total[best]) best = i;
  // How far ahead of every phase more than 30 samples away.
  let rival = -Infinity;
  for (let i = 0; i < phases; i++) { const d = Math.abs(i - best); if (Math.min(d, phases - d) > 3 && total[i] > rival) rival = total[i]; }
  return { lead: phaseAt(best), margin: total[best] - rival, phrases: each.length, each, total };
}

/* The phrases: what the sender can make at this phase, over many draws of its
 * clock, and of those the run whose packets fit the take best. */
export function findPhrases(table, x24, lead, { params = PARAMS, draws = 40, senderOptions = {} } = {}) {
  const S = globalThis.TF2SteamSender, seen = new Map();
  for (let seed = 1; seed <= draws; seed++) {
    const s = S.createSender({ ...senderOptions, seed, lead });
    s.push(x24); s.finish();
    for (const p of s.info().spurts) {
      const key = `${p.start} ${p.preroll}`;
      const c = seen.get(key) || { start: p.start, preroll: p.preroll, lengths: new Set() };
      c.lengths.add(p.frames); seen.set(key, c);
    }
  }
  const cands = [];
  for (const c of seen.values()) {
    const longest = Math.max(...c.lengths), r = fitPackets(table, binOf(c.start), longest, c.preroll, params);
    for (const frames of c.lengths) cands.push({ start: c.start, preroll: c.preroll, frames, end: c.start + frames * FRAME24, score: r.upTo[frames] });
  }
  cands.sort((a, b) => a.end - b.end || a.start - b.start);
  // Sound the take has and no phrase covers costs MISS a bin (chosen), so a phrase is not left out for fitting badly.
  const has = new Int32Array(table.length + 1), MISS = 1.5;
  for (let b = 0; b < table.length; b++) has[b + 1] = has[b] + (table[b] ? 1 : 0);
  const upTo = (at) => has[Math.max(0, Math.min(table.length, Math.round(at / BIN24)))];
  const missed = (a, b) => MISS * (upTo(b) - upTo(a));
  const best = new Float64Array(cands.length), from = new Int32Array(cands.length).fill(-1);
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    best[i] = c.score - missed(0, c.start);
    for (let j = 0; j < i; j++) {
      const q = cands[j];
      if (q.end > c.start) continue;
      const v = best[j] + c.score - missed(q.end, c.start);
      if (v > best[i]) { best[i] = v; from[i] = j; }
    }
  }
  let at = -1, top = -Infinity;
  for (let i = 0; i < cands.length; i++) { const v = best[i] - missed(cands[i].end, 1e12); if (v > top) { top = v; at = i; } }
  const out = [];
  for (; at >= 0; at = from[at]) out.push(cands[at]);
  out.reverse();
  const chances = readChances(S), TAIL = 12;
  return out.map((c) => {
    // Read on past the end, so that the sender's own hold can close the phrase (clockOf).
    const r = bestReads(table, binOf(c.start), c.frames + TAIL, c.preroll, chances, params);
    const reads = r.ends.map((e, i) => ({ end: e, wait: r.waits[i] }));
    const none = fitPackets(table, binOf(c.start), c.frames + TAIL, c.preroll, params, 0);
    const fit = r.measured ? r.score / r.measured : NaN, over = r.measured ? (r.score - none.score) / r.measured : NaN;
    return { start: c.start, preroll: c.preroll, frames: c.frames, score: r.score, measured: r.measured, fit, over, trusted: fit >= FIT_LEAST && over >= OVER_LEAST,
      ends: [...r.ends.filter((e) => e < c.frames), c.frames], reads, jumps: r.jumps, known: r.known, delay: r.delay };
  });
}

export async function recoverTake({ engine, take, source, rate = RATE, options = {}, params = PARAMS, draws = 40 }) {
  const settings = { ...options, timeline: 'source' };
  const ref = await withCapture(engine, source, rate, settings), s = scored(take, ref.samples, params);
  const lead = findLead(s.table, ref.info.sender.spurts, params);
  const phrases = findPhrases(s.table, ref.x24, lead.lead, { params, draws });
  return { lead: lead.lead, margin: lead.margin, votes: lead.each, phrases, ref: ref.samples, table: s.table, x24: ref.x24 };
}

// The first reference, with the 24 kHz sound the engine gave the sender.
async function withCapture(engine, source, rate, settings) {
  const S = globalThis.TF2SteamSender, make = S.createSender, parts = [];
  S.createSender = (o) => { const s = make(o); return { ...s, push: (x) => { parts.push(x.slice()); return s.push(x); } }; };
  try {
    const r = await render(engine, source, rate, settings);
    let n = 0;
    for (const p of parts) n += p.length;
    const x24 = new Int16Array(n);
    n = 0;
    for (const p of parts) { x24.set(p, n); n += p.length; }
    return { ...r, x24 };
  } finally { S.createSender = make; }
}

// How many phrases' own phases are within `near` samples of the take's (they run round at 750).
export const votesNear = (votes, lead, near = 20) => votes.filter((v) => { const d = Math.abs(v - lead); return Math.min(d, STEP - d) <= near; }).length;

// Later packets of 1 to 5 frames whose every frame, and the one before and after, was measured.
export function sizesOf(phrases) {
  const n = [0, 0, 0, 0, 0];
  for (const p of phrases) {
    for (let k = 1; k < p.ends.length - 1; k++) {
      const a = p.ends[k - 1], b = p.ends[k];
      let whole = true;
      for (let f = a - 1; f <= b && whole; f++) whole = !!p.known[f];
      if (whole && b - a >= 1 && b - a <= 5) n[b - a - 1]++;
    }
  }
  return n;
}

/* How the recovered packets compare with known ones: [{ start, frames }] messages
 * in the same coordinates. An edge is a frame's first sample inside a phrase;
 * one within `near` samples of a true edge is on the grid. */
export function compare(phrases, messages, near = 60) {
  const bounds = [], others = [];
  let end = null;
  for (const m of messages) {
    if (!m.frames) continue;
    for (let j = 0; j < m.frames; j++) (j === 0 && end === m.start ? bounds : j === 0 ? [] : others).push(m.start + j * FRAME24);
    end = m.start + m.frames * FRAME24;
  }
  const nearest = (list, v) => {
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < v) lo = mid + 1; else hi = mid; }
    return Math.min(Math.abs((list[lo] ?? Infinity) - v), Math.abs((list[lo - 1] ?? Infinity) - v));
  };
  const n = { edges: 0, onGrid: 0, found: 0, missed: 0, falseAlarms: 0, rightNot: 0 };
  for (const p of phrases) {
    const ends = new Set(p.ends);
    for (let f = 1; f < p.frames; f++) {
      if (!p.known || !p.known[f] || !p.known[f - 1]) continue;
      n.edges++;
      const e = p.start + f * FRAME24, b = nearest(bounds, e), o = nearest(others, e);
      if (Math.min(b, o) > near) continue;
      n.onGrid++;
      if (b < o) { if (ends.has(f)) n.found++; else n.missed++; } else if (ends.has(f)) n.falseAlarms++; else n.rightNot++;
    }
  }
  const share = (a, b) => (a + b ? a / (a + b) : NaN);
  return { ...n, grid: n.onGrid / n.edges, foundShare: share(n.found, n.missed), falseShare: share(n.falseAlarms, n.rightNot), right: (n.found + n.rightNot) / n.onGrid, rightOfAll: (n.found + n.rightNot) / n.edges };
}
