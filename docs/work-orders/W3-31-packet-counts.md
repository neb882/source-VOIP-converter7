# W3-31: packet counts from other players' demos

**Status 2026-12-22: in flight** on branch claude/magical-davinci-sl3x0c. Report: docs/reports/W3-31-packet-counts.md.

**Kind:** a tool, its tests and a finding. No file the site loads changes and no render moves.
**Asked by:** the owner, 2026-12-22, with W3-30.

## Why

The sender's model rests on one PC. Public match demos hold other players' voice packets.

## What done means

1. A tool that counts packet sizes, ticks and lost frames in demos and cannot print who spoke: no SteamID, name, server
   or file name, also in its errors. A test holds it to that.
2. The counts of public demos against the app's sender, in shares and in order, with a measure whose floor (the model
   against itself, on phrases and pauses like the speakers') and ceiling (the same messages shuffled) are given beside it.
3. No demo, name, SteamID or server kept in the repository. No voice decoded.
