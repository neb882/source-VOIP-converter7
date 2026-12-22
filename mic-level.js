/* How loud to play a sound into the game's microphone. Too loud, and the
 * receiver's gain drives it into the clip; too quiet, and Steam's gate does
 * not send it. The page renders the sound at each level of LEVELS and counts
 * both; this file holds the arithmetic, with no page and no engine in it.
 *
 * TF2MicLevel:
 *   LEVELS                    the peaks tried, dBFS
 *   peakDbfs(samples)         the highest sample, dBFS (-Infinity for silence)
 *   excerpt(samples, rate)    what is rendered: the sound, or of a longer one
 *                             PIECES pieces spread over it, PIECE_SECONDS each
 *   atPeak(samples, dbfs)     a copy with its highest sample there
 *   count(render)             { clipped, unsent } in percent, of one render's
 *                             { samples, volume, frames, gatedFrames }
 *   choose(rows)              the row to suggest, of [{ dbfs, clipped, unsent }]
 */
(function () {
  'use strict';

  const LEVELS = Object.freeze([-3, -6, -9, -12, -15, -18, -21, -24]);
  const PIECES = 3, PIECE_SECONDS = 8;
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
      const from = Math.round((samples.length - piece) * i / (PIECES - 1));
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

  function count({ samples, volume = 1, frames, gatedFrames }) {
    const ceiling = AT_CLIP * volume;
    let n = 0;
    for (let i = 0; i < samples.length; i++) if (Math.abs(samples[i]) >= ceiling) n++;
    return { clipped: samples.length ? 100 * n / samples.length : 0, unsent: frames ? 100 * gatedFrames / frames : 0 };
  }

  // What is not sent at the loudest level is the sound's own silence, so only
  // what a level loses beyond that counts against it. A percent clipped and a
  // percent lost weigh the same (chosen). Of levels within MARGIN of the best
  // the loudest is taken: it stays furthest from the gate.
  const MARGIN = 0.5;
  function choose(rows) {
    if (!rows.length) return null;
    const silence = Math.min(...rows.map((r) => r.unsent)), cost = (r) => r.clipped + (r.unsent - silence);
    const best = Math.min(...rows.map(cost));
    return rows.filter((r) => cost(r) <= best + MARGIN).reduce((a, r) => (r.dbfs > a.dbfs ? r : a));
  }

  const TF2MicLevel = { LEVELS, PIECES, PIECE_SECONDS, peakDbfs, excerpt, atPeak, count, choose };
  if (typeof window !== 'undefined') window.TF2MicLevel = TF2MicLevel;
  if (typeof module !== 'undefined' && module.exports) module.exports = TF2MicLevel;
})();
