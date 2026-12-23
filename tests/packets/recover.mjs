/* Steam's packets, read out of a recording of the game's sound.
 *
 * The game leaves out one 44,100 Hz sample of every packet it plays
 * (finding 24), so in a recording the voice comes one sample earlier, against
 * its source, at each packet's start. This module finds those steps. It needs
 * the recording and a render of the same source on the file's own timing,
 * which has no such steps.
 *
 * What it rests on (all in tests/REFERENCE_2026.md):
 *   - the dropped sample (finding 24): the delay falls by 48000/44100 of a
 *     48 kHz sample at a packet's first sample and nowhere else in a packet;
 *   - Steam's capture steps of 750 samples at 24 kHz, its frames of 480 and its
 *     pre-roll of 2400 (finding 28): after K steps a phrase has sent
 *     floor((preroll + 750 K) / 480) frames, so a packet can only end there;
 *   - one phase of those steps against the sound through a whole take
 *     (finding 28's W3-21 lines), so every phrase votes on one number.
 *
 * For each 0.42 ms of the render and each delay near the coarse one, the score
 * is what is left of the take when the render at that delay is taken out,
 * against what is left there at best (the noise: the codec's own, and the
 * game's sound). It adds up over a frame the same way wherever the frames are
 * cut, so two phases are compared on the same sound. A steady tone, whose
 * delay is ambiguous, scores many delays alike and so decides nothing. A
 * phrase's packets are the best path over (delay, last packet's end); the
 * take's phase is the one whose phrases' best paths add up highest.
 */

export const RATE = 48000;
export const DROP = 48000 / 44100;      // 48 kHz samples: one sample at 44,100 Hz
export const FRAME = 960;               // 48 kHz samples: 20 ms
export const STEP = 750, FRAME24 = 480; // 24 kHz samples

const BIN = 20;                         // 48 kHz samples; 10 at 24 kHz: the phase's grid
const PER_DROP = 5;                     // delays tried per dropped sample
const DELTA = DROP / PER_DROP;
const REACH = 14;                       // delays each side of a frame's coarse one, in DELTA
const WIDE = 28;                        // and each side of a bin's own, which can be 3 samples off the frame's
const LAGS = 12;                        // whole samples each side kept for a bin
const TAPS = 4;                         // the interpolator's half width

// ln of the chance of a message of 1, 2 or 3 steps after the first: the sender
// model's own shares, rounded (tests/packets.verify.mjs holds them to it).
export const STEPS_PRIOR = [Math.log(0.24), Math.log(0.74), Math.log(0.02)];
// kappa: how much a sample's misfit counts (chosen: the noise of neighbouring samples goes
// together). drift: the price of a delay that moves one DELTA between frames, for clocks that
// differ. jump: the price of a missing piece. Both in ln units, chosen on synthetic takes.
export const PARAMS = Object.freeze({ kappa: 0.2, drift: 5, jump: 14 });
const NONE = -0x7fffffff;

function fftInPlace(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len *= 2) {
    const half = len / 2, ang = (inverse ? 2 : -2) * Math.PI / len;
    const cos = new Float64Array(half), sin = new Float64Array(half);
    for (let k = 0; k < half; k++) { cos[k] = Math.cos(ang * k); sin[k] = Math.sin(ang * k); }
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cos[k] - im[b] * sin[k], xi = re[b] * sin[k] + im[b] * cos[k];
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// The place of `probe` in `where`, by normalised correlation: { at, rho }. Of
// places within `slack` of the best (a tone matches itself at every cycle), the
// nearest to `prefer`.
function find(where, sums, probe, prefer = null, slack = 0.03) {
  const W = probe.length, L = where.length - W + 1;
  if (L < 1) return { at: 0, rho: -1 };
  let n = 1;
  while (n < where.length) n *= 2;
  const ar = new Float64Array(n), ai = new Float64Array(n);
  for (let i = 0; i < where.length; i++) ar[i] = where[i];
  for (let i = 0; i < W; i++) ai[i] = probe[i];
  fftInPlace(ar, ai, false);
  // Two real transforms in one: the product of the first with the second's conjugate.
  const cr = new Float64Array(n), ci = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const m = (n - k) & (n - 1);
    const xr = (ar[k] + ar[m]) / 2, xi = (ai[k] - ai[m]) / 2, yr = (ai[k] + ai[m]) / 2, yi = (ar[m] - ar[k]) / 2;
    cr[k] = xr * yr + xi * yi; ci[k] = xi * yr - xr * yi;
  }
  fftInPlace(cr, ci, true);
  let e = 0, best = -1, at = 0;
  for (let i = 0; i < W; i++) e += probe[i] * probe[i];
  const rho = new Float64Array(L);
  for (let i = 0; i < L; i++) {
    rho[i] = cr[i] / Math.sqrt((sums[i + W] - sums[i]) * e + 1e-12);
    if (rho[i] > best) { best = rho[i]; at = i; }
  }
  if (prefer !== null) for (let i = 0; i < L; i++) if (rho[i] >= best - slack && Math.abs(i - prefer) < Math.abs(at - prefer)) at = i;
  // From the first place good enough, up to the top of its own peak.
  while (prefer !== null && at + 1 < L && rho[at + 1] > rho[at]) at++;
  while (prefer !== null && at > 0 && rho[at - 1] > rho[at]) at--;
  return { at, rho: rho[at] ?? best };
}

const cumulative = (x) => {
  const out = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) out[i + 1] = out[i] + x[i] * x[i];
  return out;
};

// One sample in `by`, after a windowed-sinc low-pass at 0.4 of the new rate.
function decimate(x, by) {
  const half = 4 * by, taps = new Float64Array(2 * half + 1), out = new Float32Array(Math.floor(x.length / by));
  let sum = 0;
  for (let i = -half; i <= half; i++) {
    const t = 0.8 * i / by;
    taps[i + half] = (i ? Math.sin(Math.PI * t) / (Math.PI * t) : 1) * (0.5 + 0.5 * Math.cos(Math.PI * i / (half + 1)));
    sum += taps[i + half];
  }
  for (let n = 0; n < out.length; n++) {
    let s = 0;
    for (let i = Math.max(-half, -n * by); i <= half && n * by + i < x.length; i++) s += taps[i + half] * x[n * by + i];
    out[n] = s / sum;
  }
  return out;
}

/* The coarse delay of the take against the render, every `hop` samples of the
 * render's time: { hop, lag: Float64Array (NaN where lost), rho }. Lag is in
 * samples: render sample r plays at take sample r + lag. */
export function trackDelay(take, ref, { hop = 480, window = 1920, wide = 26400, min = 0.7 } = {}) {
  const n = Math.floor((ref.length - window) / hop), lag = new Float64Array(n).fill(NaN), rho = new Float32Array(n);
  const refSum = cumulative(ref), takeSum = cumulative(take);
  const D = 6, takeD = decimate(take, D), refD = decimate(ref, D), takeDSum = cumulative(takeD);   // 8 kHz, for the searches
  const level = (sum, a, b) => Math.sqrt(Math.max(0, sum[Math.min(sum.length - 1, b)] - sum[Math.max(0, a)]) / (b - a));
  // One offset for the whole take: the middle of what long, well-matched pieces say.
  const votes = [], LONG = 3 * RATE;
  for (let r = 0; r + LONG <= ref.length; r += 6 * RATE) {
    if (level(refSum, r, r + LONG) < 3e-3) continue;
    const f = find(takeD, takeDSum, refD.subarray(r / D, (r + LONG) / D));
    votes.push({ lag: f.at * D - r, rho: f.rho });
  }
  if (!votes.length) return { hop, window, lag, rho, offset: NaN };
  votes.sort((a, b) => b.rho - a.rho);
  const top = votes.slice(0, Math.max(3, Math.min(9, votes.length >> 1))).map((v) => v.lag).sort((a, b) => a - b);
  const offset = top[top.length >> 1];
  const near = (r, c, reach) => {               // the best whole lag within reach of c, with its rho
    const e = refSum[r + window] - refSum[r];
    let best = -1, at = c;
    for (let L = c - reach; L <= c + reach; L++) {
      if (r + L < 0 || r + L + window > take.length) continue;
      let s = 0;
      for (let i = 0; i < window; i++) s += ref[r + i] * take[r + L + i];
      const q = s / Math.sqrt(e * (takeSum[r + L + window] - takeSum[r + L]) + 1e-12);
      if (q > best) { best = q; at = L; }
    }
    return { at, rho: best };
  };
  const search = (r, size) => {                 // anywhere within `wide` of the offset, on a longer piece
    const lo = Math.max(0, Math.floor((r + offset - wide) / D)), hi = Math.min(takeD.length, Math.ceil((r + offset + wide + size) / D));
    if ((hi - lo) * D < size || r + size > ref.length) return { at: 0, rho: -1 };
    const f = find(takeD.subarray(lo, hi), takeDSum.subarray(lo, hi + 1), refD.subarray(r / D, (r + size) / D), (r + last) / D - lo);
    return { at: (lo + f.at) * D - r, rho: f.rho };
  };
  let cur = null, lost = 0, last = offset;
  for (let i = 0; i < n; i++) {
    const r = i * hop;
    if (level(refSum, r, r + window) < 1e-3) { if (++lost > 20) { cur = null; last = offset; } continue; }
    let got = cur === null ? null : near(r, cur, 3);
    if ((!got || got.rho < min) && (cur !== null || lost % 3 === 0)) {
      for (const size of [window, 9600]) {
        const s = search(r, size);
        if (s.rho < 0.5) continue;
        const here = near(r, s.at, D);
        if (here.rho > Math.max(min, (got ? got.rho : 0) + 0.05)) { got = here; break; }
      }
    }
    if (got && got.rho >= min) { cur = last = got.at; lag[i] = got.at; rho[i] = got.rho; lost = 0; } else if (++lost > 12) cur = null;
  }
  return { hop, window, lag, rho, offset };
}

/* The products the scores are made of. For each bin of BIN render samples:
 * the products with the take at each whole lag near the coarse delay. */
export function products(take, ref, track) {
  const bins = Math.floor(ref.length / BIN), base = new Int32Array(bins).fill(NONE), width = 2 * LAGS + 1;
  const { hop, window, lag } = track;
  // A bin's coarse lag: that of the nearest tracked window centre within 30 ms.
  for (let b = 0; b < bins; b++) {
    const c = Math.round((b * BIN + BIN / 2 - window / 2) / hop);
    for (let k = 0; k <= 3; k++) {
      const v = Number.isFinite(lag[c - k]) ? lag[c - k] : Number.isFinite(lag[c + k]) ? lag[c + k] : NaN;
      if (Number.isFinite(v)) { base[b] = v; break; }
    }
  }
  const p = new Float32Array(bins * width);
  for (let b = 0; b < bins; b++) {
    if (base[b] === NONE) continue;
    const r = b * BIN;
    for (let l = 0; l < width; l++) {
      const at = r + base[b] - LAGS + l;
      if (at < 0 || at + BIN > take.length) continue;
      let s = 0;
      for (let i = 0; i < BIN; i++) s += ref[r + i] * take[at + i];
      p[b * width + l] = s;
    }
  }
  return { bins, base, width, p, refSum: cumulative(ref), takeSum: cumulative(take) };
}

// A windowed sinc at each of the sub-sample places DELTA asks for would need its
// own row for every delay; the rows are kept by the place's fraction in 1/1000.
const rows = new Map();
function row(frac) {
  const key = Math.round(frac * 1000);
  let r = rows.get(key);
  if (!r) {
    r = new Float64Array(2 * TAPS);
    for (let i = 0; i < 2 * TAPS; i++) {
      const x = key / 1000 - (i - TAPS + 1);
      r[i] = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x) * (0.5 + 0.5 * Math.cos(Math.PI * x / TAPS));
    }
    rows.set(key, r);
  }
  return r;
}

/* Every bin's score at 2 WIDE + 1 delays round its own coarse one (delays are
 * whole numbers of DELTA samples; centre[b] is the bin's own, NONE where the
 * take has no match): minus half of what is left of the take, over the noise.
 * free is the bin's score at the delay that fits its own 20 ms best. */
export function binScores(P, params = PARAMS) {
  const W = 2 * WIDE + 1, centre = new Int32Array(P.bins).fill(NONE), cross = new Float32Array(P.bins * W);
  const score = new Float32Array(P.bins * W), free = new Float32Array(P.bins), bestAt = new Int32Array(P.bins);
  for (let b = 0; b < P.bins; b++) {
    if (P.base[b] === NONE) continue;
    const m0 = Math.round(P.base[b] / DELTA);
    centre[b] = m0;
    for (let k = -WIDE; k <= WIDE; k++) {
      const d = (m0 + k) * DELTA - P.base[b] + LAGS, w = Math.floor(d), t = row(d - w);
      let s = 0;
      for (let i = 0; i < 2 * TAPS; i++) { const q = w + i - TAPS + 1; if (q >= 0 && q < P.width) s += P.p[b * P.width + q] * t[i]; }
      cross[b * W + k + WIDE] = s;
    }
  }
  const eRef = (b) => P.refSum[(b + 1) * BIN] - P.refSum[b * BIN];
  const eTake = (b, m) => {                      // the take's energy under the bin at delay m, its edges interpolated
    const at = b * BIN + m * DELTA, w = Math.floor(at), f = at - w, C = P.takeSum;
    if (w < 0 || w + BIN + 1 >= C.length) return 0;
    return (C[w + BIN] - C[w]) * (1 - f) + (C[w + BIN + 1] - C[w + 1]) * f;
  };
  // The gain and the noise round each bin, at the delay that fits its 20 ms best.
  const H = 24, G = 12, gain = new Float64Array(P.bins), noise = new Float64Array(P.bins);
  for (let b = 0; b < P.bins; b++) {
    if (centre[b] === NONE) continue;
    let best = -Infinity, at = 0, er = 0;
    const lo = Math.max(0, b - G), hi = Math.min(P.bins - 1, b + G);
    for (let c = lo; c <= hi; c++) if (centre[c] !== NONE) er += eRef(c);
    for (let k = -REACH; k <= REACH; k++) {
      let s = 0;
      for (let c = lo; c <= hi; c++) {
        if (centre[c] === NONE) continue;
        const q = centre[b] + k - centre[c];
        if (q >= -WIDE && q <= WIDE) s += cross[c * W + q + WIDE];
      }
      if (s > best) { best = s; at = k; }
    }
    gain[b] = er > 0 ? Math.max(0, best / er) : 0;
    const m = centre[b] + at;
    bestAt[b] = at;
    noise[b] = Math.max(0, eTake(b, m) - 2 * gain[b] * cross[b * W + at + WIDE] + gain[b] * gain[b] * eRef(b));
  }
  for (let b = 0; b < P.bins; b++) {
    if (centre[b] === NONE) continue;
    let s = 0, e = 0, n = 0;
    for (let c = Math.max(0, b - H); c <= Math.min(P.bins - 1, b + H); c++) if (centre[c] !== NONE) { s += noise[c]; e += gain[c] * gain[c] * eRef(c); n++; }
    // A sample's noise power; never under 1/30,000 of the voice's, where the interpolator's own error is.
    const v = (s + 3e-5 * e) / (n * BIN) + 1e-14;
    for (let k = -WIDE; k <= WIDE; k++) {
      const left = eTake(b, centre[b] + k) - 2 * gain[b] * cross[b * W + k + WIDE] + gain[b] * gain[b] * eRef(b);
      score[b * W + k + WIDE] = -params.kappa * Math.max(0, left) / (2 * v);
    }
    free[b] = score[b * W + bestAt[b] + WIDE];
  }
  return { bins: P.bins, centre, score, free, noise, gain };
}

/* The scores of every frame at every place on the phase's grid, made once: for
 * the frame that starts at bin b, { m0, score: 2 REACH + 1 delays round m0 },
 * or null where a bin has no match. A score is counted from the frame's free one,
 * so frames cut at different places are compared whatever sound they cover. */
export function scoreTable(B) {
  const N = FRAME / BIN, W = 2 * WIDE + 1, table = new Array(B.bins).fill(null);
  for (let b = 0; b + N <= B.bins; b++) {
    const m0 = B.centre[b + (N >> 1)];
    if (m0 === NONE) continue;
    const out = new Float64Array(2 * REACH + 1);
    let ok = true;
    for (let i = 0; i < N && ok; i++) {
      const c = B.centre[b + i], o = (b + i) * W + WIDE + m0 - c;
      if (c === NONE || Math.abs(m0 - c) > WIDE - REACH) { ok = false; break; }
      for (let k = -REACH; k <= REACH; k++) out[k + REACH] += B.score[o + k] - B.free[b + i];
    }
    if (ok) table[b] = { m0, score: out };
  }
  return table;
}

export const framesAfter = (preroll, steps) => Math.floor((preroll + STEP * steps) / FRAME24);
// For each frame count, the K whose steps have filled exactly that many frames, or 0: no packet can end there.
function stepsAt(preroll, frames) {
  const out = new Int32Array(frames + 1);
  for (let K = 1, f; (f = framesAfter(preroll, K)) <= frames; K++) if (f > 0) out[f] = K;
  return out;
}

/* How well one phrase that starts at render bin b0 with this pre-roll, `frames`
 * frames long, can be fitted with packets: quick, for choosing the phase and
 * the phrases' starts (bestReads gives the packets themselves). The state at a
 * frame is its delay and how many steps' ends have passed since its packet
 * began; a packet ends only after framesAfter(preroll, K) frames. With drop 0
 * no packet leaves a sample out: the score of the same sound with nothing to
 * read in it, which the packets have to beat. Returns
 * { score, measured (frames), upTo: the score of each count of first frames }. */
export function fitPackets(table, b0, frames, preroll, params = PARAMS, drop = PER_DROP) {
  const N = FRAME / BIN, W = 2 * REACH + 1, S = 3, stepOf = stepsAt(preroll, frames);
  let cur = new Float64Array(S * W).fill(-Infinity), curM = null, total = 0, measured = 0;
  const upTo = new Float64Array(frames + 1);
  for (let f = 0; f < frames; f++) {
    const cell = table[b0 + f * N] || null, K = f > 0 ? stepOf[f] : 0;
    const m0 = cell ? cell.m0 : curM;
    if (m0 === null) { upTo[f + 1] = total; continue; }
    const next = new Float64Array(S * W).fill(-Infinity);
    if (curM === null) {
      // Any delay, and any place in the first packet: the coarse delay chose the window.
      for (let s = 0; s < S; s++) for (let i = 0; i < W; i++) next[s * W + i] = s === 0 ? 0 : -1;
    } else {
      const shift = m0 - curM;                 // delay i of this frame's window is i + shift of the last's
      let top = -Infinity;
      for (let i = 0; i < S * W; i++) if (cur[i] > top) top = cur[i];
      const arrive = (ps, i) => {
        let best = -Infinity;
        for (let d = -1; d <= 1; d++) {
          const j = i + shift + d;
          if (j >= 0 && j < W) best = Math.max(best, cur[ps * W + j] - (d ? params.drift : 0));
        }
        return best;
      };
      for (let i = 0; i < W; i++) {
        for (let s = 0; s < S; s++) {
          let best = top - params.jump + (s === 0 ? 0 : -1);                                    // a piece is missing, or the queue ran out
          if (!K) best = Math.max(best, arrive(s, i));
          else if (s > 0) best = Math.max(best, arrive(s - 1, i));                              // a step's end passes, the packet goes on
          else for (let ps = 0; ps < S; ps++) best = Math.max(best, arrive(ps, i + drop) + STEPS_PRIOR[ps]);   // a packet ends
          next[s * W + i] = best;
        }
      }
    }
    if (cell) { measured++; for (let s = 0; s < S; s++) for (let i = 0; i < W; i++) next[s * W + i] += cell.score[i]; }
    // Kept near 0, so that a long phrase loses no precision.
    let top = -Infinity;
    for (let i = 0; i < S * W; i++) if (next[i] > top) top = next[i];
    for (let i = 0; i < S * W; i++) next[i] -= top;
    total += top; cur = next; curM = m0; upTo[f + 1] = total;
  }
  return { score: total, measured, upTo };
}

/* What one read says of the next, counted on the sender model's own clock. A
 * read is made `wait` after the end of the last step it takes, 0 to 60 ms, in
 * bins of 4: chance[(from * 3 + steps - 1) * waits + to] is ln of the chance
 * that the next read takes 1, 2 or 3 steps and waits `to`, and `first` that of
 * a phrase's first read. */
export const WAIT_MS = 4, WAITS = 15;
export function readChances(sender, { seeds = 40, reads = 5000 } = {}) {
  const chance = new Float64Array(WAITS * 3 * WAITS).fill(0.02), first = new Float64Array(3 * WAITS).fill(0.02);
  for (let seed = 1; seed <= seeds; seed++) {
    const clock = sender.createClock({ seed });
    let n = 0, was = -1;
    for (let i = 0; i < reads; i++) {
      const r = clock.next();
      if (!r.samples) continue;
      n += r.samples;
      const w = Math.min(WAITS - 1, Math.max(0, Math.floor((r.since * 1000 - n / 24) / WAIT_MS))), k = r.samples / STEP - 1;
      if (was >= 0) chance[(was * 3 + k) * WAITS + w]++;
      first[k * WAITS + w]++;
      was = w;
    }
  }
  for (let t = 0; t < WAITS; t++) {
    let sum = 0;
    for (let i = 0; i < 3 * WAITS; i++) sum += chance[t * 3 * WAITS + i];
    for (let i = 0; i < 3 * WAITS; i++) chance[t * 3 * WAITS + i] = Math.log(chance[t * 3 * WAITS + i] / sum);
  }
  let sum = 0;
  for (const v of first) sum += v;
  for (let i = 0; i < first.length; i++) first[i] = Math.log(first[i] / sum);
  return { chance, first };
}

/* The most likely packets of one phrase, with each read's wait carried along
 * (readChances), so that a packet's size is weighed by the reads before it.
 * Arguments as fitPackets. Returns { score, measured, ends: [frame counts],
 * waits: [ms from the end of a read's last step to the read], jumps: [frames
 * where a piece is missing], delay: each frame's, known: whether it was measured }. */
export function bestReads(table, b0, frames, preroll, chances, params = PARAMS) {
  const N = FRAME / BIN, W = 2 * REACH + 1, S = 3, T = WAITS + 1, size = S * T * W;
  const stepOf = stepsAt(preroll, frames);
  // State: s steps' ends passed since the packet began (0 to 2), t the wait of
  // the read that made the packet before it (WAITS: none, the opening packet), i the delay.
  let cur = new Float64Array(size).fill(-Infinity), curM = null, total = 0, measured = 0;
  const back = [];
  const slid = new Float64Array(size), slidAt = new Int32Array(size);
  for (let f = 0; f < frames; f++) {
    const cell = table[b0 + f * N] || null, K = f > 0 ? stepOf[f] : 0;
    const m0 = cell ? cell.m0 : curM === null ? 0 : curM;
    const next = new Float64Array(size).fill(-Infinity), from = new Int32Array(size).fill(-1);
    if (f === 0) {
      for (let i = 0; i < W; i++) next[WAITS * W + i] = 0;
    } else {
      const known = curM !== null, shift = known && cell ? m0 - curM : 0;
      let top = -Infinity, topAt = 0;
      for (let i = 0; i < size; i++) if (cur[i] > top) { top = cur[i]; topAt = i; }
      // The best of each state's neighbours in delay, once.
      const slide = (add) => {
        for (let st = 0; st < S * T; st++) {
          for (let i = 0; i < W; i++) {
            let best = -Infinity, at = -1;
            for (let d = -1; d <= 1; d++) {
              const j = i + shift + add + d;
              if (j < 0 || j >= W) continue;
              const v = cur[st * W + j] - (d ? params.drift : 0);
              if (v > best) { best = v; at = st * W + j; }
            }
            slid[st * W + i] = best; slidAt[st * W + i] = at;
          }
        }
      };
      if (!K) {
        slide(0);
        next.set(slid); from.set(slidAt);
      } else {
        slide(0);
        for (let st = 0; st < (S - 1) * T; st++) for (let i = 0; i < W; i++) { next[(st + T) * W + i] = slid[st * W + i]; from[(st + T) * W + i] = slidAt[st * W + i]; }
        slide(PER_DROP);
        for (let s = 0; s < S; s++) {
          for (let t = 0; t < T; t++) {
            for (let i = 0; i < W; i++) {
              const v = slid[(s * T + t) * W + i];
              if (v === -Infinity) continue;
              for (let u = 0; u < WAITS; u++) {
                const w = v + (t < WAITS ? chances.chance[(t * 3 + s) * WAITS + u] : chances.first[s * WAITS + u]);
                if (w > next[u * W + i]) { next[u * W + i] = w; from[u * W + i] = slidAt[(s * T + t) * W + i]; }
              }
            }
          }
        }
      }
      if (known && cell) {
        // A piece is missing, or the queue ran out: any delay, the packet going on or ending here.
        const st = Math.floor(topAt / W), put = (to, v) => {
          for (let i = 0; i < W; i++) if (v > next[to * W + i]) { next[to * W + i] = v; from[to * W + i] = -2 - topAt; }
        };
        if (!K) put(st, top - params.jump);
        else {
          const s = Math.floor(st / T), t = st % T;
          if (s + 1 < S) put(st + T, top - params.jump);
          for (let u = 0; u < WAITS; u++) put(u, top - params.jump + (t < WAITS ? chances.chance[(t * 3 + s) * WAITS + u] : chances.first[s * WAITS + u]));
        }
      }
    }
    if (cell) { measured++; for (let st = 0; st < S * T; st++) for (let i = 0; i < W; i++) next[st * W + i] += cell.score[i]; }
    let top = -Infinity;
    for (let i = 0; i < size; i++) if (next[i] > top) top = next[i];
    if (top === -Infinity) return { score: -Infinity, measured, ends: [], waits: [], jumps: [], known: new Uint8Array(frames), delay: new Float64Array(frames).fill(NaN) };
    total += top;
    for (let i = 0; i < size; i++) next[i] -= top;
    cur = next;
    if (cell) curM = m0;
    back.push({ from, m0, K });
  }
  let at = 0;
  for (let i = 0; i < size; i++) if (cur[i] > cur[at]) at = i;
  const ends = [], waits = [], jumps = [], delay = new Float64Array(frames).fill(NaN), known = new Uint8Array(frames);
  for (let f = frames - 1; f >= 0; f--) {
    const b = back[f], st = Math.floor(at / W);
    delay[f] = (b.m0 + at % W - REACH) * DELTA;
    known[f] = table[b0 + f * N] ? 1 : 0;
    if (f === 0) break;
    const prev = b.from[at];
    if (b.K && st < T) { ends.push(f); waits.push((st + 0.5) * WAIT_MS); }
    if (prev <= -2) { jumps.push(f); at = -2 - prev; } else at = prev;
  }
  return { score: total, measured, ends: ends.reverse(), waits: waits.reverse(), jumps: jumps.reverse(), delay, known };
}
