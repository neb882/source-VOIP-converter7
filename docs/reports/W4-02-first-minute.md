# W4-02: the page's first minute, as built

**Status 2026-12-23: built on `claude/magical-davinci-sl3x0c`, reviewed and merged (cache v60).** What each tool does is in
[PAGE.md](../PAGE.md).

| Part | Files | Test |
| --- | --- | --- |
| Try a sample | `sample-clip.js`, `app/listen.js` | `tests/first-minute.verify.mjs`, `tests/browser.verify.js` |
| the small player | `app/listen.js`, `style.css` | `tests/browser.verify.js` |
| nothing was sent | `app/render.js` | `tests/browser.verify.js` |
| how loud to play it | `mic-level.js`, `app/listen.js` | both |
| the help line | `app/rooms.js` | none: words only |

## Measured on the model

- The sample tune is two phrases through Steam's gate, and about 5% of its render clips.
- The level finder told the sample tune −21 dBFS, a song −12 and a speech recording −9. The last two were private
  runs.
- The eight renders of the 9.6 s sample take about 2.5 s in headless Chromium on the build machine.

## Chosen, not measured

- The sample's level (−12 dBFS), and everything in how it sounds.
- That a percent clipped weighs as much as a percent not sent, and that levels within half a percent count as equal.
- The levels tried, and the eight pieces of 4 s that stand for a longer source. As first built it was three of 8 s. On 15
  private sources, three songs and a speech recording whole and cut, eight gave the whole's level in 14 and three in 11
  (measured on the model).

## Not checked

- Nobody has listened to the sample tune. It was checked by its numbers: pitch, level, clicks, clipping.
- No recording of the game was made at a level the tool suggests.
- The page was driven in Chromium only.

## The README

It went from 5,900 words to about 3,700, and its longest paragraph from 815 words to 123. What stood only there is in
[ACCURACY.md](../ACCURACY.md) now: the renders under 67 frames a second, the end of a render since W3-24, and the
capture's figures. ACCURACY.md still said that a render can lose up to 47 ms of its end, which was so before W3-24;
that is corrected there.
