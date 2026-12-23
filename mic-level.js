/* How loud to play a sound into the game's microphone. Too loud, and the
 * receiver's gain drives it into the clip; too quiet, and Steam's gate does
 * not send it. The page renders the sound at each level of LEVELS and counts
 * both; this file holds the arithmetic, with no page and no engine in it.
 *
 * TF2MicLevel:
 *   LEVELS                    the peaks tried, dBFS
 *   peakDbfs(samples)         the highest sample, dBFS (-Infinity for silence)
 *   excerpt(samples, rate)    what is rendered: the sound, or of a longer one
 *                             PIECES pieces spread over it, PIECE_SECONDS
 *                             each, none left on a quiet spot (QUIET)
 *   atPeak(samples, dbfs)     a copy with its highest sample there
 *   count(render)             { clipped, unsent } in percent, of one render's
 *                             { samples, volume, frames, gatedFrames } and
 *                             of what the microphone got, { played, micGain }
 *   choose(rows)              the row to suggest, of [{ dbfs, clipped, unsent }];
 *                             null where no level gets through the gate;
 *                             never one over 0 dBFS, which no microphone takes
 */
(function () {
  'use strict';

  const LEVELS = Object.freeze([-3, -6, -9, -12, -15, -18, -21, -24]);
  // Many short pieces stand for a long sound better than a few long ones: on 15
  // private sources of 60 to 250 s, eight of 4 s gave the whole's level in 14
  // and three of 8 s in 11 (measured on the model).
  const PIECES = 8, PIECE_SECONDS = 4;
  // A piece whose peak is this far under the peak of its own eighth of the
  // sound has missed what is there, and is moved to that peak (chosen: 20 dB).
  const QUIET = 0.1;
  // A sample counts as clipped within 2% of the most the render can reach
  // (the clip is flat at 44,100 Hz; the step to the device's rate rounds it).
  const AT_CLIP = 0.98;

  function peakOf(samples) {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) { const v = Math.abs(samples[i]); if (v > peak) peak = v; }
    return peak;
  }
  const peakDbfs = (samples) => 20 * Math.log10(peakOf(samples));

  function excerpt(samples, rate) {
    const piece = Math.round(PIECE_SECONDS * rate);
    if (samples.length <= PIECES * piece) return samples.slice();
    const out = new Float32Array(PIECES * piece);
    for (let i = 0; i < PIECES; i++) {
      const lo = Math.ceil(samples.length * i / PIECES), hi = Math.floor(samples.length * (i + 1) / PIECES);
      let from = Math.round((samples.length - piece) * i / (PIECES - 1));
      const peak = peakOf(samples.subarray(lo, hi));
      if (peakOf(samples.subarray(from, from + piece)) < QUIET * peak) {
        let at = lo;
        while (Math.abs(samples[at]) < peak) at++;
        from = Math.max(lo, Math.min(hi - piece, at - (piece >> 1)));
      }
      out.set(samples.subarray(from, from + piece), i * piece);
    }
    return out;
  }

  // `peak`: the highest sample of the whole sound, where `samples` is a part of it.
  function atPeak(samples, dbfs, peak = peakOf(samples)) {
    const g = peak > 0 ? 10 ** (dbfs / 20) / peak : 0, out = new Float32Array(samples.length);
    for (let i = 0; i < out.length; i++) out[i] = samples[i] * g;
    return out;
  }

  // The capture clips as well, before the codec, and a low gain after it hides
  // that from the render's own samples. The larger share is given and not the
  // sum: it is mostly the same peaks that clip in both places.
  function count({ samples, volume = 1, frames, gatedFrames, played = [], micGain = 1 }) {
    const share = (x, over) => { let n = 0; for (let i = 0; i < x.length; i++) if (over(Math.abs(x[i]))) n++; return x.length ? 100 * n / x.length : 0; };
    const ceiling = AT_CLIP * volume;
    return { clipped: Math.max(share(samples, (v) => v >= ceiling), share(played, (v) => v * micGain > 1)), unsent: frames ? 100 * gatedFrames / frames : 0 };
  }

  // A percent clipped and a percent not sent weigh the same (chosen). The
  // sound's own pauses are not sent at any level, so they weigh on each alike.
  // Of levels within MARGIN of the best the loudest is taken: it stays
  // furthest from the gate.
  const MARGIN = 0.5;
  function choose(rows) {
    const possible = rows.filter((r) => r.dbfs <= 0), cost = (r) => r.clipped + r.unsent;
    if (!possible.some((r) => r.unsent < 100)) return null;
    const best = Math.min(...possible.map(cost));
    return possible.filter((r) => cost(r) <= best + MARGIN).reduce((a, r) => (r.dbfs > a.dbfs ? r : a));
  }

  const TF2MicLevel = { LEVELS, PIECES, PIECE_SECONDS, peakDbfs, excerpt, atPeak, count, choose };
  if (typeof window !== 'undefined') window.TF2MicLevel = TF2MicLevel;
  if (typeof module !== 'undefined' && module.exports) module.exports = TF2MicLevel;
})();
