# W3-30: Steam's packets read out of a recording

**Status 2026-12-22: in flight** on branch claude/magical-davinci-sl3x0c. Report: docs/reports/W3-30-packets-from-recordings.md.

**Kind:** a tool, its suite and a finding. No file the site loads changes and no render moves.
**Asked by:** the owner, 2026-12-22 ("Do whatever you think is best"), after the orchestrator proposed it.

## Why

The project's largest stated gap is which phrases start early. `docs/ACCURACY.md` said part of it cannot be closed,
because where Steam's reads fell is not in a recording. The game drops one sample of every packet it plays (finding
24), so the packets do leave a mark in a recording.

## What done means

1. A tool that takes a lossless recording and what was played, and gives the capture's phase and the packets.
2. It is given nothing about the packets. On Set D's recordings it is held to the session's demo afterwards.
3. It says which phrases not to believe, by a rule, before anyone compares it with the truth.
4. A suite on generated sound only, in `tests/run.mjs`.
5. A test of whether the recovered packets say which phrases start early, against random draws, with the one fitted
   number scored on changes it was not fitted on.
6. The finding in `tests/REFERENCE_2026.md`, and every statement it corrects marked.

## Not in it

The app's render does not use recovered packets. That is an order of its own, and only if point 5 says it is worth it.
