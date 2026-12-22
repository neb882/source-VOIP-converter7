# TF2 Voice Emulator

This project is two things.

One is a browser tool. It plays any sound the way a Team Fortress 2 player's voice reaches another player: Steam's sender decides which stretches are sent, a real codec codes them, and the receiving game turns the voice up and clips it. Use it at **https://neb882.github.io/source-VOIP-converter7/**. Nothing is uploaded: the sound stays on your computer, and once it has loaded the page works offline.

The other, beside the tool, is a record of how the Source engine's voice path works, with each part marked as **read** (from the game's or Steam's own files), **measured** (in recordings of the game), **inferred** or **guessed**: [docs/FINDINGS.md](docs/FINDINGS.md). Where something is planned and not there, the documents say **not built yet**.

<p align="center">
  <a href="https://neb882.github.io/source-VOIP-converter7/"><img src="docs/images/page.png" width="720" alt="The page: a source file, the five presets with the voice path's stages under them, and a render with its waveform and loudness table"></a>
</p>

| | |
| --- | --- |
| <img src="docs/images/spectrogram.jpg" width="400" alt="The spectrogram view of a render, with the strip under it that marks which stretches the sender sent"> | <img src="docs/images/live.png" width="400" alt="The live monitor: microphone and output menus, what is being sent, the codec's mode and rate, and the chain's delay"> |
| The spectrogram of the same render. The strip under it marks what the sender sent. | **Live**: your microphone through the voice path as you speak. |

The pictures show the page on the Modern preset with a 32-second cut of the public test signal (`tests/testsignal/`: noise bursts, then a sweep), and Live on a browser's test microphone.

## Use it

The page has four steps.

**1. Source.** Choose or drop an audio or video file or a TF2 demo, or record from the microphone. **Try a sample** loads a short tune the page makes itself, so nothing is needed to hear what the page does. **Live** plays your microphone through the voice path as you speak.

| Limit | Value |
| --- | --- |
| an audio file | 100 MB |
| a video file (its picture is copied, not decoded) | 1 GB |
| a demo | 512 MB |
| the length of a sound | 10 minutes; of a demo, the first 10 minutes of voice are kept |
| a recording from the microphone | 5 minutes |

**2. Sound.** Five presets set the whole path:

| Preset | What it sets |
| --- | --- |
| Modern | Steam voice, the codec of the 2026 recordings, with no room |
| Legacy CELT | the older engine codec `vaudio_celt` |
| Mic Spam | Steam voice with the microphone three times too loud, in a tunnel |
| Under water | Steam voice with the microphone twice too loud and the listener under water |
| Laggy | Steam voice with 18% of voice messages lost and 50 ms of jitter |

The codec menu has two groups, "Team Fortress 2" and "Not in Team Fortress 2". A preset leaves four settings of the two PCs alone: how long the sender's Steam has run, the channel taken from a stereo file, the rate of the listener's sound device, and the listener's frame rate. Settings are remembered in this browser, and the console's `writeconfig` copies a link that carries them.

**3. Render & listen.** A source renders by itself, and a source of a minute or less renders again after each changed setting.

- **Hear** switches between the render, the original and, when one is loaded, a real take of the game.
- A small player stays at the foot of the window while the player itself is out of view, so a setting can be changed and heard in one place.
- The line under the player says how long the render took and how many seconds were too quiet to be sent. When nothing was sent, it says so and why.
- **How loud to play it into the game** renders the source at several levels. It shows how much clips and how much the gate holds back at each, and gives the sound at the best one as a WAV.
- **Phrase timing** chooses between the game's voice queue, where a phrase after a short pause can start early as in the game, and the file's own timing. A video and a demo's voice always keep their own timing.
- Downloads are WAV, FLAC or MP3. An MP4 or MOV video comes back with the render as its sound.

**4. Batch.** Render many files with the same settings, then save them one by one or as one ZIP.

[docs/PAGE.md](docs/PAGE.md) describes every control.

## What you hear, in five steps

1. **Steam's sender.** Only stretches loud enough are sent, with the 100 ms before each (read) and about 0.4 s after it (read). Quiet stretches come out as silence.
2. **The codec.** Opus at 24 kHz and 32 kbit/s (read). The band ends at 12 kHz, and held pauses and steady tones turn into comfort noise (measured).
3. **The network.** A lost packet takes a whole voice message (read). A voice message holds 1 to 4 frames of 20 ms as a rule and usually 8 where a phrase opens (measured; other openings held 3 to 9, the rule gives an opening 9 or 10 at most, and the first packet of each clip of Set J held 12), and the game refuses a message of more than 12 frames (read). The decoder fills at most 10 lost frames (read). The page's "Packets lost %" is the share of voice messages lost: the game's `net_fakeloss 5`, on a listen server with sockets for loopback, already loses about 22% of them (computed, finding 8).
4. **The receiver's gain.** The game turns the voice up as far as ten times and clips what passes 16 bits (read; measured). This gives TF2 voice most of its character.
5. **The mixer and the output.** The voice enters the mix at 255/256 (read), passes a room where one is set, is clipped and multiplied by `volume`, and is converted to the rate of the listener's sound device (measured).

[docs/VOICE-PATH.md](docs/VOICE-PATH.md) follows each stage and says where each figure comes from.

## Codecs

| Menu entry | What runs | In TF2 | Checked against the game |
| --- | --- | --- | --- |
| Steam voice (Opus, 32 kbps) | libopus 1.1.5 with Steam's sender and decoder | yes | the decoded voice, sample for sample |
| vaudio_celt (CELT, 22 kHz) | CELT 0.11 | yes | the decoded voice, sample for sample |
| vaudio_celt_high (44 kHz mode) | CELT 0.11 in its 44100 Hz mode | yes | the decoded voice, sample for sample |
| vaudio_speex (Speex, 11 kHz) | Speex 1.0.2 | yes, in the 32-bit game | the decoded voice after the gain, sample for sample |
| Fullband Opus: not in the game | Opus at 48 kHz, the app's own extra | **no** | no: there is no game to check it against |
| vaudio_miles: not in TF2 (VR12) | Voxware VR12, as the Source engines of 2006 and 2007 ran it | **no** | no |

"Sample for sample" means all samples but a few that are one step off; the counts are in [docs/VOICE-PATH.md](docs/VOICE-PATH.md#codecs). For the three older codecs only the decoded voice was recorded, not what a listener hears.

`vaudio_miles` is not a Team Fortress 2 codec: current TF2 ships its files and refuses the name. Its codec stage was checked against one sitting of a 2006 engine on 2026-11-13; the profile as the app runs it was not. Its entry is in [docs/FINDINGS.md](docs/FINDINGS.md#11-vaudio_miles-and-voxware-vr12-never-in-tf2), and [tests/LEGACY_CODECS.md](tests/LEGACY_CODECS.md) has what is known of the older codecs.

## What we found

Each line is one entry of [docs/FINDINGS.md](docs/FINDINGS.md), which gives the rule, its standing, the date of the reading and, where it can be done, how to check it on your own PC. [docs/REPRODUCE.md](docs/REPRODUCE.md) gives the steps and one script for the checks that are built: the older engine codecs, the receiver's gain, the mixer's ceiling and the game's clock in a recording of the output, and Steam's packets in a SourceTV demo.

1. [Steam's sender](docs/FINDINGS.md#1-steams-sender) sends a chunk of the microphone only when its mean level is at least 1.0% of full scale or one sample reaches 15% (read; measured).
2. [The hold](docs/FINDINGS.md#2-the-hold-and-steams-clock) after speech is 0.4 s on a clock that gets coarser the longer Steam has run: 398 to 402 ms on a Steam started today, 500 to 750 ms from 24.3 to 48.5 days (read and computed; measured on a Steam of 4.8 minutes and on one of 23.9 days).
3. [The codec](docs/FINDINGS.md#3-the-codec) is libopus 1.1.x at 24 kHz, and its comfort noise replaces held pauses and steady tones (read; measured).
4. [The network](docs/FINDINGS.md#4-the-network) loses whole messages and never makes a single frame late (read).
5. [Steam's decoder](docs/FINDINGS.md#5-steams-decoder) fills at most 10 frames and resamples each message by itself with FFmpeg's resampler, and the game refuses a message longer than 12 frames (read; measured).
6. [The receiver's gain](docs/FINDINGS.md#6-the-receivers-gain) works in blocks of 128 samples with a cap of ten times, and `voice_scale` enters it twice (read; measured).
7. [The voice channel](docs/FINDINGS.md#7-the-voice-channel) queues each speaker's voice, so a phrase after a short pause can start 80 to 350 ms early (read; measured).
8. [The mixer and the output](docs/FINDINGS.md#8-the-mixer-and-the-output) clip at ±32767 before `volume`, and Windows converts the result to the device's rate by linear interpolation (read; the conversion measured).
9. [Rooms](docs/FINDINGS.md#9-rooms) take a share of every voice where the map sets one: 26 parts of 256 for a numbered room, 5 to 72 for the automatic room (read; measured in three sets).
10. [The older engine codecs](docs/FINDINGS.md#10-the-older-engine-codecs) run at 22050 and 11025 Hz, and Speex is fed 11025 Hz sound though it is made for 8000 Hz (read; measured).
11. [`vaudio_miles`](docs/FINDINGS.md#11-vaudio_miles-and-voxware-vr12-never-in-tf2), never in TF2, is Voxware VR12 behind a cut to 8 bits (read; its codec measured against one sitting of a 2006 engine).

The same document says what rests on one PC and what others had published before.

## Accuracy

**What is not exact.** The stages that equal the game sample for sample do not speak for these.

- **Which phrases start early.** A render shows one draw of the sender's clock, and a take is another. At 300 frames a second a render has the take's kind of change between phrases in 327 of 360 (seeds times changes) at pauses of 240 ms, in 114 of 300 around 420 to 440 ms, and in 155 of 270 on the speech take (measured, private runs; finding 28). At 66.67 frames a second it does no better than no timing model (measured, private).
- **What a take holds of that clock.** Most of Steam's packets can be read out of a lossless recording of the game (measured, finding 33). When Steam closed each phrase cannot, and that decides which phrases start early.
- **The frame rate is one number.** A real game's rate moves, and one long frame ends the wait at once (read). What that does to a render is guessed.
- **Under 67 frames a second.** No log of the game under 66 frames a second exists. The render follows the rules as read there, with the phase between the server's ticks and the listener's frames chosen.
- **The start of a sound.** On the game's queue a sound that opens the channel loses short pieces of its first seconds. That the game cuts them is read and logged (finding 23). Where each piece falls inside the sound is the model's.
- **Long unbroken sound at a low frame rate.** At 66.67 frames a second the level first dips after 0.4 to 3.2 minutes (measured on the model). No take shows it.
- **Loss.** At 15% loss the render at 300 frames a second is silent 16.4% of the time against 10.1% in the one take (measured, private). Real internet loss was not recorded.
- **Jitter.** On Steam voice it follows the game's own lists as read, with how often each side looks at them chosen (finding 9). On the file's own timing it does nothing on Steam voice. On the other codecs it is a fit to one recording.
- **The real-take panel.** The take's phrases come from a frame gate that is a fit, not from Steam's sender.
- **The one codec in the menu that comes from older Source engines** and was never in TF2. Its codec stage was checked against one recording of a 2006 engine; the profile as the app runs it was not.

[docs/ACCURACY.md](docs/ACCURACY.md#what-is-not-exact) has the figures behind each line.

**The finish line.** The tool is finished when every stage of the modern preset is either equal to a take sample for sample or has its remaining difference measured and explained. The research beside it (the older codecs beyond TF2's, bad connections in depth) has no finish line and is a second track.

**Where the modern preset stands.**

- **Equal to the game's own recordings:** Steam's sender rule (every verdict and message of the checked runs), the codec with the decoder and its resampler (all but 2 of 524,288 samples), and the receiver's gain (every sample, checked under `vaudio_celt`).
- **Read from the game's files, not yet seen in a recording:** the fade at the end of the queue, and the voice's level with two speakers in place of headphones.
- **Read from Windows's files, fitting one take:** the capture's conversion to 24 kHz. Steam's band edge on that take fits within 0.14 dB rms (measured once). It is not checked sample for sample (finding 28).
- **Read, with six numbers fitted to recordings:** when Steam reads the microphone (finding 28). Those numbers are the owner's PC's. The packets of 20 other players in public match demos have the sizes the model gives, in its order as far as the counts can tell (measured, finding 34).
- **Read, with two of its timings chosen:** jitter on the game's voice queue (finding 9).
- **Not built yet:** Steam's own push-to-talk rules.

**The figures.** Against the owner's 18 takes, on 2026-11-14, given as the median of nine draws:

- On ten of the thirteen takes without loss or jitter the overall level is within 0.1 dB of the render's, and the two levels rise and fall alike (a correlation of 0.917 to 1.000).
- The other three are weaker. The two takes of low tones read 0.811 and 0.501, with the overall level 0.8 and 2.3 dB low. The second PC's take reads 0.957 and is 0.4 dB off in overall level.
- A take's figures move with the draw: the speech take's level differs from the render's by 0.18 to 3.07 dB rms over the nine.
- Takes with packet loss can be compared only as statistics.

**What a render is not.** It is the voice alone, without the game's other sound. Real internet loss was not recorded. [docs/ACCURACY.md](docs/ACCURACY.md) has every stage and the whole table; [tests/REFERENCE_2026.md](tests/REFERENCE_2026.md) has the evidence.

## Live monitor

**Live** plays your microphone through the voice path as you speak. Use headphones: speakers feed the output back into the microphone. On Steam voice the path holds back about 0.2 s, which is Steam's own: its longest chunk and the 100 ms it sends before a phrase (computed from the sender's rule). A switch among the extras adds the game's voice queue, which waits longer, as the game does.

On Steam voice the live monitor gives a render's samples exactly, with loss included. On the other codecs less was compared. Push-to-talk is the app's stand-in: Steam's own key rules are not built yet. [docs/LIVE.md](docs/LIVE.md) has the detail for each codec and the delay at each setting.

## Rooms

In the game a map can set a room, and part of every voice then passes that room's reverb (read). The page's default is no room. The "Listener position" menu offers the two automatic rooms that the owner's recordings carry, example rooms by shape, places measured on 2Fort, and the rooms that maps set by number; a switch puts the listener under water. The room arithmetic is the game's as read. Against recordings it agrees in echo times and level (measured), and no room is checked sample for sample. See [docs/VOICE-PATH.md](docs/VOICE-PATH.md#rooms).

## The page's tools

- **Visualizer:** the render as a waveform, a spectrum or a spectrogram, with a lane that shows what the voice path did with each frame.
- **Meter:** loudness and levels of the render and the source.
- **Real-take check:** load your own recording of the game and compare it with the render.
- **Console:** the game's variable names for the page's settings, with `help` for each.

[docs/PAGE.md](docs/PAGE.md) describes them.

## Run it yourself or publish it

Development needs Node 22 or later and pnpm:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The site has no build step. For GitHub Pages, publish the root of the branch and keep `.nojekyll`, all of `vendor/`, and every script beside `index.html`; `node_modules/` is not needed on the site. Use HTTPS or localhost: opened as a local file, the page does not reliably load its codecs or the microphone. The page's footer shows the version, which is the number of the site's cache. A newer version never reloads the page by itself: a line at the top says it is ready.

## Tests

```sh
pnpm test                               # every suite but the browser's; a failure does not stop the rest
pnpm test verify steam                  # suites or groups by name
pnpm exec playwright install chromium   # once, for the browser suite
pnpm test:all                           # every suite, the page in a browser last
```

The suites hold each stage to the rule as read and to numbers taken from the recordings, and hold the live chain to a render. The owner's recordings are private, so the checks that need them are run privately and reported as numbers. The exceptions are the game's recordings of the file-input sets that `tests/recordings/manifest.json` lists: they are in the repository, the suite `recordings` holds them to that list in CI, and [docs/REPRODUCE.md](docs/REPRODUCE.md) says how to run the checks on them. CI runs the same suites as five jobs side by side on every push that changes more than `docs/`; a push has its result about five minutes later (measured on CI on 2026-11-12). [tests/README.md](tests/README.md) lists the suites.

## Files and licences

| File | What it is |
| --- | --- |
| `index.html`, `style.css`, `manifest.webmanifest`, `sw.js` | the page, its styles, and the service worker that makes it work offline |
| `audio.js` | builds `TF2Audio` from the engine's files; loads the codec module |
| `engine/dsp.js` | signal arithmetic with nothing of the game in it: the seeded draw, the yield, the FFT, the downmix, the resampler, the filters, the clip, 16-bit rounding and the WAV, each whole and a piece at a time |
| `engine/gain.js` | the receiver's gain |
| `engine/mix.js` | the mixer and the output stage |
| `engine/network.js` | loss and jitter: the loss masks, the steam profile's loss by message and its arrival times |
| `engine/codec.js` | what the renderers share about a profile and its codec: the gate's defaults and threshold, the profile's filters, the frame codes, a demo's frame statistics, the call to the loader |
| `engine/room.js` | the room's settings and what the mix is told |
| `engine/steam.js` | the steam profile: its constants, its capture, its sender's options, its timeline, the voice channel on the game's timeline, its codec information |
| `engine/render.js` | `process`, and the stages it keeps (W4-01b) |
| `engine/render-stream.js` | `createRender`: the same render a piece at a time |
| `engine/live-chain.js` | `createLiveChain`: the live monitor's chain |
| `steam-sender.js` | Steam's sender: chunks, the level rule, the hold |
| `capture-converter.js` | Windows's conversion of the capture to 24 kHz as read, the steam profile's capture |
| `voice-channel.js` | the game's voice channel as read; a render runs it when `opts.timeline` is `'game'`, as the page's render does on Steam voice by default |
| `opus-codec.mjs` | packets and decoders for every codec profile |
| `room-dsp.js`, `room-presets.js` | the game's room arithmetic and its presets as numbers |
| `constants.js` | presets, codec profiles and the listener's places |
| `audio-worker.js`, `mic-capture.js` | rendering in the background; recording |
| `live.js`, `live-worker.js`, `live-worklet.js` | the live monitor |
| `app/` | the page's interface |
| `batch.js`, `formats.js`, `flac.js`, `zip.js`, `video.js`, `filerate.js` | the batch, download formats, video and reading a file at its own rate |
| `demo.js` | reading the voice in a TF2 demo |
| `sample-clip.js`, `mic-level.js` | the sample tune; the arithmetic of the level finder |
| `meter.js`, `reference.js` | level measurement; lining a real take up with a render |
| `vendor/libopus-1.1/` | libopus 1.1.5, for Steam voice |
| `vendor/swresample/` | the resampler of Steam's decoder, ported from FFmpeg |
| `vendor/celt-0.11/`, `vendor/speex-1.0.2/` | the older engine codecs |
| `vendor/voxware-vr12/` | Voxware VR12, for `vaudio_miles` (not a TF2 codec) |
| `vendor/libopus/`, `vendor/lame/` | libopus 1.6.1 for a video's sound track; the MP3 encoder |
| `tests/`, `docs/` | the suites and tools; the documents, orders and reports ([docs/README.md](docs/README.md)) |

The application code is under the MIT licence ([LICENSE](LICENSE)). The vendored codecs keep their own: libopus, CELT and Speex are BSD (`vendor/libopus/COPYING.opus`, `vendor/libopus-1.1/COPYING.opus`, `vendor/celt-0.11/COPYING.celt`, `vendor/speex-1.0.2/COPYING.speex` and `NOTICE`), the libopus-wasm wrapper in `vendor/libopus/` is MIT (`vendor/libopus/LICENSE`, `THIRD_PARTY_NOTICES.md`), the VR12 implementation is MIT (`vendor/voxware-vr12/LICENSE`), and the musl maths code built into the modules is MIT (the `COPYRIGHT.musl` of each folder that has one). The MP3 encoder is LAME 3.100 under the GNU LGPL version 2 (`vendor/lame/COPYING.lame`); it loads only when an MP3 is saved. The resampler in `vendor/swresample/` is a modified part of FFmpeg's libswresample under the GNU LGPL version 2.1 or later (`vendor/swresample/COPYING.LGPLv2.1`), and `tests/swresample/bank.mjs` is under the same licence. Each folder's README says where its files come from and how to rebuild them.

TF2, Source and Steam are trademarks of Valve. This independent tool is not affiliated with Valve.
