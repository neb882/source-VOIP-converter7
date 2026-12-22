# W3-31: packet counts from other players' demos, as built

**Status 2026-12-22: built on `claude/magical-davinci-sl3x0c`; not merged.** The figures are in finding 34 of
`tests/REFERENCE_2026.md`.

`tests/demovoice/packet-stats.mjs` counts; `tests/demo.verify.mjs` tests it on demos with known messages.

- **21 speakers on 10 public servers send as the model does** (measured): the same shares of message sizes within 3
  points, in nearly the model's order.
- **Two of the 13 with enough messages send a little faster.** Why is not known.
- **Voice loss on the way to the server is rare here:** 69 of 38,674 frames, nearly all one speaker's (measured).
- **Arrival times cannot be taken from most of these demos.** Their server wrote two ticks at a time (inferred), so
  the demos say nothing about jitter.

The demos were read once, for their packets' numbers, and are not kept. The counts were made by a scratch script with the
same rules before the tool was written; the tool gives the same figures as the record on Set D's demo.
