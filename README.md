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

**1. Source.** Choose or drop an audio or video file or a TF2 demo, record from the microphone, or switch on **Live** to hear your microphone through the voice path as you speak.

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

**3. Render & listen.** A source renders by itself. After a changed setting, a source of a minute or less renders again by itself. A longer one renders again by itself after a change on the receiver's side alone (listed below), when its render on screen took at most 30 s on this device; after any other change it is marked as made with the earlier settings until you press **Render**. On Steam voice a render plays the voice through the game's voice queue, at the listener's frame rate (300 frames a second, the rate the recordings' game ran at) with `voice_buffer_ms` 100, so a phrase after a short pause can start early, as in the game. **Phrase timing** set to "The file's own timing" keeps every sound where the source has it; a demo's voice and a video always keep it, and the live monitor keeps it unless its own switch for the queue is on. On Steam voice jitter acts only through that queue, so on the file's own timing it does nothing; on the other codecs it is still a fit to one recording. While jitter is above 0, a line under its control says when it does nothing or is a fit. A render after a changed setting runs again only the stages from that setting on: a change on the receiver's side (its gain, Phrase timing, the frame rate, the voice buffer, volume, the room, the sound device) skips the sender and the codec, and a change to the sender's gate or bit rate or to the network skips the capture. On Steam voice a changed jitter also skips the sender and the codec, but it is not a change on the receiver's side: a longer source still waits for **Render**. A clip longer than 30 s can be played from its first 14 s while the rest renders, except with loss, jitter, a room or under water, a sound device at a rate other than 44.1 or 48 kHz, or a demo; a change on the receiver's side alone plays none with the codec on, and plays them with the codec skipped. **Cancel** stops a render and keeps what was already done for the next one. **Hear** switches between the render, the original and, when one is loaded, a real take of the game. The status line says how long the render took and how many seconds were too quiet to be sent. Downloads are WAV, FLAC or MP3, and an MP4 or MOV video comes back with the render as its sound.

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

**What is not exact.** The stages that equal the game sample for sample do not speak for these. Phrase timing comes first: the page's render runs the game's voice queue on Steam voice.

- **Which phrases start early.** A render shows one draw of the sender's clock. At 300 frames a second a render has the take's kind of change between phrases in 327 of 360 (seeds times changes) at pauses of 240 ms, in 114 of 300 around 420 to 440 ms, and in 155 of 270 on the speech take (measured, private runs; finding 28). At 66.67 frames a second it does no better than no timing model (measured, private). Part of this cannot be closed, because where the sender's clock stood while the talker spoke is not in a recording.
- **The frame rate is one number.** A real game's rate moves, and one long frame ends the wait at once (read). What that does to a render is guessed.
- **Under 67 frames a second.** The game takes packets, counts its ticks and mixes once a frame there, in that order (read), and a render on the queue does the same; at jitter 0 each message comes at the listener's first look after the server's relay tick (chosen, as with jitter). The render's zero follows the queue's rule at each frame rate (W3-29): it is the sender's part, 35.3 ms (measured on the model), plus the time from an opening message's tick to the first block the queue mixes it in, worked out at that frame rate (computed). So a phrase that opens the queue with Steam's full pre-roll is first heard where its source has it, to within half a mixer block (5.8 ms either way), in the rule's mean over the ticks a phrase can open on; the render reports what the block grid leaves (`codecInfo.channel`'s `zero` and `zeroSeconds`). A file whose phrases all start at one phase of the frames does not get that mean but the rule at its phase: the public test signal at 10 frames a second opens 5.2 ms early in the mean (render seeds 1 to 8; 40.0 ms before W3-29), and the render suite's 2 s bursts at 60 frames a second 8.0 ms late (layouts P and Q, render seeds 1 to 8; 3.6 ms early before, nearer). A file that begins with sound has its first phrase open at one place too: a tone from the file's first sample at 10 frames a second opens early in 16 of render seeds 1 to 20 and loses up to 55 ms of its head, 23 ms in the mean (19 of 20 and up to 89 ms, 50 in the mean, before W3-29; all measured on the model). On a minute of talk (two signals, six renders each) an opened phrase starts 3.8 ms late at 60 frames a second, 2.7 early at 30, 4.1 late at 20 and 1.1 late at 10 in the mean, where before W3-29 it started 7.8, 14.3, 19.2 and 33.7 ms early (measured on the model). The model starts its frames on the render's first sample (chosen), so a whole frame rate meets the ticks exactly and the zero is that phase's: the queue's part is 12.6 ms less at 40 frames a second than at 39.99, 7.4 ms less at 50 than at 49.99 and 7.6 ms more at 25 than at 24.99 (computed). Just beside a frame of a whole number of ticks the phase drifts slowly, and a short render sits up to about 7 ms from the mean there (computed at 33.33 and 16.67 frames a second). Three things move a phrase from the zero and are not taken out: the sender's part rises with the level by about 3 ms from a quiet phrase to a loud one (33.4 ms at a level of 400, 35.2 at 1000 and 36.4 at 10000, measured on the model); at 10 frames a second the queue runs dry between a frame's bursts and pads, which puts the phrase 1.7 ms later in the mean (measured on the model); and a phrase that joins a running queue keeps its distance from the one that opened it. The zero moves the whole render by whole blocks, so where D fell, a joined phrase lies as much later against its source as an opened one: on a minute of talk (render seeds 1 to 20) joined phrases start 34 ms late at 10 frames a second, 41 at 20, 36 at 30, 29 at 50 and 30 at 60 in the mean, about three in four of them late (before W3-29, −0.5 to +24 ms), +16 ms at 66.67 and 143 ms early at 300, where the queue cuts the pause before them (measured on the model). At 60 the level does not move. At 30 and under the queue is pulled in bursts and plays more sound faded: a minute of talk is 0.22 dB down at 30, 0.48 at 20 and 0.78 at 10, against 0.14, 0.18 and 0.32 with even ticks (measured on the model; finding 22). How much depends on the phase between the server's ticks and the listener's frames, which the model fixes and the game does not: on unbroken sound at 30 frames a second the level is down 0.12 dB with the relay tick and 0.63 without it (measured on the model). No log under 66 frames a second exists, and the game sets `fps_max` back to 30 below 30 unless `sv_cheats` is on (read). The live monitor on the queue does the same since W3-23b, and there holds the voice back by a frame's mixing more: 2 blocks of 512 samples at 60 frames a second, 3 at 30, 5 at 20 and 9 at 10 (arithmetic), 23 to 104 ms.
- **The start and the end.** On the game's queue a sound that opens the channel loses pieces of its first seconds. At 300 frames a second a half-second tone is as long as the source and sounds from 35 ms: the first 12 ms of the source never play, and 32.7 ms more are cut out in four places. A 3 s tone has three cuts in its first 1.4 s, and 60 s of unbroken sound nine, the last at 17.3 s. At 66.67 frames a second there is no cut, and the sound starts 31 ms late (39 ms on speech). These are the page's own draw, which is the same in every page render, measured on the model. Over seeds 1 to 10 a render at 300 frames a second loses 0 to 16.5 ms of the source's head, 11.4 ms in the worst case rendered, and at 66.67 and 100 frames a second up to 56 ms (measured on the model; [the W3-02c-2 report](docs/reports/W3-02c2-render-channel.md)). The end is not lost: as the game's channel plays out what it holds, a sound still in the queue when the file ends plays out, and the render runs on past the file's end by it (W3-24). On a phrase of 6.13 s that ends with the file, over seeds 1 to 10, the run-on is none at 300 frames a second and 0.3 to 6.6 ms in the mean at 1000/15 (the page's 66.67 at its threshold), 60 and 30 at jitter 0; with jitter 50 the voice comes later, and it is 16.5 ms (0 to 41) at 300 and 81 to 96 ms at the three lower rates. A file that ends in a second of silence keeps its length (measured on the model; `tests/REFERENCE_2026.md`, finding 9). The console says how much longer a render is. The game's side: at 300 frames a second the ring was full when it started to play in 24 of 28 channels, and each of 16 restarts dropped 55 to 136 ms of what was queued, Steam's pre-roll first and then the onset (measured, Set G's logs, finding 23); the takes show skips of any size after a restart (findings 22 and 23). So the cuts are the game's behaviour as read and as logged; where each piece falls inside the sound is the model's.
- **Long unbroken sound at a low frame rate.** At 66.67 frames a second the level first dips after 0.4 to 3.2 minutes (median 2.2) and is first more than 3 dB down after 2.4 to 4.8 minutes; at 100, 144 and 200 the first dip comes at 2.5 to 4.9, 5.1 to 8.0 and 8.7 to 9.9 minutes (9 of 20 seeds). At 300 ten minutes play with no fade and no underrun in 26 seeds, with the cuts to overflow of the first seconds above (measured on the model; the rules are read; no take shows it).
- **Loss on the game's timeline.** At 15% loss the render at 300 frames a second is silent 16.4% of the time against 10.1% in the one take (measured, private). The check against the game's log (BC-3) is not built yet.
- **Jitter.** On Steam voice on the game's voice queue the jitter setting delays and bunches whole messages by the game's own lists, as read, with how often each side looks at them chosen (BC-4a, finding 9). At jitter 50 and 300 frames a second a phrase starts about 60 ms later than at jitter 0 (20 to 103 ms) and comes back toward its place as skips take the lateness out (39 ms later after 5.5 s), and a minute of talk skips about a fifth more sound with no more restarts; at 66.67 frames a second each phrase is late by its first packet's own delay (35 to 194 ms), so the pauses between phrases move, and nothing is skipped (measured on the model). On the file's own timing it does nothing on Steam voice, and on the other codecs it is still a fit to one recording: single frames marked late.
- **The real-take panel on the game's voice queue.** The codec lane shows what plays on the queue and marks each skip, and the panel says which phrases a take starts early beside the render's. The take's phrases come from a 20 ms frame gate, a fit, not from Steam's sender; the 80 ms that makes a change early is chosen; the count of phrase starts was checked on takes made from the model's own renders (measured on the model) and on the owner's speech take, where it equals `tests/retiming.mjs`'s count on both timings (measured, private). On a take of some length lined up against a render on the queue the take's clock reads near 0 parts in a million in place of about +400, because that render drops the one sample from every packet too (inferred from the rule; +5 and +0 against +408 and +413 on two takes, measured, private). On 30 s of short phrases the fit varies by several hundred parts in a million (measured on the model).
- **The one codec in the menu that comes from older Source engines** and was never in TF2. Its codec stage was checked against one recording of a 2006 engine; the profile as the app runs it was not.

**The finish line.** The tool is finished when every stage of the modern preset is either equal to a take sample for sample or has its remaining difference measured and explained. The research beside it (the older codecs beyond TF2's, bad connections in depth) has no finish line and is a second track.

**Where the modern preset stands.**

- **Equal to the game's own recordings:** Steam's sender rule (every verdict and message of the checked runs), the codec with the decoder and its resampler (all but 2 of 524,288 samples), and the receiver's gain (every sample, checked under `vaudio_celt`).
- **Read from the game's files, not yet seen in a recording:** the fade at the end of the queue (in the page's render on the game's voice queue) and the voice's level with two speakers in place of headphones.
- **Read from Windows's files, fitting one take:** the capture's conversion to 24 kHz, Windows's own converter at quality 30, which lowers the top of the band from about 11 kHz and folds a 12.5 kHz tone back to 11.5 kHz at −44 dB and a 13 kHz one at about −100 dB, where the app's resampler before it folded them at −15 and −23 dB (computed). That Steam's capture gets this converter at this quality is read from Windows's files too, and one take fits it (Steam's band edge on its pink noise within 0.14 dB rms, measured once); Steam's own file of what it captured would test it sample for sample, and it was not made yet (finding 28). Windows dithers the step to 16 bits (read), and so does the app since W3-28: a table value is added to each sample before it is rounded, a noise about 98 dB under full scale (computed). Windows's own table is not in this repository; the app's has the spectrum and the range measured on it, with values of its own (chosen), so a silent source reaches Steam's encoder as −1, 0 and +1 and never as a long stretch of zeros (finding 28).
- **Read from Steam's and Windows's files:** when Steam reads the microphone, once in each 50 ms pass of the thread that answers the game, the pass ended early by the game's fetch once a tick or else on Windows's timer, with the capture moving in steps of 31.25 ms (finding 28; the app runs it since W3-27). Measured in recordings, not read: the timer's step of about 15.6 ms, and that a step is handed up once the 10 ms packet that holds its end is in (that Windows works in such packets is inferred).
- **Fitted to recordings, with no rule read:** six numbers of that clock: where in its pass the read falls, where in its frame the game fetches, how often something else wakes the thread, how early a timer step may end a wait and the timer's slip (fitted on Set J's reads), and the capture's lateness (fitted on the owner's PC; another PC's is larger).
- **Read, with two of its timings chosen:** jitter on the game's voice queue. The game's lists are read; how often the server and the listener look at them is chosen, and the lag is taken as twice the jitter (finding 9).
- **Not built yet:** Steam's own push-to-talk rules.

**The figures.** Against the owner's 18 takes, on 2026-11-14, rendered as the page renders by default (Steam voice on the game's voice queue) and given as the median of nine draws, the overall level of the plain takes is within 0.1 dB of the render's, and their levels rise and fall alike (a correlation of 0.917 to 1.000). Each render draws what no recording shows, such as where the sender's clock puts the queue's skips, and a take's figures move with the draw: the speech take's level differs from the render's by 0.18 to 3.07 dB rms over the nine draws. Three plain takes are weaker: the default take (0.938) and the two takes of low tones (0.811 and 0.501, with the overall level 0.8 and 2.3 dB low). The second PC's take, rendered at settings inferred from its recording, reads 0.957 and is 0.4 dB off in overall level, the one other plain take outside 0.1 dB. Takes with packet loss can be compared only as statistics. The take's clock against the render reads within 5 parts in a million of 0 on the queue, where on the file's own timing it read about +400 (docs/ACCURACY.md).

**What a render is not.** It is the voice alone, without the game's other sound. Real internet loss was not recorded. [docs/ACCURACY.md](docs/ACCURACY.md) has every stage and the whole table; [tests/REFERENCE_2026.md](tests/REFERENCE_2026.md) has the evidence.

## Live monitor

**Live** plays your microphone through the voice path as you speak. Use headphones: speakers feed the output back into the microphone. On Steam voice the path holds back about 0.2 s, which is Steam's own: its longest chunk and the 100 ms it sends before a phrase (computed from the sender's rule). The switch **Live monitor: the game's voice queue**, among the extras and off on every load, plays the monitor through the game's voice queue at the page's frame rate and voice buffer, as a render on the queue: each phrase waits as in the game, and the monitor plays about 102 ms later at 66.67 frames a second and 345 ms later at 300 (read, with the queue's zero, since W3-29 the sender's part, 35.3 ms, plus the queue's part by its rule; its help gives the figure at the page's settings and what a listener hears with it on).

Whether the live monitor equals a render depends on the codec. On Steam voice it gives a render's samples exactly, with loss included, and with the queue's switch on it gives a render's samples on the game's voice queue, jitter included; with the switch off jitter does nothing there on Steam voice, since the monitor keeps the file's own timing. On `vaudio_speex` and Fullband Opus (not in TF2) it follows a render in waveform and level. On the two CELT profiles the whole chain is not compared with a render, and `vaudio_miles` (not in TF2) is checked at its packets and its gain only. Push-to-talk is the app's stand-in: Steam's own key rules are not built yet. [docs/LIVE.md](docs/LIVE.md) has the detail.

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
| `meter.js`, `reference.js` | level measurement; lining a real take up with a render |
| `vendor/libopus-1.1/` | libopus 1.1.5, for Steam voice |
| `vendor/swresample/` | the resampler of Steam's decoder, ported from FFmpeg |
| `vendor/celt-0.11/`, `vendor/speex-1.0.2/` | the older engine codecs |
| `vendor/voxware-vr12/` | Voxware VR12, for `vaudio_miles` (not a TF2 codec) |
| `vendor/libopus/`, `vendor/lame/` | libopus 1.6.1 for a video's sound track; the MP3 encoder |
| `tests/`, `docs/` | the suites and tools; the documents, orders and reports ([docs/README.md](docs/README.md)) |

The application code is under the MIT licence ([LICENSE](LICENSE)). The vendored codecs keep their own: libopus, CELT and Speex are BSD (`vendor/libopus/COPYING.opus`, `vendor/libopus-1.1/COPYING.opus`, `vendor/celt-0.11/COPYING.celt`, `vendor/speex-1.0.2/COPYING.speex` and `NOTICE`), the libopus-wasm wrapper in `vendor/libopus/` is MIT (`vendor/libopus/LICENSE`, `THIRD_PARTY_NOTICES.md`), the VR12 implementation is MIT (`vendor/voxware-vr12/LICENSE`), and the musl maths code built into the modules is MIT (the `COPYRIGHT.musl` of each folder that has one). The MP3 encoder is LAME 3.100 under the GNU LGPL version 2 (`vendor/lame/COPYING.lame`); it loads only when an MP3 is saved. The resampler in `vendor/swresample/` is a modified part of FFmpeg's libswresample under the GNU LGPL version 2.1 or later (`vendor/swresample/COPYING.LGPLv2.1`), and `tests/swresample/bank.mjs` is under the same licence. Each folder's README says where its files come from and how to rebuild them.

TF2, Source and Steam are trademarks of Valve. This independent tool is not affiliated with Valve.
