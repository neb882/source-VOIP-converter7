# W3-31: packet counts from other players' demos, as built

**Status 2026-12-23: built on `claude/magical-davinci-sl3x0c`, reviewed and merged (cache v60).** The figures are in finding 34 of
`tests/REFERENCE_2026.md`.

`tests/demovoice/packet-stats.mjs` counts; `tests/demo.verify.mjs` tests it on demos with known messages.

- **21 speakers on 10 public servers send as the model does** (measured): the shares of message sizes are within about a
  point of the sender's, and their order is no further from it than the sender's own draws, or barely.
- **Two of the 13 with enough messages send faster.** The sender's clock gives their packets at 20, 40, 60 and
  80 frames a second, which the counts cannot tell apart, and not at 30, 50, 62, 66, 75, 100 or 294 (measured). That their
  games ran at such a rate is inferred.
- **Voice loss on the way to the server is rare here:** 69 of 38,674 frames, nearly all one speaker's (measured).
- **Arrival times cannot be taken from most of these demos.** Their server wrote two ticks at a time (inferred), so
  the demos say nothing about jitter.

The demos were read once, for their packets' numbers, and are not kept. The counts were made by a scratch script with the
same rules before the tool was written; the tool's counts on Set D's demo equal those of a second reader's own parser.
Finding 25's shares of that demo count the openings too.

**Corrected before the merge.** The first comparison held speakers who pause against a sender that never does, and said
"close and not exact". A second reader found it and a third reproduced it. The tool now gives the sender phrases as
long as the demo's own. The public demos' phrase lengths had not been kept, so for them three ways of sharing the
messages out were tried.
