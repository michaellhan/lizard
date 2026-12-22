# Closing the GTO Wizard gaps (one-shot run, started 2026-11-17)

The owner asked to close every gap the 2026-11-17 review found: the 21 rows of `docs/FEATURE_MATRIX.md` that aren't
WORKING in Lizard, plus screenshot import (research P2-8, no row yet). Owner decisions for this run:

- Long builds: up to about 3 days of CPU in all, one at a time through gtosolver's `.work/bin/slot.sh`.
- The library stays on GitHub Pages, under its 1 GB site limit (459 MB on 2026-11-17): choose which spots go in to fit.
- AI explanations: a Lizard-owned proxy on Claude Haiku 5.5 with a $20/month hard cap. The owner adds the Anthropic key as
  a Worker secret themself.
- The extras are all in: the AI proxy, screenshot import, real payout presets (each with a public source) and an arena
  limited to private share-link games (no public ranked queue).
- Account sync's go-live still needs the owner's Google client (`docs/DEPLOYMENT.md` §6). It is not part of this run.

Nothing here changes the project rules in `CLAUDE.md`: provenance on every number, `solver/` byte-identical to upstream
except declared patches, and the gtosolver checkout is read-only.

## Workstreams

At most two run at once, on separate files, each in its own worktree and branch. Each is merged into `main` once it is
reviewed and passes its gates.

| # | Workstream | Matrix rows | Main files | Status |
|---|---|---|---|---|
| W1 | Tournaments depth: ICM preflop on Lizard's calibrated solver, bounty spots, a bigger final-table set, satellites, chip EV, tournament files, real payout presets | ICM, chipEV, Satellites, KO/PKO, Mystery bounty, ICM final-table library, Real tournament presets, MTT | `engine/pf_icm*`, `scripts/pf_icm/`, `web/src/features/tournaments/` | merged 2026-11-22 (84bc0b0) on lz4/cal2: 767 stored spots built on `pf_icm`'s game under `cal2` keys (652 new, 4.1 CPU hours, 5.24 MB in all), payout tables from four rooms with sources, tournament file facts; rows stay PARTIAL (ACCURACY 20.7) |
| W2 | Preflop depth: 4bet sizes, straddle from any seat, 5bet rules, limp and per-position checks, unequal-stack grades | Preflop, Preflop trainer, Preflop solves, Preflop tree builder, EV-loss scoring | `engine/pf_*` (not `pf_icm*`), `web/src/features/study/pf*` | merged 2026-11-22 (e2ef0a4) on lz4: 110 charts-sized games; 6-max 100bb charts answered 98.2% (was 92.3%), 2-5 players 97.8-99.3%; depth tolerance kept at 15% (ACCURACY 18.12); rows stay APPROXIMATE / PARTIAL |
| W3 | Analyze: decision grading, leak thresholds, reports | Decision grading, Leak finding, Reports | `web/src/features/analyze/`, `web/src/features/history/` | done 2026-11-22 on its branch (`worktree-agent-a7ab487a8c3fed78a`), not merged: leaks read by a chance bar (Bonferroni over the report's tests) in place of fixed lines, ranked by bb/100, read per seat, measured by seeded simulation (ACCURACY 33); a GTO Reports-style node view (preflop by seat, flop spots); Leak finding, Reports and Decision grading stay PARTIAL |
| W4 | Library: single-size library, more breadth, under 1 GB | Single-size library | `library-build/`, `scripts/library/`, `web/src/library/` | merged (eca8152) and published 2026-11-22: 38 lines on 552 flops, live and checked in a browser; PARTIAL |
| W5 | PLO4: turn and flop solves, registry, Study, Practice and Analyze | PLO4 | `web/src/engine/plo/`, `features/*/Plo*` | merged 2026-11-22 (3f77c08): rake in the vectors, 4 bets and 3 raises, flop and turn solves on a labelled card sample (full-game gap measured, ACCURACY 15), an independent flop reference; the registry, Study, Practice, Analyze and the Omaha parser were already in; preflop NOT IMPLEMENTED; PLO4 stays PARTIAL | |
| W6 | AI explanations proxy and client | AI explanations | `explain-worker/` (new), Explain buttons | done 2026-11-22: Worker deployed, answers "not configured" until the owner adds the key (`DEPLOYMENT.md` §7); client off until `LIZARD_EXPLAIN=on`; PARTIAL |
| W7 | Screenshot import | Screenshot import (new row) | `web/src/features/analyze/screenshot/` (new) | merged 2026-11-22 (3036702) and deployed: review-only screenshot to spot, cards and OCR in the browser, measured on synthetic tables only; PARTIAL |
| W8 | Arena: private share-link heads-up games | Multiplayer / HU arena | `arena-worker/` (new), `web/src/features/arena/` (new) | merged 2026-11-22 (d71299a) and live: Worker `lizard-arena` deployed, `LIZARD_ARENA=on`; its live check and a hand played from two browser tabs on the site both pass (`DEPLOYMENT.md` §8); PARTIAL |
| W9 | Postflop depth: multiway trees, a browser flop model closer to the library's | (Postflop depth, Formats) | `scripts/benchmarks/flop_model.py`, `refsolver/mw.py` | merged 2026-11-22 (c38ace9): the river dealt by card class measured (ACCURACY 34.1) and not shipped (on real ranges 23.5 points of split off the library against Accurate's 13.5, at 6-16x the time); an Accurate custom report now gives its own gap to the library; four-way rivers measured against an exact 4-player reference (34.2: 0.11% pot where ranges don't share cards, up to 2.3% and 6-7% from equilibrium where small ranges overlap heavily), nothing changed in the app for multiway; grades unchanged |

Each row's result, and what stays short of WORKING, goes into `docs/FEATURE_MATRIX.md` and `docs/PROGRESS.md` as it
lands. The final report is at the end of this file.

## Final report (2026-11-22)

All nine workstreams are merged into `main` and deployed. The matrix's Lizard column went from 50 / 13 / 4 / 4 (71
rows) to 50 / 17 / 4 / 1 (72 rows, with screenshot import added). Three rows moved from NOT IMPLEMENTED to PARTIAL:
the single-size library, the arena and AI explanations. No row reached WORKING. Every row this run touched states what
keeps it short of WORKING, and none is labelled as more than what was measured.

**What landed**

- **W1, tournaments:** 767 stored ICM spots on the cal2 model (385 final-table, 117 satellite, 114 chip EV, 36 bounty and
  115 presets; 4.1 CPU hours, 5.2 MB), payout tables from four rooms with their sources, and tournament file facts.
- **W2, preflop:** 110 charts-sized lz4 games. At 6-max 100bb the charts' play is graded by the solve 98.2% of the time
  (was 92.3%), and 97.8-99.3% at 2-5 players. Grades for unequal stacks; 4bet sizes, 5bet rules, straddle from any seat.
  The depth tolerance stays 15% (ACCURACY 18.12).
- **W3, Analyze:** leaks found by statistical tests against the answer for the same hands, under one bar per report,
  instead of fixed lines (simulated: a BB folding 11 points too much is found 100% of the time at 1,500 hands, against
  2% before; 2% false leaks). A by-seat and by-spot node report (ACCURACY 33).
- **W4, library:** the single-size library, 38 lines on 552 flops, published and checked live (site library 574 MB, under
  the 1 GB limit).
- **W5, PLO4:** rake, 4 bet and 3 raise sizes, and wider flop and turn solves on a labelled card sample, measured against
  every card (up to about 4% pot off) and an independent flop reference.
- **W6, AI explanations:** the `lizard-explain` Worker (Claude Haiku 5.5, $20/month hard cap) is deployed and answers "not
  configured" until the owner adds the key.
- **W7, screenshot import:** a picture of a hand or a spot read in the browser into a checked form; review only, nothing
  uploaded.
- **W8, arena:** private heads-up tables by link, play money only, live (`LIZARD_ARENA=on`). The Worker's live check
  passes, and a hand was played to a showdown from two browser tabs on the site.
- **W9, postflop depth:** measured, not shipped. A river dealt by card class came out further from the library on real
  ranges, at 6-16 times the time. An exact four-player river reference shows the engine's four-way card removal 0.9-2.3%
  pot off on heavily overlapping ranges; fixing it needs a `solver/` patch. Accurate custom reports now state their
  measured gap to the library (ACCURACY 34).

**Decisions made during the run without the owner**

- All four extras were included, since the owner had "no preference": the AI proxy, screenshot import, real payout
  presets and the private arena.
- The arena was turned on in the live build after its live check passed.
- The charts' raise sizes stayed the preflop default: the tree's own sizes score closer to published spots (1.96 points
  against 2.84), but they leave the flop library.
- W9's flop model and four-way changes were not shipped, because the measurements don't support them.
- One EV-backed first-in inversion is accepted in the tournament order test. HJ jams Q6s (0.000bb) and folds Q7s
  (-0.058bb) at 7.5bb in one chip EV spot. It comes out the same at four times the iterations, so it is a feature of the
  class-level model, not an unfinished solve.
- Two CI failures after W1's merge were fixed: the Tournaments page's final-table selects were capped to the row's width (CI
  caught a 29px sideways scroll on a phone), and the QA test's "Payouts" field is found by its exact label (W1's "A room's
  posted payouts" also matched).

**What's left**

- Owner steps:
  - Account sync needs a Google client (`DEPLOYMENT.md` §6).
  - AI explanations need the Anthropic key as a Worker secret and `LIZARD_EXPLAIN=on` (`DEPLOYMENT.md` §7).
- The stored tournament test peaks at 1.7 GB, over the 1 GB budget. Building the Bubble stage's game takes 1.1 GB in
  upstream `solver/gto/icm.py`. Running that test's spots in subprocesses would fix it without a solver patch.
- Preflop outside the stored games, and so the preflop half of leaks and reports, is still the charts.
- The preflop rows stay APPROXIMATE because the solve is a class-level model.
- Four-way card removal needs a declared `solver/` patch. A wider sound browser flop model is not found yet; the turn's
  buckets on two-tone flops are the next thing to measure.
- Only four rooms' payout tables. Bounty spots have equal bounties only, and no mystery-bounty spot is stored.
- The arena isn't checked in Safari or on a phone. The arena and screenshot import are measured on synthetic data only.
- The app's first script has about 1.3 kB left in its 358.4 kB budget.

## Second run (started 2026-11-24)

A comparison with GTO Wizard's pricing-page features found one feature missing (3-way single-size solutions) and four
shallower than theirs. Owner decisions: up to 3 days of CPU, builds one at a time through `slot.sh`; library data past
the Pages budget may go to Cloudflare R2; Lizard may read gtosolver's 3-way `.work/oneshot/mw-all/lib` read-only through
`assemble.py`; a full-tree preflop solver is a measured prototype, switched to only if it is closer and fits.

Two lanes, one workstream at a time in each, each in its own worktree, reviewed by two independent reviewers (correctness,
project rules) and fixed before merging.

| # | Workstream | Lane | Status |
|---|---|---|---|
| W10 | Flop GTO report by board texture in Analyze; preflop blockers | A | merged and deployed 2026-11-24; grades unchanged (Frequency comparison WORKING, Reports PARTIAL: turn and river not split by board) |
| W11 | Stored preflop games with antes and straddles | A, after W10 | merged and deployed 2026-11-24: all 240 games built (2.2 CPU hours, 2.25 MB) and checked on the live site; Preflop rows stay APPROXIMATE (class-level model, flop values never fitted with antes or a straddle) |
| W13 | Heads-up library spots in ante and straddle games | A, after W11 | merged and deployed 2026-11-24; 4 of its 6 single-size spots published on 146 flops and checked live; the build runs to about 21:20 and `library-build/runs/ss-games/after.sh` then re-indexes and publishes the rest |
| W12 | 3-way library from gtosolver's mw-all; R2 hosting for library overflow | B | merged, deployed and published 2026-11-24 (all 8 3-way spots live, seven on 1,755 flops): gtosolver's four 3-way spots go in on their own tree (two served, two measured worse than the live solve and left to it, ACCURACY 35); R2 code is in, but R2 isn't enabled on the account (owner steps in DEPLOYMENT.md), and today's library fits Pages. No 3-way single-size set from mw-all (it bets 33/75% on the flop); W15 builds one |
| W14 | Full-tree preflop solver prototype, measured | B, after W12 | merged 2026-11-24 (research only, ACCURACY 36): every hand separately adds nothing over classes; folder card removal is worth 0.15-0.17 mbb/hand a seat, mixed against the published solves. No switch; next step would be solved flop values |
| W15 | 3-way single-size set | B, after W12 | merged and deployed 2026-11-24 (ACCURACY 38): 6 3-way 6-max 100bb lines, one fixed 33% flop size (tied with 25 and 50% within noise on 24 pairs) and 50% turn and river, three-player CFR to under 0.1% of the pot. Stored answers give up about 0.10% of the pot, priced in the 33/75% game. Being solved: 184 flops, then 552, about 13-16 CPU hours, started 11:23 with an 18:49 deadline (`library-build/runs/ss-mw3/build.log`). Published 2026-11-24 23:30 on 328 flops and checked live in Study (MAX_FILES raised to 126,000; Pages limits bytes, not files). The build stopped at its 18:49 deadline with 914 entries left, resumed at 23:35, and finished at 02:43 on 2026-11-25; the 02:47 publish carries all 552 flops on all six lines. The ante/straddle build (W13) stopped at its 21:30 deadline with 7,651 entries left (about 37 h of 2 workers) and is left capped: 479 flops are solved and live on all 6 spots, and CPU is busy with gtosolver's builds and depths-lz4 |

## Third run (started 2026-12-14)

The owner asked to get the remaining 22 non-WORKING rows working. Owner decisions for this run:

- Up to 3 days of CPU on the Mac mini in all (long jobs go there under `heavy`; this Mac stays interactive).
- 2026-12-15: if the W20 pilot passes, the full 6-max 100bb preflop solve may run on the mini in the background for up to
  two weeks, on top of the 3 days above. Other depths and tournaments are not covered by that; ask again with the 6-max
  result in hand. What counts as a pass was set before the pilot reported:
  1. the iteration settles: over its last rounds each spot's totals move under 2 points, and what is left is hands within
     the values' own error of indifferent;
  2. on the `preflop` project's heads-up game it agrees with that project's independent full solve (spot totals within 3
     points, or the difference traced to a named cause), and what either strategy gives up under the other's values is
     within the flop samples' error;
  3. against the published heads-up solutions it is at least as close as lz4, or the references can't tell them apart;
  4. there is a stated reason to expect 6-max to do better than lz5 did (3.19 points against lz4's 1.96), not only hope;
  5. the 6-max 100bb cost, measured and not guessed, fits in two weeks at under 1 GB a process or with the memory agreed.
  A miss on 1, 2 or 4 is a fail. After the first full 6-max round the result is checked before the rest runs.
  Standing on 2026-12-15 after 23 rounds: 1 is missed in every game where the small blind may limp (9 to 12% of its play,
  6.5% in one, loses more than two standard errors of the values; rare spots still move 2 to 6 points a round), and met
  in the one where it may not. So each of those five runs goes on for 16 rounds at the same rules (96 flops a round).
  Set before they ran, 1 is met if in every one of them no spot's total moves 2 points or more in any of the last three
  rounds, and at most 5% of either seat's play loses more than two standard errors, about what chance gives.
  Result after 39 rounds (ACCURACY 47.7): 1 met (0.8 points at most, 2.3%); 3, 4 and 5 met; 2 met in its first half
  by a named cause (that project's solve isn't at a fixed point) and missed as written in its second: its strategy gives
  up 6.9 + 2.6 mbb/hand against ours, past the samples' error. It's a miss by the bar's own words, so the 6-max solve
  waited for the owner's say (given 2026-12-20, $40 cap on Modal). SolvePoker's game on the two-level tree finished
  (Modal `w20-hu`, `an2/solvepoker2-*`): settled by 1's rule (at most 0.8 points a round in the last three, 1.6% and
  1.0% of play past two errors) and 3.0 points from SolvePoker's seven spots (lz4 7.4), so 3 stays met.
- 2026-12-15 (mark measured 2026-12-20, before any 6-max number exists): what a 6-max 100bb solve on flop values at its
  own ranges (tag `lz6`) has to show to take lz4's place, on the game it would replace (the charts' raise sizes, 5% capped
  at 3bb). All five are required:
  1. it settles, by the pilot's rule: over each of the last three rounds no spot's total moves 2 points or more, and at
     most 5% of any seat's play loses more than two standard errors of the values, the last round being on flops no other
     round used. A spot is a decision at least one hand in 1,000 reaches;
  2. on the 26 certain published spots its mean error is no more than lz4's held-out error on this same game. lz4 was
     fitted to those spots and this solve isn't, so the fair mark is lz4's recipe refitted on half of them and scored on
     the other half: the mean of ten random halvings, each scored both ways (`scripts/pf/lz4_held_out.py`): **3.317 points**
     (SD 0.446 across the ten halvings, 2.874 to 4.049; 8 to 13 spots out of tolerance; Modal `w20-6max/lz4-b`).
  3. no more spots out of tolerance than lz4 has there (10), and no more of the hand facts off (11);
  4. no more hands out of order facing a 3bet than lz4 has on this game: 3, solved for 700 iterations as the held-out
     marks and this solve's rounds are (its stored file, run for longer, has 4; fixed at 3 while the solve was in round 15);
  5. its strategy can be beaten for at most a tenth of what lz4's can, each on flops solved at its own ranges, the reply
     picked on other flops than it is paid on.
  Where any of them is missed lz4 stays, and nothing is refitted afterwards. Reported beside them, not as marks: lz4's own
  in-sample error on this game (2.85 points) and the references' rake (21 of the 26 spots are at a 4bb cap, not 3bb; the
  other 5 state none); and the share of common decisions whose grade would change from lz4's, split by first in, facing an
  open and facing a 3bet.
  Result (2026-12-21, ACCURACY 47.9; $11.20 on Modal): 1 met (0.8 points at most, 3.6%), **2 missed (3.64 points)**, **3 missed
  (14 spots out; 11 facts)**, 4 met (0), 5 met (39.9 mbb/hand against 260). lz4 stays and nothing is refitted.
  A second run went on from that one on 2026-12-22 with three-way flops solved at each round's own ranges as well (the first kept
  lz4's formula for them). Fixed before any round of it was in: the same five marks, on its last round. Changed at its sixth
  round: what the play can be beaten for grew (81 to 503 mbb/hand by the fifth), because the step had gone back to a half for
  most of its 13 rounds, which leaves each round's flop noise in the play, and its last round didn't use the flops kept back
  for mark 1. It goes on from there for 15 rounds at steps of 0.33 down to 0.15 on lz6's larger samples, the last on the
  kept-back flops. The published spots had been read for rounds 39 to 43 by then (3.53 to 3.78 points, 10 to 14 out); the marks
  are the same.
  Result (2026-12-22, ACCURACY 47.10; $11.41 on Modal): **1 missed by a hair (5.04% of play past two errors, 5% allowed)**, **2 missed
  (3.70 points)**, **3 missed (13 out; 12 facts)**, 4 met (0), 5 met (54.4 mbb/hand). lz4 stays and nothing is refitted.
- The arena stays private share-link tables only; its ranked ladder stays out of scope and the row keeps that reason.
- No PLO preflop solver this run.
- Screenshot import: the owner will add real poker-room screenshots to `screenshots/real/` (gitignored); test against
  them once they are there.
- Still owner steps, not part of this run: the Anthropic key for AI explanations (`DEPLOYMENT.md` §7), the Google client
  for account sync (§6), and enabling R2 (§2).

The lever: 15 of the 22 rows are short of WORKING because preflop is a class-level solve whose flop values come from a
fitted realization model (`engine/pf_calib.py`), or because preflop falls back to the charts where no stored solve
answers. ACCURACY 36.3 ranks solved flop values first among the ways to get closer to a full solve.

| # | Workstream | Matrix rows | Main files | Status |
|---|---|---|---|---|
| W16 | Preflop on solved flop values (lz5): heads-up flop terminals valued from the flop library's solves, removal across seats, refit, measured against the published solves, stored grid rebuilt on the mini | Preflop, Preflop trainer, Preflop solves, Preflop tree builder (and the preflop half of every row below) | `engine/pf_*` (not `pf_icm*`), `scripts/pf/`, `engine/pf/`, `web/src/solver/pfStored.ts` | measured, not shipped (2026-12-14): lz5 is further from the published solves than lz4 (3.19 points against 1.96, 17 spots out against 5; re-solved at the preflop solve's own ranges the library's spots pay the aggressor still more, and the tree's pot sizes don't explain it either); the site stays on lz4, grades unchanged, and W18's presets have no lz5 to move to (ACCURACY 40) |
| W17 | Grading coverage: preflop graded by EV wherever a solve can be had (solved on demand and kept, not the charts' frequency), EV for moves off the solve's path, Analyze's spot table split by board on every street | EV-loss scoring, Decision grading, Leak finding, Reports | `web/src/grading/`, `web/src/features/analyze/`, `web/src/features/practice/pfGrade.ts` | done, merged (2026-12-14), all four rows still PARTIAL (ACCURACY 41, 42): a preflop decision no stored game answers is graded by its own game solved in the browser's worker (Analyze within a time budget, 15 minutes by default; Practice beside its table where the box is ticked), kept in `lizard-pf`; a class off the solve's path by its own EVs (`engine/offrange.py`, as stable against more iterations as the path's); a site's raise within 10% of the solve's size read at it (measured); a preflop grade's version names its game and model; the spot table split by board on flop, turn and river; the noise and the 20% line measured and kept, a fallback never a clear blunder. Practice playing the charts at 6-max 100bb 98.3% → 98.8% of preflop decisions by EV, games no stored solve is of 0% → 98.9-100%; Analyze's sample hands 1 → 6 of 10. Left: raises more than 10% off the charts' sizes, tournaments (W18), the class-level model, triage reads, decisions kept before 2026-11-18 |
| W16b | Which postflop is right: library spots solved exactly by the independent reference (`scripts/benchmarks/refsolver/`) at the library's ranges, sizes and stacks, then with a richer size menu, against the library's values and the values lz4's calibration implies (ACCURACY 40.9 item 1) | (gate for the four preflop rows) | `scripts/benchmarks/`, `docs/ACCURACY.md` | done, merged (2026-12-14), answer (c) (ACCURACY 43): solved exactly, every turn and river dealt, the library is right on its own tree (river dealt: within 0.2 points of the pot, 0.003-0.007 per class; the older river-blind tree over-pays a 3bet pot's aggressor 1.5 points), the stopping rule moves 0.01, a richer menu 0.2 toward the caller and the rake 0.4 toward the aggressor, against 2.5-5.3 points between the exact solves and lz4; lz4 stays shipped, no grade or engine change. Next: the engine's rake charge (0.125 of a 3bet pot against 0.097 solved) measured per pot type and lz4/lz5 rescored with it, about 4 CPU hours |
| W16c | The rake a flop pot pays, measured by the exact flop reference (single-raised pot; the 3bet pot from W16b), and lz4 and lz5 rescored on the published solves with the rake charged as measured; if either beat lz4's 1.96 points, the library's river-blind 3bet entries re-solved and lz5 shipped | (gate for the four preflop rows) | `scripts/pf/eval_flopvals.py` (`--rake-growth`, an experiment), `docs/ACCURACY.md` | done, merged (2026-12-14), nothing shipped (ACCURACY 45): the single-raised pot pays what the engine charges (growth 2.50 ± 0.08 against `RAKE_GROWTH` 2.5), a 3bet pot a quarter less (1.93 ± 0.06); with that charge lz5 scores 3.24 points (16 out) and lz4 2.07 (7 out), lz4 with removal across seats 2.04, none better than lz4's 1.96, so the library fix and the rebuild were not run; lz4 stays. Left for the owner: whether the preflop solver should match the published solves (lz4) or a full postflop solve (lz5's path, with values at its own ranges: 150+ CPU hours a round) |
| W18 | Tournaments (on cal2, as lz5 wasn't shipped): ICM presets kept, unequal and mystery bounties stored, a bigger final-table set, players left and stacks read from tournament hand histories, Practice's tournament preflop by solve | chipEV, ICM, Satellites, KO/PKO, Mystery bounty, ICM final-table library, Real tournament presets, MTT | `engine/pf_icm*`, `scripts/pf_icm/`, `web/src/features/tournaments/` | done, merged (2026-12-15, ACCURACY 44). Stored set 767 to 3,595 spots, all built on the mini (21.6 CPU hours, 23.2 MB): final table 3,024 (2-9 left, 7 depths, 4 payout structures, the leader or the short stack in every seat, ladders), bounty 267 (PKO across the grid, unequal heads, mystery), satellite 117, chip EV 177. The stored and order tests' memory under 1 GB (child processes; the Bubble game 1.1 GB to 0.33 GB). The proportional bounty model measured against random-pair dynamics (its strategies give up 0.1-6.8 mbb/hand in KO and PKO, 17-55 in mystery at 6 left; kept, as the dynamics are the opposite assumption, not a sounder model). 5+ way pots traced: every multiway solve a tournament reaches pays prize equity; only chart-played hands reach 5+ way flops, 0.15% of them, none on a solve's tree. Nine rooms' posted payouts; a tournament hand history sets up the table. Practice's and Analyze's tournament preflop off the stored spots solved on demand in the browser (W17's path), and Analyze grades chip EV hands. Grades unchanged: every row PARTIAL for the class-level model, plus what its row says |
| W19 | A site's hand whose raises are more than 10% off the solve's sizes graded by EV too: its preflop solved on demand at its own sizes | EV-loss scoring, Decision grading, Leak finding, Reports | `web/src/grading/`, `web/src/features/analyze/`, `web/src/features/practice/pfGrade.ts` | done, merged (2026-12-15, ACCURACY 46), all four rows still PARTIAL: the game is solved in the browser at the hand's own sizes, put on a grid about a sixth apart; preflop decisions by EV in a 15-minute run: Analyze's samples 4 → 9 of 10, generated heads-up 37 → 85 of 85, 6-max 80 → 144 of 310, 9-max 22 → 47 of 125. Left: unequal stacks (W24), what a raise's size costs, limp trees against a reference |
| W20 | Pilot of a full preflop solve: heads-up 100bb on flop values solved at the preflop solve's own ranges, iterated until the strategy settles; decides whether 6-max is worth it | (gate for the preflop rows and the rows resting on them) | `scripts/pf/`, `engine/pf_flopvals*`, `engine/pf_potvals.py` | pilot done (ACCURACY 47): settles after 39 rounds (missed at 23); 2.6 points (quick) and 3.0 (two-level, settled) from SolvePoker's solve (lz4 7.4) and 7.2 from a Pio one (13.3); item 2's second clause missed as written; owner approved 6-max 100bb ($40 Modal cap). Held-out lz4 mark set before any 6-max run: 3.317 points (SD 0.446). **6-max 100bb run 2026-12-21, not shipped** (ACCURACY 47.9): settles, beatable for 40 mbb/hand against lz4's 2,598, but 3.64 points from the published spots (mark 3.317) and 14 out (mark 10), so lz4 stays and no row changes. A second run with three-way flops solved too (2026-12-22, ACCURACY 47.10) misses marks 1, 2 and 3: the big blind's calls behind come right, the rare cold calls don't. Those are worth about 1.6 mbb a hand dealt in all, and no cause was found on our side |
| W21 | Screenshot import reads the betting: bets, folds, antes, the line that fits the chips | Screenshot import | `web/src/features/analyze/screenshot/` | done, merged (2026-12-15), still PARTIAL: reads bets, stacks, folds, printed actions, antes and a straddle, and offers the lines that fit. On drawn tables in styles it wasn't tuned on: both hole cards 83%, stacks 97%, bets 93%, the street's betting 79%, the whole line as the first offered 56%. Left: real screenshots (`npm run screenshots:read`), none supplied yet |
| W22 | Features the 2026-12-15 read of GTO Wizard's pages found missing: random-number mode, frequency answers, a time limit, close decisions only, own shortcuts, a hand as a picture | Postflop trainer, two new rows | `web/src/features/practice/`, Study's keys | done, merged (2026-12-15): all six built; Hand picture and Custom shortcuts are rows of their own, WORKING |
| W23 | Real final tables: real tournaments' last tables at their stacks and payouts, stored | Real final tables | `web/src/features/tournaments/realTables.*`, `engine/pf_icm_stored.py` | done, merged (2026-12-15, ACCURACY 48), NOT IMPLEMENTED → PARTIAL: 17 tables, each with its source, in Study and Practice. Left: the hands that were played, a broadcast link, the class-level model |
| W24 | Hands at unequal stacks share solved games: the stacks put on a grid (or a folded seat's left out), measured as 41.5 and 46.3 were | EV-loss scoring, Decision grading, Leak finding, Reports | `web/src/grading/`, `web/src/features/analyze/grading.ts` | done, merged (2026-12-15, ACCURACY 50), all four still PARTIAL: a hand is read at a stored depth where you and the seats in the pot are within 15% of it and the seats still to act have 0.4 to 2.5 times it, and at 6-max the seats that folded first are left out. On generated stacks a default run grades 80% of 6-max preflop decisions by EV (47% before) and 89% at 9-max (50%); 0.16% of reads are two grades off on 64 fresh tables. Left: antes and straddles; short stacks facing deeper ones keep their own game; at some tables with a stack under 35bb the hand's own game never 3bets, so a good 3bet is graded a Blunder (fixed in W25) |
| W25 | A good 3bet graded a Blunder where the solve settled with a seat never 3betting: the cause found, then cured in the solve or caught by the check | EV-loss scoring, Decision grading, Leak finding, Reports, Practice's preflop grades | `engine/pf_tremble.py`, `engine/pf_offpath.py`, `web/src/features/practice/pfGrade.ts`, `web/src/features/analyze/grading.ts` | done, merged (2026-12-15, ACCURACY 51), all still PARTIAL: it was a training fault, cured for every game solved in the browser (each action is tried a little throughout). On 76 fresh tables false Mistakes go from 0.075% to 0.011% of decisions and what's left to the charts from 6.6% to 5.0%, in less time at 6-max; a hand where only the first seat folded is now solved as the game of the five left. Left: the stored games were solved without it, and the check sends only what it can tell to the charts (solving all 3,960 again is about $5 of Modal); hands read at a stored 20 to 30bb game still show 0.40% false Mistakes |
