/* A clip to try the page with: a small tune made here, note by note, from no
 * recording and with nobody's music in it. It is made to show what voice chat
 * does: plucked strings and a drum (music through a speech codec), a pause of
 * 0.9 s in which Steam's gate closes, and a line of sung vowels.
 *
 * TF2Sample.make() -> { samples: Float32Array, rate, name }: 48,000 Hz, the
 * same samples every time, each half's peak at PEAK_DBFS.
 */
(function () {
  'use strict';

  const RATE = 48000, PEAK_DBFS = -12, NAME = 'sample tune';
  const BEAT = 0.3;                                         // seconds: an eighth at 100 beats a minute
  const hz = (note) => 440 * 2 ** ((note - 69) / 12);       // a MIDI note number

  function noise(seed) {
    let a = seed | 0;
    return () => { a = (Math.imul(a, 1664525) + 1013904223) | 0; return a / 2147483648; };
  }

  // A plucked string (Karplus and Strong's): a burst of noise going round a
  // delay as long as the note's period, a little duller each time round.
  function pluck(out, at, note, seconds, level, bright, seed) {
    const period = RATE / hz(note) - 0.5, whole = Math.floor(period), part = period - whole;
    const ring = new Float64Array(whole + 1), next = noise(seed), n = Math.round(seconds * RATE), from = Math.round(at * RATE);
    let low = 0;
    for (let i = 0; i < ring.length; i++) { low += bright * (next() - low); ring[i] = low; }
    for (let i = 0; i < ring.length; i++) { low += bright * (ring[i] - low); ring[i] = low; }
    let mean = 0;
    for (const v of ring) mean += v / ring.length;
    for (let i = 0; i < ring.length; i++) ring[i] -= mean;
    let last = 0;
    for (let i = 0, k = 0; i < n && from + i < out.length; i++) {
      const a = ring[k], b = ring[(k + 1) % ring.length], v = a + part * (b - a);
      ring[k] = 0.996 * 0.5 * (v + last);
      last = v;
      k = (k + 1) % ring.length;
      // 3 ms in and 30 ms out, so that neither end of a note clicks.
      out[from + i] += level * v * Math.min(1, i / (0.003 * RATE), (n - i) / (0.03 * RATE));
    }
  }

  function drum(out, at, kind, level) {
    const next = noise(kind === 'kick' ? 3 : 7), n = Math.round((kind === 'kick' ? 0.22 : 0.09) * RATE), from = Math.round(at * RATE);
    let phase = 0, low = 0;
    for (let i = 0; i < n && from + i < out.length; i++) {
      const t = i / RATE;
      if (kind === 'kick') {
        phase += 2 * Math.PI * (48 + 90 * Math.exp(-t * 35)) / RATE;
        out[from + i] += level * Math.sin(phase) * Math.exp(-t * 16) * Math.min(1, i / 48);
      } else {
        const v = next();
        low += 0.35 * (v - low);
        out[from + i] += level * (v - low) * Math.exp(-t * 55);
      }
    }
  }

  // Sung vowels: the flow of air through the vocal folds (Rosenberg's pulse,
  // as the lips let it out: its slope) through five resonances one after the
  // other, moving from one vowel's to the next. The first three are a man's
  // (Peterson and Barney's averages, rounded); the last two stand still.
  const VOWELS = { ah: [730, 1090, 2440], oh: [570, 840, 2410], ee: [270, 2290, 3010], oo: [300, 870, 2240] };
  const WIDTH = [70, 90, 130, 220, 300], UPPER = [3400, 4500];
  const OPEN = 0.4, CLOSE = 0.16;                           // shares of a period
  function sing(out, at, line) {
    const state = WIDTH.map(() => [0, 0]), next = noise(11), total = line.reduce((s, n) => s + n.seconds, 0);
    let phase = 0, f = line[0].vowel.slice(), pitch = hz(line[0].note), t0 = at, gain = 0;
    for (const n of line) {
      const from = Math.round(t0 * RATE), count = Math.round(n.seconds * RATE);
      for (let i = 0; i < count && from + i < out.length; i++) {
        const t = t0 - at + i / RATE;
        pitch += (hz(n.note) - pitch) * 0.0006;
        f = f.map((v, k) => v + (n.vowel[k] - v) * 0.0008);
        const wobble = 1 + 0.008 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, i / (0.25 * RATE));
        phase = (phase + pitch * wobble / RATE) % 1;
        const u = phase / OPEN, c = (phase - OPEN) / CLOSE;
        let y = (u < 1 ? 6 * u * (1 - u) / OPEN : c < 1 ? -2 * c / CLOSE : 0) + 0.15 * next();
        for (let k = 0; k < WIDTH.length; k++) {
          const r = Math.exp(-Math.PI * WIDTH[k] / RATE), b = 2 * r * Math.cos(2 * Math.PI * (k < 3 ? f[k] : UPPER[k - 3]) / RATE);
          y = (1 - b + r * r) * y + b * state[k][0] - r * r * state[k][1];
          state[k][1] = state[k][0]; state[k][0] = y;
        }
        // Each note is taken up a little softer, and the last one let go.
        const target = t > total - 0.12 ? 0 : i < 0.06 * RATE ? 0.65 : 1;
        gain += (target - gain) * 0.0012;
        out[from + i] += gain * y;
      }
      t0 += n.seconds;
    }
  }

  // The tune: 16 eighths of melody over a bass (A minor), then the sung answer.
  const MELODY = [69, 72, 74, 76, null, 74, 72, 69, 67, 69, 72, 69, null, 67, 64, 69];
  const BASS = [45, null, 45, 52, 43, null, 43, 50, 41, null, 41, 48, 43, null, 52, 45];

  function make() {
    const sung = 16 * BEAT + 0.6 + 0.9, out = new Float32Array(Math.round((sung + 3.3) * RATE));
    MELODY.forEach((note, i) => { if (note !== null) pluck(out, i * BEAT, note, i === 15 ? 0.6 : 1.5 * BEAT, 1.8, 0.3, 100 + i); });
    BASS.forEach((note, i) => { if (note !== null) pluck(out, i * BEAT, note, i === 15 ? 0.6 : 2 * BEAT, 1.1, 0.08, 200 + i); });
    for (let i = 0; i < 16; i++) { drum(out, i * BEAT, 'hat', 0.1); if (i % 4 === 0) drum(out, i * BEAT, 'kick', 0.4); }
    level(out, 0, Math.round((16 * BEAT + 0.6) * RATE));
    sing(out, sung, [
      { note: 57, vowel: VOWELS.oh, seconds: 0.6 }, { note: 60, vowel: VOWELS.ee, seconds: 0.45 },
      { note: 62, vowel: VOWELS.ah, seconds: 0.45 }, { note: 60, vowel: VOWELS.oo, seconds: 0.45 }, { note: 57, vowel: VOWELS.ah, seconds: 1.05 }
    ]);
    level(out, Math.round((sung - 0.1) * RATE), out.length);
    return { samples: out, rate: RATE, name: NAME };
  }

  // One part brought to the clip's peak.
  function level(x, from, to) {
    let peak = 0;
    for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(x[i]));
    const g = peak ? 10 ** (PEAK_DBFS / 20) / peak : 0;
    for (let i = from; i < to; i++) x[i] *= g;
  }

  const TF2Sample = { make, RATE, PEAK_DBFS };
  if (typeof window !== 'undefined') window.TF2Sample = TF2Sample;
  if (typeof module !== 'undefined' && module.exports) module.exports = TF2Sample;
})();
