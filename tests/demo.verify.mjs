// TF2 demos (demo.js): a synthetic SourceTV demo, written here bit by bit,
// with Steam voice (Opus packets with sequence numbers, a lost frame, a DTX
// frame and end-of-transmission markers, from two speakers), messages that
// must be skipped at odd bit offsets, and a legacy vaudio_celt demo; then
// talk spurts whose end marker was lost, real and impossible losses and the
// 16-bit wrap of sequence numbers, and the extraction tool
// (tests/demovoice/extract.mjs). Real demos are players' voices and stay out
// of the repository.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as opus from '../vendor/libopus-1.1/index.mjs';
import { createCodec } from '../vendor/celt-0.11/index.mjs';
import { loadEngine } from './lib/engine.cjs';

const require = createRequire(import.meta.url);
const D = require('../demo.js');
const engine = loadEngine(), A = engine.audio;
// The full chain gets the codec module injected.
engine.codec = await import('../opus-codec.mjs');
let passed = 0;
function check(name, ok, detail = '') { assert.ok(ok, `${name} ${detail}`); passed++; console.log(`  ok    ${name}${detail ? `   [${detail}]` : ''}`); }

// Bits least significant first, as Source writes them.
class BitWriter {
  constructor() { this.bytes = []; this.bit = 0; }
  write(value, n) {
    for (let i = 0; i < n; i++) {
      if ((this.bit & 7) === 0) this.bytes.push(0);
      if (Math.floor(value / 2 ** i) % 2) this.bytes[this.bytes.length - 1] |= 1 << (this.bit & 7);
      this.bit++;
    }
  }
  string(s) { for (const c of s) this.write(c.charCodeAt(0), 8); this.write(0, 8); }
  data(u8) { for (const b of u8) this.write(b, 8); }
  get u8() { return Uint8Array.from(this.bytes); }
}

function crc32(d) {
  let crc = 0xFFFFFFFF;
  for (const b of d) { crc ^= b; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1)); }
  return (~crc) >>> 0;
}

// Steam voice payload: SteamID, sample rate section, Opus section, CRC32.
// The test speakers' SteamIDs are in universe 0, which Steam reserves as
// invalid, so they cannot be anyone's account: 4503603922337793 and
// 4503603922337794 are individual accounts 1 and 2 there.
function steamPayload(steamId, frames) {
  return steamMessage(steamId, [{ rate: 24000 }, { frames }]);
}
// The same with any records in order (W3-02g): { rate } a sample-rate section
// (11), { silence } a silence section (0) of that many samples, { frames } an
// Opus section (6) of frames { seq, data } and 'end' markers; { cut: n } on an
// Opus section leaves out its last n bytes (its length says so), so that its
// last frame's data runs past the end of its record.
function steamMessage(steamId, records) {
  const body = [];
  const id = new DataView(new ArrayBuffer(8));
  id.setBigUint64(0, BigInt(steamId), true);
  body.push(...new Uint8Array(id.buffer));
  for (const r of records) {
    if (r.rate !== undefined) { body.push(11, r.rate & 255, r.rate >> 8); continue; }
    if (r.silence !== undefined) { body.push(0, r.silence & 255, r.silence >> 8); continue; }
    const opusBytes = [];
    for (const f of r.frames) {
      if (f === 'end') { opusBytes.push(0xFF, 0xFF); continue; }
      opusBytes.push(f.data.length & 255, f.data.length >> 8, f.seq & 255, f.seq >> 8, ...f.data);
    }
    const stated = opusBytes.length - (r.cut || 0);
    body.push(6, stated & 255, stated >> 8, ...opusBytes.slice(0, stated));
  }
  const crc = crc32(body);
  body.push(crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, crc >>> 24);
  return Uint8Array.from(body);
}

// A demo: header, then frames of network messages (one packet per frame).
function demoFile(packets, { ticks = 1000, seconds = 15 } = {}) {
  const header = new Uint8Array(1072), dv = new DataView(header.buffer);
  header.set([...'HL2DEMO'].map(c => c.charCodeAt(0)));
  dv.setInt32(8, 3, true); dv.setInt32(12, 24, true);
  header.set([...'Synthetic test'].map(c => c.charCodeAt(0)), 16);
  header.set([...'ctf_2fort'].map(c => c.charCodeAt(0)), 536);
  dv.setFloat32(1056, seconds, true); dv.setInt32(1060, ticks, true); dv.setInt32(1064, packets.length, true);
  const parts = [header];
  // A data table frame the parser skips.
  const table = new Uint8Array(1 + 4 + 4 + 5); table[0] = 6; new DataView(table.buffer).setUint32(5, 5, true); parts.push(table);
  for (const { tick, messages } of packets) {
    const w = new BitWriter();
    for (const m of messages) m(w);
    const data = w.u8, frame = new Uint8Array(1 + 4 + 84 + 4 + data.length), fv = new DataView(frame.buffer);
    frame[0] = 2; fv.setInt32(1, tick, true); fv.setUint32(89, data.length, true); frame.set(data, 93);
    parts.push(frame);
  }
  parts.push(Uint8Array.of(7, 0, 0, 0, 0));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => { out.set(p, at); return at + p.length; }, 0);
  return out;
}
const msg = {
  pause: (w) => { w.write(11, 6); w.write(1, 1); },                                   // leaves the stream off byte alignment
  print: (text) => (w) => { w.write(7, 6); w.string(text); },
  netTick: (w) => { w.write(3, 6); w.write(1234, 32); w.write(15, 16); w.write(1, 16); },
  gameEvent: (w) => { w.write(25, 6); w.write(37, 11); w.write(0x1FFFFFFFFF, 37); },
  entities: (w) => { w.write(26, 6); w.write(24, 11); w.write(1, 1); w.write(77, 32); w.write(0, 1); w.write(3, 11); w.write(13, 20); w.write(0, 1); w.write(8191, 13); },
  voiceInit: (codec, quality = 255, rate = 0) => (w) => { w.write(14, 6); w.string(codec); w.write(quality, 8); if (quality === 255) w.write(rate, 16); },
  voice: (client, payload) => (w) => { w.write(15, 6); w.write(client, 8); w.write(0, 8); w.write(payload.length * 8, 16); w.data(payload); },
  // Server info with the tick length as a 32-bit float, as a server sends it (protocol 24).
  serverInfo: (tick) => (w) => {
    const f = new DataView(new ArrayBuffer(4));
    f.setFloat32(0, tick, true);
    w.write(8, 6); w.write(0, 16 + 32 + 1 + 1 + 32 + 16); w.write(0, 128); w.write(0, 16); w.write(f.getUint32(0, true), 32); w.write(0, 8);
    w.string('tf'); w.string('ctf_2fort'); w.string('sky_tf2_04'); w.string('Synthetic test'); w.write(0, 1);
  }
};

console.log('\n[Demo] Voice in a TF2 demo');
const rate = 24000, tone = (n, at) => Float32Array.from({ length: n }, (_, i) => .3 * Math.sin(2 * Math.PI * 440 * (at + i) / rate));
const encoder = await opus.createEncoder({ sampleRate: rate, channels: 1, bitrate: 32000, vbr: true, complexity: 10 });
const packets = Array.from({ length: 30 }, (_, k) => encoder.encodeFloat(tone(480, 480 * k)));
encoder.free();
// Speaker 1: frames 0-13, frame 14 lost, 15-19, a DTX frame, end; a second
// spurt of frames 0-9 at tick 400 (6 s at 15 ms). Speaker 2: one spurt.
const first = [...packets.slice(0, 14).map((data, i) => ({ seq: 100 + i, data })), ...packets.slice(15, 20).map((data, i) => ({ seq: 115 + i, data })),
  { seq: 120, data: Uint8Array.of(packets[0][0]) }, 'end'];
const second = [...packets.slice(20, 30).map((data, i) => ({ seq: 7 + i, data })), 'end'];
const bytes = demoFile([
  { tick: 100, messages: [msg.netTick, msg.print('hello'), msg.voiceInit('steam'), msg.pause, msg.entities] },
  { tick: 200, messages: [msg.pause, msg.voice(1, steamPayload('4503603922337793', first.slice(0, 10))), msg.gameEvent] },
  { tick: 201, messages: [msg.voice(1, steamPayload('4503603922337793', first.slice(10))), msg.pause, msg.voice(2, steamPayload('4503603922337794', second.slice(0, 5)))] },
  { tick: 400, messages: [msg.voice(1, steamPayload('4503603922337793', second)), msg.voice(2, steamPayload('4503603922337794', second.slice(5)))] },
  { tick: 401, messages: [msg.voice(3, Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12))] }  // bad CRC
]);
// tests/demo/synthetic.dem is this demo, for the browser test (browser.verify.js).
const fixture = new URL('./demo/synthetic.dem', import.meta.url);
if (process.argv.includes('--write-fixture')) { fs.mkdirSync(new URL('./demo/', import.meta.url), { recursive: true }); fs.writeFileSync(fixture, bytes); }
check('tests/demo/synthetic.dem is this demo', fs.existsSync(fixture) && Buffer.compare(fs.readFileSync(fixture), Buffer.from(bytes)) === 0,
  'node tests/demo.verify.mjs --write-fixture rewrites it');
const parsed = D.parse(bytes);
check('The header and the tick length are read', parsed.header.map === 'ctf_2fort' && parsed.header.protocol === 24 && Math.abs(parsed.intervalPerTick - .015) < 1e-9,
  `${parsed.header.map}, protocol ${parsed.header.protocol}`);
check('Every message is read, including ones that leave the stream off byte alignment', parsed.errors === 0 && parsed.voice.length === 6 && parsed.codecs[0].codec === 'steam',
  `${parsed.voice.length} voice messages, ${parsed.errors} errors`);
const [s1, s2] = parsed.speakers;
check('Speakers are told apart by SteamID; a payload that fails its CRC is not taken for voice', parsed.speakers.length === 2 && parsed.unreadable === 1
  && s1.id === '4503603922337793' && s2.id === '4503603922337794');
const opusPackets = s1.packets.filter(p => p.kind === 'opus');
check('Every Opus packet comes out byte for byte with its sequence number', opusPackets.length === 30
  && opusPackets.slice(0, 19).every((p, i) => p.seq === first[i].seq && Buffer.compare(Buffer.from(p.data), Buffer.from(first[i].data)) === 0));
check('Frames, talk spurts, DTX and the lost frame are counted', s1.frames === 30 && s1.spurts === 2 && s1.dtx === 1 && s1.lost === 1 && s2.spurts === 1,
  `${s1.frames} frames, ${s1.spurts} spurts, ${s1.dtx} DTX, ${s1.lost} lost`);

const decoded = await D.decode(parsed, s1, { opus: (r) => opus.createDecoder({ sampleRate: r, channels: 1 }) });
const second0 = Math.round(200 * .015 * rate);
check('Talk spurts sit at their demo tick; frames within one run back to back, the lost one concealed',
  decoded.concealed === 1 && decoded.spurts === 2 && decoded.samples.length === second0 + 10 * 480, `${(decoded.samples.length / rate).toFixed(3)} s`);
// Speaker 2's numbers run on (7-16) though its second half arrives 3 s later
// with no marker between: one run, frames back to back.
const decoded2 = await D.decode(parsed, s2, { opus: (r) => opus.createDecoder({ sampleRate: r, channels: 1 }) });
check('A run whose numbers continue stays one run, however late its second half', decoded2.spurts === 1 && decoded2.samples.length === 10 * 480 && decoded2.concealed === 0,
  `${decoded2.spurts} spurt, ${decoded2.samples.length} samples`);
check('The frame log marks coded, lost, DTX and silent frames', decoded.frameLog[14] === 5 && decoded.frameLog[20] === 4
  && decoded.frameLog[5] === 2 && decoded.frameLog[25] === 0 && decoded.frameLog[second0 / 480] === 2);
// The decoded tone: Opus's lookahead delays it by 6.5 ms (156 samples), and
// the SILK layer shifts a low tone a little further (finding 20).
const match = (lag) => {
  let dot = 0, ea = 0, eb = 0;
  const ref = tone(14 * 480, -lag);
  for (let i = 480; i < 14 * 480; i++) { dot += decoded.samples[i] * ref[i]; ea += ref[i] ** 2; eb += decoded.samples[i] ** 2; }
  return dot / Math.sqrt(ea * eb);
};
const lags = Array.from({ length: 41 }, (_, k) => 136 + k), best = lags.reduce((b, l) => (match(l) > match(b) ? l : b));
check('The voice decodes back to the tone', match(best) > .98, `r ${match(best).toFixed(3)} at ${best} samples`);

// W3-02g: a demo's own packets, for the game's decoder and voice queue
// (docs/work-orders/W3-02g-demo-packets.md, part a). The reader says where
// each packet came from, and decode() gives each message as it came.
const sha = (a) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
{
  // Each packet's message (m, its index in parsed.voice), record (r, every
  // record of the message counted: the sample-rate record is 0) and rate.
  const where = (sp) => sp.packets.map((p) => `${p.m}:${p.r}:${p.rate}`).join(' ');
  const s1Where = ['0:1:24000 '.repeat(10), '1:1:24000 '.repeat(11), '3:1:24000 '.repeat(11)].join('').trim();
  const s2Where = ['2:1:24000 '.repeat(5), '4:1:24000 '.repeat(6)].join('').trim();
  check('W3-02g: each Steam packet gains its message\'s index (m), its record\'s (r) and the message\'s sample rate; no packet is short',
    where(s1) === s1Where && where(s2) === s2Where && [...s1.packets, ...s2.packets].every((p) => !('short' in p))
    && s1.packets.length === 32 && s2.packets.length === 11,
    `${s1.packets.length} and ${s2.packets.length} packets`);
  // What decode() returned before W3-02g, by hashes recorded on main (61c8834) before any change.
  const was = {
    '4503603922337793': ['23d74bb548b41a9103a8390bc1981df6bcecff360ad0d92b7c71b8b3d19331a9', '80cf19bae3df4c23ec91d076def16a088d54ed7227473651ecd3a19a2f7a1a80',
      '4d0df7856e7468e8d7e9fd3327eab5089955c54175e3dd5e09dc47a19ac5c658'],
    '4503603922337794': ['d1182b6632daadddb88a032bc60bcc4558506eedc9ec5da7796daf2bb0c42190', '3500d93214caf7f502af5adcd28f8f4fb3620eae3bedbeb327cc5c68a57b3129',
      '1de8ce6fda33fa4f952d3bd4785e8fb2e5ce60236a603e9038fb4d81c3f29223']
  };
  const same = [[s1, decoded], [s2, decoded2]].every(([sp, d]) => isDeepStrictEqual([sha(d.samples), sha(d.frameLog), sha(d.frameBytes)], was[sp.id]));
  check('decode() gives synthetic.dem\'s samples, frame logs and frame sizes of main, both speakers, by hashes recorded there before any change', same
    && Object.keys(decoded).join() === 'samples,rate,frameSeconds,frameSamples,frameLog,frameBytes,concealed,undecodable,spurts,packets,firstTick,tickSeconds');
  // The messages: every frame byte for byte, every end marker, in their
  // messages' order; at, where the file's own timing lays each message's
  // first frame (the frame log's slot round(at / 480), since the decode lays
  // a frame at a 24 kHz sample and logs it at its nearest slot).
  const flat = (d) => d.packets.flatMap((m) => m.records.flatMap((r) => r.frames ? r.frames.map((e) => (e.end ? 'end' : `${e.seq}:${Buffer.from(e.data).toString('hex')}`)) : [`silence ${r.silence}`]));
  const want = (sp) => sp.packets.map((p) => (p.kind === 'end' ? 'end' : p.kind === 'silence' ? `silence ${p.samples}` : `${p.seq}:${Buffer.from(p.data).toString('hex')}`));
  const ats = decoded.packets.map((m) => m.at).join(), ats2 = decoded2.packets.map((m) => m.at).join();
  check('decode()\'s packets: one entry per message, every frame byte for byte and every end marker in order, the tick, the rate, firstTick and tickSeconds',
    isDeepStrictEqual(flat(decoded), want(s1)) && isDeepStrictEqual(flat(decoded2), want(s2)) && decoded.packets.length === 3 && decoded2.packets.length === 2
    && decoded.packets.map((m) => m.tick).join() === '200,201,400' && decoded2.packets.map((m) => m.tick).join() === '201,400'
    && [...decoded.packets, ...decoded2.packets].every((m) => m.rate === 24000 && m.records.length === 1)
    && decoded.firstTick === 200 && decoded2.firstTick === 201 && decoded.tickSeconds === parsed.intervalPerTick
    && decoded.packets[0].records[0].frames[0].data === s1.packets[0].data,
    `${decoded.packets.length} and ${decoded2.packets.length} messages`);
  // Speaker 1: its second message starts after the 10 frames of its first
  // (the run goes on); its third at its own tick, 6 s after the first.
  // Speaker 2's runs on with its numbers, back to back.
  check('decode()\'s at: where the file\'s own timing lays each message\'s first frame, which the frame log has at slot round(at / 480)',
    ats === `0,4800,${second0}` && ats2 === '0,2400' && decoded.packets.every((m) => decoded.frameLog[Math.round(m.at / 480)] !== 0)
    && decoded.frameLog[Math.round(decoded.packets[1].at / 480)] === 2, `${ats}; ${ats2}`);
  // A frame whose data runs past its record: cut there as before, marked short.
  const cutDemo = D.parse(demoFile([{ tick: 10, messages: [msg.voiceInit('steam'), msg.voice(1, steamMessage('4503603922337793',
    [{ silence: 300 }, { rate: 24000 }, { frames: [{ seq: 0, data: packets[0] }, { seq: 1, data: packets[1] }], cut: 5 }]))] }]));
  const cp = cutDemo.speakers[0].packets;
  const cd = await D.decode(cutDemo, cutDemo.speakers[0], { opus: (r) => opus.createDecoder({ sampleRate: r, channels: 1 }) });
  check('A frame whose data runs past the end of its record comes out cut there, marked short; every record is counted in r; a packet before the message\'s sample-rate record has rate null, and the message\'s rate is that record\'s',
    cp.length === 3 && cp[0].kind === 'silence' && cp[0].r === 0 && cp[0].rate === null && cp[1].r === 2 && cp[1].rate === 24000 && !('short' in cp[1])
    && cp[2].short === true && cp[2].data.length === packets[1].length - 5 && cd.packets.length === 1 && cd.packets[0].rate === 24000
    && isDeepStrictEqual(cd.packets[0].records.map((r) => (r.frames ? r.frames.map((e) => `${e.seq}${e.short ? ' short' : ''}`).join() : r.silence)), [300, '0,1 short']),
    JSON.stringify(cd.packets[0].records.map((r) => (r.frames ? r.frames.length : r.silence))));
}

// tests/demo/queue.dem (W3-02g): a demo for the game's decoder and voice
// queue on a demo's own packets; tests/render-channel.verify.mjs renders it,
// and the page's checks can choose either speaker. Speaker 1 is shaped as
// Set D's demo (finding 21, and the orchestrator's private look (i) in the
// order): phrases that open with 8 frames from number 0 and go on with 3
// frames every fourth tick, each ended by an end marker and, four ticks
// later, a silence record of 1,500 samples. A long pause (70 ticks) before
// its second phrase, which opens the queue again; a short one (16 ticks)
// before its third, which joins it; one of 26 ticks before its fourth, which
// joins it at 300 frames a second and opens it at 66.67. Inside its
// phrases: 3 frames that never reached the server in front of a message
// (concealed in front of its first frame), one missing between two frames of
// a message (concealed inside it), two messages on one tick; an opening of
// 13 frames (refused by the game); a message of 7 + 7 frames in two records
// (each fits, together refused) and one of 4 + 5 (taken); an empty packet (an
// end marker alone) 20 ticks before a phrase; 34 frames that never reached
// the server, then a message of 12 frames (10 concealed and 7 decoded: the
// record is cut at 17, and refused) and one of 5 (4 concealed and 5 decoded:
// taken), Set J's shape (finding 29); and last an end marker alone 140 ticks
// after the voice, past a render's end. Speaker 2 has one short phrase from
// number 0. The tick length is the server's float 0.015. Test SteamIDs of
// universe 0.
const QUEUE_IDS = ['4503603922337793', '4503603922337794'];
async function queueDemo() {
  // A phrase's frames, coded by one encoder as Steam's sender codes a spurt:
  // harmonics of f0 under a syllable envelope, at a level of the phrase's own.
  const coded = async (count, f0, level) => {
    const enc = await opus.createEncoder({ sampleRate: rate, channels: 1, bitrate: 32000, vbr: true, complexity: 10 });
    const out = [];
    for (let k = 0; k < count; k++) {
      out.push(enc.encodeFloat(Float32Array.from({ length: 480 }, (_, i) => {
        const t = (480 * k + i) / rate;
        let v = 0;
        for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
        return level * (0.55 + 0.45 * Math.sin(2 * Math.PI * 3 * t)) * v / 2;
      })));
    }
    enc.free();
    return out;
  };
  const voice = [];
  // A message of speaker `who` on `tick`: its records after the sample-rate record.
  const add = (who, tick, ...records) => voice.push({ who, tick, records });
  // Frames a to b of a phrase, less those in `skip`, with an end marker after them when `end`.
  const run = (f, a, b, { skip = [], end = false } = {}) => {
    const out = [];
    for (let s = a; s <= b; s++) if (!skip.includes(s)) out.push({ seq: s, data: f[s] });
    return { frames: end ? [...out, 'end'] : out };
  };
  // A steady phrase of speaker `who`: frames 0-7 on tick t, then 3 frames
  // every 4 ticks up to frame `last`, the end marker with the last ones; the
  // silence record 4 ticks after. Returns the silence record's tick.
  const steady = (who, f, t, last) => {
    add(who, t, run(f, 0, 7));
    let tick = t;
    for (let s = 8; s <= last; s += 3) { tick += 4; add(who, tick, run(f, s, Math.min(last, s + 2), { end: s + 2 >= last })); }
    add(who, tick + 4, { silence: 1500 });
    return tick + 4;
  };
  const one = 0, two = 1;
  // Phrase 1, tick 100.
  const f1 = await coded(50, 130, 0.25);
  add(one, 100, run(f1, 0, 7));
  add(one, 104, run(f1, 8, 10)); add(one, 108, run(f1, 11, 13)); add(one, 112, run(f1, 14, 16));
  add(one, 120, run(f1, 20, 22));                        // 17-19 never reached the server
  add(one, 124, run(f1, 23, 25));
  add(one, 132, run(f1, 26, 28)); add(one, 132, run(f1, 29, 31));   // two on one tick
  add(one, 136, run(f1, 32, 34));
  add(one, 140, run(f1, 35, 38, { skip: [37] }));        // 37 never reached the server
  add(one, 144, run(f1, 39, 41)); add(one, 148, run(f1, 42, 44)); add(one, 152, run(f1, 45, 47));
  add(one, 156, run(f1, 48, 49, { end: true }));
  add(one, 160, { silence: 1500 });
  // Phrase 2 after a long pause, phrase 3 after a short one, phrase 4 after
  // one of 26 ticks.
  const end2 = steady(one, await coded(50, 175, 0.1), 230, 49);
  const end3 = steady(one, await coded(50, 150, 0.3), end2 + 16, 49);
  const end4 = steady(one, await coded(50, 140, 0.2), end3 + 26, 49);
  // Speaker 2's phrase, among speaker 1's.
  steady(two, await coded(17, 220, 0.2), 400, 16);
  // Phrase 5: an opening of 13 frames; 7 + 7 and 4 + 5 frames in two records.
  const f4 = await coded(60, 120, 0.15), t4 = end4 + 70;
  add(one, t4, run(f4, 0, 12));
  add(one, t4 + 4, run(f4, 13, 15)); add(one, t4 + 8, run(f4, 16, 18));
  add(one, t4 + 12, run(f4, 19, 25), run(f4, 26, 32));
  add(one, t4 + 16, run(f4, 33, 35));
  add(one, t4 + 20, run(f4, 36, 39), run(f4, 40, 44));
  for (let s = 45, t = t4 + 24; s <= 59; s += 3, t += 4) add(one, t, run(f4, s, s + 2, { end: s === 57 }));
  add(one, t4 + 44, { silence: 1500 });
  // Phrase 6: an empty packet 20 ticks before it; 34 frames lost, then 12 and 5.
  const f5 = await coded(80, 160, 0.2), t5 = t4 + 44 + 70;
  add(one, t5 - 20, { frames: ['end'] });
  add(one, t5, run(f5, 0, 7)); add(one, t5 + 4, run(f5, 8, 10)); add(one, t5 + 8, run(f5, 11, 13));
  add(one, t5 + 12, run(f5, 48, 59));                    // 14-47 never reached the server
  add(one, t5 + 16, run(f5, 60, 64));
  for (let s = 65, t = t5 + 20; s <= 79; s += 3, t += 4) add(one, t, run(f5, s, s + 2, { end: s === 77 }));
  add(one, t5 + 40, { silence: 1500 });
  // Past the end: an end marker alone 140 ticks after the voice.
  add(one, t5 + 180, { frames: ['end'] });
  // One demo frame per tick, its messages in order.
  const frames = [{ tick: 90, messages: [msg.serverInfo(0.015), msg.voiceInit('steam')] }];
  for (const m of voice.map((v, k) => ({ ...v, k })).sort((a, b) => a.tick - b.tick || a.k - b.k)) {
    const payload = msg.voice(m.who + 1, steamMessage(QUEUE_IDS[m.who], [{ rate: 24000 }, ...m.records]));
    if (frames[frames.length - 1].tick === m.tick) frames[frames.length - 1].messages.push(payload);
    else frames.push({ tick: m.tick, messages: [payload] });
  }
  return demoFile(frames, { ticks: 800, seconds: 12 });
}
const queueBytes = await queueDemo();
const queueFixture = new URL('./demo/queue.dem', import.meta.url);
if (process.argv.includes('--write-fixture')) fs.writeFileSync(queueFixture, queueBytes);
check('tests/demo/queue.dem is the demo these checks make', fs.existsSync(queueFixture) && Buffer.compare(fs.readFileSync(queueFixture), Buffer.from(queueBytes)) === 0,
  'node tests/demo.verify.mjs --write-fixture rewrites it');
{
  // The reader on queue.dem: the server's float tick length; every frame,
  // end marker and silence record of each message in decode()'s packets, in
  // order, two records where the message has two.
  const q = D.parse(queueBytes), [q1, q2] = q.speakers;
  const opusDecoders1 = { opus: (r) => opus.createDecoder({ sampleRate: r, channels: 1 }) };
  const [d1, d2] = [await D.decode(q, q1, opusDecoders1), await D.decode(q, q2, opusDecoders1)];
  const flat = (d) => d.packets.flatMap((m) => m.records.flatMap((r) => (r.frames ? r.frames.map((e) => (e.end ? 'end' : `${e.seq}:${Buffer.from(e.data).toString('hex')}`)) : [`silence ${r.silence}`])));
  const want = (sp) => sp.packets.map((p) => (p.kind === 'end' ? 'end' : p.kind === 'silence' ? `silence ${p.samples}` : `${p.seq}:${Buffer.from(p.data).toString('hex')}`));
  const shape = d1.packets.map((m) => m.records.map((r) => (r.frames ? r.frames.filter((e) => !e.end).length : 's')).join('+'));
  const ticks = d1.packets.map((m) => m.tick);
  check('queue.dem as read: the float tick length, two speakers, each message\'s frames, end markers and silence records in order, 7 + 7 and 4 + 5 in two records, two messages on one tick',
    q.errors === 0 && q.intervalPerTick === Math.fround(0.015) && d1.tickSeconds === Math.fround(0.015) && q.speakers.length === 2
    && q1.id === QUEUE_IDS[0] && q2.id === QUEUE_IDS[1] && isDeepStrictEqual(flat(d1), want(q1)) && isDeepStrictEqual(flat(d2), want(q2))
    && d1.packets.length === 88 && d2.packets.length === 5 && shape.includes('7+7') && shape.includes('4+5') && shape.includes('13') && shape.includes('12')
    && shape.filter((s) => s === 's').length === 6 && ticks.some((t, k) => k && t === ticks[k - 1]) && d1.firstTick === 100 && d2.firstTick === 400
    && d1.packets.every((m) => m.rate === 24000) && q1.packets.every((p) => !p.short),
    `${d1.packets.length} and ${d2.packets.length} messages; ${q.intervalPerTick} s a tick`);
  // at, where the 3 frames that never reached the server are concealed in front of a message: after
  // them (the frame log has them lost); where one is missing inside a message: at its first frame.
  const m120 = d1.packets.find((m) => m.tick === 120), m140 = d1.packets.find((m) => m.tick === 140);
  check('queue.dem\'s at: a message whose first frame comes after 3 concealed ones is laid after them, and one with a gap inside at its first frame',
    m120.at === d1.packets.find((m) => m.tick === 112).at + 6 * 480 && [1, 2, 3].every((k) => d1.frameLog[Math.round(m120.at / 480) - k] === 5)
    && d1.frameLog[Math.round(m120.at / 480)] === 2 && m140.at === d1.packets.find((m) => m.tick === 136).at + 3 * 480
    && d1.frameLog[Math.round(m140.at / 480) + 2] === 5, `${m120.at}, ${m140.at}`);
}

// Talk spurts after a lost end marker. One speaker's frames as SourceTV
// writes them: the 3 frames (60 ms) sent since the last batch go out together
// every 4 ticks. `lost` frames never reached the server; `end` closes the
// run with its marker.
const opusDecoders = { opus: (r) => opus.createDecoder({ sampleRate: r, channels: 1 }) };
const run = (tick0, seq0, n, { lost = [], end = false } = {}) => {
  const out = [];
  for (let i = 0; i < n; i++) {
    const tick = tick0 + 4 * Math.floor(i / 3);
    if (!out.length || out[out.length - 1].tick !== tick) out.push({ tick, frames: [] });
    if (!lost.includes(i)) out[out.length - 1].frames.push({ seq: (seq0 + i) & 0xFFFF, data: packets[i % packets.length] });
  }
  if (end) out[out.length - 1].frames.push('end');
  return out.filter(m => m.frames.length);
};
const steamDemo = (...runs) => D.parse(demoFile(runs.flat().map(({ tick, frames }) => ({ tick, messages: [msg.voice(1, steamPayload('4503603922337793', frames))] }))));
const decodeOne = (demo) => D.decode(demo, demo.speakers[0], opusDecoders);
const at = (tick) => Math.round((tick - 100) * .015 * rate);   // every case starts at tick 100
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
{
  // Ten frames at tick 100 (written up to sample 4800, tick 113.3), then a
  // second spurt whose numbers start again: its marker-carrying packet lost.
  const lostMarkerDemo = steamDemo(run(100, 0, 10), run(300, 0, 10, { end: true }));
  const lostMarker = await decodeOne(lostMarkerDemo), lostCount = lostMarkerDemo.speakers[0].lost;
  const intact = await decodeOne(steamDemo(run(100, 0, 10, { end: true }), run(300, 0, 10, { end: true })));
  check('A spurt after a lost end marker, its numbers starting again, sits at its tick with a fresh decoder, and no frame counts as lost',
    lostMarker.spurts === 2 && lostMarker.concealed === 0 && lostMarker.samples.length === at(300) + 10 * 480 && same(lostMarker.samples, intact.samples) && lostCount === 0,
    `${lostMarker.spurts} spurts, ${(lostMarker.samples.length / rate).toFixed(3)} s, ${same(lostMarker.samples, intact.samples) ? 'the same samples as with its marker' : 'not the samples it has with its marker'}, ${lostCount} counted lost`);
  // The same after 30 minutes of silence: a number going backwards is a
  // break whatever time has passed (65526 frames would fit in 30 minutes).
  const tick30 = 100 + 30 * 60 / .015, longDemo = steamDemo(run(100, 0, 10), run(tick30, 0, 10, { end: true }));
  const long = await decodeOne(longDemo);
  check('and after 30 minutes of silence it is still a new spurt at its tick, nothing concealed',
    long.spurts === 2 && long.concealed === 0 && long.samples.length === at(tick30) + 10 * 480 && longDemo.speakers[0].lost === 0,
    `${long.spurts} spurts, ${long.concealed} concealed, ends at ${(long.samples.length / rate / 60).toFixed(2)} min`);
  // Tick 117 is sample 6120, within four frames (sample 6720) of the write position.
  const close = await decodeOne(steamDemo(run(100, 0, 10), run(117, 0, 10, { end: true })));
  check('the same spurt arriving within four frames of the write position is decoded in place',
    close.spurts === 1 && close.concealed === 0 && close.samples.length === 20 * 480, `${close.spurts} spurt, ${close.samples.length} samples`);
  // Numbers 10-19 continue the run, though they arrive 3.8 s late.
  const late = await decodeOne(steamDemo(run(100, 0, 10), run(500, 10, 10, { end: true })));
  check('A run whose numbers continue is not split however late its packets are',
    late.spurts === 1 && late.concealed === 0 && late.samples.length === 20 * 480, `${late.spurts} spurt, ${late.samples.length} samples`);
  // Frames 10-49 (0.8 s) lost before the server; frame 50 arrives at its time.
  const gap = await decodeOne(steamDemo(run(100, 0, 60, { lost: Array.from({ length: 40 }, (_, k) => 10 + k), end: true })));
  check('A real loss longer than four frames, its numbers jumping by as much, is concealed and not split',
    gap.spurts === 1 && gap.concealed === 40 && gap.samples.length === 60 * 480 && gap.frameLog.slice(10, 50).every(c => c === 5) && gap.frameLog[50] !== 5,
    `${gap.concealed} frames concealed, ${gap.spurts} spurt`);
  // Number 5000 one batch after number 9: 4990 frames in 60 ms.
  const corrupt = await decodeOne(steamDemo(run(100, 0, 10), run(116, 5000, 10, { end: true })));
  check('A jump far larger than the time that passed conceals nothing',
    corrupt.concealed === 0 && corrupt.spurts === 1 && corrupt.samples.length === 20 * 480, `${corrupt.concealed} frames concealed, ${(corrupt.samples.length / rate).toFixed(2)} s`);
  // The slack, from both sides: frames 0-2, then a jump of 24 or 26 frames
  // in the same batch (no time elapsed). 25 frames is half a second.
  const jumpAt = (j) => steamDemo([{ tick: 100, frames: [0, 1, 2, 3 + j, 4 + j, 5 + j].map((seq, i) => ({ seq, data: packets[i] })).concat(['end']) }]);
  const [inside, outside] = await Promise.all([24, 26].map(j => decodeOne(jumpAt(j))));
  check('A jump just inside half a second with no time elapsed is concealed; one just outside it is a break that conceals nothing',
    inside.concealed === 24 && inside.spurts === 1 && inside.samples.length === 30 * 480 && outside.concealed === 0 && outside.spurts === 1 && outside.samples.length === 6 * 480,
    `${inside.concealed} and ${outside.concealed} frames concealed`);
  // The time that passed is counted from the previous packet, not from the
  // spurt's start: 150 frames (3 s), then a 100-frame jump in the last batch.
  const lastTickAt = 100 + 4 * 49;
  const deep = await decodeOne(steamDemo(run(100, 0, 150), [{ tick: lastTickAt, frames: [{ seq: 250, data: packets[0] }, 'end'] }]));
  check('A large jump late in a long spurt with no time since the previous packet conceals nothing',
    deep.concealed === 0 && deep.spurts === 1 && deep.samples.length === 151 * 480, `${deep.concealed} frames concealed`);
  // 65530-65534, then 65535 or 0 lost, then on past the wrap.
  const wrap = [5, 6].map(i => steamDemo(run(100, 65530, 12, { lost: [i], end: true })));
  const wrapped = await Promise.all(wrap.map(decodeOne));
  check('A frame lost at the 16-bit wrap of sequence numbers is concealed and counted',
    wrapped.every((w, k) => w.concealed === 1 && w.frameLog[5 + k] === 5 && w.samples.length === 12 * 480 && w.spurts === 1)
      && wrap.every(w => w.speakers[0].lost === 1 && w.speakers[0].spurts === 1),
    `${wrapped.map(w => w.concealed).join(' and ')} concealed, ${wrap.map(w => w.speakers[0].lost).join(' and ')} counted lost`);
}

// The extraction tool on the fixture: the summary of the checks above, a WAV
// with each spurt at its tick and the packet and frame tables.
{
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tf2ve-extract-'));
  try {
    const printed = execFileSync(process.execPath, [fileURLToPath(new URL('./demovoice/extract.mjs', import.meta.url)), fileURLToPath(fixture), '--out', out], { encoding: 'utf8' });
    const wav = fs.readFileSync(path.join(out, 'synthetic.4503603922337793.wav'));
    const packetRows = fs.readFileSync(path.join(out, 'synthetic.4503603922337793.packets.tsv'), 'utf8').trim().split('\n');
    const frameRows = fs.readFileSync(path.join(out, 'synthetic.4503603922337793.frames.tsv'), 'utf8').trim().split('\n');
    check('tests/demovoice/extract.mjs summarises the fixture as these checks do', /4503603922337793: 30 frames in 2 talk spurts, 1 DTX, 1 lost before the server/.test(printed)
      && /4503603922337794: 10 frames in 1 talk spurt, 0 DTX, 0 lost before the server/.test(printed) && /2 speakers/.test(printed),
      printed.split('\n').find(l => l.includes('4503603922337793')).trim());
    check('and writes the decoded voice, its packets and its frame log', wav.readUInt32LE(24) === rate && wav.readUInt32LE(40) === 2 * decoded.samples.length
      && wav.readInt16LE(44 + 2 * 1000) === Math.max(-32768, Math.min(32767, Math.round(decoded.samples[1000] * 32768)))
      && packetRows.length === 1 + 32 && frameRows.length === 1 + decoded.frameLog.length,
      `${(wav.readUInt32LE(40) / 2 / rate).toFixed(2)} s, ${packetRows.length - 1} packets, ${frameRows.length - 1} frames`);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
  // Without --out it writes to tests/demovoice/out/ (git-ignored), never
  // beside the demo, wherever the demo is and whatever the working folder.
  const away = fs.mkdtempSync(path.join(os.tmpdir(), 'tf2ve-demo-')), base = `tf2ve-check-${process.pid}`;
  const outDir = fileURLToPath(new URL('./demovoice/out/', import.meta.url)), existed = fs.existsSync(outDir);
  try {
    fs.copyFileSync(fixture, path.join(away, `${base}.dem`));
    const printed = execFileSync(process.execPath, [fileURLToPath(new URL('./demovoice/extract.mjs', import.meta.url)), `${base}.dem`], { cwd: away, encoding: 'utf8' });
    const beside = fs.readdirSync(away), written = (fs.existsSync(outDir) ? fs.readdirSync(outDir) : []).filter(f => f.startsWith(`${base}.`));
    check('Without --out the tool writes into tests/demovoice/out/ and nothing beside the demo', beside.join() === `${base}.dem` && written.length === 6
      && printed.includes(`writing to ${path.resolve(outDir)}`), `${beside.length - 1} files beside the demo, ${written.length} in tests/demovoice/out/`);
  } finally {
    fs.rmSync(away, { recursive: true, force: true });
    if (fs.existsSync(outDir)) for (const f of fs.readdirSync(outDir)) if (f.startsWith(`${base}.`)) fs.rmSync(path.join(outDir, f));
    if (!existed && fs.existsSync(outDir) && !fs.readdirSync(outDir).length) fs.rmdirSync(outDir);
  }
}

// Legacy engine codec: bare 64-byte CELT packets, no SteamID or CRC.
const celt = await createCodec(22050, 512, { packetBytes: 64 });
const celtTone = Float32Array.from({ length: 512 * 20 }, (_, i) => .3 * Math.sin(2 * Math.PI * 440 * i / 22050));
const celtPackets = Array.from({ length: 20 }, (_, k) => celt.encode(celtTone.subarray(512 * k, 512 * (k + 1))));
celt.free();
const join = (list) => { const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0)); list.reduce((at, p) => { out.set(p, at); return at + p.length; }, 0); return out; };
const legacyBytes = demoFile([
  { tick: 10, messages: [msg.voiceInit('vaudio_celt', 5)] },
  { tick: 20, messages: [msg.voice(4, join(celtPackets.slice(0, 10)))] },
  { tick: 21, messages: [msg.pause, msg.voice(4, join(celtPackets.slice(10)))] }
]);
const legacy = D.parse(legacyBytes);
const ls = legacy.speakers[0];
check('A vaudio_celt demo gives its 64-byte packets at 22050 Hz', legacy.codecs[0].rate === 22050 && ls && ls.codec === 'vaudio_celt' && ls.frames === 20,
  ls ? `${ls.frames} packets` : 'no speaker');
const legacyAudio = await D.decode(legacy, ls, { celt: (r, f, b) => createCodec(r, f, { packetBytes: b }) });
check('and decodes with CELT 0.11 into one talk spurt', legacyAudio.samples.length === 20 * 512 && legacyAudio.spurts === 1 && legacyAudio.frameLog.every(c => c === 3));
{
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tf2ve-extract-'));
  try {
    fs.writeFileSync(path.join(out, 'legacy.dem'), legacyBytes);
    const line = execFileSync(process.execPath, [fileURLToPath(new URL('./demovoice/extract.mjs', import.meta.url)), path.join(out, 'legacy.dem'), '--out', out], { encoding: 'utf8' })
      .split('\n').find(l => l.includes('client 4:')) || '';
    check('and the tool counts its talk spurts from the decode', /20 frames in 1 talk spurt \(from gaps in ticks\)/.test(line), line.trim());
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
}

// vaudio_celt_high: the 44100 Hz CELT mode with 1024-sample frames and
// 128-byte packets, fed 22050 Hz sound (W3-03). Before W3-06 the reader cut
// such a demo's voice into 120-byte packets of 256 samples at 44100 Hz, and
// none of it came out as sound.
const lag = (a, b, from, to) => {
  let best = from, r = -Infinity;
  for (let l = from; l <= to; l++) {
    let dot = 0, ea = 0, eb = 0;
    for (let i = 2048; i < a.length - 2048; i++) { dot += a[i] * b[i + l]; ea += a[i] ** 2; eb += b[i + l] ** 2; }
    if (dot / Math.sqrt(ea * eb) > r) { r = dot / Math.sqrt(ea * eb); best = l; }
  }
  return { lag: best, r };
};
{
  const high = await createCodec(44100, 1024, { packetBytes: 128, complexity: 5 });
  const tone = Float32Array.from({ length: 1024 * 12 }, (_, i) => .3 * Math.sin(2 * Math.PI * 440 * i / 22050));
  const packets = Array.from({ length: 12 }, (_, k) => high.encode(tone.subarray(1024 * k, 1024 * (k + 1))));
  const lookahead = high.lookahead;
  high.free();
  const parsedHigh = D.parse(demoFile([
    { tick: 10, messages: [msg.voiceInit('vaudio_celt_high', 5)] },
    { tick: 20, messages: [msg.voice(4, join(packets.slice(0, 6)))] },
    { tick: 21, messages: [msg.voice(4, join(packets.slice(6)))] }
  ]));
  const hs = parsedHigh.speakers[0];
  check('A vaudio_celt_high demo gives its 128-byte packets, at 22050 Hz', hs && hs.codec === 'vaudio_celt_high' && hs.rate === 22050
    && hs.frames === 12 && hs.packets.every(p => p.data.length === 128), hs ? `${hs.frames} packets` : 'no speaker');
  const made = [];
  const audio = await D.decode(parsedHigh, hs, { celt: (r, f, b) => { made.push([r, f, b]); return createCodec(r, f, { packetBytes: b }); } });
  const { lag: at, r } = lag(tone, audio.samples, 0, 200);
  check('and decodes with the 44100 Hz mode into the tone it was made from, at 22050 Hz', made.join() === '44100,1024,128' && audio.rate === 22050
    && audio.samples.length === 12 * 1024 && audio.frameSamples === 1024 && Math.abs(audio.frameSeconds - 1024 / 22050) < 1e-12
    && at === lookahead && r > .99, `codec ${made.join(' ')}, delay ${at} samples, r ${r.toFixed(4)}`);
}

// With the pitch filter compiled in (the game's build, W3-08), a vaudio_celt
// packet whose filter flag is set decodes. The build bundled before refused
// every such packet (CELT_CORRUPTED_DATA), so a real vaudio_celt demo of a
// pitched voice did not decode.
{
  const { filterFlag } = await import('./celt011/build.mjs');
  const enc = await createCodec(22050, 512, { packetBytes: 64, complexity: 5 });
  const voiced = Float32Array.from({ length: 512 * 24 }, (_, i) => {
    let v = 0;
    for (let h = 1; h <= 9; h++) v += Math.sin(2 * Math.PI * 200 * h * i / 22050 + h) / h;
    return .15 * v;
  });
  const packets = Array.from({ length: 24 }, (_, k) => enc.encode(voiced.subarray(512 * k, 512 * (k + 1))));
  const lookahead = enc.lookahead;
  enc.free();
  const flagged = packets.filter(filterFlag).length;
  const parsedPitched = D.parse(demoFile([
    { tick: 10, messages: [msg.voiceInit('vaudio_celt', 5)] },
    { tick: 20, messages: [msg.voice(4, join(packets))] }
  ]));
  const ps = parsedPitched.speakers[0];
  const audio = await D.decode(parsedPitched, ps, { celt: (r, f, b) => createCodec(r, f, { packetBytes: b }) });
  const { lag: at, r } = lag(voiced, audio.samples, 0, 200);
  check('A vaudio_celt demo of a pitched voice, its packets made with the pitch filter on, decodes into that voice',
    flagged >= 20 && ps.frames === 24 && audio.samples.length === 24 * 512 && at === lookahead && r > .98,
    `${flagged} of 24 packets with the filter flag, delay ${at} samples, r ${r.toFixed(4)}`);
}

// A vaudio_celt packet the decoder refuses (here one whose first byte gives
// another frame size) plays as one frame of silence and is counted. The
// decoder never takes it in: the frames before it are as in the clean demo,
// and the frames after it are what the decoder gives the other packets alone.
{
  const enc = await createCodec(22050, 512, { packetBytes: 64, complexity: 5 });
  const voiced = Float32Array.from({ length: 512 * 12 }, (_, i) => {
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * 180 * h * i / 22050 + h) / h;
    return .2 * v;
  });
  const packets = Array.from({ length: 12 }, (_, k) => enc.encode(voiced.subarray(512 * k, 512 * (k + 1))));
  enc.free();
  const bad = packets.map(p => p.slice());
  bad[6][0] = (bad[6][0] & ~0x18) | (1 << 3);
  const decodeDemo = async (list) => {
    const parsedOne = D.parse(demoFile([{ tick: 10, messages: [msg.voiceInit('vaudio_celt', 5)] }, { tick: 20, messages: [msg.voice(4, join(list))] }]));
    return D.decode(parsedOne, parsedOne.speakers[0], { celt: (r, f, b) => createCodec(r, f, { packetBytes: b }) });
  };
  const clean = await decodeDemo(packets), hurt = await decodeDemo(bad);
  const alone = await createCodec(22050, 512, { packetBytes: 64 });
  const without = packets.filter((_, k) => k !== 6).map(p => alone.decode(p));
  alone.free();
  const others = Array.from({ length: 12 }, (_, f) => f).filter(f => f !== 6);
  const frameSame = (f) => hurt.samples.subarray(f * 512, (f + 1) * 512).every((v, i) => v === without[f < 6 ? f : f - 1][i])
    && (f > 6 || hurt.samples.subarray(f * 512, (f + 1) * 512).every((v, i) => v === clean.samples[f * 512 + i]));
  check('A vaudio_celt demo with one packet the decoder refuses decodes: that frame silent and counted, every other frame as if it had not come',
    clean.undecodable === 0 && hurt.undecodable === 1 && hurt.samples.length === clean.samples.length
    && hurt.samples.subarray(6 * 512, 7 * 512).every(v => v === 0) && others.every(frameSame) && hurt.frameLog[6] === 3,
    `${hurt.undecodable} undecodable; ${others.filter(frameSame).length} of 11 other frames as expected`);
}

// Each talk spurt of a vaudio_celt demo is decoded by a new decoder. That is
// the app's choice: whether the game's receiver resets its decoder between
// spurts was not read. Without the reset the second spurt would start from
// the first's state.
{
  const make = async (signal) => {
    const enc = await createCodec(22050, 512, { packetBytes: 64, complexity: 5 });
    const out = Array.from({ length: 10 }, (_, k) => enc.encode(signal.subarray(512 * k, 512 * (k + 1))));
    enc.free();
    return out;
  };
  const toneA = Float32Array.from({ length: 5120 }, (_, i) => .3 * Math.sin(2 * Math.PI * 300 * i / 22050));
  const toneB = Float32Array.from({ length: 5120 }, (_, i) => .3 * Math.sin(2 * Math.PI * 523 * i / 22050));
  const first = await make(toneA), second = await make(toneB);
  const parsedTwo = D.parse(demoFile([
    { tick: 10, messages: [msg.voiceInit('vaudio_celt', 5)] },
    { tick: 20, messages: [msg.voice(4, join(first))] },
    { tick: 80, messages: [msg.voice(4, join(second))] }
  ]));
  const two = await D.decode(parsedTwo, parsedTwo.speakers[0], { celt: (r, f, b) => createCodec(r, f, { packetBytes: b }) });
  const fresh = await createCodec(22050, 512, { packetBytes: 64 });
  const want = second.map(p => fresh.decode(p));
  fresh.free();
  const start = Math.round(60 * parsedTwo.intervalPerTick * 22050);
  const same = want.every((frame, k) => frame.every((v, i) => v === two.samples[start + 512 * k + i]));
  check('A vaudio_celt demo\'s second talk spurt is decoded by a new decoder: the same samples as its packets alone',
    two.spurts === 2 && same && two.samples.length === start + 5120, `${two.spurts} spurts, the second at sample ${start}`);
}

// A demo recorded with `record` keeps voice messages without their payloads.
const client = D.parse(demoFile([{ tick: 5, messages: [msg.voiceInit('steam'), msg.voice(1, new Uint8Array(0))] }]));
check('A client demo has voice messages but no speakers', client.voice.length === 1 && client.speakers.length === 0);
assert.throws(() => D.parse(new Uint8Array(2000)), /not a Source demo/);
check('A file that is not a demo is refused', true);

// A demo cut short (a crash, or a recording still being written) keeps the
// voice before the cut, wherever the cut falls, frame headers included.
{
  let thrown = 0, shrank = 0, last = 0;
  for (let n = 1072; n <= bytes.length; n++) {
    let count;
    try { count = D.parse(bytes.subarray(0, n)).voice.length; } catch (error) { thrown++; continue; }
    if (count < last) shrank++;
    last = count;
  }
  check('A demo cut off at any byte keeps the voice before the cut', thrown === 0 && shrank === 0 && last === 6,
    `${bytes.length - 1071} cuts, ${thrown} refused`);
}

// Voice deep in a long demo: bit positions in the file pass 2^31 at 256 MiB.
{
  const pad = 257 * 1048576, big = new Uint8Array(bytes.length + 9 + pad);
  big.set(bytes.subarray(0, 1072));
  big[1072] = 4;                                             // a console command frame `pad` bytes long
  new DataView(big.buffer).setUint32(1072 + 5, pad, true);
  big.set(bytes.subarray(1072), 1072 + 9 + pad);
  const late = D.parse(big);
  check('Voice more than 256 MiB into a demo is read', late.voice.length === 6 && late.errors === 0
    && late.speakers.map(s => s.frames).join() === parsed.speakers.map(s => s.frames).join());
}

// The receiver alone: voice that arrives already coded skips the sender. A
// quiet spurt the sender's gate would silence comes through, raised by the
// receiver's auto-gain, and the render reports the demo's own frames.
const quiet = Float32Array.from(decoded.samples, v => v * .01);
const buffer = { sampleRate: rate, length: quiet.length, numberOfChannels: 1, getChannelData: () => quiet };
const received = await A.process(buffer, { codec: 'steam', received: { frameLog: Array.from(decoded.frameLog), frameBytes: Array.from(decoded.frameBytes), frameMs: 20, spurts: 2 } });
const full = await A.process(buffer, { codec: 'steam' });
const rms = (x) => 10 * Math.log10(x.reduce((t, v) => t + v * v, 0) / x.length + 1e-30);
check('Received voice runs through the receiver only: the sender gate does not apply', rms(received.samples) > rms(full.samples) + 20,
  `${rms(received.samples).toFixed(1)} dBFS against ${rms(full.samples).toFixed(1)} dBFS through the full chain`);
check('and its codec lane is the demo\'s frames', received.codecInfo.backend === 'demo' && received.codecInfo.frames === decoded.frameLog.length
  && received.codecInfo.lostFrames === 1 && received.codecInfo.dtxFrames === 1 && received.codecInfo.modes.hybrid + received.codecInfo.modes.silk + received.codecInfo.modes.celt === 29
  && received.codecInfo.lookahead === 0);   // the lane places frame f at (f * frame - lookahead) / rate

// W3-02g: synthetic.dem on the game's timeline, through Steam's decoder as
// read and the voice channel (inferred from the rules; measured on the
// planner's prototype). Both speakers begin at a number above 0, which a
// decoder that has decoded nothing takes as ahead of the 0 it expects
// (ruling 7). Speaker 1: 10 concealed and 7 decoded, the record cut (3
// frames not decoded); then 3 concealed and 10 decoded; then, after the end
// marker, 7 concealed and 10 decoded: each over 12 frames, all three refused,
// and the render is silent. Speaker 2: its first message, 7 concealed and 5
// decoded, is taken; its second comes on the demo's tick 400, 3 s after the
// render's end (the file's own timing lays the two back to back, 0.2 s), and
// is past it.
{
  const onQueue = async (sp, d) => A.process({ sampleRate: rate, length: d.samples.length, numberOfChannels: 1, getChannelData: () => d.samples },
    { codec: 'steam', timeline: 'game', received: { frameLog: Array.from(d.frameLog), frameBytes: Array.from(d.frameBytes), frameMs: 20, spurts: d.spurts,
      packets: d.packets, firstTick: d.firstTick, tickSeconds: d.tickSeconds } });
  const [g1, g2] = [await onQueue(s1, decoded), await onQueue(s2, decoded2)];
  const c1 = g1.codecInfo.demo, c2 = g2.codecInfo.demo;
  check('synthetic.dem on the game\'s timeline: speaker 1\'s three messages are refused (one record cut, 3 frames not decoded, 20 concealed), and the render is silent',
    g1.samples.every((v) => v === 0) && c1.messages === 3 && c1.pushed === 3 && c1.refusedMessages === 3 && c1.cutRecords === 1 && c1.unreadFrames === 3
    && c1.concealed === 20 && c1.resets === 2 && c1.pastEnd === 0 && g1.codecInfo.channel.packets === 3, JSON.stringify(c1));
  check('and speaker 2\'s first message is taken with 7 frames concealed in front of it; its second arrives past the render\'s end',
    c2.messages === 2 && c2.pushed === 1 && c2.refusedMessages === 0 && c2.concealed === 7 && c2.pastEnd === 1 && g2.codecInfo.channel.packets === 1
    && g2.codecInfo.channel.opens === 1, JSON.stringify(c2));
}

// The tool on queue.dem: --timeline game renders each speaker on the game's
// voice queue and writes the render and its phrases; without it, what it
// wrote and printed before.
{
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tf2ve-extract-'));
  const tool = fileURLToPath(new URL('./demovoice/extract.mjs', import.meta.url));
  try {
    const plain = execFileSync(process.execPath, [tool, fileURLToPath(queueFixture), '--out', out], { encoding: 'utf8' });
    const plainFiles = fs.readdirSync(out).sort();
    const game = execFileSync(process.execPath, [tool, fileURLToPath(queueFixture), '--out', out, '--timeline', 'game'], { encoding: 'utf8' });
    const files = fs.readdirSync(out).sort(), id = QUEUE_IDS[0];
    const line = game.split('\n').find((l) => l.includes('game\'s timeline at 300 fps')) || '';
    const rows = fs.readFileSync(path.join(out, `queue.${id}.game-300.phrases.tsv`), 'utf8').trim().split('\n');
    const wav = fs.readFileSync(path.join(out, `queue.${id}.game-300.wav`));
    check('tests/demovoice/extract.mjs --timeline game on queue.dem prints the counts of codecInfo.demo and the channel\'s opens and joins, and writes the render and its phrases',
      /88 messages, 87 given to the channel, 1 on the tick of the one before, 3 refused \(over 12 frames\), 1 record cut at 17 frames \(5 frames not decoded\), 18 frames concealed, 7 decoder resets, 0 silence records dropped, 1 past the render's end; the channel opened 4 times, 2 phrases joined the queue/.test(line)
      && files.length === plainFiles.length + 4 && files.includes(`queue.${QUEUE_IDS[1]}.game-300.phrases.tsv`)
      && rows.length === 7 && rows[0] === 'start_s\tend_s\tqueue\toffset_start_ms\toffset_end_ms\tdropped_ms\tchange_ms'
      && rows.slice(1).map((r) => r.split('\t')[2]).join() === 'opened,opened,joined,joined,opened,opened'
      && wav.readUInt32LE(24) === 48000 && wav.readUInt32LE(40) === 2 * Math.round(8.96 * 48000), line.trim());
    check('and without --timeline it writes and prints what it did before: three files a speaker, no line on the game\'s timeline, the same lines as the run with it before those',
      plainFiles.length === 6 && !/game's timeline/.test(plain) && game.split('\n').filter((l) => !/game's timeline|game-300/.test(l)).join('\n') === plain,
      `${plainFiles.length} files`);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
}
// W3-31: the packet counts of a demo (tests/demovoice/packet-stats.mjs), on demos with known messages.
console.log('\n[Demo] Counting packets, and nothing else');
{
  const stats = await import('./demovoice/packet-stats.mjs');
  const [one, two] = stats.demoStats(parsed);
  // Speaker 1: 10 frames, then 9 and the DTX frame with the end marker, frame 14 lost inside that message; then 10 at tick 400.
  check('openings, later messages, gaps and silence records of synthetic.dem are its own', isDeepStrictEqual([one.openings, one.later, one.gaps, one.silences], [[10, 10], [10], [1], []])
    && isDeepStrictEqual([two.openings, two.later], [[5, 5], []]), JSON.stringify([one, two]));
  const packet = packets[0], frames = (seq, n) => Array.from({ length: n }, (_, i) => ({ seq: (seq + i) & 0xffff, data: packet }));
  const at = (tick, records) => ({ tick, messages: [msg.voice(1, steamMessage('4503603922337793', [{ rate: 24000 }, ...records]))] });
  // Three phrases: 8, 3, 3 and 1 frames, 2 lost before the third message across the 16-bit wrap, an end marker and its
  // silence record; an opening that lost its end marker; one after it 0.6 s and more later.
  const made = D.parse(demoFile([{ tick: 1, messages: [msg.voiceInit('steam')] },
    at(100, [{ frames: frames(65525, 8) }]), at(104, [{ frames: frames(65533, 3) }]), at(108, [{ frames: frames(2, 3) }]), at(111, [{ frames: [...frames(5, 1), 'end'] }]), at(115, [{ silence: 1500 }]),
    at(150, [{ frames: frames(0, 6) }]), at(154, [{ frames: frames(6, 2) }]), at(300, [{ frames: frames(8, 8) }])]));
  const [m] = stats.demoStats(made);
  check('a message after an end marker opens a phrase, and so does one long after a phrase that lost its marker', isDeepStrictEqual(m.openings, [8, 6, 8]) && isDeepStrictEqual(m.later, [3, 3, 1, 2]), JSON.stringify(m));
  check('the ticks between messages, the silence record and the frames lost on the way are counted, past the wrap of the numbers', isDeepStrictEqual(m.gaps, [4, 4, 3, 4]) && isDeepStrictEqual(m.silences, [1500]) && m.lost === 2 && m.lossRuns === 1,
    `${m.gaps.join(' ')}, ${m.lost} lost in ${m.lossRuns}`);
  // A pause of 30 ticks is inside a phrase; a skip of 1000 numbers is a new count, not a loss; a speaker at another rate is left out.
  const [n] = stats.demoStats(D.parse(demoFile([{ tick: 1, messages: [msg.voiceInit('steam')] }, at(100, [{ frames: frames(0, 8) }]), at(130, [{ frames: frames(8, 3) }]), at(134, [{ frames: frames(1011, 3) }])])));
  const [late] = stats.demoStats(D.parse(demoFile([{ tick: 1, messages: [msg.voiceInit('steam')] }, at(100, [{ frames: frames(0, 8) }]), at(142, [{ frames: frames(8, 3) }])])));
  check('a pause of 42 ticks opens a phrase', isDeepStrictEqual([late.openings, late.later], [[8, 3], []]), JSON.stringify(late.openings));
  check('a pause of 30 ticks does not open a phrase, and a skip of 1000 numbers is no loss', isDeepStrictEqual([n.openings, n.later, n.gaps, n.lost], [[8], [3, 3], [30, 4], 0]), JSON.stringify(n));
  const other24 = (rate, codec) => ({ codec, rate, packets: [{ kind: 'opus', m: 0, tick: 1, seq: 0 }] });
  check('only Steam voice at 24,000 Hz is counted', stats.demoStats({ speakers: [other24(24000, 'steam'), other24(48000, 'steam'), other24(24000, 'vaudio_celt')] }).length === 1);
  const all = stats.pool([one, m]);
  check('speakers pooled add up', all.speakers === 2 && all.openings.length === 5 && all.later.length === 5 && all.lost === 2);
  check('a phrase\'s later messages are counted for each opening', isDeepStrictEqual(m.phrases, [3, 1, 0]) && isDeepStrictEqual(all.phrases, [...one.phrases, 3, 1, 0]), m.phrases.join(' '));
  // The measure of order, on speakers made by the app's sender itself: phrases of 5 to 60 later messages, pauses between.
  const lengths = Array.from({ length: 40 }, (_, i) => 5 + (i * 17) % 56), speaker = (seed, options = {}) => ({ later: stats.modelMessages(options, lengths, seed), phrases: lengths });
  const made3 = [901, 902, 903].map((seed) => speaker(seed)), total = lengths.reduce((a, b) => a + b, 0);
  check('the sender is given phrases of about the length asked for', made3.every((s) => Math.abs(s.later.length / total - 1) < 0.12), made3.map((s) => `${s.later.length} of ${total}`).join(', '));
  // The sender's openings are left out as a demo's are: a later message holds what one or two reads bring, never an opening's 8.
  check('no opening of the sender\'s is taken for a later message', made3.every((s) => Math.max(...s.later) < 8), made3.map((s) => Math.max(...s.later)).join(' '));
  const own = stats.orderAgainstModel(made3), least = Math.max(...own.own);
  check('speakers who send as the model does are as near to it as its own draws are, nearest to the clock that made them, and far from it when shuffled',
    own.clocks[0] <= 1.3 * least && own.clocks[0] < 0.6 * own.clocks[2] && own.nearest[0] === 3 && own.shuffled > 3 * least, `${own.clocks.map((v) => v.toFixed(3)).join(', ')}; own draws to ${least.toFixed(3)}; shuffled ${own.shuffled.toFixed(3)}`);
  const draw = (d) => made3.map((s, i) => stats.modelMessages({}, lengths, 1 + d * 3 + i));
  check('a draw is held against the other draws, itself left out', own.own[0] === stats.distance(stats.triples(draw(0)), stats.triples(Array.from({ length: 11 }, (_, d) => draw(d + 1)).flat())), own.own[0].toFixed(4));
  // What finding 34 first got wrong: a sender that never pauses is no measure for speakers who do.
  const unbroken = stats.triples(Array.from({ length: 12 }, (_, i) => stats.modelMessages({}, [2000], i + 1)));
  const wrong = stats.distance(stats.triples(made3.map((s) => s.later)), unbroken);
  check('and unbroken sound is no measure for them: the same speakers are further from it than from phrases like theirs', wrong > 1.3 * own.clocks[0], `${wrong.toFixed(3)} against ${own.clocks[0].toFixed(3)}`);
  const slow = [911, 912].map((seed) => speaker(seed, { fps: 60 })), at294 = stats.orderAgainstModel(slow), at60 = stats.orderAgainstModel(slow, { fps: 60 });
  check('a sender whose game runs at 60 frames a second is told from one at 294', at60.clocks[0] < 0.5 * at294.clocks[0] && at60.clocks[0] <= 1.3 * Math.max(...at60.own), `${at294.clocks[0].toFixed(3)} at 294, ${at60.clocks[0].toFixed(3)} at 60`);
  const run = (...a) => execFileSync(process.execPath, [fileURLToPath(new URL('./demovoice/packet-stats.mjs', import.meta.url)), ...a], { encoding: 'utf8' });
  const text = run(fileURLToPath(fixture), '--each', '--model') + run(fileURLToPath(fixture), '--json', '--each');
  check('what the tool prints holds no SteamID, no server or player name and no file name', !/4503603922337|\d{15,}|Synthetic|synthetic|ctf_|\.dem/.test(text) && /4 openings, 1 later message/.test(text), text.split('\n')[1]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf2ve-stats-'));
  try {
    // The command on a demo of one phrase of 41 messages, 3 frames each: --fps reaches the sender, and is not read as a demo.
    const longer = path.join(dir, 'longer.dem');
    fs.writeFileSync(longer, demoFile([{ tick: 1, messages: [msg.voiceInit('steam')] }, at(100, [{ frames: frames(0, 8) }]), ...Array.from({ length: 40 }, (_, i) => at(104 + 4 * i, [{ frames: frames(8 + 3 * i, 3) }]))]));
    const list = stats.demoStats(D.parse(new Uint8Array(fs.readFileSync(longer)))), said = run(longer, '--model', '--fps', '60'), plain = run(longer, '--model');
    const first = (fps) => `  ${stats.orderAgainstModel(list, { fps }).clocks[0].toFixed(3)}  the default clock`;
    check('--fps on the command line sets the sender\'s frame rate and nothing else', /^1 demo, 1 read/m.test(said) && said.includes('its game at 60 frames a second') && said.includes(first(60)) && plain.includes(first()) && first(60) !== first(), `${first(60).trim().slice(0, 5)} at 60, ${first().trim().slice(0, 5)} at 294`);
    const wrongly = [['--fps', '5'], ['--fps', '1200'], ['--fps'], ['--fps=60'], ['--modle']].map((a) => spawnSync(process.execPath, [fileURLToPath(new URL('./demovoice/packet-stats.mjs', import.meta.url)), longer, '--model', ...a], { encoding: 'utf8' }));
    check('a rate the sender cannot run at, or an option it does not know, gives the usage line and nothing else', wrongly.every((r) => r.status === 2 && r.stdout === '' && /^node tests\/demovoice\/packet-stats\.mjs <demo>.*\n$/.test(r.stderr)), wrongly.map((r) => r.status).join(' '));
    const bad = path.join(dir, 'someone.dem');
    fs.writeFileSync(bad, 'not a demo');
    const mixed = run(fileURLToPath(fixture), bad, '--each');
    check('a file that is not a demo is counted as not read, without its name', /2 demos, 1 read/.test(mixed) && /Demo 2: not read/.test(mixed) && !mixed.includes('someone'), mixed.split('\n').find((l) => /Demo 2/.test(l)));
    // The file system's own messages hold the path; standard error is read too.
    const failing = [path.join(dir, 'nobody.dem'), dir].map((file) => spawnSync(process.execPath, [fileURLToPath(new URL('./demovoice/packet-stats.mjs', import.meta.url)), file, '--each'], { encoding: 'utf8' }));
    check('nor is a missing file or a folder named, on either output, and the command fails', failing.every((r) => r.status === 1 && /Demo 1: not read \((ENOENT|EISDIR)\)/.test(r.stdout) && !/nobody|tf2ve-stats/.test(r.stdout + r.stderr)),
      failing.map((r) => r.stdout.split('\n')[0]).join(' | '));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

console.log(`\n${passed} demo checks passed`);
