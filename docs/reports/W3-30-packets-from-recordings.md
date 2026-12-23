# W3-30: Steam's packets read out of a recording, as built

**Status 2026-12-23: built on `claude/magical-davinci-sl3x0c`, reviewed and merged (cache v60).** The figures are in finding 33 of
`tests/REFERENCE_2026.md`. The recordings used are private.

## What was built

| File | What it is |
| --- | --- |
| `tests/packets/recover.mjs` | the delay's track, the score of each delay in each 0.42 ms, the best packets |
| `tests/packets/take.mjs` | the phase, the phrases, and a clock that sends recovered packets again |
| `tests/packets/run.mjs` | the command |
| `tests/packets.verify.mjs` | the suite, on generated sound |

## What came out

- **The packets are in a recording.** On Set D's sender take 95 to 97% of the frame edges are told right, and 98.6% in the
  phrases the rule trusts, where a guess by the sender model gives 68 to 69% (measured). The rule was chosen on that take. On
  the second PC's take it is 74.1% and 99.3%: one long phrase was put a capture step late, and the rule does not trust it.
- **One capture phase holds through each of nine recordings** (measured). The record had this for Set D alone.
- **They do not settle which phrases start early.** The queue gives the right starts from the right packets. What is
  missing is when Steam closed each phrase, which falls in silence. Recovered packets beat random draws on two takes of
  four and not on the other two (measured), so nothing was built into the app.
- **One figure of the record was wrong.** The take at `voice_maxgain 1` was said to have 22.3 packets a second. That
  was worked back from its clock's reading; its packets come at the usual rate (measured; finding 24's note).

## What was tried and left out

- **Scoring by correlation.** The score then depended on where frames were cut, so two phases could not be compared.
- **A second pass against a render made with the recovered packets.** About one edge in a hundred better on speech, worse on
  tones.
- **Phrase starts that the sender's rule does not allow.** Set D went from 96.6% to 94.3% right (by frame number within a phrase, before
  the finding's shares were counted by place).
- **Every phrase's full say in the phase.** A few tone phrases with very large scores outvoted the rest and gave wrong
  phases on five takes. Each phrase's say is now capped.

## Not done

- No take of another person's game was read. Any lossless recording with its source would do.
- The five-frame share of the second PC's take and of `voice_scale 0.5` was too high in an earlier count and is usual
  in the trusted phrases (1.2 and 1.6%); the untrusted phrases were not looked into.
