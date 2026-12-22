# Accuracy

This document explains how accurate LIZARD's poker answers are, how that accuracy is measured, and where it
breaks down. The first sections are for anyone using LIZARD. The later ones (provenance mapping, verification
commands) are for engineers. The solver itself is described in `docs/EXISTING_SOLVER_AUDIT.md`.

Paths are relative to `/Users/mhan/projects/poker/lizard/`. The tags are the same as in the audit:

| Tag | Meaning |
|---|---|
| **[V]** | Verified in code or data (`file:line`). |
| **[M]** | A measurement recorded upstream (README, a code comment, a test, a build log), quoted but not reproduced here. Most were taken on a 10-core Mac laptop, often while a library build was running. |
| **[I]** | Inferred, or a judgement. |

Outside section 14, none of the numbers below were re-measured for this document: no solver, test or benchmark was
run while it was written. Section 14 was measured for it.

---

## 1. The short version

- **Precomputed flops** (the library) are solved offline to at most **0.15% of the pot** from equilibrium inside
  their simplified game. A sample of 450 entries averaged 0.109% [V]. Compared with the full game, where every turn
  and river card is dealt and more bet sizes are allowed, they give up roughly **0.2-0.5% of the pot** [M].
- **Live solves** depend on the street, the mode, the device, and whether the page has threads.
  - **Rivers** are close to exact at every mode (about 0.01-0.04%) [M].
  - **Turns** at Accurate land around 0.1-0.3% [M]. Fast single-raised turns can be about 1% or worse on a slow or
    single-threaded device [M]. Quick turns are rough, about 6-7% in the browser [M].
- **Preflop charts are hand-made approximations** of published third-party solver results. They are not solved by
  this software. Their mean error against 26 published reference spots is about 1 percentage point [M].
- **Multiway pots** (3+ players) have no equilibrium guarantee. Pots with 5 or more players on the flop or turn
  are answered by heuristic betting rules, not a solve [V].
- **Tournament (ICM) answers** use the Malmuth-Harville model: exact for that model, but the model is itself an
  approximation. Preflop ICM adjustments and the bounty model are heuristics [V].
- **The exact engine underneath** agrees with an independent reference on 16 small spots: rivers, turns, one tiny flop
  and three-way rivers. That covers small exact trees, not the app's abstractions or real range sizes (section 14).
- **The rule:** every number LIZARD shows carries its provenance. Approximate answers are labelled. Charts and
  rules are never called "solved" (section 11).

---

## 2. How accuracy is measured

### 2.1 Exploitability, in % of the pot

- **Definition [V].** `Solver.exploitability` (`solver/gto/solver.py:2170-2197`) computes each player's best
  response to the other player's average strategy. It averages the two best-response gains, divides by the number
  of compatible hand pairs, and expresses the result in percent of the pot at the start of the street being solved
  (`root.pot_now`). An exact equilibrium of the solved tree scores 0.
- **What "% of the pot" means.** It is how much a perfect opponent who knew the whole strategy could win against it,
  on average per hand pair, as a share of the pot when the street began. For example:
  - 0.15% of a 5.5 bb single-raised flop pot is about 0.008 bb;
  - 1% of a 20 bb turn pot is 0.2 bb.

  Keep two things in mind. It is an average over both players' whole ranges, so a single hand can be further off.
  And it is a share of *this street's* pot, so figures from different streets are not directly comparable.
- **Raked and tournament games [V].** These are not zero-sum. Each best response is measured against what its
  player already gets under the average strategies (`solver.py:2183-2196`).

### 2.2 The abstraction caveat

The best response is computed **inside the same simplified game** the solver played (`solver.py:2170-2197`;
03 §7.1). That game has the same bet-size menu, the same grouping of turn and river cards into classes, and the
same hand buckets on later streets. So "0.1% exploitable" means 0.1% *within that abstraction*. Error from the
abstraction itself does not appear in the number. [I] Treat the reported figure as a lower bound on full-game
exploitability.

To estimate abstraction error, upstream used a second measure: **EV given up**. The strategy is handed to a
reference that plays a richer or exact game, and the reference measures how much worse the strategy does than
equilibrium. The references are:

- b-inary's open-source postflop-solver, which deals every turn and river card (`README.md:1739-1811`; the harness
  is excluded from this snapshot);
- the turn/river reference suite (`scripts/turn_river_reference.py`, `tests/data/turn_river_refs.json`);
- several `bench_*` scripts.

Section 4 quotes both kinds of number and says which is which.

### 2.3 Other measures used in places

| Where | Measure | Note |
|---|---|---|
| 3- and 4-way solves | Mean best-response gain of the players, % of the pot (`advisor.py:5423`) | There is no Nash guarantee with 3+ players. A small number means no single player gains much by deviating alone, not that the strategy is "the" equilibrium (`multiway_solver.py:1-10`) [V] |
| Preflop game solve (Study) | mbb per hand per seat; stops near `TARGET_MBB = 1.5` (`pf_study.py:68`), in the solver's own count, which is under a per-dealt-hand figure (section 49) | Measured in an abstract preflop game (one size per raise, 169 classes, postflop valued by a realization model) [V] |
| Preflop charts | Percentage points of fold/call/raise share against published spots | Not an equilibrium measure at all [V] |
| Legacy badge | Under 3% "converged", under 10% "fair", above that "rough" (`advisor.py:200`, `help.js:147`) | LIZARD shows the number itself, with its source |

---

## 3. Accuracy by answer source

The sources match LIZARD's `ResultSource` (`web/src/solver/types.ts:11-20`) and what `ProvenanceBadge` shows.

| Source (badge) | What produced it | Typical accuracy | Tier |
|---|---|---|---|
| `library`: Precomputed solution | Offline DCFR solve of a stored heads-up flop (20 spots: 18 at 6-max 100bb cash, no rake, and 2 heads-up 2-max spots still being built), or a 3-way flop's first decisions (4 spots) | Heads-up: ≤ 0.15% in its own game (sample mean 0.109%, 200-500 iterations) [V]; about 0.2-0.5% given up against the full game [M]. 3-way: 0.06-0.08% [M] | Near-exact in its game; a borrowed spot (another table size's entry read as this one, `precomputed.borrowed`) is approximate, with no exploitability shown |
| `live`: Live solve, Accurate | DCFR solve in the browser (60 s by the legacy budgets) or the local server (30 s) | Rivers about 0.013% [M]; single-raised turns 0.14% median (0.06-0.41) natively [M]; 3-bet-pot turns about 0.01% [M] | Near-exact in its game |
| `live`: Live solve, Fast | Same, 8 s in the browser or 2.5 s + 2.5 s natively; stops early once settled | Rivers about 0.014% [M]; single-raised turns 0.93% median (0.61-2.72) natively, about 0.07-0.8% in the browser with the compiled core [M]; flops in a bucketed game | Near-exact to approximate |
| `live`: Live solve, Quick | 1.5 s (river 0.8 s), smaller game | Rivers about 0.04%; turns about 6.4-6.9% in the browser [M] | Approximate |
| `charts`: Preflop charts | Hand-written ranges (`gto/preflop.py`), plus rule-based adjustments for other formats, rake and ICM | About 0.96 points mean error over 26 published spots [M]; test bar is a mean under 2 points [V] | Heuristic, not a solve |
| `limped-solve`: Multiway solve | Monte Carlo solves, preflop to river, of 3- to 10-handed pots with limpers, or a raise and its callers, straddled or not (`engine/pf_limped.py`, `engine/mw_limped.py`, sections 52 and 53); the limpers, the raiser and the callers hold assumed ranges | Before the flop two runs differ by 0.5-1.1 points of range and a losing move's loss by 0.6-1.3% of the pot; after it, five or more in, 3.0% of the pot given up in its own world against the betting rules' 4.0% [M] | Approximate |
| `preflop-solve`: Preflop solve | This solver's own equilibrium of an abstract preflop game (`pf_game.py`, `pf_study.py`) | Converges to about 1.5 mbb/hand in its own game [V]; 2.4-3.0 points from the published spots [M] | Solved in a simplified model |
| `rules`: Heuristic rules | Monte Carlo betting rules for pots no solver takes (5+ players on the flop or turn), or a fallback | No equilibrium measure. Each answer reports its trial count and a ± between the top actions [V] | Heuristic, not a solve |
| `equity`: Equity estimate | Hero's equity against random hands, priced against the pot (`advisor.py:3836-3838`) | A rough last resort [V] | Heuristic, not a solve |
| `library-turn`: Stored turn from the flop library | A library flop's stored turn strategy, read at once (Study's answer at once, its runouts) | 0.50-0.81% of the pot (table below); no exploitability shown, since the response's numbers are the flop entry's | Approximate |
| `instant`: Answer at once | A read of another solution while the real solve runs: nearest stored flops, an earlier street's solve (heads-up or 3-way), this street's 3-way solve from an earlier decision, an unraked entry, an off-menu size. The badge shows the Advisor's own label | See the reads below; no exploitability shown | Approximate |
| `node-lock`: Node-locked equilibrium of the restricted game | A re-solve with a mix held at one node (`engine/nodelock.py`, section 16). Not reachable from Study yet | Rivers 0.019% and flops 0.11% at Fast in one run on a loaded machine, by its own measure, which lets each player keep their own locks [M]. It's an equilibrium of the restricted game, not of the unlocked game. Class and combo locks on a turn are marked approximate | Solved, restricted game |

Approximate reads also exist. They show at once while a real solve runs, or when nothing better is available.
Each is flagged `approximate` in the response:

| Read | Typical cost | Source |
|---|---|---|
| A library flop's stored turn strategy | 0.50-0.67% of the pot on the played card, 0.63-0.81% on other cards of its class (one flop) | `flop_library.py:903-905` [M] |
| Library entry read at a raked table (the entries are unraked) | 0.15-0.18% mean, 0.58% worst; stored EVs 5.7-11.4% of the pot too high, so EVs are hidden | `flop_library.py:972-975` [M] |
| Nearest stored flops, borrowed spots, off-menu sizes, an earlier street's solve | Lower confidence. In a 1,000-hand session, nearest flops and earlier-street reads matched the Fast answer's grade 62% of the time | `advisor.py:3110-3125` [M] |

---

## 4. Live solves in detail

### 4.1 Budgets and stopping rules

| Mode | Browser (legacy page) | Local server | Stops early? |
|---|---|---|---|
| Quick | flop/turn 1.5 s, river 0.8 s, plus 0.3 s per earlier street (`index.html:978`) | same | No settling check; never flagged approximate (`advisor.py:3011`) |
| Fast | 8 s + 3 s per earlier street (`index.html:974`) | 2.5 s + 2.5 s (`native.py:85-89`) | Browser: at the first check from iteration 300 where exploitability ≤ 0.2% (threaded) or 0.3% (one thread; turns from iteration 200) (`worker.js:260-261`). Server: runs its full budget |
| Accurate | 60 s + 12 s | 30 s + 12 s (`native.py:90-92`) | Runs its budget or 1,000 iterations |

- Checks happen at iterations 50, 100, 150, 200, 300, 400, 600 and 800 (`advisor.py:112`). The minimum is 10
  iterations and the maximum 1,000 (`solver.py:2083`).
- The budgets are **wall-clock seconds, not iteration counts**. A slower or busier device runs fewer iterations
  and gets a rougher answer.
- In the browser, a heads-up post-flop *advice* answer more than 10× its mode's target is flagged
  `solver.approximate` with `target_pct` (`advisor.py:102, 3003-3018`; targets at `worker.js:265`). That means
  above 2-3% at Fast and above 1% at Accurate. The native server sets no target (`advisor.py:2885`), so it never
  sets this flag. **Study answers never carry it.** `advise()` returns `self.study(state)` for a Study request
  (`advisor.py:2982-2983`), and `_flag_short` runs only on the advice path (`advisor.py:3000`). So Lizard's Study
  badge shows a short solve's exploitability, for example "3.00% pot from equilibrium in the solved game", with no "approximate".
  Quality bands are planned (ROADMAP Phase 0).

> **LIZARD gap, fixed 2026-11-03 [V].** `applyMode` first sent only `quick` and `speed`. The worker builds its
> Advisors without budgets (`worker.js:240-245`), so every browser mode ran at the Advisor's default 4 s + 2 s
> (`advisor.py:2860`), and browser Accurate was not the measured 60-second mode.
>
> `applyMode` (`web/src/solver/client.ts`, `MODE_BUDGETS`) now sends the legacy page's budgets
> (`index.html:974-978`) for each mode and backend, as `budget` + `prior_budget`:
>
> | Mode | Browser | Local server |
> |---|---|---|
> | Fast | 8 s + 3 s | 2.5 s + 2.5 s (the server's own default) |
> | Accurate | 60 s + 12 s | 30 s + 12 s |
> | Quick, postflop (with `quick`) | 1.5 s + 0.3 s (river 0.8 s) | same |
>
> `client.test.ts` checks the mapping. The ModePicker hints now give these budgets, and say that a street can run
> longer: an unsettled street gets a second budget, a 3-way flop at least 15 s, and at Fast a heads-up street also
> gets the unspent `prior_budget` of each earlier street that cost nothing (a stored flop, or this hand's flop
> advice), on either backend (`Advisor.spare_prior`: `worker.js:252`, `native.py:132`; `advisor.py:4873, 5006`).
> Only the browser's Fast stops a heads-up street once settled (`hu_settled`, `worker.js:260`); the local server
> runs its whole budget.
>
> Study never sends `quick`, as classic Study offers only Fast and Accurate. Quick runs a Study request at Fast; a
> quick Study 4-way flop errors in the browser.

### 4.2 Measured accuracy by street

"Own game" is exploitability inside the solved abstraction. "Vs reference" is EV given up, or per-combo EV error,
against a richer reference.

| Street, mode, host | Iterations, time | Own game (% pot) | Vs reference (% pot) | Source |
|---|---|---|---|---|
| River, Fast, native | 1,000, 0.17 s | 0.014 | 0.008 / 0.009 given up (OOP / IP) | `README.md:1756` [M] |
| River, Accurate, native | 1,000, 0.21 s | 0.013 | 0.006 / 0.010 | `README.md:1757` [M] |
| River, Quick, browser | (0.8 s) | about 0.04 | n/a | `help.js:101` [M] |
| River root menu (33/75/125/250%) | n/a | n/a | 0.1-0.6 per combo vs a six-size menu | `native.py:60-61` [M] |
| Turn single-raised, Fast, native | 81 (54-105), 4.8 s | 0.93 (0.61-2.72) | 0.19 / 0.25 given up (max 0.50); root mix 9.6 points off | `README.md:1758` [M] |
| Turn single-raised, Accurate, native | 334 (205-435), 29.8 s | 0.14 (0.06-0.41) | 0.010 / 0.010 (max 0.076) | `README.md:1759` [M] |
| Turn 3-bet pot, Fast / Accurate, native | 863 / 1,000 | 0.007 / 0.008 | under 0.005 | `README.md:1760-1761` [M] |
| Turn after a library flop, Fast, browser + core | 282, 11.2 s | 0.07 | n/a | `README.md:1829` [M] |
| Turn after a library flop, Accurate, browser + core | 486, 60.5 s | 0.07 | n/a | `README.md:1830` [M] |
| Turn, Fast, browser, loaded machine, one thread | about 105 | 0.3-0.8 | 0.34-0.55 per-combo EV vs rich reference | `worker.js:211-213` [M] |
| Turn, Accurate, browser + core | about 450-490 | n/a | 0.08-0.33 | `worker.js:216-217` [M] |
| Turn, Quick, browser | (1.5 s) | 6.4-6.9 | n/a | `help.js:101` [M] |
| Flop K72r (not stored), Fast / Accurate, browser + core | 646 / 1,000 | 0.03 / 0.01 | c-bet 2.5 / 1.8 points off vs a solve over every turn (12 flops, 400 iterations) | `README.md:1835-1836`, `worker.js:225-226` [M] |

The tight flop numbers are in a heavily bucketed game (section 7). The full-game comparison in the last column is
the honest one for flops.

### 4.3 Threads: single-threaded vs cross-origin isolated

- **Isolated with 4+ threads [V].** When the page is cross-origin isolated (COOP/COEP) the worker loads
  `core-mt.wasm` with `min(7, cores - 1)` helpers (`worker.js:107,143`). With at least 4 threads, Fast plays
  Accurate's richer turn tree (river 33/75/125%) and settles at 0.2% (`worker.js:235-265`). Threads give 2.5-3×
  the iterations [M]. On five single-raised turns, threaded Fast is about 0.12% per-combo EV off at 300 iterations
  [M] (`worker.js:232-234`).
- **Not isolated, or fewer than 4 cores [V].** Fast keeps its own smaller tree (river 33/125%, a 33/75% menu on
  shallow turns) and settles at 0.3%. That tree stays about 0.34% per-combo EV off however long it runs [M]
  (`worker.js:257`).
- **Measured side by side [M]** (`README.md:1846-1849`): an Accurate turn with a 15 s budget, beside a running
  library build, reached 191 iterations and 0.32% on 8 threads. Without isolation (1 thread) it reached 80
  iterations and 1.2%.
- **Fallbacks [V].** If the threaded module traps, the worker restarts single-threaded. If no core loads, it falls
  back to NumPy (`worker.js:98-152`). A Fast turn in NumPy is about 5-7% of the pot from equilibrium [M]
  (`worker.js:264`). LIZARD should show the thread count and core state next to the answer.

---

## 5. Precomputed library in detail

- **What is stored [V].** 18 heads-up spots, all 6-max, 100bb, unraked, at the charts' opening sizes. Thirteen
  spots hold all 1,755 canonical flops; five flatted-open spots hold 552 each. Each entry stores the flop
  strategies at nodes the opponent reaches with at least 5% of their range (`flop_library.py:42`), in 1% steps.
  Nine spots also store turn files: the first turn decision and in-position-after-check, in 5% steps.
- **Build target [V].** 200-1,000 iterations, stopping under 0.15% of the pot (`scripts/build_flop_library.py:296-299`).
  Sampled headers (25 per spot, 450 in all) showed 0.058-0.150%, mean 0.109%, at 200-500 iterations.
- **Two tree models [V].** Nine spots (`srp_btn_bb` and the eight 3-bet pots) deal the river with 64 strength
  buckets per card. The other nine single-raised spots are on the older "blind river" tree, where the river is
  played on the turn's boards. Upstream measured the blind river costing 0.29-0.54% of the pot against the full
  game, against 0.04-0.27% dealt (`flop_library.py:53-60`) [M]. The answer reports `same_tree` but not which model.
  [I] LIZARD should show it as a caveat.
- **Lookups miss** on custom ranges, other stacks or formats, rake (unless read as an approximation), a hero hand
  off the spot's range, a non-library bet menu, node locks, pool mode, all-in-everywhere mode, and any tournament
  (`advisor.py:4826-4827`) [V]. A miss falls back to a live solve, or first to an approximate read.
- **Fragile fingerprints [V].** Entries are keyed by a hash of the chart ranges. Any chart change invalidates the
  spot's entries silently, so answers become slower live solves without an error.

---

## 6. Preflop

| Component | What it is | Accuracy |
|---|---|---|
| 6-max 100bb charts (`gto/preflop.py`) | Hand-written ranges "approximations of solver outputs" (`preflop.py:3`), tuned to published aggregate frequencies (gtopreflop.com, the GTO Wizard blog, Poker Academy and others; `tests/preflop_refs.py:1-20`) [V] | 0.96 points mean over 26 spots (`README.md:4547-4551`) [M]. Squeezes, 4-bet responses and cold calls vs 3-bets have one published figure each; 5-bets and limped pots have none and are judgement [M] |
| Other formats (`pf_formats.py`) | The 100bb charts shifted by deltas from solves of the abstract preflop game | Approximate. About a point of noise per decision; antes solved only at 20/40/100bb; straddle 6-handed only (`README.md:4566-4577`) [M] |
| Push/fold (≤ 12 bb raising first in; under 20 bb generally) | Fictitious play over 169 classes (`pf_classes.py:65`) [V] | An equilibrium of a jam-or-fold model; callers treated alike and independently [V] |
| Preflop solve (Study, and Practice's and Analyze's preflop by choice, sections 18-18.4; stored for 110 games) | Lizard's preflop solver since 2026-11-11 (`engine/pf_solve.py`): DCFR over the abstract preflop game, upstream's class-level model with flop values calibrated to published solves, each seat's own stack, 2 to 9 players (section 18.4) | About 1.5 mbb/hand in its own game [V]; 2.37 points from the published 6-max 100bb spots, 2.51 held out (upstream's model: 2.85 at the same rake, its shipped file 2.99); opens still tight (UTG 15.8% vs published 18.3%) [M] |
| Tournament preflop solve (Study; Practice for six stored presets, section 20) | DCFR over the same class-level game with each seat's own stack and ante, every outcome paid in prize equity (`engine/pf_icm.py`) | Matches push/fold where the models agree (within 0.1-0.5 points of jam share); levels off at 0.06-1.5 mbb/hand a seat in prize equity (3-handed to 6-max, 600-2,000 iterations), and 0.6-4.7 mbb for the same games in chips, from its 3-way valuation; the six stored presets are 0.015-1.28 mbb, section 20 [M] |
| Rake, pool (exploit) adjustments | Rules on top of the charts | Fitted to one published raked solve, or to public population data plus judgement (`README.md:4578-4579; pool: `README.md:1529``) [M] |

Five `@expectedFailure` tests (`tests/test_gto.py:2797-2932`) document that the equity-realization models disagree
with the charts. For example, out-of-position openers call 2-2.5× the charts' frequency. So model-based preflop
output is not consistent with the charts [V]. Live preflop all-in equity samples 400 boards (`advisor.py:217`).
[I] That is roughly ±2.5% standard error per combo.

---

## 7. Abstraction limits

### 7.1 Bet-size menus

| Tree | Flop | Turn | River | Raises | Source |
|---|---|---|---|---|---|
| Library | 33 / 75% | 75% | 75% | flop 50%, later 75% | `flop_library.py:48-49` [V] |
| Browser Fast, one thread | 33 / 75% | 33 / 75 / 125% (shallow: 33 / 75%) | 33 / 125% | flop 50%, later 75% | `worker.js:237-242` [V] |
| Browser Fast, 4+ threads; Accurate | 33 / 75% | 33 / 75 / 125% | 33 / 75 / 125% | same | `worker.js:236-245` [V] |
| River root (both speeds) | | | 33 / 75 / 125 / 250% | | `worker.js:237` [V] |
| 3-way flop solve | 33 / 75% | 50% | 50% | a bet and one raise, raise 75% | `advisor.py:61`, `multiway_solver.py:71-72` [V] |
| 3-way turn solve | | 33 / 75 / 125% | 50% | same | `advisor.py:67` [V] |
| 4-way | 33% | 50% | 50% | no raise but hero's | `advisor.py:96` [V] |

- Inside a flop solve, the turn and river use a single size (`later_sizes`, 75%). An all-in is offered when the
  stack behind is at most 2.5× the pot. At most 2 raises are allowed per street (`solver.py:77-140`) [V].
- Custom menus are capped at 3 sizes per street (5 in Study) (`advisor.py:250-251`). Too large a tree is trimmed
  (`TRIMS`) [V].
- A size the menu lacks is read from the nearest stored sizes, adjusted for price (`off_tree.py`). That read is
  approximate [V].
- **Labels can misstate small-pot sizes [V].** Bets are rounded to half a big blind with a 1 bb minimum, but
  labelled with the nominal fraction (`solver.py:1244, 1278`). In a 2 bb limped pot, "bet 33%" is 1 bb, which is
  50%. LIZARD shows chip amounts, or percentages computed from them.

### 7.2 Turn and river treatment

| Root street | How later streets are played | Source |
|---|---|---|
| River | Every combo on the actual board; exact within the menu | 03 §2.5 [V] |
| Turn | River cards grouped into suit-swap classes (13 on a rainbow turn, 22-24 with a flush suit). Above SPR 8, river hands grouped into 32 strength buckets | `worker.js:206-210`, `solver.py:129, 1062` [V] |
| Flop (live) | One turn card per rank class (13 rainbow, 26 two-tone). Turn and river played by hand buckets: Fast 32 buckets over every third river, Accurate 64 over every river. Flop all-ins valued as equity leaves over at least 4 rivers per turn | `worker.js:220-224`, `solver.py:56` [V] |
| Flop (library) | Turn by rank class; river dealt with 64 strength buckets per card (9 spots) or played blind on the turn's boards (9 spots) | section 5 [V] |
| 3-way flop/turn | Later streets by 16 hand buckets (Fast flop: 12 buckets, every third river) | `advisor.py:59, 91` [V] |

There is no random sampling in the default trees. `n_turns` sampling exists only as a non-default option
(`solver.py:85`) [V].

### 7.3 Rake

Live solves pay rake on the matched pot (`solver.py:1092`). The library is unraked, and a raked read of it is
approximate (section 3). Preflop rake is one re-pricing rule fitted to one published raked solve [M].

---

## 8. Multiway

- **3-way [V].** The 3-player CFR solver uses exact card removal across three ranges (`multiway_solver.py:1-35`). It
  runs on every street in the multiway C core. Browser measurements [M] (`worker.js:286-296`):

  | Spot | Iterations | Mean best-response gain |
  |---|---:|---:|
  | Accurate flop, first to act | 400 (13 s) | 0.05% |
  | Fast flop | 203 | 0.25% |
  | Quick flop | 114 | 0.43% |
  | Quick turn | 87 | 0.58% |

  Native Fast reaches 0.7-1.05% on a flop in 5 s (`native.py:107-112`) [M].
- **4-way [V].** A smaller game: one bet per street, pairwise card removal, everyone at the shortest stack behind.
  Fast flop: 200 iterations, 0.03% [M]. In the browser a Quick 4-way flop goes to the rules.
- **5+ players [V].** Flops and turns use the heuristic betting rules ("not a solve here", `advisor.py:6446`), except where somebody limped, or called a raise from outside the blinds, which the multiway solve answers (sections 52.4 and 53.4).
  Rivers are solved up to 5 players at Fast and 6 at Accurate (`worker.js:312`).
- **Earlier 3-way streets [M]** are narrowed by the solve your advice there came from. Without one they are narrowed
  by the rules, which are about 0.44 (total variation) off a solve's ranges (`README.md:4613-4625`).
- **Without the multiway core [V]**, the browser plays smaller games and leaves 4-way flops and turns to the rules
  (`worker.js:300-306`).

---

## 9. Tournament math

| Piece | Status | Limits |
|---|---|---|
| ICM equity (`icm.py`) | Malmuth-Harville, exact by dynamic programming, O(2^n·n) [V] | Up to 12 players modelled (`icm.py:25`). Bigger fields become average-stack stand-ins with compressed payouts (`icm.py:166-195`). No future-game model (`README.md:4597`) [M] |
| Heads-up postflop | Solved in prize equity (`HUPayoffs`, `advisor.py:8136-8150`) [V] | Every tournament flop is a live solve: the libraries are skipped under ICM (`advisor.py:4742, 4826-4827`) [V]. A split pays the mean of a win and a loss: 0.25% of the pot given up on a river built to chop (section 14.6) |
| 3- and 4-way postflop | Solved with `MWPayoffs` [V] | Who wins when a player busts is averaged: 0.002-0.33% of the pot given up against the exact prize game on a 3-way river (`scripts/bench_mw_icm.py`) [M]. A chip-EV solve on a bubble gives up 3.3-5.5% [M] |
| 5+ way pots | Flops and turns: betting rules, in chips [M] (the multiway solve of sections 52 and 53 isn't used with prizes). Rivers: the N-player solve in prize equity, up to 5-way at Fast and 6-way at Accurate in the browser (section 44.4) [V] | The rules aren't ICM-aware, and say so. A session on a preflop solve's tree never reaches a 4+ way flop (section 44.4) |
| Preflop | Push/fold solved in prize equity. Other spots: chip charts re-priced by a risk premium with `ICM_COMMIT = 1.0` (`advisor.py:226`), "judgment fit to the published shape" (`README.md:4599`) [V/M]. Lizard's Study (2026-11-11): a class-level preflop solve in prize equity on request, and six stored presets that Practice grades by, section 20 [M]. Since 2026-12-14, 3,595 stored spots (section 44.2) | The charts' risk premium is heuristic. Upstream's preflop solver refuses tournaments (`pf_study.py:187-188`); Lizard's `engine/pf_icm_study.py` takes them in Study, and in Practice and Analyze for the stored spots (section 20.5); since 2026-12-14 also for any other spot of 2 to 9 players restarting from its stacks, solved on demand in the browser where its box is ticked (section 44.5) [V]. A tournament played out, or a session with the box unticked, still plays the charts' risk premium away from the stored spots |
| Bounties (KO, PKO, mystery) | Proportional model (`icm.py:13-17, 201`) [V] | A convention, not a derivation: exact if whoever busts a player is drawn in proportion to chips. Against random-pair dynamics (section 44.3) its strategies give up 0.1-6.8 mbb/hand a seat in KO and PKO, and 17-55 mbb/hand in mystery at 6 left [M]. Mystery bounties use the average envelope, with no variance [V] |

---

## 10. Known failure modes

1. **A short budget gives a rough answer.** A busy or slow device runs fewer iterations; 19 iterations on a limped
   turn were 38% of the pot from equilibrium (`advisor.py:135`) [M]. `CAP_ITERS = 30` is a floor for trimmed trees
   [V]. The browser flags the worst advice cases as approximate (section 4.1); Study answers and the native server
   do not. Lizard's Study badge shows the exploitability itself.
2. **Rarely taken lines are barely trained.** When the solve takes the villain's line less than 10% of the time,
   the Advisor widens the villain's range (`RARE_LINE`, `advisor.py:190`) [V]. EVs of actions hero's range takes
   under 1% of the time (`RARE_BRANCH`, `advisor.py:244`) are marked `rough_ev` and shown with "≈". Such EVs were
   6.0% of the pot off on average at 100 iterations and 1.6% at 400 (`advisor.py:236-243`) [M].
3. **The two beta-0 swings.** Before the beta schedule switched to 0.5 at iteration 100, 2 of 15 Accurate turns
   jumped from about 0.2% to 2-2.8% at about 180 iterations. The current default fixes this
   (`solver.py:1384-1395`) [M].
4. **Silent library misses** after any chart or tree change (section 5) [V].
5. **Blind-river library entries** are measurably worse than dealt-river ones, and the answer does not say which
   model it used [V].
6. **The legacy catch-all.** Any exception produces a rules, chart or equity answer marked `fallback`, with
   `fallback_reason` (`advisor.py:3020-3040`) [V]. A LIZARD view that ignores `fallback` would present a heuristic as
   a solve.
7. **Evaluator test coverage** is smaller than the README's "18,000 random hands" (`README.md:1538`): the treys
   comparison checks 38 boards × 200 combos, about 7,600 pairs (`tests/test_gto.py:53-64`) [V].
8. **NumPy fallback.** If the wasm core fails, a Fast turn after a library flop ran 42 iterations and reached
   2.19% of the pot, against 282 and 0.07% with the core (`README.md:1829`) [M].
9. **A trend across sessions compares grades, not play alone.** Analyze's "Your sessions" keeps one basis on a line,
   so charts and solves never share one, and a read later checked at Fast still counts as the read it was. Three
   things can still move a number with no change in play: a chart or library change (a grade isn't tied to the version
   it was graded on), a real shift in the spots dealt (sessions aren't split by table size, so the answer in a row
   moves with them), and what you chose to grade. The rows test at 2.58 standard errors with no correction for how many
   there are: about 1 in 100 rows is called by chance at sides up to 600/300, 1.35% at 30/30, and up to 2.9% for a 1%
   or 99% action at sides 10 to 1 or worse, by exact binomials and seeded simulation through the real `shifts` [M]. A
   steady player whose frequency wobbles from night to night would be called more often, as the hands are then not
   independent: 2 to 4 in 100 in a big database, under an assumed wobble of 3 to 5 points, not measured from play.

---

## 11. The rule LIZARD follows, and how it is implemented today

**Rule.**
1. Every number on screen carries its provenance: the source, the exploitability in % of the pot (labelled "in the
   solved game", and for 3- and 4-way answers called the mean best-response gain) where one exists, the
   iterations, and whether it is partial or approximate.
2. Approximate answers are labelled.
3. Charts, rules and equity estimates are never called "solved" or "GTO". "Solved" is used only for library entries
   and live solves with a stated exploitability.

**Implementation.** `web/src/solver/provenance.ts` derives a `Provenance` record from each response.
`ProvenanceBadge.tsx` shows it, with "≈" when approximate. `sourceOf` (`provenance.ts:34-48`) checks these
conditions in order:

1. `fallback` maps to rules, charts or equity;
2. `precomputed` maps to library;
3. a stored turn (`isStoredTurn`, `provenance.ts:30-32`: `approximate.source` or a top-level `source` is "store")
   maps to library-turn. `solver.by` "the flop library" is not used, because `_study_near` sets it on a flop answer
   too;
4. `pf_solve` or `study: "pf_progress"` maps to preflop-solve;
5. preflop maps to charts;
6. a top-level `approximate` maps to live when its source is "solve" and the response has no `solver.by` (this
   street's own solve stopped at a look, or one cut to fit Quick). Otherwise it maps to instant: "solve" with
   `solver.by` is a read of an earlier decision's 3-way solve on this street (`_study_mw_prev`), and "near",
   "prev", "unraked" and "offtree" are reads of other solutions;
7. `multiway` with no `solved` and no `solver` (the 5+-way flop or turn heuristic) maps to rules;
8. `solver.iterations > 0` maps to live;
9. anything else is "unknown".

For library-turn, instant and a borrowed library spot (`precomputed.borrowed`: another table size's spot read as
this one) the response's `solver` numbers belong to another solve, so they are not shown. That solve is the flop
entry, the previous street's solve, or the other table's spot on its own ranges. The badge shows the Advisor's label
for what the answer was read from, or the borrowed spot's description, and marks it approximate. Preflop charts are
marked approximate too. Up to engine 9b907bd6 a pot of a heads-up spot's pot and stack (6 bb with 97 behind, 2 bb with 99
behind) could not be borrowed once such a spot was in the index: `near_exact` raised, the advisor treated that as no
library, and an 8- or 9-handed SB vs BB pot was solved live instead. Those answers were labelled as live solves, so
nothing shown was wrong; from 1a14605e they read the 6-max spot and say so.

`describe` writes the exploitability as "X% pot from equilibrium in the solved game", or "mean best-response gain"
for a 3- or 4-way answer.

**Gaps found against the Advisor's actual responses [V].** The first three rows and the last were fixed on
2026-11-03, with tests in `provenance.test.ts` and `client.test.ts`. An independent review the same day found two
further mislabels: a flop read off the nearest stored flops showed as a stored turn, and a turn read off the
flop's solve showed as a live solve with the flop's numbers. Both are fixed by the order above. A second review
found three more: a 3-way read of an earlier decision's solve showed as live; borrowed spots showed as an exact
library answer; and charts were not marked approximate. These are fixed as described above. The other rows are
open.

| Response | What the Advisor sends | What LIZARD showed | Fix |
|---|---|---|---|
| Stored-turn reads (Study, runouts) | `approximate: {source: "store"}` and `solver: {iterations, exploitability_pct, by: "the flop library"}` with no `precomputed` (`advisor.py:3673-3675, 7118-7120`) | "Live solve", with the *flop* entry's exploitability, which does not describe the turn strategy (0.5-0.8% off, section 3) | **Fixed:** source `library-turn`, "Stored turn from the flop library", approximate, with no exploitability shown |
| Instant (early) answers | Top-level `approximate: {source: store\|near\|prev\|solve\|unraked\|offtree, label}`, no `solver` (`advisor.py:7036-7041`) | "Unlabelled · in progress" | **Fixed:** source `instant`, "Answer at once", followed by the Advisor's label, approximate |
| 5+-way heuristic answers | `multiway: true`, no `solved`, no `solver`, no `fallback` (`advisor.py:6442-6447`) | "Unlabelled", not marked approximate | **Fixed:** `multiway` with no `solved` and no `solver` maps to rules ("Heuristic rules (not a solve)"), approximate |
| Triage answers | `triage: {source, confidence, label}` | Fixed (2026-11-03) | `provenanceOf` keeps the confidence (`describe` says it), a Quick solve reads "Live solve (Quick)", a read of the street's own solve reads "Answer at once" (`sourceOf`, mark "approx": a mix with no EVs, nothing solved for it), Analyze's report keeps each basis apart (`report.ts` `byBasis`), and measured times go under Quick, not the request's Fast (`client.ts`) |
| Push/fold, other formats, pool, ICM preflop | `street: "preflop"` | "Preflop charts" | Add a sub-label (push/fold equilibrium, format delta, pool, ICM-adjusted) |
| Library answers | `precomputed.same_tree` | Not shown | Caveat for blind-river entries |
| Any browser answer | Budgets not sent (section 4.1) | Mode label implies 8 s or 60 s | **Fixed:** budgets sent (section 4.1). The thread count is shown in the header pill and on the Engine page |

---

## 12. How to verify

These commands exist in the repository. Run them from `solver/` with the project venv
(`PYTHONPATH=. ../.venv/bin/python`, as in the root `package.json`). **Do not run them while library builds are
running**: the suites and benchmarks are CPU-heavy, and timing-based results change under load. Use
`nice -n 19` and one module at a time.

The numerical benchmark against an independent reference runs from the Lizard root, with its own venv: see section
14.2.

**Tests that pin accuracy**

```bash
PYTHONPATH=. ../.venv/bin/python -m unittest tests.test_cfr -v          # closed-form games: exact strategies, exact exploitability
PYTHONPATH=. ../.venv/bin/python -m unittest tests.test_turn_river -v   # river theory, river classes, turn/river reference solves
PYTHONPATH=. ../.venv/bin/python -m unittest tests.test_core -v         # C core vs NumPy, thread determinism (needs a C compiler)
PYTHONPATH=. ../.venv/bin/python -m unittest tests.test_flop_library -v # library format; shipped library matches charts and tree
PYTHONPATH=. ../.venv/bin/python -m unittest tests.test_gto.TestPublishedPreflopReferences tests.test_gto.TestPublishedBlindFrequencies -v
npm run test:solver        # (from the Lizard root) the whole Python suite, about 12 minutes
npm run test:solver-js     # (from the Lizard root) the Node suite
```

**Benchmarks and measurements** (usage taken from each script's docstring)

```bash
python scripts/bench_solver.py                              # fixed 150 iterations, 3 flops: it/s and exploitability reached
python scripts/bench_solver.py --curve --configs fast       # exploitability against solving time
python scripts/bench_solver.py --algos dcfr,pcfr+,pdcfr+    # regret minimizers at fixed iteration counts
python scripts/turn_river_reference.py --measure --configs browser-fast,native-fast   # vs stored rich references
python scripts/preflop_reference.py -v                      # charts vs the 26 published spots, mean error
python scripts/bench_multiway.py --board Kh7d2c9s4h --iters 10,30,100   # 3-way best-response gains by iteration
PYTHONPATH=. python scripts/bench_mw_icm.py                 # 3-way prize payoffs vs exact ICM on a river
python scripts/flop_library_coverage.py                     # share of heads-up flop decisions the library answers
python scripts/instant_coverage.py                          # share of a session answered from precomputed data
python scripts/sanity_sweep.py --quick                      # pre-deploy bug-signature sweep (about 3 min)
```

**Single answers**, with the exploitability in `solver.exploitability_pct`:

```bash
python -m gto.cli --hero BTN --hole AhKd --board Ks7d2c --preflop "UTG:f,HJ:f,CO:r2.5,BTN:c,SB:f,BB:f" --flop "CO:b2" --json
python -m gto.server --port 8765     # then: curl -X POST localhost:8765/advise -d @examples/flop.json
```

**Caveats**
- `scripts/bench_browser.mjs` measures the real worker under Pyodide in Node. It needs Pyodide 0.26.4 installed in
  a separate directory (see its header).
- `scripts/bench_postflop_solver.py` cannot run from this snapshot: its AGPL harness `scripts/pfbench` is excluded
  (`bench_postflop_solver.py:48`, exits at `:437`). The postflop-solver figures above can only be re-measured with
  that harness restored outside the shipped tree.
- No script in the repo prints the stored exploitability of library entries. The field is `expl` in each entry's
  JSON header (`flop_library.py:1003`). This document's 450-entry sample used a throwaway reader, not a repo
  command.

---

## 13. Open questions

- None of the [M] numbers were reproduced for this document. Several were taken on a busy machine, and README
  sections are not all current. Re-measure on a quiet machine, record the baseline under `docs/research/baselines/`,
  and update this document.
- Only 450 of the 25,575 library entries were sampled for stored exploitability.
- How much the abstraction understates full-game error is measured on a handful of spots only (tens of flops and
  turns). Treat the "vs reference" figures as indicative.
- Mobile devices were not measured. Expect fewer iterations per second than the desktop figures, and therefore
  rougher answers at the same budget [I].

---

## 14. Numerical benchmark against an independent reference

This section is the exception to the note at the top: everything in it was measured for this document, on the date
and machine below, by the commands below. Raw numbers are in `scripts/benchmarks/results/`. It answers one question:
**on small spots, on the same tree and ranges, does the engine reach the same answer as a solver written separately
from the game's rules?** It says nothing directly about the answers the app gives on real spots (see 14.6).

### 14.1 The reference, and how independent it is

`scripts/benchmarks/refsolver/` imports no engine code, and that is checked: `ref_worker.py` refuses to write its
result if any `gto` module was loaded, and `test_reference.py` greps the package. It has its own hand evaluator, tree
walker, card-removal arithmetic, best response, prize model and rake arithmetic.

| Part | What it is |
|---|---|
| Exact method | A sequence-form LP (von Stengel; Koller, Megiddo, von Stengel) solved twice, once from each side, by HiGHS through scipy. Zero-sum heads-up only: `highs-ds` on rivers, `highs-ipm` on turns and the wide river. |
| Iterative method | Its own DCFR in float64, for what the LP can't do: raked games, which aren't zero-sum, the flop, whose LP was not attempted, and three-way pots, where no LP gives an equilibrium. |
| Best response | Exact, in float64, walking the tree it built itself. Every "by the reference" number below comes from this, applied to the engine's exported strategies. |
| Evaluator | Checked on every 5-card and 7-card hand against the published counts (14.3). |

What is **not** independent, so a shared mistake here would not show:

- **The tree's rules are restated, not rediscovered.** The size rounding, the all-in rule, the raise cap and the rake
  base are the engine's own rules, read from `solver/gto/solver.py` and written again in `refsolver/rules.py`, because
  the point is to solve the same game. Comparing trees node by node proves the two agree, not that the rule is what a
  poker room does.
- **Same author, same idea of the layout.** The reference was written by the same agent that read the engine for its
  menu, not by a separate team. Its DCFR is the same family of method as the engine's, in the same per-board, per-hand
  array layout. The LP shares neither, so it is the independent check on method, and the DCFR is checked against it.
- **The spots are read by a helper.** `engine_worker.py` is the only benchmark file that imports `gto`. It uses
  `refsolver.cards` to turn a spot's text into combos, so both sides get the same range by construction: a range-parsing
  mistake would be shared. Comparing the engine's own range parser is outside this benchmark.
- **HiGHS and scipy** are outside dependencies, trusted as such. They are dev-only: `scripts/benchmarks/.venv`, never
  shipped.

### 14.2 How to run it

The machine for every number below: Apple M4 (10 cores), 16 GB, macOS 26.5.2 arm64, Python 3.9.6, numpy 2.0.2, scipy
1.13.1, Lizard at commit `8d902b6` with uncommitted edits outside `solver/`, engine at upstream `1a14605`, compiled core,
one thread, `nice -n 10`, run through `slot.sh` beside other builds. **Times are a loaded machine's**: read them as
sizes, not speeds. Measured 2026-11-05.

```bash
python3 -m venv scripts/benchmarks/.venv                    # dev only: nothing in the app depends on it
scripts/benchmarks/.venv/bin/pip install numpy==2.0.2 treys==0.1.8 scipy==1.13.1
SLOT=/Users/mhan/projects/poker/gtosolver/.work/bin/slot.sh   # while the precomputation builds run
PY=scripts/benchmarks/.venv/bin/python
$SLOT nice -n 10 $PY scripts/benchmarks/run_benchmark.py        # every spot: 6 minutes; --spots a,b for some
$SLOT nice -n 10 $PY scripts/benchmarks/invariants.py           # the checks in 14.5: 20 seconds
$SLOT nice -n 10 $PY scripts/benchmarks/check_evaluator.py      # every 5- and 7-card hand: 90 seconds
$PY scripts/benchmarks/run_benchmark.py --table                 # the tables below, from the results
python -m unittest discover -s scripts/benchmarks               # the reference on known games: 12 s, numpy only
```

Each spot runs the reference and the engine in separate processes (`ref_worker.py`, `engine_worker.py`), so the
engine's strategies reach the reference only as exported numbers. The engine's `Config` deals every turn and river,
with no buckets, card classes or sampling. Each iteration count is a fresh solve, because the engine's schedule depends
on its horizon. Raw results: `scripts/benchmarks/results/benchmark.json`, `invariants.json`, `evaluator_counts.json`.

The tolerances are fixed in `compare.py`: game value within **0.05% of the pot** and the
engine's exploitability, by the reference's best response, under **0.05% of the pot** (three-way: the sum of all three
gains under 0.10%, and the engine's own walk within 0.05%). Exploitability is half the sum of the two players' gains
(`br - value`), the same quantity as section 2.1. That is well defined in raked and three-way games too. There the two
gains are each a player's distance from a best response, and no longer bracket a single game value.

### 14.3 Hand evaluator

Against the standard counts of hold'em hand ranks, by enumerating every hand (`check_evaluator.py`), all match:
2,598,960 five-card hands in 7,462 distinct values, and 133,784,560 seven-card hands in 4,824 distinct values, each
category exact. Against the engine's evaluator: every hand on each of 3,000 random boards, 1,081 hands each, 0 boards
with any difference in order.

### 14.4 Results

Hands are OOP x IP combos. `Value diff` is the largest difference in either player's value between the engine's
strategies, walked by the reference, and the reference's solution. `Expl` is by the reference's best response.
`Largest TV` and `Mean TV` are total variation between the two strategies, on infosets reached at least once per
thousand deals, and reach-weighted over all. `Differ / within indiff.`: infosets past 0.05 TV and that reach floor,
and how many of those are explained by an indifference (every action the engine plays more than the reference earns
within 0.10% of the pot of the best one, against the reference's opponent). `Ref s` is the whole reference process,
including the bounds and the DCFR check. `lp` means exact; `cfr` means the reference's DCFR, so on those rows both
sides are iterative and each is measured by the reference's exact best response.

| Spot | Reference | Hands | Iter | Value OOP ref (bb) | Value diff (bb) | Value diff (% pot) | Expl engine (% pot) | Expl ref (% pot) | Largest TV | Mean TV | Differ / within indiff. | Engine s | Engine MB | Ref s | Ref MB | Pass |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| river-one-size | lp | 40x55 | 300 | 2.6557 | 1.27e-07 | 0.00000 | 0.00046 | 1.1e-15 | 1.000 | 0.0521 | 28 / 28 | 0.003 | 39 | 4.6 | 70 | yes |
| river-one-size | lp | 40x55 | 3000 | 2.6557 | 3.31e-09 | 0.00000 | 0.00014 | 1.1e-15 | 1.000 | 0.0496 | 28 / 28 | 0.014 | 39 | 4.6 | 70 | yes |
| river-one-size | lp | 40x55 | 30000 | 2.6557 | 2.79e-11 | 0.00000 | 0.00001 | 1.1e-15 | 1.000 | 0.0480 | 28 / 28 | 0.118 | 39 | 4.6 | 70 | yes |
| river-two-sizes | lp | 40x55 | 300 | 3.1278 | 2.17e-04 | 0.00108 | 0.00603 | 8.9e-15 | 0.982 | 0.0657 | 53 / 51 | 0.006 | 39 | 13.5 | 103 | yes |
| river-two-sizes | lp | 40x55 | 3000 | 3.1278 | 6.32e-09 | 0.00000 | 0.00040 | 8.9e-15 | 0.972 | 0.0635 | 51 / 51 | 0.033 | 39 | 13.5 | 103 | yes |
| river-two-sizes | lp | 40x55 | 30000 | 3.1278 | 9.41e-11 | 0.00000 | 0.00019 | 8.9e-15 | 0.905 | 0.0623 | 49 / 49 | 0.307 | 39 | 13.5 | 103 | yes |
| river-low-spr | lp | 40x55 | 300 | 3.2870 | 1.60e-05 | 0.00004 | 0.00208 | 4.4e-15 | 1.000 | 0.1357 | 48 / 48 | 0.003 | 39 | 2.2 | 61 | yes |
| river-low-spr | lp | 40x55 | 3000 | 3.2870 | 1.07e-07 | 0.00000 | 0.00027 | 4.4e-15 | 1.000 | 0.1352 | 52 / 52 | 0.009 | 39 | 2.2 | 61 | yes |
| river-low-spr | lp | 40x55 | 30000 | 3.2870 | 1.86e-09 | 0.00000 | 0.00003 | 4.4e-15 | 1.000 | 0.1413 | 52 / 52 | 0.071 | 39 | 2.2 | 61 | yes |
| river-flush | lp | 18x10 | 300 | -0.7317 | 1.63e-04 | 0.00082 | 0.14511 | 1.0e-14 | 0.900 | 0.0588 | 26 / 17 | 0.004 | 39 | 7.0 | 60 | NO |
| river-flush | lp | 18x10 | 3000 | -0.7317 | 2.82e-07 | 0.00000 | 0.00368 | 1.0e-14 | 0.749 | 0.0701 | 32 / 28 | 0.017 | 39 | 7.0 | 60 | yes |
| river-flush | lp | 18x10 | 30000 | -0.7317 | 1.35e-08 | 0.00000 | 0.00009 | 1.0e-14 | 0.721 | 0.0715 | 33 / 33 | 0.146 | 39 | 7.0 | 60 | yes |
| river-board-plays | lp | 43x19 | 300 | -1.1772 | 1.43e-06 | 0.00001 | 0.00620 | 1.1e-15 | 1.000 | 0.0676 | 20 / 20 | 0.003 | 39 | 2.7 | 60 | yes |
| river-board-plays | lp | 43x19 | 3000 | -1.1772 | 3.10e-08 | 0.00000 | 0.00048 | 1.1e-15 | 1.000 | 0.0679 | 20 / 20 | 0.011 | 39 | 2.7 | 60 | yes |
| river-board-plays | lp | 43x19 | 30000 | -1.1772 | 1.39e-09 | 0.00000 | 0.00005 | 1.1e-15 | 1.000 | 0.0698 | 20 / 20 | 0.093 | 39 | 2.7 | 60 | yes |
| river-weighted | lp | 36x44 | 300 | 5.7403 | 2.77e-04 | 0.00139 | 0.01834 | 4.4e-15 | 0.734 | 0.0930 | 54 / 54 | 0.003 | 39 | 4.5 | 66 | yes |
| river-weighted | lp | 36x44 | 3000 | 5.7403 | 2.66e-07 | 0.00000 | 0.00076 | 4.4e-15 | 0.764 | 0.0913 | 59 / 59 | 0.014 | 39 | 4.5 | 66 | yes |
| river-weighted | lp | 36x44 | 30000 | 5.7403 | 5.82e-09 | 0.00000 | 0.00012 | 4.4e-15 | 0.765 | 0.0920 | 61 / 61 | 0.122 | 39 | 4.5 | 66 | yes |
| river-app-menu | lp | 125x141 | 300 | -0.6848 | 6.66e-06 | 0.00003 | 0.08370 | 6.3e-14 | 0.806 | 0.1293 | 251 / 234 | 0.011 | 39 | 12.2 | 312 | NO |
| river-app-menu | lp | 125x141 | 3000 | -0.6848 | 8.62e-06 | 0.00004 | 0.00193 | 6.3e-14 | 0.885 | 0.0768 | 160 / 160 | 0.081 | 39 | 12.2 | 312 | yes |
| river-app-menu | lp | 125x141 | 10000 | -0.6848 | 5.22e-07 | 0.00000 | 0.00029 | 6.3e-14 | 0.884 | 0.0741 | 156 / 156 | 0.263 | 40 | 12.2 | 312 | yes |
| river-rake-5pct-cap2 | cfr | 40x55 | 300 | 1.8669 | 8.62e-05 | 0.00043 | 0.00246 | 1.0e-05 | 0.149 | 0.0056 | 9 / 9 | 0.004 | 39 | 4.2 | 25 | yes |
| river-rake-5pct-cap2 | cfr | 40x55 | 3000 | 1.8669 | 4.43e-06 | 0.00002 | 0.00010 | 1.0e-05 | 0.083 | 0.0031 | 3 / 3 | 0.018 | 39 | 4.2 | 25 | yes |
| river-rake-5pct-cap2 | cfr | 40x55 | 30000 | 1.8669 | 4.60e-07 | 0.00000 | 0.00001 | 1.0e-05 | 0.029 | 0.0011 | 0 / 0 | 0.163 | 39 | 4.2 | 25 | yes |
| river-rake-5pct-nocap | cfr | 40x55 | 300 | 1.7499 | 9.21e-05 | 0.00046 | 0.00171 | 7.3e-06 | 0.160 | 0.0060 | 9 / 9 | 0.003 | 39 | 4.3 | 25 | yes |
| river-rake-5pct-nocap | cfr | 40x55 | 3000 | 1.7499 | 2.82e-06 | 0.00001 | 0.00002 | 7.3e-06 | 0.077 | 0.0030 | 3 / 3 | 0.015 | 39 | 4.3 | 25 | yes |
| river-rake-5pct-nocap | cfr | 40x55 | 30000 | 1.7499 | 1.43e-06 | 0.00001 | 0.00000 | 7.3e-06 | 0.026 | 0.0010 | 0 / 0 | 0.134 | 39 | 4.3 | 25 | yes |
| turn-one-size | lp | 18x20 | 300 | 9.3607 | 5.21e-05 | 0.00026 | 0.02387 | 2.2e-14 | 0.143 | 0.0302 | 6 / 6 | 0.057 | 45 | 53.5 | 209 | yes |
| turn-one-size | lp | 18x20 | 3000 | 9.3607 | 1.35e-08 | 0.00000 | 0.00090 | 2.2e-14 | 0.133 | 0.0292 | 6 / 6 | 0.429 | 44 | 53.5 | 209 | yes |
| turn-rake | cfr | 18x20 | 300 | 8.2854 | 4.80e-04 | 0.00240 | 0.02495 | 1.3e-04 | 0.067 | 0.0081 | 3 / 3 | 0.064 | 45 | 5.1 | 32 | yes |
| turn-rake | cfr | 18x20 | 3000 | 8.2854 | 1.14e-05 | 0.00006 | 0.00114 | 1.3e-04 | 0.016 | 0.0022 | 0 / 0 | 0.485 | 45 | 5.1 | 32 | yes |
| turn-low-spr | lp | 20x17 | 300 | 1.5344 | 7.62e-06 | 0.00003 | 0.00800 | 2.8e-13 | 0.500 | 0.0255 | 12 / 12 | 0.026 | 43 | 6.4 | 108 | yes |
| turn-low-spr | lp | 20x17 | 3000 | 1.5344 | 3.22e-08 | 0.00000 | 0.00052 | 2.8e-13 | 0.500 | 0.0247 | 12 / 12 | 0.125 | 43 | 6.4 | 108 | yes |
| flop-tiny | cfr | 13x22 | 300 | 2.0837 | 1.86e-04 | 0.00093 | 0.01592 | 2.1e-04 | 0.336 | 0.0220 | 52 / 52 | 1.080 | 93 | 21.0 | 154 | yes |
| flop-tiny | cfr | 13x22 | 3000 | 2.0837 | 2.92e-06 | 0.00001 | 0.00074 | 2.1e-04 | 0.138 | 0.0034 | 8 / 8 | 5.883 | 93 | 21.0 | 154 | yes |

| Spot | Hands | Iter | Values ref (bb) | Value diff (% pot) | NashConv engine (% pot) | NashConv ref (% pot) | Largest TV | Mean TV | Engine s | Engine MB | Ref s | Ref MB | Pass |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 3way-river-one-size | 24x26x22 | 300 | 5.551 / 23.417 / 1.032 | 0.0011 | 0.00128 | 0.00001 | 0.005 | 0.0001 | 0.13 | 39 | 39.3 | 39 | yes |
| 3way-river-one-size | 24x26x22 | 3000 | 5.551 / 23.417 / 1.032 | 0.0001 | 0.00011 | 0.00001 | 0.000 | 0.0000 | 1.24 | 39 | 39.3 | 39 | yes |
| 3way-river-one-size | 24x26x22 | 30000 | 5.551 / 23.417 / 1.032 | 0.0000 | 0.00001 | 0.00001 | 0.000 | 0.0000 | 12.44 | 39 | 39.3 | 39 | yes |
| 3way-river-low-spr | 24x26x22 | 300 | 5.355 / 23.861 / 0.784 | 0.0337 | 0.01966 | 0.00116 | 0.197 | 0.0091 | 0.16 | 39 | 50.6 | 43 | yes |
| 3way-river-low-spr | 24x26x22 | 3000 | 5.355 / 23.861 / 0.784 | 0.0052 | 0.00213 | 0.00116 | 0.148 | 0.0024 | 1.59 | 39 | 50.6 | 43 | yes |
| 3way-river-low-spr | 24x26x22 | 30000 | 5.355 / 23.861 / 0.784 | 0.0077 | 0.00241 | 0.00116 | 0.135 | 0.0049 | 15.86 | 39 | 50.6 | 43 | yes |
| 3way-river-rake | 24x26x22 | 300 | 5.021 / 21.887 / 0.849 | 0.0057 | 0.00155 | 0.00000 | 0.007 | 0.0001 | 0.13 | 39 | 38.9 | 39 | yes |
| 3way-river-rake | 24x26x22 | 3000 | 5.021 / 21.887 / 0.849 | 0.0004 | 0.00014 | 0.00000 | 0.001 | 0.0000 | 1.25 | 39 | 38.9 | 39 | yes |
| 3way-river-rake | 24x26x22 | 30000 | 5.021 / 21.887 / 0.849 | 0.0000 | 0.00002 | 0.00000 | 0.000 | 0.0000 | 12.35 | 39 | 38.9 | 39 | yes |

**What these show.**

- **The trees are the same.** All 16 spots, node by node: players, actions in order, chips, rake, boards.
- **No disagreement in value.** At 3,000 iterations and above, every heads-up spot is within 0.00006% of the pot of
  the reference, and every three-way spot within 0.0077%. On the seven exact-LP rivers and two exact-LP turns, the
  LP's value lies inside the bracket set by the engine's two best responses on every run.
- **The engine's own exploitability is right.** On every heads-up run, what the engine reports matches the
  reference's best response on its strategies within 0.00001% of the pot. Nothing in this benchmark contradicts section
  2.1's measure, on trees this size.
- **Strategies differ, and that is expected.** Largest TV is often near 1.0 on the exact rivers, and mean TV 0.03 to
  0.14. The LP returns a vertex, while CFR's average sits inside the set of equilibria, so a hand that is exactly
  indifferent can read as pure on one side and mixed on the other. On every run at 3,000 iterations or more but one,
  every flagged infoset is within an indifference, most of them to rounding (gaps of 1e-13 bb or less). The LP's bounds agree: where
  they were run (rivers, turns), the engine's root frequencies at 3,000+ iterations are at most 0.0053 percentage points
  outside the range of every optimal plan. The strategy numbers alone would have been a false alarm.
- **The DCFR agrees with the LP.** On each LP spot it reaches the LP's value within 5e-6 bb, which is the check that
  the reference's iterative rows can be trusted.
- **CEV identities hold.** Zero-sum and rake conservation (the two players' values sum to minus the rake) hold to
  2e-14 bb on the reference's walk of the engine's strategies, and three-way chips to 2e-14. The engine's own values
  match that walk within 5e-6 bb (float32 rounding), its displayed root EVs within 4e-5 bb per combo and action, and
  those EVs mixed by its strategy give its value within 3e-6 bb.
- **The engine's two paths agree.** River-two-sizes at 3,000 iterations, compiled core against numpy (`GTO_CORE=0`):
  exploitability 0.00040% and 0.00032%, largest TV 0.006 on reached infosets. They are not bit-identical. The largest
  TV anywhere is 0.155, on an infoset that is reached too rarely to matter. Numpy took 5.5 s to the core's 0.03 s.

### 14.5 Invariants

`invariants.py`: all pass. Each one is checked, not assumed, and a spoiled answer has to fail (the last row).

| Check | What was compared | Largest difference |
|---|---|---|
| Polar river, closed form | Air's bet and the catcher's call, value: engine, reference, against the hand solution; no rake, 5%, 5% capped at 2 | Frequencies 0.0003; value 0.0004 bb (engine, 20,000 iterations) |
| Locked node, by hand | Engine's best response into a locked river: action EVs -4 and +8, and a `TendencyLock` fold +30 giving -4, worked on paper | 0 |
| Locked node, on a spot | Engine's best response, per combo and action, against the reference's own, with a `TendencyLock` and an arbitrary per-combo lock, 40 combos | 1.2e-5 bb |
| Node subgame | The ranges reaching a node in the whole solve, solved alone by the engine and by the LP, against the value inside the whole. River facing a bet; a river after a turn checks through | Whole vs LP 1.4e-5 bb; alone vs LP 1.6e-6 bb |
| Prize model | Malmuth-Harville against walking every finishing order, 4 cases | 1e-14 |
| ICM terminals | Engine's prize equity at each terminal against the reference's, from its own count | 4e-15 chip equivalents |
| River in prize equity | Non-zero-sum, DCFR on both sides: tree identical, values 1.04476 / -2.02025 on both | 8e-6 chip equivalents |
| Winner-take-all | The same river in prizes and in chips | 3e-6 bb |
| Bubble direction | Two players in a pot lose prize equity to the third: the values sum to -0.975, chips to 0 | sign only: a sanity check |
| Determinism | The same solve twice, engine and LP | Identical |
| Would it notice? | Engine's answer spoiled on purpose: 5% toward uniform (exploitability 1.31%), hands crossed (40.2%), half a blind off at one showdown, actions reordered. Each must fail | All four failed, the clean run passed |

The ICM terminal check also found a bug, **in the reference**: a player busted by the hand got nothing, instead of the
place left to them. The engine was right, and the reference was fixed.

### 14.6 Failures, and what this does not show

**Failed the tolerance (2 of 44 runs).** Neither is a disagreement. Both are 300-iteration runs short of converged, and
the engine reports the same number itself:

| Run | Exploitability | Same spot at more iterations |
|---|---|---|
| river-flush, 300 iterations | 0.145% (engine says 0.145%) | 0.0037% at 3,000 |
| river-app-menu, 300 iterations | 0.084% (engine says 0.084%) | 0.0019% at 3,000 |

**Outside an indifference, though passing.** River-flush at 3,000 iterations has 4 of 32 flagged infosets with an action
0.026 bb short of the best one (0.13% of the pot), against the 0.10% ceiling. They clear at 30,000. River-two-sizes
and river-app-menu have 2 and 17 such infosets at 300 iterations, none at 3,000.

**Three-way, one spot that doesn't settle.** 3way-river-low-spr gets no better with iterations: NashConv 0.0021% at
3,000 and 0.0024% at 30,000, value difference 0.0052% then 0.0077%, largest TV about 0.14. The reference stalls too,
at 0.0012%. Both are small and pass, but three-way CFR has no convergence guarantee, the two sides may be near
different equilibria, and no indifference check exists for three-way strategies here. Passing means each is hard to
exploit, not that they are the same.

**A known approximation, measured (engine's side).** In prize equity the engine pays a split the mean of a win and a
loss (`solver/gto/icm.py`, `HUPayoffs.showdown`), which it documents. The rule is that each player gets their half
back. At the all-in of a 60-chip pot that is 0.80 chip equivalents apart. On a river built to chop often, at a bubble,
the engine's solve, 0.00003% in its own payoffs, is **0.25% of the pot** exploitable in the true payoffs, and its
reported values are off by up to 0.67% of the pot. Its comment says ties are rare, and on most boards they are; this
spot is the worst case on purpose and not a typical cost. Three-way is not measured.

**Not compared, and why.**

| Not compared | Why |
|---|---|
| The app's real solves: bucketed flops, card classes, river classes, sampled runouts, later-street size limits | Those are abstractions of the game, so "identical tree" doesn't apply. Everything above is the exact game. This benchmark checks the engine underneath, not section 2.2's abstraction error |
| The precomputed library, preflop charts, and rule fallbacks | Not this engine's exact mode. The charts aren't solved at all |
| The browser build | Native compiled core and numpy only. The browser's path (Pyodide) was not run |
| Wide ranges | The largest spot is 125 x 141 combos. Real ranges at real menus are far larger |
| A flop by exact method | The LP was not attempted. `flop-tiny` has 9,608 betting rows, against 678 for `turn-one-size`, whose LP already has about 19,000 rows and took 12 s. So the flop's "reference" is DCFR, and the tree has only one flop bet (all-in) |
| Rake or ICM by exact method | The LP needs zero-sum payoffs. Those rows are DCFR against DCFR, plus the closed form on the polar river |
| A re-solve around a nodelock | `solver/` has none: locks act only in the best response (`gto/exploit.py`), so that is what was compared. The later re-solve in `engine/nodelock.py` has its own benchmark (section 16) |
| Three-way turns and flops, 4+ way pots | Reference only covers one street, three players; `MWConfig(exact=True)` is what was pinned. Pots of 5+ are rules anyway (section 8) |
| Tournament payouts beyond one 3-left structure | One bubble, heads-up only. `MWPayoffs`, bounties, and stand-in field models were not run |
| The engine's range parser and the app's presets | Both sides take the same combo list, by construction |

**Not established.** Two solvers agreeing on 16 small spots is evidence about the code paths they ran, not a proof.
River-flush's OOP checks every hand in all equilibria (the LP's bounds show it), so that spot tests only IP's bets and the
responses. In `flop-tiny`, OOP checks the flop too, on both sides (over 99.99%). Passing here says the engine's exact mode is right on
these trees, and nothing about how close an abstracted answer is to the full game.

## 15. PLO4 river solve

`web/src/engine/plo/river/` solves one heads-up PLO4 river by discounted CFR, with every combo of both ranges and exact blockers, on a listed tree. It's a TypeScript solver written apart from the Python engine, and it shares nothing with it.

**Measured [M].** Six small spots (2x1 up to 40x40 combos) against `scripts/engine/plo_river_reference.py`, a NumPy CFR+ with its own evaluator and tree: identical trees and matchups, value within 0.00002bb, both solves under 0.001% of the pot from equilibrium, and the two hand-solvable toys at 2.5 and -10/9. Each side's strategy measured by the other's best response gave the same value to 4 or more decimal places (TS measuring Python's is a test; Python measuring TS's was run once and isn't kept as a test).

**What the figure means.** Exploitability on the page is from exact best responses on the listed tree: the average of each seat's gain, in % of the river's pot. It's exact for that tree, and silent on what a size outside the tree would win.

**Not checked.** Large spots aren't cross-checked, the reference being a dense matrix. The ranges are typed, so nothing says they are the ranges a solved hand would reach the river with. Earlier streets, rake and node locks aren't there. Speed on a phone isn't measured.

**The turn (2026-11-10).** `web/src/engine/plo/turn/` solves a heads-up PLO4 turn and every river card after it in one DCFR run: the turn's tree, and where its betting closes with chips behind, each river card as its own river game of the solver above (its combos mapped back to the turn's, each river counting 1/40 at the turn, as a matchup that can be dealt sees 40 cards). All-in on the turn, every river card is a showdown. Exploitability is an exact best response through the turn and all its rivers, in % of the turn's pot.

**Measured [M] (`turn/solver.test.ts`).** On a 4 by 3 combo spot checked through, the turn solve's value equals the 48 rivers solved one at a time by the river solver, weighted by their matchups, within the two solves' exploitabilities; the river matchups sum to 40 times the turn's, to 9 places. A turn all-in called is worth each matchup's equity over the river, as `engine/plo/equity.ts` counts it exactly, to 9 places (a code path apart from the solver's showdowns). A spot with turn bets, a raise and an all-in closes to 0.05% of the pot. In a browser on the dev server: AAxx against JT98 on Js9s4d2h, 75% a street, 5,853 by 144 combos, reached 0.35% of the pot in 45 iterations, 5.3 s, 56 MB.

**Measured [M] against a reference of its own (`turn/reference.test.ts`, 2026-11-10).** `scripts/engine/plo_turn_reference.py` is a NumPy CFR+ that shares no code with the turn solver: blockers as matrices asked of every pair and every river card, the 48 river cards as one axis of dense tensors solved side by side, both trees worked out in cents. Its own checks (`test_plo_turn_reference.py`): checked down, the value is `plo_reference.equity_exact` over the 40 rivers to 9 places, and any strategy's best responses bracket the value from both sides. Three spots, from 3x2 to 6x5 combos (one bet a street; a turn raise all-in, with closings that are showdowns over the river and closings with a river left; weighted ranges with two turn sizes and a raise each street), each solved to 0.001% of the pot: the same turn tree and the same river tree at every closing, path for path; the same hands and matchups; the reference's strategy, put into the TypeScript on the turn and on every river card, measured to the same best responses and value to 5 places; and the TypeScript's own solve lands on a value inside the reference's bracket (pot 10: -5.0000 and -4.8667; pot 12: -2.3422).

**Not checked for the turn.** Large spots aren't cross-checked, the reference being dense. A turn's limit is 12 million combo-terminals an iteration, so wide ranges with two sizes a street are refused.

**The flop (2026-11-10).** `web/src/engine/plo/flop/` solves a heads-up PLO4 flop and every turn and river after it in one DCFR run: the flop's tree, and where its betting closes with chips behind, each turn card as its own turn solve of the solver above, every river of it included (each turn counting 1/41 at the flop, as a matchup that can be dealt sees 41 turn cards). All-in on the flop, each turn card is a showdown over its rivers. Exploitability is an exact best response through the flop, every turn and every river, in % of the flop's pot. The street solver is shared: the river solve inside a turn and the turn solve inside a flop are the same code (`turn/street.ts`), refactored with every turn and river test passing unchanged.

**Measured [M] (`flop/solver.test.ts`).** The turn matchups sum to 41 times the flop's, to 9 places. Checked down, the flop's value equals each matchup's equity over every turn and river as `engine/plo/equity.ts` counts it exactly, to 9 places; all-in on the flop, likewise at the bigger pot. Checked through the flop with bets on the turn and river, its value equals the 49 turns solved one at a time by the turn solver, weighted by their matchups, within the solves' exploitabilities. With bets on every street it reaches 0.1% of the pot, and the turn and river views' two EVs add to their pots. Cost (`flop/measure.test.ts`, Node under slot.sh): 51 to 57 ns a unit; AAKK against JT98 on Js9s4d at 75% a street, 36 by 144 combos, 16.2 million units, 0.83 s an iteration, 0.10% of the pot in 145 iterations, 233 MB by the bound and 700 MB resident. In a browser on the dev server, the same spot reached 0.083% in 172 iterations, 48.6 s.

**Each action's EV with best play after it (2026-11-10).** The reports of the river, turn and flop solves carry, beside each combo's EV by action played on at the average strategy, its EV by action with a best response from there on against the other seat's average (`bestEv`), worked out in the same walk. Below an action a strategy never takes the average is untrained (DCFR's average keeps the early iterations' near-uniform play there), so the first can charge such an action for play no one would choose: on the default river, a one-pair hand's never-taken pot bet read 53bb lost, against 10.4bb with best play after it. The PLO drill grades by the second. Measured [M] (`river/solver.test.ts`, `turn/solver.test.ts`): on every node, combo and action, the best-play EV is never under the average's (to 0.0001bb), and equals it where no decision of the hero's follows.

**Not checked for the flop (2026-11-10; since 2026-11-22 it has a reference, below).** No independent reference: the NumPy turn reference would need a turn-card axis over 49 cards, and its dense tensors are already its limit at the turn. The flop rests on the decomposition check above (its value equals the turns solved apart, which are themselves held to the reference) and on exact equity. A flop's limit is 18 million units an iteration, counting every turn's and river's, so only narrow ranges at a size or so a street fit.

**Rake, more sizes, a flop reference and card samples (2026-11-22, W5).**

*Rake.* A spot can carry rake: a percent of the final pot (the street's pot and both bets matched), up to a cap, paid by the winner and split in a tie (`river/tree.ts` `Rake`, `rakeOn`; every fold and showdown node holds its rake, an all-in closing on the turn or flop holds the rake of its pot). The two values then add to less than nothing, so exploitability is the mean of each seat's gain from its best response over its own value, each value measured apart (`river/solver.ts` `exploitabilityOf`); with no rake it is the old figure. Measured [M] (`river/rake.test.ts`): a win and a tie by hand (4.5 and -5 at a 5% rake; -0.15 each in a tie), the values' sum below 0 and convergence as without rake, the turn's all-in closing and a river's showdown holding their rake. Sizes: up to 4 bet sizes and 3 raise sizes a street (was 3 and 2), under the same work and memory limits.

*An independent flop reference (`scripts/engine/plo_flop_reference.py`).* A NumPy CFR+ sharing no code with the TypeScript: dense tensors over (turn, river, OOP combo, IP combo), chance weights and rake folded into two payoff tensors at each terminal node, the trees built in its own code. Its own checks (`test_plo_flop_reference.py`, 7 tests, 4.8 s): checked down, the value is `plo_reference.equity_exact`; swapping seats negates it; rake by hand; the pick spreads ranks and suits; exact sampled weights add to 1 and the solver's split weights are within 0.1; on the full deck the split weights are exact; any strategy's best responses bracket the value. Three spots, each solved to 0.001% of the pot and written to `web/src/engine/plo/vectors/flop.json` (230 KB): one bet a street on every card (2x2 combos, 49 turns, 2,875 iterations, 0.00091%); a 5% rake capped at 1 with a flop all-in (3,525 iterations, 0.00099%); and 9 sampled turns and 9 rivers each, raked 5% capped at 2 (3x2 combos, 11,375 iterations, 0.00099%). Measured [M] (`flop/reference.test.ts`, 12 tests): the same trees, hands, matchups and card samples; the sample's weight error the same as the reference's; the reference's strategy put into the TypeScript on the flop, every turn and every river, measured to the same values and best responses to 5 places; and the TypeScript's own solve reaching 0.001%, inside the reference's bracket where there's no rake.

*Card samples (`engine/plo/sample.ts`).* A flop or turn too wide to solve on every card can be solved on K of the next street's cards (K from 9 to the full deck; on the page 24, 16, 12 or 9). The cards are picked, not drawn: down the candidates from the highest rank, every (N / K)th position names a rank, and of that rank's cards the one of the suit furthest behind its share is taken, so each rank and each suit, the flush suit too, gets its share. The sampled game is a smaller game, solved and measured exactly as such: the next card is one of the K, each matchup seeing K - a - b of them (a and b the sampled cards its two hands hold). That weight doesn't split by hand, which the solver's blocker sums need, so the weight used is M / ((K - a - B)(K - b - A)) with A and B the ranges' mean a and b and M = K - A - B: exact for any matchup where either hand holds its range's mean, and exact on the full deck. How far each matchup's weights add from 1 is measured and shown ("chance weights within x% of exact for every matchup"): on the spots below, at most 1.2% to 3.4%, 0.1% to 0.6% on average.

*The pick, measured.* A first pick, suit by suit and each suit by rank, left out whole ranks a wrap needs. All-in equity over the sampled turns and rivers against every card, on four spots (AAKK v JT98 on Js9s4d; AAKK,AAQQ v QJT9ds,JT98ds on Ts7h2h; KKQQ,KKJJ,KKTT,KK99 v QJT9 and KKxx ds v QJT9 on Kh8d3c): suit-first put the range's equity off by up to 11.4 points at 12 or 16 cards a street (RMS by matchup up to 12.5 points); ranks-then-suits by at most 5.6 points at 9 cards, 4.7 at 12, 2.9 at 16 and 2.7 at 24 (RMS by matchup 1.9 to 9.4 points). Ranks-then-suits is what ships. Even so, a narrow range's equity on a sample is a few points off, matchup by matchup, and that's what the strategies below pay for.

*How far a sample is from the full game, measured [M] (`flop/sample.measure.test.ts`, Node under slot.sh, 2026-11-22).* On three spots small enough to solve on every card, at 75% a street with an all-in, pot 10 and 100 behind: the full solve to 0.05% of the pot; then for each sample its own solve to 0.05% (in the sampled game), and the measure that matters: its flop strategy held in a full solve while every turn and river is solved under it, and the full game's exploitability of that (what the flop strategy gives away in the real game when every later street is played well).

| Spot (OOP x IP combos) | Every card | 24 / 24 | 16 / 16 | 12 / 12 | 9 / 9 |
|---|---|---|---|---|---|
| AAKK v JT98, Js9s4d (36 x 144) | 16.2M units, 0.40 s an iteration, 0.048% in 94 s; OOP -3.25 | 0.84% (sampled game's value -3.51, 24 s) | 1.25% (-1.60, 18 s) | 4.21% (-0.73, 6 s) | 1.44% (-3.81, 3 s) |
| AAKK,AAQQ v QJT9ds,JT98ds, Ts7h2h (72 x 54) | 11.3M, 0.39 s, 0.049% in 118 s; OOP -0.40 | 1.84% (+1.15, 27 s) | 1.54% (-0.17, 11 s) | 1.77% (+0.44, 6 s) | 1.60% (+0.52, 4 s) |
| KKQQ,KKJJ,KKTT,KK99 v QJT9, Kh8d3c (72 x 256) | 29.4M, 0.39 s, 0.048% in 25 s; OOP +4.99 | 0.048% (+4.99, 10 s) | 0.045% (+4.99, 4 s) | 0.037% (+5.00, 2 s) | 0.108% (+4.99, 2 s) |

Each cell: the full game's exploitability of the sample's flop strategy, in % of the flop's pot (against 0.05% for the full solve); in brackets the sampled game's own value for OOP and its solve time. The work of a sample is 25%, 11%, 6% and 3.5% of every card's. Weight errors on these: at most 0.8% to 4.7% a matchup, 0.10% to 0.61% on average. The flop's first decision, combo by combo, moved 16% to 36% (half the summed difference in frequencies, by weight) on the first two spots and 2% to 6% on the third.

What it says. Where one range is far ahead (the third spot) a sample loses nothing measurable. Where it's close, draws against made hands, a sampled flop strategy gives away 0.8% to 4.2% of the pot in the real game, 20 to 80 times the full solve's distance, and the sampled game's own value can be 15% of the pot off (the second spot at 24 cards: +1.15 against -0.40). It doesn't fall steadily as the sample grows: which cards are picked moves it as much as how many. The first pick (suit first) did worse on the first spot: 1.26% at 24 cards, 3.77% at 16.

Wider spots, where every card can't be solved, measured by two samples of the same size picked half a stretch apart (`samplePhase` 0.5 and 0): KKxx ds v QJT9 on Kh8d3c (385 x 256; every card 57.5M units and 836 MB, three times the browser's limit), two 12-card samples (3.6M units, 5 s each) gave OOP +5.00 both times, the first decision 3.7% apart. AAxx ds v JT98 on Js9s4d (758 x 144; every card 80.9M and 1.2 GB), two 12-card samples (5.1M, 42 s and 50 s) gave OOP +2.87 and -0.28, 31% of the pot apart, betting 6% and 30% of the time at the first decision, 24% apart combo by combo. At 16 cards (8.6M to 9.1M units, 70 s and 75 s) the same spot's two samples gave +0.59 and +1.84, 12.5% of the pot apart, betting 20% and 13%, 18.5% apart: closer, still far.

So a sample is a sketch: labelled approximate, with its exploitability said to be the sampled game's, and the page saying what's measured here.

*Solve times on this Mac (Node 24 under slot.sh at nice 5, the other project's builds running, 2026-11-22).* 23 to 25 ns a unit of work (51 to 57 ns on 2026-11-10 under a heavier load): every card of AAKK v JT98 0.40 s an iteration, 94 s to 0.05%; its samples 14 to 106 ms an iteration, 3 to 24 s; the reference spots under a second each. Phones aren't measured: nothing here can run one.


## 16. Node lock

`engine/nodelock.py` holds a mix at chosen nodes and re-solves everything else. It sits outside `solver/` and runs the engine's own tree and iteration, so the answer is an equilibrium of the restricted game: the game in which the locked hands must play that mix. It isn't an equilibrium of the unlocked game, and it isn't a best response, which is what `gto/exploit.py` gives.

**What the figures mean.** Each player's best response keeps that player's own locks. Exploitability is the average of those two gains, in % of the root's pot, so a converged lock reads near 0 even when the lock itself is a bad play. What the lock gives up is `lock_cost`: the player's free best response minus the same player's best response under the lock. When a lock leaves an action at 0, the opponent's answers on that line are never trained, so the free best response beats untrained play and `lock_cost` runs large (10-18bb on app spots). There the change in value is the better guide, and the panel says so.

**Method.** `scripts/benchmarks/nodelock_bench.py` compares the engine in exact mode with an LP of the restricted game: `refsolver/`, the separate sequence-form reference of section 14, with the holds added (`refsolver/locks.py`), solved by HiGHS. Each case checks that the trees match cell for cell, that both sides hold the same cells, and that value and exploitability are within 0.05% of the pot. Exploitability is also re-measured by the reference's own best response. Raw numbers are in `scripts/benchmarks/results/nodelock.json`: a clean run of 295 s through `slot.sh` on an Apple M4, one thread, on a loaded machine, so the times are a loaded machine's.

**Measured [M]: 31 of 31 cases pass** at top iterations, on 8 spots (6 rivers, 2 turns), covering whole-range, class and single-combo locks, both players, a merged turn information set, chosen runouts and every runout, weighted ranges and hands outside the range.

| Cases | Iterations | Worst value gap (% pot) | Worst exploitability (% pot) | Time, peak memory |
|---|---|---|---|---|
| 18 rivers | 30,000 | 0.00000012 | 0.00017 | up to 0.34 s, 44 MB |
| 13 turns | 3,000 | 0.000044 | 0.0023 | up to 0.49 s, 50 MB |
| All 31 | 3,000 | 0.000044 | 0.0060 | |
| All 31 | 300 | 0.0014 | 0.104 | |

- At 300 iterations one case misses the tolerance: `flush-combo` at 0.104%, which is convergence, gone by 3,000.
- The engine's exploitability and the reference's measure of the same strategy agree within 0.000012 points.
- The mix is held exactly: read back in float32 the error is 0, and at most 0.000000024 against the float64 asked for. The LP took up to 15.7 s and 189 MB.

Four more checks stand apart from the case table:

| Check | Result |
|---|---|
| Lock an equilibrium's own strategy (10 runs) | The value shouldn't move. The LP moved at most 1.2e-13% of the pot, and the engine's gap was at most 0.0000022% |
| Sign: one player locked, 30 cases | The other player can't end up below their equilibrium value. Lowest gain -2.7e-15bb by the LP, -1.4e-9bb by the engine |
| Every node of one player locked (5 runs) | The other's best response is the answer, exactly. Gap at most 0.000019% of the pot. The LP agreed to 4e-14bb on 4 runs; `turn-one-size` was checked by the walker alone |
| Compiled core against numpy, 3 spots | Strategies differ, up to 0.45 on reached cells (0.09 unlocked), because equilibria aren't unique. Playing one against the other, neither gains more than 0.0086% of the pot, so they are the same quality of answer. The core took 0.157 s where numpy took 1.92 s |

**No power: 5 cases.** Passing here says little, because the lock didn't move the LP's value at all: `river-class-root`, `river-class-ip-bets`, `flush-combo`, `two-sizes-combo` and `low-turn-river-all`. They still check that a lock that costs nothing does no harm, but a broken pin could pass them. Four more moved it by less than the 0.05% tolerance: `weighted-combo` 0.0046%, `turn-river-combo-runout` 0.0078%, `turn-combo-root` 0.010% and `low-turn-river-runout` 0.030%. Their gaps at top iterations are far smaller than those moves, but the pass mark alone doesn't separate them from no lock. The other 22 moved value by 0.089% to 28.25% of the pot (`ties-whole-facing-bet`), and those are the cases with real power.

**Spoiled on purpose.** To show the benchmark can fail, the engine was given seven wrong locks and judged against the LP of the right one. These simulate faults: the engine's code wasn't edited.

| Fault | Value gap (% pot) | Caught |
|---|---|---|
| Mix off by 0.05 on a river | 0.27 | Yes |
| Mix off by 0.05 on a turn | 0.57 | Yes |
| The pin leaks to the merged sibling line on one runout | 0.0033 | **No** |
| The same leak on every river | 0.27 | Yes |
| The lock does nothing | 0.089 | Yes |
| A combo's lock covers its class | 0.68 | Yes |
| All runouts in place of one | 1.94 | Yes |

The uncaught row is a real blind spot. On one runout the fault moves value by 0.0033% and exploitability by 0.0063%, both inside the 0.05% tolerance, so a leak confined to one runout is smaller than this benchmark can see. Only the wide form of that fault shows. The guard for it is structural, not numerical: `test_only_the_named_line_is_held` in `scripts/engine/test_nodelock.py` checks that a lock on one line leaves its merged sibling unpinned.

**App-like spots (no LP) [M].** 300 iterations on a real range pair, flop `Kd7c2h` (pot 6) and turn `Kd7c2h5s` (pot 20), under the app's abstraction: flop locks 0.055-0.069% in the abstract game, 0.5 s, 85 MB, against 0.048% unlocked; turn locks 0.078-0.109%, 1.2 s, 167 MB, against 0.105% unlocked. These figures are inside the abstract game, so they say nothing about distance from the full game. Through `engine/study_lock.py` at Fast, on a loaded machine: river 300 iterations, 0.08 s, 0.019%; turn, 137 iterations in a 6 s budget, 0.387%; flop 300 iterations, 1.6 s, 0.11% against 0.09% unlocked.

**In a browser, on the wasm core [M] (2026-11-05).** The three checks the native core gave numbers for, run in a page on the real worker with `solver.core` true, 8 threads, 300 iterations, each mix read back as asked:

| Spot | Value, bb | Exploitability, % pot | Lock cost, bb | Solve |
|---|---|---|---|---|
| `Kd7c2h`, BB held 50/50 check and bet 33%, whole range | -1.8131 (native -1.8129) | 0.0874 (native 0.0963, numpy 0.0919) | 10.148 (10.148) | 0.56 s |
| `Kd7c2h` after a check, BTN's AKs and KQs held to check | -1.2611 (-1.2611) | 0.0769 (0.0766) | 0.032 (0.032) | 0.18 s |
| `Kd7c2h5s`, BB held to check, whole range | 0.0547 (0.0547) | 0.1765 (0.1788) | 16.719 (16.719) | 0.53 s |

The wasm core and the native one differ in thread timing, not in what they compute, and the gaps are within what a repeat run moves. Through the page itself: an Accurate lock on a heads-up turn ran 1,000 iterations to 0.027% of the pot against 0.032% unlocked, moved BB's check from 72.9% to the 100% asked for, and a run cancelled at 800 of 1,000 iterations said "Stopped." and left the engine able to solve again. The browser's process grew about 300 MB over that turn's two Accurate solves.

**Warm starts don't help.** At 1,000 iterations on `turn-one-size`, exploitability was 0.0039% cold, 0.0042% from the unlocked solve and 0.0028% from another lock. A lock is run cold, and a cancelled one starts over. Holding the lock costs nothing measurable: 0.41 s against 0.42 s at 3,000 iterations, and 1.4 ms to measure.

**Not checked.**

| Not covered | Why it matters |
|---|---|
| The browser, past those spots | Three spots and an Accurate turn on the wasm core, not the benchmark's 31 cases. The LP comparison above is native, compiled core or numpy |
| Locks under river classes, turn classes or buckets | The benchmark is exact mode. A class or combo lock on a turn is marked approximate for that reason: river classes assume symmetric ranges |
| A lock below the root | The app locks only the node on screen. A combo below buckets or river classes is refused |
| Spots larger than the benchmark's | The LP's largest spots are small, so app-sized ranges have no reference, only the engine's own measure |
| Rake | One note in the answer. No value under rake was compared; the LP needs zero-sum payoffs |
| Accurate mode | Its node mapping is tested, and one turn was locked at Accurate by hand. None runs in the tests, and no flop has been locked at Accurate |
| Earlier streets | By default they don't react: ranges enter the street as the unlocked hand left them. "Hold it from the flop / turn" (below) lets the street before react, in that street's coarser tree. Two streets back (a river lock moving the flop) isn't offered |
| An Accurate flop lock's memory | The baseline stays in memory to be compared, so two solves sit side by side. Accurate flop heaps can reach about 590 MB alone, so an estimated 1.2 GB; left unmeasured with the machine under 40% free, and the panel says so |

**One street back (2026-11-11).** A turn or river node can be held from the street before (`engine/study_lock.py` `reach_back`, "Hold it from the flop" or "from the turn" in Study's panel). The lock goes into the solve of the street before, whose tree has that node below a chance node. Its line from this street's root is lifted under that street's line and the card's token (`engine/nodelock.py` `lift`, `runout_token`). That street then re-solves around it as every node above a lock does, so the ranges entering this street react. The engine core is the one the LP checks above: nodelock_bench's `turn-merged`, `turn-merged-both-lines`, `turn-merged-every-river`, `turn-merged-ip-folds`, `turn-river-all-runouts` and `turn-river-combo-runout` each hold a river lock in a solve rooted at the turn, and all pass within 0.05% of the pot (they moved value by 0.008% to 5.7% of the pot).

What's new is the tree it's held in. The street before plays this street more coarsely than this street's own solve does: a flop's tree has the turn by card class with one size (75%), and hands from the turn on by bucket. So:

- only a whole-range lock is taken;
- a card of a class is held as its class's played card, with a note;
- a mix on an action that tree hasn't got is refused, with that tree's actions given back.

The answer is labelled approximate and "that tree's numbers". On an exact flop (`scripts/engine/test_nodelock.py` `OneStreetBack`: `Kd7c2h`, 22 and three suited hands against QQ, AKs and A2s, pot 6, stack 9, every card dealt) at 400 iterations, OOP was held never betting the turn after a check-check, on every turn card:

| | Unlocked | Turn lock held from the flop |
|---|---|---|
| OOP's value, bb | 0.5762 | 0.5427 (−0.56% of the pot) |
| Exploitability, % pot | 0.048 | 0.031 in the restricted game |
| OOP's flop check | 46.4% | 39.3% |
| IP's flop bet after a check | 24.9% | 43.3% |
| IP facing a flop bet: call, all-in | 49.0%, 21.5% | 33.5%, 35.3% |
| Lock cost to OOP | | 0.80 bb |

The test holds what must hold whatever the lock: the restricted game solved to under 0.3% of the pot, the held player not gaining and the other not losing beyond 0.3% of the pot, and the flop moving by more than a point. Through Study at Fast (`scripts/engine/test_study_lock.py` `ReachBack`), BB's turn lead held at 100% from the flop moved BB's flop check from 91.7% to 100% and BTN's check behind from 27.5% to 22%, at 0.09% of the pot in the restricted game. That is one run at Fast's budget: in the full test suite, under load, the
same lock moved the flop by 0.35 points, so the test checks only that the flop moves and that the moves are reported
consistently. No reference covers the coarse trees themselves (section 21 has what the flop's abstraction costs).

**Not established.** Agreement on 31 small cases is evidence about these code paths, not a proof. It says the restricted game is solved correctly in exact mode, not that a held mix is a good model of any player.

## 17. Turn report samples

The aggregate turn report on Reports (`web/src/features/reports/turnReport.ts`) reads a sample of a spot's flops of a texture, with no solve. Its numbers carry two errors: the stored turns' own, in section 1 and the table of sources, and the sample's, which is what its margin covers. This section is about the sample.

**Cost, measured [M], 2026-11-05.** A flop takes two files, its turn file and its entry: the turn file holds strategies, and only the entry says how much of each combo reaches a line. Over all 1,755 flops on disk, the mean for the two together runs from 9 KB (`3bp_co_hj`) to 31 KB (`srp_sb_bb_2max`). The ranges, about 10.5 KB, are already read with the report when the page opens. 40 flops are 80 requests and 0.4 to 1.2 MB. On the live site, from a laptop, eight requests at a time, 12 flops of `srp_btn_bb` (25 requests, 257 KB) took 0.81 s and 5 of `srp_sb_bb_2max` (11 requests, 141 KB) 0.39 s, so 40 flops should take under 3 s there; through the dev server's proxy in a real browser, 13 flops of `srp_btn_bb` took 0.9 s, 2026-11-05. Decoding and summing took 8.4 ms a flop in Node on a busy laptop. A phone wasn't measured.

**How it's drawn.** The texture's flops with stored turns are sorted so alike ones sit together, then read in a van der Corput walk from a start the seed sets. Each flop is equally likely, any stretch from the start of the walk is spread evenly, so a stopped or extended sample stays fair, and reading every flop gives the whole. Each flop read counts by its weight of the 22,100.

**The margin.** Half a 95% interval on a ratio of sums, by linearization, with the finite population correction, t on the flops that carry the weight (Kish's count). It's the simple random sampling formula, and the walk is more even than that, so it runs wide on the rows with many flops. A row behind fewer than 8 flops gets none.

**Checked against the whole [M].** Every flop of all 11 spots with stored turns, summed locally from the assembled library, whose file hashes match the live index, gave the true table. Then 100 seeds were drawn at each size, over 10 textures, the 2 largest flop lines of each and both decisions. An error is the worst action's, in points of frequency.

| Flops read | Row | Mean margin | RMS error | Largest error | Within its margin |
|---|---|---:|---:|---:|---:|
| 20 | All turns | ±2.4 | 1.1 | 8.6 | 97.6% |
| 20 | Class, behind 20 or more flops | ±2.8 | 1.2 | 15.6 | 97.8% |
| 20 | Class, behind 8 to 19 flops | ±4.3 | 2.1 | 22.8 | 94.1% |
| 40 | All turns | ±1.6 | 0.65 | 4.7 | 98.6% |
| 40 | Class, behind 20 or more flops | ±2.5 | 1.15 | 11.2 | 96.9% |
| 40 | Class, behind 12 to 19 flops | ±3.6 | 1.8 | 14.0 | 94.0% |
| 40 | Class, behind 8 to 11 flops | ±4.5 | 2.1 | 14.7 | 95.0% |
| 80 | All turns | ±1.0 | 0.4 | 3.3 | 99.4% |
| 80 | Class, behind 20 or more flops | ±1.8 | 0.8 | 8.6 | 97.8% |
| 160 | All turns | ±0.6 | 0.2 | 1.7 | 99.5% |
| 160 | Class, behind 20 or more flops | ±1.1 | 0.45 | 5.6 | 98.5% |

Over every row with a margin, 96.7% were within it at 40 flops. At 40 flops 1.8% of rows had none, with an RMS error of 2.3 points and a largest of 16.4. Pooled figures hide single cells: over the 2,638 combinations of spot, texture, line, decision and row at 40 flops, the 5th percentile of coverage was 85% and the 1st 57%. The worst twelve of those are rows where nearly every flop plays an action 0% of the time, so the margin is near zero: their RMS error is 0.33 points at most, under 0.1 on nine of them. The sorted walk beat a plain shuffle (RMS error 0.71 against 1.08 on the All turns row, 5 spots, coverage 98% against 92.5%). Drawing by weight, which would need duplicates and no way to read the whole, was little better (0.64), so it wasn't used.

**The mix itself [M].** On 9 flops of `srp_btn_bb`, `3bp_bb_sb` and `srp_sb_bb_2max`, 40 flop lines and 334 class rows at both decisions, the page's mix was compared with the solver's own reader of stored turns (`solver/gto/runouts.py` `store_parts`), which Study's stored report is built on: 0.16 points apart on average, 1.73 at most. The two differ in that the solver removes each card's own blocked combos where the file plays its class's one card. Every card of every class in every turn file on disk does the same thing to the board, so no class is split between rows.

**Not covered.**

| What | Why it matters |
|---|---|
| The solves' own error | The margin is the sample's only. The stored turn plays one bet size, in 5% steps, and a class's cards alike |
| Flops without stored turns | The report is over those that have them. Five spots store 1,203 of 1,755 flops, 62% by weight, and that part isn't a random one: 235 of 455 rainbow flops, 257 of 286 monotone. The page says the share |
| Lines under 1% of hand pairs | Not stored, so an average is over the flops that store the line. 3-10% of stored lines also can't be weighed, as a flop decision on the way is too rare for the entry to hold; those are left out and counted on the page |
| A turn facing a bet | No file holds one |
| Which seed | The table is over seeds; one report is one draw, and a largest error above is a real possibility on a row |
| A phone | Time and memory there weren't measured |

## 18. Practice's preflop graded by the preflop solve

A New session option (on by default since 2026-11-10 wherever a game is stored; it was off before) grades a preflop decision by EV against the stored preflop solve, in place of the chart's frequency (`web/src/features/practice/pfGrade.ts`). It first existed only for the two stored games, 6-max 100bb with no rake or with 5% capped at 3bb, with no ante, straddle, carried chips or own sizes; section 18.3 widens that to 110 games. Practice never starts a solve. Your buttons and the opponents stay the charts', so turning it on changes no move, only the grade.

The solve's limits are section 6's: about 1.5 mbb/hand in its own abstract game, 2.4-3.0 points from published spots, and not consistent with the charts. Every grade from it is labelled `preflop-solve`, marked approximate, with the model named. An EV here is your hand's class's, against the solve's own ranges. The opponents at the table play the charts, so a Best means the model's best, not the best against that table.

**When a decision is graded by it.** Settled at the spot, before you choose, so that what you pick can't decide what grades you. The solve's node must be this very spot: the same pot and call, no earlier raise moved to the solve's size, your options the same in kind and size both ways, your class still in its range, and the node not rough. Anything else keeps the chart's frequency grade under the chart's own label, and the decision says why. A size is never mapped onto the solve's: an EV of a raise to 12bb isn't one of a raise to 10bb.

**Coverage [M], 2026-11-05.** `scripts/pf_practice_coverage.py`: native Python, 30,000 hands on one seed, every seat dealt, your seat moving a place a hand, opponents from `Advisor.play`, sizes as the table takes them. 3,260 decisions of the same rules run through the real `pfRead` in Node agreed with the script on every one, and on the pot. Your moves come by policy: as the chart plays your hand, at random among your options, or as the solve plays your class.

| You play | Decisions | Answered by the solve | Your own option's size isn't the solve's | The line left the solve's sizes | Class folded in the solve | Other options, or off the tree |
|---|---:|---:|---:|---:|---:|---:|
| The charts | 30,625 | 70.1% | 26.0% | 3.4% | 0.3% | 0.1% |
| At random | 32,745 | 65.7% | 23.9% | 7.6% | 2.7% | 0.1% |
| The solve | 30,530 | 70.7% | 26.2% | 3.0% | 0.0% | 0.1% |
| The charts, 5% capped at 3bb | 30,625 | 70.1% | 26.0% | 3.4% | 0.3% | 0.1% |

The rough rule refused nothing in the unraked game and 3 decisions in the raked one. 30.8% of hands with a decision (9,041 of 29,371, on the charts) had at least one the solve couldn't grade.

The share isn't even, and it's lowest where a preflop mistake costs most. On the charts:

| Spot | Share of decisions | Answered | | Seat | Answered |
|---|---:|---:|---|---|---:|
| First in | 50.8% | 100.0% | | UTG | 95.5% |
| Facing an open | 40.8% | 46.7% | | HJ | 95.5% |
| Facing a 3-bet | 7.7% | 3.7% | | CO | 93.1% |
| Facing a 4-bet | 0.6% | 8.3% | | BTN | 90.9% |
| Facing a 5-bet or more | 0.1% | 0.0% | | SB | 23.3% |
| | | | | BB | 12.0% |

The largest cause is one size: the blinds' chart 3-bets to 10bb and the solve's tree to 12bb, 6,227 of the 7,960 option refusals and most of what the blinds lose, then 4-bets to 20bb against 17.25bb (1,025). Allowing sizes within 0.25bb instead of the engine's 0.05bb moved coverage about a point (71.1% against 69.9% on 3,000 hands), so the rule stays strict.

**What a grade reads as [M].** Of the decisions answered:

| You play | Best | Correct | Inaccuracy | Mistake | Blunder | EV lost a decision |
|---|---:|---:|---:|---:|---:|---:|
| The charts | 90.8% | 0.3% | 1.4% | 5.1% | 2.4% | 0.0167bb |
| At random | 47.0% | 0.3% | 1.6% | 9.6% | 41.4% | 0.2769bb |
| The solve | 99.7% | 0.3% | 0.0% | 0.0% | 0.0% | 0.0001bb |

So playing the charts exactly is called below Correct 8.9% of the time. That's the two disagreeing, as section 6 says they do, not a mistake found in you. The last row is a check that the grade reads the solve it's drawn from.

**The other way, not built [M].** With your raise buttons at the solve's size wherever the line is on its tree, coverage on the charts would be 96.1% (first in and facing an open 100%, facing a 3-bet 59.2%, a 4-bet 8.4%, SB 98.6%, BB 92.7%). It would change what you play: a blind's raise to 12bb isn't the chart's, and the flop library's lines are kept by size, so those hands would leave the library for live solves.

**The browser's path.** The stored files in `web/public/solver/pf/` are byte-identical to `solver/gto/static/pf/`, and both are in the manifest. Natively, with `sys.platform` set to `emscripten` and `js.siteFetch` reading the site's folder, `Advisor.advise` loaded each file once, 0.3 s the first time and 0.5 ms a node after, and answered `{study: "node"}` for both games and `pf_unsolved` for another game, which Practice takes as a refusal. Those answers went through the real `SolverClient` in the tests (`pfGrade.test.ts`, on `web/src/test/fixtures/pf_nodes.json`) and came back `preflop-solve`.

**Not established.** No browser or real worker has run this yet, and Pyodide's load time isn't measured. No fuller model checks a verdict: nothing here says a grade by the solve is better for you than the chart's, only what each one is. A class's EV doesn't tell its combos apart. The coverage is of the charts' lines as they stand, and moves if the charts or the tree do.

| A session's numbers | How they're kept |
|---|---|
| The score strip | Best or Correct and EV lost as ever, plus a line with each basis's own count |
| History's streets | A street graded both ways has a row a way, so preflop by EV and by frequency are two rows |
| History's session rows | A figure a way, as the lifetime totals below; a session from before that mixes ways shows only its count |
| By seat, by pot, trends | Already a row a basis |
| Lifetime totals by kind and by pot | **Split, 2026-11-06**: a figure a way, by EV, by the preflop solve, by frequency, with no share or EV lost across them. Decisions from before the split was kept that mix ways stand apart, in no figure, with a count. Before this, the share spanned both bases and EV lost added preflop-solve bb to postflop solves' bb |
| Review | A miss by the solve is its own record, retried against the solve or refused in words; a chart's is retried against the chart |
| Analyze's kept hands | A kept hand is its history: Analyze grades its preflop against the charts by frequency, under that label, whatever graded it at the table |

### 18.1 The solve's raise sizes, and Analyze, 2026-11-06

This supersedes "The other way, not built" above and the "Analyze's kept hands" row of the last table. Both stand as what was true on 2026-11-05.

**The option.** A second tick box, off by default and shown only while the first is ticked: "Offer the solve's raise sizes" (`pfSizes`, `web/src/features/practice/pfGrade.ts` `pfReadAt` with `ownSizes`). Where the node answers and your options are the solve's in kind (raise, call, fold, whatever their sizes), your buttons are the solve's and the decision is graded by it. Anywhere the solve wouldn't grade the spot, the chart's size and the chart's grade stay, with why, so a button never carries a size nothing can grade. The rule is still settled before you choose, and it's the same rule on a retry, in Analyze and in the coverage script.

**Raises are kept to the cent.** Of the tree's raise sizes (opens 2.5, 3; 3-bets 7.5, 10, 12, 12.5, 14.5, 17; 4-bets 17.25, 23, 24.75, 27.6, 28.75, 33, 33.35, 39.1, 39.6), most 4-bets aren't on the table's half big blind. Rounded, a 17.25bb raise would be a size the solve has no EV for, and the line would leave its tree at the very decision graded. So a solve-sized raise is recorded as it stands (`practice.ts` `moveOfOption` with `exact`), which only happens with this option on; the table's half big blind still rounds everything else, a chart's answer at the same table included. These moves go through the kept hand and the hand history (`history.test.ts`, 17.25, 27.6 and 33.35bb).

**The cost, said on the form.** The flop library's lines are kept by size (`solver/gto/flop_library.py`: a blind's 3-bet is `r10`), so a blind's 3-bet to 12bb is not on one, and that hand's flop is answered by a live solve. Read from the keys, not timed here: how much slower a session is with the option on isn't measured.

**Coverage [M], 2026-11-06.** `scripts/pf_practice_coverage.py --own-sizes`, native Python, 30,000 hands on the same seed as above, routed through `slot.sh`. "--own-sizes" was tightened for this: it used to answer the spot and still play the rounded size, and used the solve's size at spots the solve couldn't grade; now each raise is at the size the app plays and only where the app plays it, so a line goes on from the right chips. The 96.1% above came from the older form. Measured again this way, on the charts, it's 96.2%, so that figure held.

| You play | Decisions | Answered by the solve | The line left the solve's sizes | Class folded in the solve | Other options, rough, or off the tree |
|---|---:|---:|---:|---:|---:|
| The charts | 30,625 | 96.2% | 3.4% | 0.3% | 0.1% |
| At random | 32,765 | 89.5% | 7.4% | 2.7% | 0.3% |
| The solve | 30,539 | 96.8% | 3.1% | 0.0% | 0.2% |
| The charts, 5% capped at 3bb | 30,625 | 96.2% | 3.4% | 0.3% | 0.1% |

1,151 of 29,371 hands with a decision (3.9%, on the charts) had at least one the solve couldn't grade, against 30.8% without the option. Most of what's left isn't your size at all: the opponents stay the charts', so a 3-bet from a blind is to 10bb and the line has left the tree before you act. That's where it stays low:

| Spot | Share of decisions | Answered | | Seat | Answered |
|---|---:|---:|---|---|---:|
| First in | 50.8% | 100.0% | | UTG | 97.9% |
| Facing an open | 40.8% | 100.0% | | HJ | 97.1% |
| Facing a 3-bet | 7.7% | 59.2% | | CO | 96.0% |
| Facing a 4-bet | 0.6% | 8.4% | | BTN | 94.3% |
| Facing a 5-bet or more | 0.1% | 27.3% | | SB | 98.7% |
| | | | | BB | 92.7% |

The grades, of the decisions it answered:

| You play | Best | Correct | Inaccuracy | Mistake | Blunder | EV lost a decision |
|---|---:|---:|---:|---:|---:|---:|
| The charts | 88.5% | 0.3% | 1.9% | 6.2% | 3.0% | 0.0272bb |
| At random | 43.8% | 0.3% | 2.4% | 10.5% | 42.9% | 0.4318bb |
| The solve | 99.7% | 0.3% | 0.0% | 0.0% | 0.0% | 0.0001bb |

These aren't comparable row for row with section 18's grades table: this one also counts the blinds' 3-bets and the spots they lead to, where the charts and the solve play differently, so a chart player's EV lost by this measure goes up (0.0167bb to 0.0272bb a decision). That isn't play getting worse.

**The rule checked across the two languages [M].** Four runs dumped each decision with the worker's own answer (`Advisor.advise` with `study` and `preflop_solve`): 3,701 decisions at random, on the charts and on the solve, raked and unraked, with and without the option. The TypeScript `pfRead` and `optionsAt` gave the Python's verdict and the Python's raise size on every one: 0 disagreements. That was a throwaway script, not a test in the repo.

**Analyze.** Analyze now asks the stored solve (`web/src/features/analyze/grading.ts`), reading the same file the table does and never running one, for a 6-max 100bb hand of equal stacks with no ante or straddle, and no rake or 5% capped at 3bb. On a screen each graded preflop decision says `preflop solve` or `charts`, and the report keeps the two as separate rows, never added: basis, situation, frequency, leak and comparison.

- A kept Practice hand reads the spot by the table's rule, at the sizes that hand was played at, so a decision the table graded by the solve gets the same grade. It's kept whether the session offered the solve's sizes (`setup.pfSizes`).
- A hand from a Practice session without the option is read the same way, so its decisions can be the solve's in Analyze though the table graded them by the chart. Each says which.
- A site's hand has no buttons, so it's the move made: on the tree at the tree's size, the solve; a raise of another size, the chart, saying why. A history says no rake percentage or cap, so a site's hand is asked as the game with no rake, and each decision says that in its note.
- Anything else is unchanged: one question, the chart's answer, as before, tournaments included. A chart's grade kept from before is asked again once in a stored game; it then either takes the solve's grade or says why not.
- Where the file can't be read the chart's grade stands, with why, and that reason is kept, so that decision isn't asked again by itself.

**Not established.** No browser has run the option, the Analyze change or the link question: browser steps 7h and 7i are written and unrun at the time of this note. Nothing here says a solve-sized raise is better for you than the chart's: the verdicts above are the class-level model's. The Analyze parity is tested against the fixture nodes and the rule above, not over played sessions. Analyze's EV lost in a report says how much of it is the preflop solve's, but a session's trend and a hand's total add it to what a solve said after the flop.

### 18.2 Nothing adds unlike grades (2026-11-06)

The owner asked for EV and frequency to stay apart, and for preflop-solve bb never to be added to postflop bb. Where that now holds:

| Where | What it shows |
|---|---|
| History, rows by kind, pot and session | A figure a way: by EV, by the preflop solve, by frequency |
| Practice's score and its table rail | The same, once a session has been graded more than one way; one rate only where one way graded everything |
| Analyze's summary, Winnings, the Plan's cost of a leak | EV lost by a solve of the spot, and by the preflop solve, each on its own |
| Analyze's report tables, by seat, street, spot and the rest | One row where one way graded it; otherwise a figure a way under the row, and no share or EV lost for the row as a whole |
| The JSON export's summary | The two EVs in separate fields |
| A leak drill's score line, and its row in History | One line where one way graded it; otherwise a figure a way. Picks kept before this that mix ways are counted apart |
| The Plan's order of leaks | By EV lost to a solve of the spot, then by EV lost to the preflop solve, then by frequency. The two are never added or weighed against each other |
| Analyze's EV-lost filter | A hand passes if either kind alone reaches the step |

Practice's stored and live drills need no split: a stored drill's score covers one street, by EV on the flop and by mix on the
turn, and a live drill refuses an answer without EVs. One place still puts the kinds side by side: "The most EV lost" ranks single
decisions of both kinds, each labelled, with nothing added. A leak drill graded only by the preflop solve and kept before this
still reads as plain EV.

### 18.3 The stored grid: 2 to 6 players, 20 to 200bb (2026-11-10)

Upstream stores two games (6-max 100bb, unraked and 5% capped at 3bb). Lizard now stores 108 more beside them: 2 to 6 players
at 20, 25, 30, 40, 50, 60, 80, 100, 125, 150 and 200bb, equal stacks, no ante or straddle, the engine's sizes, unraked and
5% capped at 3bb (`engine/pf_stored.py`). Wherever section 18 says "the stored game", it now means any of the 110.

**What they are.** The same model and the same solve as upstream's two: `pf_study.Spec(players, stack, rake)`, pf_game's
DCFR over the 169 classes for `STORED_ITERS` (1,500) iterations, packed by `pf_study.pack` with the stored (quantized)
strategy's exploitability in the header. Built by `scripts/pf/build_stored.py` into `engine/pf/`, one thread, through the
shared CPU slot, in 49 minutes in all (heads-up under 1 s a game, 6-max up to 212 s). 1.1 MB in all, 0.7 KB to 83 KB a
file. Each game's line is in `engine/pf/built.jsonl`.

| Players | Games | Stored strategy from equilibrium, mbb/hand a seat | Longest build |
|---|---:|---|---:|
| 2 | 22 | 0.05 to 0.22 | 0.8 s |
| 3 | 22 | 0.05 to 0.70 | 2.1 s |
| 4 | 22 | 0.09 to 1.10 | 12 s |
| 5 | 22 | 0.13 to 1.34 | 92 s |
| 6 | 20 | 0.12 to 1.26 | 212 s |

Every one is under the 1.5 mbb a live solve stops at (`TARGET_MBB`), as `scripts/engine/test_pf_stored.py` checks, with
each file unpacked against its own game's tree. That is distance from equilibrium **in the model's own game**. Nothing here
measures the model against a fuller solve at these depths and table sizes. Section 6's 2.4 to 3.0 points from published
spots was measured at 6-max 100bb only, and the realization model's depth factors (`pf_study.DEPTH_SCALE`) were fitted at
20, 40, 100 and 200bb. 25 to 150bb are interpolated between those.

**How the worker gets them.** `solver/` is untouched. `engine/pf_stored.py` adds the keys to `pf_study.STORED` and, natively,
reads the files from `engine/pf/`. The worker imports it once at start (a build-time edit declared in `solver/UPSTREAM.json`),
and `scripts/build-solver-assets.mjs` copies the files to the site's `pf/`, where the worker already fetched upstream's two.
They come down only when a game is asked for. The bundle's version now hashes every stored file, so a rebuilt solve is a new
version in a grade's stamp. The page's list (`web/src/solver/pfStored.ts`) is held to the Python grid and to the files by
`pfStored.test.ts`, so the page never offers a game the worker would answer `pf_unsolved`.

**Where it's used.** The same three places, through the same gate (`practice.ts` `pfBlocked`):
- Practice's "Grade preflop by the preflop solve", now offered at any stored game, and refused elsewhere naming the nearest
  stored depth;
- Analyze, for a hand of equal stacks at a stored game;
- a saved setup that carries the option.

Study's Solver source answers these at once rather than solving. The opponents still play the charts, and every grade is
labelled the class-level model.

**On by default, 2026-11-10 (owner's decision).** Practice's box starts ticked wherever the game is stored: the session the
page deals on load (6-max 100bb), every New session form, and a setup link (which carries no grade of its own). A box taken off
is kept off for that session (`pfSolve: false`). A saved scenario keeps what it was saved with, so one saved before this, without
the option, is still graded by the charts. Nothing about the grade changed, only who sees it without asking: the same
class-level model, the same rule, the same 30% of 6-max 100bb decisions it can't answer, which keep the chart's frequency grade
and say why. Analyze is unchanged (its own box, `grading.ts`).

**Coverage [M], 2026-11-10.** `scripts/pf_practice_coverage.py`, now with `--players` and `--stack`. Native, 5,000 hands a game
on the section's seed, you playing the charts, unraked:

| Game | Answered | First in | Facing an open | Facing a 3-bet | With the solve's sizes | EV lost a decision (sizes on) |
|---|---:|---:|---:|---:|---:|---:|
| Heads-up 100bb | 82.2% | 78.4% | 89.8% | 79.7% | 95.8% | 0.055bb |
| 3 players 50bb | 64.5% | 100% | 24.3% | 18.3% | 92.3% | 0.047bb |
| 4 players 40bb | 67.0% | 100% | 31.5% | 44.7% | 67.0% | 0.024bb |
| 5 players 25bb | 83.9% | 100% | 67.4% | 60.1% | 83.9% | 0.021bb |
| 6 players 60bb | 69.7% | 100% | 48.4% | 0.0% | 90.7% | 0.021bb |
| 6 players 150bb | 71.0% | 100% | 48.1% | 3.5% | 96.0% | 0.031bb |
| 6 players 200bb | 70.7% | 100% | 48.4% | 3.9% | 95.6% | 0.031bb |

The deep 6-max games behave as 100bb did: the blinds' 3-bet size is most of what's refused, and the solve's sizes take it to
about 96%.

**At 25 to 60bb the sizes don't help.** Most refusals there are your options differing in kind. Facing an open, the chart's
table offers all-in, call or fold, and the solve's tree offers a raise to 12bb (or 14.5bb), call or fold. At 4 players 40bb that
is 68.5% of the decisions facing an open, and at 5 players 25bb 32.6%. The rule doesn't score a jam against a raise, so these
stay on the charts by frequency and say why. Facing a 3-bet at 6 players 60bb nothing is answered: the 4-bet is a raise to
17.25bb in the tree and an all-in at the table. A tree with a jam in the 3-bet's place at those depths would be another model,
and it isn't built.

Heads-up first in is 78.4% without the sizes because the small blind's chart open is not the tree's 3bb open.

**Not established.** A browser checked one game: Practice at 4 players 40bb, two preflop decisions graded by the solve, the
badge's 1.03 mbb/hand matching `4max_40bb.bin`'s and not the 6-max file's (`web/e2e/qa.e2e.ts` 7j). The other 106 are checked
natively, by the file test and the coverage runs above. Raked games' coverage wasn't measured separately (at 6-max 100bb it
matched the unraked game's to the decimal).

### 18.4 Lizard's preflop solver: calibrated flop values, own stacks, 7 to 9 players (2026-11-11)

Every preflop solve request (Study's Solver source, and Practice's and Analyze's grade by the preflop solve) now goes to
`engine/pf_solve.py` instead of upstream's `Advisor._study_pf`. This is a build-time edit of the worker, declared in
`solver/UPSTREAM.json`; `solver/` is untouched. A tournament's request (payouts or bounties) still goes to the Advisor,
which refuses it as before. The solver is still a class-level model: the same 169 classes, the same DCFR, and flops
valued by a realization model, not solved. It differs from upstream's in three ways.

1. **Calibrated flop values** (`engine/pf_model.py`). Upstream's library model gives each heads-up flop's share of the
   pot per class pair. On top of that, ten corrections are fitted per pot type:
   - a constant share moved between aggressor and caller (in or out of position);
   - a scale on the edge over all-in equity;
   - the river correction's weight in single-raised and 3bet pots.

   The fit is to the published 6-max 100bb solves in `solver/tests/preflop_refs.py`: the 26 certain spots, at their rake
   of 5% capped at 4bb. The method is one-at-a-time perturbations (11 solves), a ridge-regularised Gauss-Newton step,
   and a verifying solve at the result (`scripts/pf/calibrate.py`; its 18 runs in `scripts/pf/calib_runs.jsonl`). The parameters and what they were measured at are in
   `engine/pf_calib.py`, which is generated. With the default parameters, the model is upstream's exactly
   (`scripts/engine/test_pf_engine.py`).
2. **Each seat's own stack** (`engine/pf_engine.py`):
   - a raise is capped at the deepest stack still able to call it;
   - a shorter stack calls all-in for less;
   - pots are split into layers (main, side, an uncalled excess back to its owner);
   - each heads-up flop is valued at its effective depth.

   With every stack equal, the tree and every terminal value are pf_game's (tested to 1e-9). A heads-up game is zero-sum
   to the chip. A seat covered by everyone plays exactly the game at its own depth.
3. **7 to 9 players.** At most two players see a flop, and nobody cold 4bets or cold-calls a 3bet. That keeps 9-handed
   at 4,795 nodes (6-max upstream: 11,010) and about 70 s to its target natively. Answers there say so (`pf_limits`, in
   the provenance line).

The payoff is pluggable (`pf_engine.ChipPayoff`; a nonlinear payoff gets exact side-pot handling), for an ICM payoff
later. Nothing here uses one.

**Against the published solves [M].** These are `pf_equilibrium.report`'s mean absolute error, in points, over every
published action of the 26 certain spots, as section 6 and docs/research/03 §4 measure it. Spots out means outside
their tolerance. The 15 hand facts were never fitted. Every row is solved for 700 iterations, except the two stored files
(1,500).

| Model | Rake | Mean error | Spots out | Hand facts off |
|---|---|---:|---:|---:|
| Upstream's, stored file as shipped (`6max_100bb_r5c3`) | 5% cap 3bb | 2.99 | 16 / 26 | 12 / 15 |
| Upstream's, solved at the references' rake | 5% cap 4bb | 2.85 | 16 / 26 | 11 / 15 |
| **Calibrated (adopted)** | 5% cap 4bb | **2.37** | **14 / 26** | **10 / 15** |
| Calibrated, stored file as shipped (`lz1_6max_100bb_r5c3`, 1,500 iterations) | 5% cap 3bb | 2.49 | 13 / 26 | 10 / 15 |
| Calibrated, held out (each half of the spots scored in the solve fitted on the other half) | 5% cap 4bb | 2.51 | 13 / 26 | — |
| Preflop charts (`gto/preflop.py`, for comparison) | 5% cap 4bb | 0.96 | — | — |

By kind of spot, upstream's model → calibrated:
- opens: 4.54 → 3.52 points (6 of 7 out either way);
- facing an open: 1.87 → 1.57 (5 → 4 out);
- facing a 3bet: 3.42 → 2.91 (5 → 4 out).

The largest moves:
- BTN opens 36.7% → 40.8% (published 43.7%);
- BB facing the SB's open calls 26.6% → 35.4% (33.8%) and 3bets 24.2% → 19.2% (16.2%);
- CO facing the BTN's 3bet calls 11.9% → 18.2% (16.9%);
- SB facing the BB's 3bet calls 14.7% → 19.7% (21.4%).

One hand fact came in: UTG opens AJo/KQo (67% → 100%). None went out. UTG's 44 moved 34% → 75%, still short of the
95%+ wanted.

What it doesn't fix:
- Opens are still 3–4 points tight from UTG to CO.
- Openers still 4bet too much against a 3bet.
- The facts that need a mixed hand stay pure (A5o 3bets, Ax 4bet bluffs, 22 from UTG, A4o on the BTN). A class-level
  model with one value a class pair plays those pure.

The held-out error is the honest figure: about a third of a point better than upstream's model, not a solve's accuracy.
The charts stay closer to the published solves (0.96), so the charts stay the default everywhere. The Solver source is
still offered and still labelled approximate.

**Tried and not adopted.** Valuing classes outside a library spot's range by a smooth fit of the range's own values
(`ext`, in place of upstream's measured model joined at the range's edge). It fixes the BTN's A2o (100% → 0%) and cuts
spots out from 16 to 12. But the mean error stays at 2.85 points, and it breaks three facts that held (BB calls A2s,
UTG flats QQ facing a 3bet, BB 3bets JJ+). The code stays (`Params.ext`, off).

**Not measured.**
- Every reference is 6-max 100bb. The corrections are applied unchanged at other depths and table sizes, on top of
  upstream's depth factors (`pf_study.DEPTH_SCALE`, fitted at 20, 40, 100 and 200bb).
- Nothing measures the unequal-stack or 7–9 player games against a fuller solve. They are the same model on a correct
  tree, nothing more.
- A sanity check, not a reference: heads-up 100bb, the SB raises 60.5% and limps 36.8% (upstream's model: 49.6% and
  48.6%), and the BB facing a 2.5bb open folds 27.2%.

**The stored grid.** It holds the same 110 games as section 18.3 (2 to 6 players; 20 to 200bb; equal stacks; no rake
or 5% capped at 3bb), rebuilt with this model by `scripts/pf/build_stored.py --engine` into `engine/pf/lz1_*.bin`. The
lines are logged in `engine/pf/lz1_built.jsonl`. The build took 63 minutes of one core through the shared slot.

Each file stores the strategy as the page reads it, quantized, with its exploitability in the header:

| Players | Games | mbb/hand a seat | Longest build |
|---|---:|---|---:|
| 2 | 22 | 0.04 to 0.22 | 1 s |
| 3 | 22 | 0.04 to 1.03 | 4 s |
| 4 | 22 | 0.08 to 1.60 | 20 s |
| 5 | 22 | 0.13 to 1.65 | 84 s |
| 6 | 22 | 0.15 to 1.50 | 422 s |

The grid is 110 files, 1.18 MB. Six games were over the 1.5 mbb target at 1,500 iterations: 40bb at 4, 5 and 6
players, 5-max 50bb, and 6-max 150 and 200bb. They were re-solved at 3,000 iterations (`engine/pf_solve.STORED_ITERS_OF`;
a stored solve says that count). Four came under the target. 4-max and 5-max 40bb level off at 1.60 and 1.65 mbb.
Unquantized it is the same: 1.69, 1.65 and 1.60 at 750, 1,500 and 3,000 iterations, so quantization isn't the cause. A
live solve stops these by its stall rule too. Their headers carry the figure shown.

Unraked, the shipped 6-max 100bb file scores 7.79 points against upstream's 7.06 (23 and 25 spots out). The references
are raked (5% capped at 4bb), so the calibration was fitted to the raked game; an unraked game is measured only against
them, and there it is further off. No unraked references are in the repo.

Upstream's 108 files (`engine/pf_stored.py`) stay in the repo and the worker still loads their list. Nothing asks for
them now, because every chip-game preflop request goes to `engine/pf_solve.py`. They can go once the ICM work no longer
needs `pf_study`'s stored path.

The old and new files are not two answers to one game: the keys differ (`lz1_` prefix), so a browser's cache
(`lizard-pf`), a grade's stamp and the site's `pf/` never mix them. The bundle's version hashes every file, so this is
a new version.

**Checked in a browser** (local dev server, 2026-11-11), Study's Solver source:
- **3 players, BTN 40 / SB 18 / BB 60bb.** Upstream refused unequal stacks. Offered as about 5 s; solved to 2,000
  iterations at 0.22 mbb/hand. The BTN opens 33.3%. The SB facing the open goes all-in 19.0%, calls 4.5% and folds
  76.5%.
- **9 players, 100bb.** Offered as about 2 minutes; solved to 500 iterations at 1.10 mbb/hand in about 80 s. UTG opens
  9.0%. The line states the tree's limits.

Nothing else was clicked through: Practice's and Analyze's grade use the same request, and their own e2e steps weren't
re-run.

### 18.5 Tree options, a memory cap, and the charts' 3bet size for grading (2026-11-13)

Four things, measured apart: what the tree can now be asked for, how big a tree a browser is allowed to solve, how much
of a 6-max session the grade can put an EV on, and what the charts' 3bet size costs in accuracy.

**The tree's options** (`engine/pf_solve.py` `Spec`, `spec_of`; `engine/pf_engine.py` `build`). Each is off by default,
so every stored game and every number measured before this section is unchanged (an engine test asserts the default
trees still have 11,010 nodes at 6-max and 4,795 at 9-handed, and that a default switch leaves the key alone):

| Option | `pf_tree` | In the link | What it adds |
|---|---|---|---|
| Limps from any seat | `open_limps` | `pfs=L` | Any seat may limp first in or over-limp. A raise over limpers goes to the open plus 1bb a limper; the big blind checks or raises to 3.5bb (plus 1bb a limper past the first). Never with a straddle; heads-up it is ignored (the small blind's complete already is the first-in call) |
| Opens by position | `opens` | `pfs=o.UTG:2.2` | That seat's own first-in raise, 2 to 5bb. An open equal to the table's default is dropped, so it never makes a new key |
| Up to three see a flop | `flop3` | `pfs=f3:1` / `f3:0` | On up to 6 players, off from 7 |
| Cold calls of a 3bet, cold 4bets | `cold` | `pfs=cold:1` / `cold:0` | On up to 6 players, off from 7 |

Each has its own key suffix (`_L`, `_o{POS}{v}`, `_f3`/`_f2`, `_c1`/`_c0`, written only where the value isn't that table
size's default), its own words in the game's label and in `pf_limits`, and a note in the answer's `pf_tree`, which
Study's provenance line repeats. No stored game carries any of them, so each solves live in the browser.

What they cost in tree size (nodes, the figure the memory estimate is built on):

| Players | Default | Limps | 2-way, no cold calls | 3-way flops | Cold calls | Both |
|---|---:|---:|---:|---:|---:|---:|
| 6-max | 11,010 | 28,947 | 1,135 | — | — | — |
| 7 | 1,979 | — | 1,979 | 6,585 | 20,773 | 30,667 |
| 8 | 3,177 | — | 3,177 | 12,389 | — | 75,321 |
| 9 | 4,795 | — | 4,795 | 21,385 | 109,179 | 168,526 |

**The memory a solve needs, and the cap.** Peak resident memory was measured natively over building the game, iterating
and the exploitability check: 6-max (11,010 nodes, 6 seats) 749 MB, 9-handed (4,795 x 9) 588 MB, 4-max (764 x 4) 138 MB.
Fitted, `MB = 90 + 0.0118 x nodes x seats` (`MB_BASE`, `MB_PER_WORK`), which is within 20% of all three (an engine test).
`pf_unsolved` now carries `estimate_mb`, `nodes` and `max_mb`. The worker refuses outright, with `pf_none` and the
reason in words, a tree estimated past 2,048 MB when it is running in a browser (`MAX_MB_BROWSER`: Pyodide's heap is
32-bit); natively nothing is refused. On top of that the page holds a solve to a per-device cap
(`web/src/features/study/pfCap.ts`): a quarter of `navigator.deviceMemory` up to 2,048 MB, 1,024 MB where the browser
reports no memory (Safari, Firefox), 768 MB on a touch device. Over the cap the panel says how much the tree needs,
what the cap is and why, what to take off, and offers the charts instead; there is no Solve button.

The estimate is the tree's, not a measurement of that tab, and a browser's own limit is not `navigator.deviceMemory`:
a tab can be killed well under the cap, and a device with no report may hold more than 1,024 MB. The cap is a guess
sized to be safe, not a promise. Nothing here was measured in a browser other than Chrome.

**How much of a 6-max session the grade can put an EV on.** `pfGrade.ts` reads only a spot whose chips, options and
sizes are its own. The charts' blinds 3bet to 4x the open (10bb over 2.5bb) and the solve's tree raises 4.8x (12bb, the
published solves' size), so most blind 3bet lines were refused and kept the chart's frequency grade. Each 6-max game is
now stored a second time at `blind_3bet` 4 (`engine/pf/lz1_6max_*_blind_3bet4.bin`, 22 files: 11 depths, raked and not),
and Practice's and Analyze's grade asks for that one at 6 players in a cash game (`pfStored.ts` `pfGradeSizes`). Study
still solves the tree's own 4.8x.

The 22 files were solved the same way as the rest of the grid (1,500 iterations), and 21 of them land between 0.35 and
1.44 mbb/hand a seat. One doesn't: 6-max 40bb at the 4x 3bet levels off above the grid's 1.5 target, at 1.793 mbb after
1,500 iterations, 1.759 after 3,000 and 1.745 after 6,000, which is what is stored. Its own-size twin stops at 1.496.
The 4x 3bet puts more of the tree in 3bet pots at 40bb, where a class-level model's flop values are furthest from a
solve, and doubling the work moves it 0.014; a live solve's stall rule would stop there too. It is the only file in the
grid above 1.65, and the figure is in its header where the page reads it.

Measured on 30,000 hands a run (`scripts/pf_practice_coverage.py`, now on Lizard's engine, `--chart-sizes` for the
after), 6-max 100bb, you playing the charts:

| | Decisions answered | Hands holding one it can't grade | First in | Facing an open | Facing a 3bet | SB | BB |
|---|---:|---:|---:|---:|---:|---:|---:|
| Before | 70.2% | 30.8% | 100% | 46.7% | 3.9% | 23.4% | 12.0% |
| After | 93.0% | 7.3% | 100% | 99.0% | 21.1% | 91.2% | 81.8% |

Raked (5% capped at 3bb) the same: 70.2% to 93.0%. Playing at random, 65.6% to 86.3%; playing the solve itself, 70.7%
to 93.3% (that last row is a check that the grade reads the solve it is drawn from: 99.7% Best).

What is still refused is mostly 4bet sizes: the chart 4bets to 20bb where the tree raises to 17.25bb (1,025 of the
2,133 remaining), then 17 against 17.25 (285) and 25.5 against 23 (264). Facing a 3bet is still only 21.1% answered.
A grade that allowed a size within some tolerance instead of exactly would answer more; it isn't built, because the EV
read would then be another spot's.

**What the chart size costs in accuracy.** Both games solved 700 iterations at the references' rake and scored the same
way as section 18.4 (`scripts/pf/measure_tree.py`):

| Game | Mean error | Spots out | Facts off | mbb/hand |
|---|---:|---:|---:|---:|
| The tree's own 4.8x (reproduced) | 2.37 | 14/26 | 10 | 1.38 |
| The charts' 4x | 3.16 | 15/26 | 10 | 1.10 |

By kind: opens 3.52 to 3.36, facing an open 1.57 to 1.59, facing a 3bet 2.91 to 4.89. The whole rise is in three spots
where the reference's opener faces a 12bb blind 3bet and the chart-sized game's faces 10bb (CO vs BB 1.13 to 5.31, BTN
vs SB 2.23 to 6.64, BTN vs BB 2.92 to 7.77). That is the two games differing, not the model getting worse: a 10bb 3bet
is a different spot, and the published solves hold no 10bb one to compare with. It is why Study keeps the 4.8x tree,
and why the grade's label is unchanged: both are the calibrated class-level model, APPROXIMATE.

**Checked in a browser** (local dev server, 2026-11-13), Study's Solver source:
- **3 players, BTN 25 / SB 40 / BB 40bb**, set in the new Tree form (the link carries `stacks=BTN:25`). Offered as about
  5 s and about 93 MB; solved to 2,000 iterations at 0.46 mbb/hand, the BTN raising 41.1% first in. The line reads
  "each seat's own stack (side pots; not measured against a fuller solve)".
- **9 players, 100bb, 3-way flops and cold calls on.** Refused, as it should be: "This tree needs about 17,987 MB to
  solve, more than 2,048 MB on this device (a quarter of the 16 GB this browser reports)", with the charts offered.
  Counting that 168,526-node tree took about 15 s before the refusal.
- **7 players, 100bb, 3-way flops on.** Offered as about 2 minutes and about 634 MB, so the fuller 7-handed tree does
  fit a desktop tab. It was not solved: a 2-minute browser solve wasn't run while the machine's library builds were
  using it, so nothing is measured about a 7-handed 3-way-flop solve's accuracy.

Not done: no straddle from a seat other than UTG, no 5bet rules, and the limp and per-position-open trees are not
measured against the published solves (none of them has limps or uneven opens, so there is nothing there to measure
against). A limped 3-handed 40bb game converges under 1.5 mbb/hand in 1,500 iterations, which is all that is claimed.

### 18.6 Hands past a library range's edge: QTo opened over QJo (2026-11-16)

**The report.** The Solver source's HJ first-in range at 6-max 100bb opened QTo 97% and folded QJo 100%. That
ordering is implausible: QJo has more equity than QTo against almost any range, and its kicker is higher and more connected.

**What it wasn't [V].** The page showed the solve exactly. The stored `lz1_6max_100bb` answered QTo raise 97% at EV
0.000bb and QJo fold 100% with a raise EV of −0.043bb, and the grid draws those numbers unchanged: cells are keyed by
class name on both sides (`engine` `CLASSES`, `web/src/engine/nlhe/cards.ts` `classLabel`), with no numeric index to
go wrong. Each offsuit class holds exactly its 12 combos (`gto.pf_classes`: 78 offsuit classes of 12, 78 suited of 4,
13 pairs of 6, 1,326 in all). Equity against a random hand is right (QJo 56.4%, QTo 55.7%). The solve was converged:
1.17 mbb/hand a seat, with the node's regret 0.

**The cause [V].** The flop values. A preflop class meets a flop at a share of the pot taken from the flop library
(`pf_game.LibraryModel`), which measured only the classes inside each spot's own range. In `srp_hj_bb`, HJ's library
range holds QJo but not QTo. Upstream valued a class outside the range by its measured model's excess over equity,
shifted to meet the library's values at the range's weakest classes. That join ran high just past the edge. At the
calibrated corrections, against the BB's library range, QJo met 0.535 of the pot and QTo 0.580, though QTo has less
equity (0.499 against 0.515). Against the CO the figures were QJo 0.338 and QTo 0.412. Opening QTo was simply the best
response to those values.

**The same fault elsewhere [V].** A dominance audit of every first-in range in the 6-max 100bb games (raked, unraked
and chart-sized) flagged a better hand folding while a worse one raised. The clear cases all had the worse hand just
outside the library range and the better one inside:
- HJ: QTo over QJo and KTo;
- CO: A4o over A5o, Q9o over QTo and K9o;
- BTN: A2o over A3o, Q7o over Q8o and K7o;
- SB: K6o over K7o.

Over every library spot, 40 classes outside a range met more of the pot (by over 0.005) than the class with the next
better kicker inside it.

The audit also flagged connectors raised over one-gappers, like 65s over 75s, 98s over T8s and 64s over 74s. Those
are inside the library's measured ranges, and a real solve opens connectors over gappers too, so they are not taken as
faults.

**The fix [V].** `ext = 2` (`pf_model.LowerEdgeLibraryModel`) values a class outside a spot's range at the lower of
upstream's join and the smooth fit that section 18.4 tried as `ext = 1`. The fit is a nearest neighbour of the same
shape inside the range, moved by a fit on hand shape and equity. Inside the range nothing changes. Against the BB,
QTo now meets 0.505 of the pot, below QJo's 0.535; against the CO, 0.310 against 0.338. Over every library spot, 7
classes outside a range still beat their better kicker, all by 0.016 of the pot or less, and 5 of them are ace-wheel
hands (A2o, A4o).

**Against the published solves [M]**, measured as section 18.4: 26 certain spots at their rake, 700 iterations
(`scripts/pf/calibrate.py eval`, runs in `scripts/pf/calib_runs.jsonl`). The ten corrections were not refitted.

| Model | Mean error | Spots out | Hand facts off |
|---|---:|---:|---:|
| Upstream's | 2.85 | 16 / 26 | 11 / 15 |
| Upstream's with the lower edge (nothing else) | 2.69 | 13 / 26 | 10 / 15 |
| Calibrated, `ext = 0` (lz1, as shipped until today) | 2.37 | 14 / 26 | 10 / 15 |
| Calibrated, `ext = 1` (the smooth fit alone) | 2.30 | 8 / 26 | 11 / 15 |
| **Calibrated, `ext = 2` (adopted, lz2)** | **1.84** | **5 / 26** | 12 / 15 |
| Held out, `ext = 0` → `ext = 2` (each half scored in the solve fitted on the other) | 2.51 → 2.01 | 13 → 9 | — |

Two hand facts went out, and none that held came in:
- BB calls A2s against the BTN (99.7% → 0%);
- UTG opens KTo at most 25% (0% → 28.5%).

Two that were off moved most of the way: the BTN's A2o (100% → 13%, wanted at most 5%) and its A4o (0% → 38%, wanted
60%+). UTG's 44 went from 75% to 0%, wanted 95%+; it was off before too.

First-in opens at the references' rake, `ext = 0` → `ext = 2`: UTG 15.8% → 16.5%, HJ 19.0% → 21.5%, CO 25.5% → 29.0%,
BTN 40.8% → 43.3%, SB 49.1% → 46.5%. Section 18.4 found the opens 3–4 points tight from UTG to CO; these close most of
that.

**The model's key is now `lz2`** (`engine/pf_solve.MODEL_TAG`, `web/src/solver/pfStored.ts`), so no stored file,
browser cache entry or stamp mixes the two models' solves. The stored grid was rebuilt as `engine/pf/lz2_*.bin`
(132 games, 8,319 s of solving through slot.sh; every game within the StoredGrid bounds, the farthest 1.605 mbb
for lz2_6max_40bb_blind_3bet4 at 6,000 iterations and 1.257 mbb among the 1,500-iteration games). In lz2_6max_100bb
the HJ opens QJo 87% and folds QTo (98% and 0% with rake), and none of the audit's kicker pairs is inverted; what
the audit still flags is a lower card that is more connected (98s over T8s, 53s over 63s, A5o over A6o), as published
solves have it, and one plain oddity: the SB folds Q8o and raises J8o (no rake).

**Tests.** `scripts/engine/test_pf_engine.py` `RangeEdge`:
- no class outside a library range meets more of the pot than its better kicker inside it by over 0.02 (`ext = 0`
  fails this 20+ times);
- the stored 6-max 100bb game keeps the audit's pairs in order: HJ QJo ≥ QTo; CO QTo and K9o ≥ Q9o; BTN A3o ≥ A2o and
  Q8o, K7o ≥ Q7o; SB K7o ≥ K6o.

**Not done.** The ten corrections were fitted with `ext = 0` and not refitted at `ext = 2`; a refit might gain more.
Nothing here measures depths or table sizes other than 6-max 100bb, as section 18.4 says of the calibration. The
charts stay the default (0.96 points).

### 18.7 The opener facing a 3bet: hands out of order, too many 4bets (2026-11-16)

**The report.** The Solver source's 6-max 100bb game, raked (`lz2_6max_100bb_r5c3`), played UTG facing the BTN's
3bet out of rank order:
- pairs: QQ 4bet 100% and JJ called 100%, then TT 4bet 54% / called 33%, 99 4bet 15% / folded 85%, 88 called 66%, 77
  folded, 66 called 31%, 55 folded;
- suited hands: QJs and T9s folded.

It also 4bet too much and called too little against the published references (4bet / call, % of the opened range):

| Spot | lz2 | References |
|---|---|---|
| UTG vs BTN | 23.2 / 18.2 | 18.7 / 24.4 |
| HJ vs CO | 22.6 / 13.3 | 18.1 / 18.3 |
| CO vs BTN | 21.6 / 16.9 | 19.2 / 16.9 |
| CO vs BB | 14.2 / 17.5 | 9.6 / 22.4 |

UTG opened 16.6% against the references' 18.3%.

**Reproduced [V].** `scripts/pf/vs3bet.py --stored` on the lz2 file gives every figure above. It also measures the
opener facing a 3bet hand by hand, at all 15 seat pairs, against a full 6-max 100bb solve kept locally
(PokerData's, personal-use licence; read from `~/projects/poker/poker-reference`, never committed or shipped; this
section quotes only distances to it). Three measures:
- **Per-hand gap:** half the L1 distance of each class's 4bet/call/fold mix from the solve's, weighted by the solve's
  combos at the node.
- **Hands out of order** (`engine/pf_order.py`): a pair from 77 up, or a suited hand T-high or better with a 7+
  kicker, that continues (4bet + call) more than 20 points less often than a weaker hand of its family. The solve
  itself has none at any of the 15 spots. Below those families real solves aren't monotone (22 over 33-55, 66 over 77
  out of position, K6s and A5s as 4bet bluffs), so they are left out.
- **Totals:** the 4bet and call shares of the range, against the solve and against the published references.

lz2: gap 27.3 points, 7 hands out of order.

**The cause [V].** The per-class flop values in 3bet and 4bet pots are rank-sawtoothed by the flop sample.
- A class's value is measured over a sample of flops shared by every class, so a rank the sample deals more often
  lifts every hand holding it.
- `pf_eqr`'s per-class residuals, which value every 4bet pot and every class past a library range's edge, run 66
  −0.06, 55 +0.01, 44 −0.05, 33 −0.08, 22 +0.00 in every pot type and role.
- The library's three 3bet spots are 184 flops each, and every in-position 3bet pot uses BTN-vs-CO's. The caller's
  share there runs 99 0.372 < 88 0.395 and 77 0.349 < 66 0.392.
- The river correction (`advisor._river_fix`) adds a step of its own, from 0 at 77 to +0.1 at 66.

A class-level solve plays each class almost purely, so each step becomes a flip between neighbours: 88 calls, 99
folds.

**The fix [V].** `s2` and `s3` (`engine/pf_model.py` `smooth_shares`) smooth a 3bet / 4bet pot's share matrix along
each family of hands: the pairs, and the suited and offsuit hands of each high card by kicker. Each class's main
effect, meaning its mean excess over equity as aggressor and as caller, moves `s` of the way to its family's trend in
rank: a quadratic for 6 or more members, a line for 3-5. How a class does against one class rather than another is
kept. `s2 = s3 = 0.5`; the ten corrections are unchanged.

**Measured [M].** 700-iteration solves at the references' rake (5% capped at 4bb) and at 5% capped at 0.5bb
(`scripts/pf/calibrate.py eval --rakes "0.05,4;0.05,0.5"`). The references are the 26 published spots of section
18.4; gap, out-of-order and totals are the opener facing a 3bet as above. Rows are rakes 4bb / 0.5bb.

| Model | References: error / out (4bb) | Per-hand gap | Out of order | Totals vs the full solve | Totals vs published |
|---|---:|---:|---:|---:|---:|
| lz2 | 1.84 / 5 | 26.6 / 25.1 | 9 / 8 | 9.1 / 7.0 | 3.1 / 3.9 |
| **s2 = s3 = 0.5 (adopted, lz3)** | 2.01 / 6 | **25.9 / 24.6** | **3 / 3** | 9.2 / 6.8 | 3.2 / 3.9 |
| s2 = s3 = 1 | 2.18 / 7 | 25.7 / 24.4 | 4 / 7 | | |
| s2 = s3 = 0.25 | 1.87 / 7 | 26.2 / 25.0 | 5 / 4 | | |
| s3 = 0.5 alone | 1.83 / 5 | 26.6 / 24.9 | 5 / 5 | | |
| s2 = 0.5 alone | 1.91 / 5 | 25.6 / 24.5 | 5 / 8 | | |
| refit, vs-3bet shares weighted ×3 | 1.98 / 10 | 25.1 / 23.5 | 1 / 3 | 8.0 / 5.4 | |
| refit, weighted ×1 | 2.02 / 8 | 25.5 / 23.9 | 2 / 3 | | |

The refits (`calibrate.py fit --w3bet`) refit the ten corrections with the references' vs-3bet call and 4bet shares
weighted. They gain about a point of gap but put 8-10 of the 26 spots out of tolerance, and they don't hold out: each
half's fit at the looser ridges predicted the other half at 2.87-3.58 points. They weren't adopted.

lz3 holds out at 2.26 points against lz2's 2.01 and upstream's 2.85 (each half of the references scored in the solve
fitted on the other, `s` fixed). Hand facts off: 11 of 15 (lz2 12).

**The stored games, 1,500 iterations [V]** (`vs3bet.py --stored`):

| Game | Per-hand gap | Out of order | Totals vs the full solve | Totals vs published |
|---|---:|---:|---:|---:|
| 6-max 100bb, no rake: lz2 → lz3 | 25.7 → 24.6 | 12 → 3 | 6.5 → 6.1 | 3.5 → 3.8 |
| 6-max 100bb, 5% capped at 3bb: lz2 → lz3 | 27.3 → 26.7 | 7 → 4 | 9.2 → 9.8 | 3.1 → 3.8 |

No pair is out of order in either lz3 game. What remains is A9s continuing more than ATs facing a blind 3bet (and A8s
once, no rake).

UTG facing the BTN's 3bet in the raked game now plays:
- AA-QQ 4bet, JJ calls, TT 4bets 41% and calls 59%, 99-66 fold;
- AKs 4bets, AQs calls, AJs and ATs mix, A9s and KQs call.

**Not fixed [M]: the volume.** No correction or smoothing tried moves the 4bet share much. At 5% capped at 3bb, in the
three published spots where the opener has position against the 3bettor (UTG vs BTN, HJ vs CO, CO vs BTN), it 4bets
21-24% of its range where they 4bet 18-19%, and calls 12-18% where they call 17-24%. Against the blinds it is within
about 5 points. Rake moves it less than the full solve: from the 4bb cap to the 0.5bb cap its calls rise about 5
points, while the full solve (at 0.5bb) calls about 15 points more than the published ones (at 4bb). Part of that gap
is between those solvers, so it was not taken as a target.

So every node at or after a 3bet in Lizard's solve now says so. `engine/pf_solve.Solve.node` adds `pf_3bet` (the
text `AFTER_3BET`) when the line holds two or more raises. `web/src/solver/provenance.ts` `preflopSolveOf` marks the
node approximate with those words, and the label ends "· approximate".

**The model's key is now `lz3`** (`MODEL_TAG`, `web/src/solver/pfStored.ts`). The stored grid was rebuilt as
`engine/pf/lz3_*.bin` through slot.sh (132 games, 7,306 s of solving; every game within the StoredGrid bounds, the farthest 1.524 mbb
for lz3_6max_40bb_blind_3bet4 at 6,000 iterations and 1.149 mbb among the 1,500-iteration games).

**Tests.**
- `scripts/engine/test_pf_engine.py` `HandOrder`:
  - the smoothing flattens a sawtooth and keeps a trend;
  - smoothed, the pairs meet more of a 3bet pot by rank, and 77 over 88 in a 4bet pot is halved (unsmoothed:
    0.021 and 0.054 of the pot out of order);
  - the stored 6-max 100bb games, raked and not, have no pair out of order facing a 3bet and at most 4 hands in all.

  The full solve is used only as a measure, never a fit target, so hand order is held out.
- `Protocol`: a node after a 3bet carries `pf_3bet`, one before it doesn't. Its export round trip now allows the
  export's 1/255 steps; it had compared mixes exactly and passed on lz2 by chance of rounding.
- `web/src/solver/provenance.test.ts`: the node is marked approximate with the text.

### 18.8 EV gaps the model can't tell apart (2026-11-18)

A preflop grade said "Inaccuracy, 0.02bb lost" for folding 8d7s on the button at 6-max 100bb, folded to. The stored game
(lz3_6max_100bb_blind_3bet4, the one Practice grades by) raises 87o 100% at an EV of 0.022bb over folding; the charts,
from the published solves, fold it half the time (`solver/gto/preflop.py` RFI, `87o:0.5`), so there raising and folding
are worth the same. The grade followed its rules; the rules took the class-level model's EVs as finer than they are.

The same thing, larger, is section 18's own table: playing the charts exactly was graded below Correct 8.9% of the time,
2.4% of it Blunders. Measured again (30,000 hands of chart play, 6-max 100bb at the charts' sizes,
`scripts/pf_practice_coverage.py --policy chart --chart-sizes --seed 7`), the chart's play lost to the stored game's best
by a median 0.05bb first in, 0.16bb facing an open and 0.83bb facing a 3-bet where it was graded below Correct; the
largest, 4-betting QQ against a 3-bet (the chart 90%), "lost" 8.8bb.

**How fine the model's EVs are [M].** Where the charts weight a hand's action between 15% and 85%, the published solves
play it both ways, so its EV equals the alternative's. On those plays, the chart's action trails the stored game's best
action by, at the 90th percentile:

| Decision | Plays | Median pot | 90th percentile, bb | % of the pot |
|---|---:|---:|---:|---:|
| First in | 553 | 1.5bb | 0.076 | 5.1% |
| Facing an open | 1,719 | 4bb | 0.32 | 7.9% |
| Facing a 3-bet | 217 | 13bb | 1.47 | 10.9% |
| Facing a 4-bet | 29 (lz4) | 34bb | 4.37 | 13.3% |

(lz3; the lz4 rebuild's game gives 5.1%, 7.9%, 11.0% and 13.3%.) Measured by class instead of by play, on the 31 opens
the charts mix, raise and fold differ by 0.051bb at the median and 0.079bb at the 90th percentile.

**The rule.** The noise grows with the pot, and 4 + 2.75 ln(pot) % of the pot fits it (5.1%, 7.8%, 11.1%, 13.7% at those
pots). A grade by the preflop solve (`web/src/grading/grade.ts` `pfNoisePct`, `noiseOf`) now calls an action within that
of its best Correct, and past it grades only the excess against the 2% and 8% thresholds, so a gap just over the noise is
an Inaccuracy, not a Blunder; folding aces first in (8.25bb) is still a Blunder. The EV lost is shown as measured, and the
"why" says what the model can tell apart there. Practice, the live and preflop drills, Review's retries, Analyze and its
leak drill all pass the answer's source in. Every other source's EVs keep the 0.011bb tie.

**What it does [M].** The same 30,000 hands, graded by the rule:

| You play | Rule | Best | Correct | Inaccuracy | Mistake | Blunder | Below Correct |
|---|---|---:|---:|---:|---:|---:|---:|
| The charts | before | 92.5% | 0.1% | 2.0% | 4.1% | 1.3% | 7.4% |
| The charts | noise | 92.5% | 6.0% | 0.7% | 0.6% | 0.1% | 1.4% |
| At random | before | 44.1% | 0.1% | 2.4% | 8.9% | 44.4% | 55.7% |
| At random | noise | 44.1% | 9.8% | 3.0% | 8.9% | 34.3% | 46.2% |

(lz4, the game being rebuilt now, seed 7; 30,617 and 32,725 decisions. The EV lost a decision is unchanged, 0.0185bb and
0.3801bb: only the verdicts move.) Playing the published solves' charts is called below Correct one time in 70 instead of
one in 14, and random play is still graded below Correct almost half the time.

**Not established.** The noise is measured at 6-max 100bb, and since section 18.10 at heads-up 100 and 20bb and 3-max
100bb, where the curve stays (heads-up, the grade is capped instead); other depths and table sizes use the same curve.
It treats the charts' weights as the published solves' indifference, which they are only to the charts' rounding (many
are written 0.5). The preflop drill stopped every grade at an Inaccuracy (`PreflopDrill.tsx`) until section 27 took the
cap off, and every other source's EVs kept the 0.011bb tie until section 27 gave each answer a noise of its own.

### 18.9 Untrained moves, hand order, 13 to 19bb, and the tournament presets (2026-11-18)

**Moves the stored solve never makes.** pf_study.pack stores each hand a player never brings to a node as folding there,
so a move no hand in the range makes is priced against seats that never trained against it: its EV is that of folding to
whatever comes next. At 6-max 40bb at the charts' sizes the HJ never 3-bets UTG's 2.5bb open, and the stored EV of the
3-bet is -7.5bb for AA as for 72o, so the grade called the chart's AA 3-bet a 12.8bb Blunder. Now a move the range makes
under 0.5% of the time (`UNTRAINED_SHARE`) that even its strongest hand loses 0.5bb or more by, against folding
(`UNTRAINED_LOSS`), leaves the whole spot to the chart, and the grade says why (`web/src/features/practice/pfGrade.ts`
`untrainedMoves`, tests `pfGrade.test.ts` on real stored answers, `web/src/test/fixtures/pf_untrained.json`). That is
8,856 of the grid's 47,018 graded nodes, 1.6% of decisions by reach. Folding AA first in at 40bb is still a Blunder by
the solve, and AA's trap call facing a squeeze at 50bb (0.46% of UTG's range, +9.1bb) is learned and stays graded.
[M] The audit's never-trained moves (under 0.5% of the range, EVs flat across the live classes within 0.5bb, even the
strongest class losing over 0.5bb): 3,266 in the cash grid's 132 games and 488 in the 115 tournament presets, every one
graded by its EV before, none now. `scripts/engine/test_pf_offpath.py` holds that at 0 (CI's quick set by default,
every game with `PF_OFFPATH_ALL=1`). Since 2026-12-15 a call or a raise short of all-in, under the same 0.5%, that pays the
strongest hand less than 10% of the pot against folding counts too (`UNTRAINED_POT`, section 51.6).

**The charts' hand order.** Over the audit's sweep of the charts as served (moved by `pf_formats`, re-priced by
`Advisor._priced`, jams from push/fold; 2 to 9 players, 10 to 200bb, antes, straddles and rake; about 41,900 nodes), a
hand continued 0.25 or more less often than one it dominates (the pairs, each high card's kickers with A2-A5 apart, each
offsuit hand below its suited twin; both hands arriving at 5% or more), K4o continuing over K5o. The charts as served are
now repaired outside `solver/` (`engine/pf_charts.py`, `engine/pf_dominance.py`, imported by the worker at start):
continue frequency pooled along each chain where it breaks the order, and AA-KK-QQ-JJ, AKs-AQs, AKo-AQo and AKs-AKo's
raises, where the stronger raises less, set to the isotonic regression over that order, each weighted by the combos
arriving, so every action keeps its share of the range. A local server runs upstream without `engine/`, so there the
charts are upstream's (13 to 19bb on the 100bb charts, hands out of order as before); the published site and Practice
run the worker, which has them.

**How a node is repaired (reworked after review, 2026-11-18) [M].** Each node's answer is upstream's (its re-priced
calls, `Advisor._priced`, or a tournament's open, `_icm_open`), priced against upstream's ranges, and then repaired by
the combos the served ranges bring. The first version priced against the repaired ranges, so one node's repair could
tip another's knife-edge re-draw: at 9-max 100bb, with the small blind squeezing more AA (0.09 to 0.71), UTG's AKs
folded 98.8% to the squeeze where it had jammed 83.4%. Over the review's 14-game sweep, 44 premium class-nodes not
facing an all-in folded 0.3 or more more often than upstream (AA, KK, QQ, JJ, AKs, AKo arriving at 20% or more; 171
with the calls of a jam, which follow the jams as below); now none do, and that AKs jams 83.4% again (`test_pf_charts.py` `test_no_premium_folds_more_than_upstream_has_it`, over
9-max 100bb with up to three players in and 7-max 100bb). A hand that reaches a node only through an earlier repair
(upstream's ranges bring under 1% of its combos there) plays the chart's own answer there: at 6-max 200bb J9s 3-bets
over UTG's open only because the repair pools it with JTs, and facing the 5-bet upstream's re-draw had given it a call it
never weighed, which pooled with JTs went all-in for 200bb. Both fold there now
(`test_a_hand_only_a_repair_brings_plays_the_charts_answer`). The premiums' overlapping steps are solved at once: one
chain after another had left AQs at 0.375 where the order allows its 0.70 (AKs, AKo and AQo 0.864).

**Jams.** The jams (`Advisor._push`) are repaired too, and an open- or 3-bet-jam's range, which the later streets and
the calls of it read (`_jam_range`), is now the advice's own jams. Upstream's split from its own advice even unrepaired,
its push/fold flatting alternative reading the chart's calls rather than the re-priced ones: at 6-max 15bb the big
blind jammed 33 100% over a HJ open and a CO call while the range held none, and at 6-max 40bb the CO's 3-bet jam over
UTG's open and the HJ's call held A8s 88%, which the advice never jams. Over 6-max 10, 15 and 25bb, 9-max 15bb with an
ante and heads-up 15bb, the advice's jam frequency and the range now agree to the grid's rounding (`test_pf_charts.py`
`Jams`). Since the no-rake charts (50264fb, `gto/pf_norake.py`) the advice at a table without rake jams from the chart
moved to no rake, so the jam range is read from that chart too (`engine/pf_charts.py` `advice_strategy`): read from the
raked chart it had the HJ's AKo over a 6-max 15bb UTG open in the range 69% while the advice jams it 90%; now all 113
jam nodes of those games agree, and at 5% rake capped at 4bb (6-max and heads-up 15bb) they agree as before. A jam
ends the betting, so no flop library spot reads these ranges; the ranges entering a flop stay the charts'. Facing a jam, a call is by equity against that range, so the calls move with it: over the review's 14 games,
10,230 jam-facing nodes, 1,639 class-nodes call 0.05 or more less often and 1,841 more often (premiums 643 and 523).
That CO jam is one: the small blind's AKs had 45.3% against the old range and calls 35% of the time, 44.0% against the
jams the advice makes, and calls 3%, with 45.9% needed.

**Library nodes.** The nodes that feed a published flop library spot are left as they were: the decisions of the
players who reach its flop, on its line, at its table size and at the decider's effective depth, with no ante or
straddle, whatever a folded or deeper seat holds. (The first version bailed out on any table with unequal stacks and
repaired those nodes too, moving 26 of the 57 spots' ranges there.) The list is the 57 heads-up spots the repo builds
(`flop_library` `SPOTS` and `FORMAT_SPOTS`, `scripts/library/build_breadth.py` `SPOTS`; `test_pf_charts.py` holds it to
them): the library's 53, and four `FORMAT_SPOTS` not built yet (HJ and UTG against the big blind at 40 and 200bb) [M]:

| Over the sweep (41,889 nodes) | Before | After | Of them at library nodes |
|---|---:|---:|---:|
| Continue inversions | 6,267 | 115 | 77 (77 before) |
| AA or KK flatting over 60% while the next hand down raises more | 469 | 2 | 2 (2 before) |
| Raise inversions (0.5 or more, the weaker not a wheel ace; not repaired outside the premiums) | 2,151 | 851 | 66 (66 before) |

Before, by node: 185 first in, 3,998 facing an open, 1,995 facing a 3-bet, 58 a 4-bet, 9 a 5-bet, 22 over limps. The 38
left away from library nodes: 14 are the big blind's check or raise over a heads-up limp (2-max 20 and 40bb, offsuit
kings raising more than suited), which has no fold to continue against; 24 face an all-in, where the call is by equity
against the jam in `Advisor._vs_jam` and, inline, in `preflop_ranges`, so repairing the advice alone would split it from
the ranges the later streets play. The 2 flats left: 8-max 100bb, the big blind's KK over UTG's and UTG1's opens
(`srp_utg_bb_8max`, `srp_utg1_bb_8max`). The first version's sweep counted 108, 2 and 894; the 7 more continue
inversions are the four unbuilt spots' nodes, now left as they were.

**Fingerprints [M].** All 57 heads-up spots' ranges are the same with the repair as without, also at a table where a
seat that folds has another stack and the player who closes the action is deeper (`test_pf_charts.py` `LibrarySpots`).
The library index's 53 fingerprints, recomputed with `engine/pf_charts.py` imported in the worker's order, all match.
Repairing every node would have changed 26: srp_co_bb, 3bp_bb_btn, 3bp_sb_btn, 3bp_bb_co, srp_sb_bb_2max,
lp_sb_bb_2max, srp_btn_bb_40bb, srp_co_bb_40bb, srp_sb_bb_40bb, 3bp_bb_btn_40bb, srp_co_bb_200bb, 3bp_bb_btn_200bb,
srp_btn_bb_8max, srp_sb_bb_8max, srp_co_bb_8max, srp_utg_bb_8max, srp_hj_bb_8max, 4bp_utg_hj, 4bp_co_btn, 4bp_btn_sb,
srp_lj_bb_8max and srp_utg1_bb_8max (22 of the library's), and the four unbuilt ones. The four 3-way spots
(mw_co_btn_bb, mw_btn_sb_bb, mw_hj_ip_bb, mw_utg_btn_bb) did not match before and still don't; the repair moves only the
big blind's range in each, by 2.86, 0.98, 2.41 and 2.25 combos of 384 to 428, and no opener's or caller's. Measured
against the ranges each spot was built on (`engine/mw_built.py` on claude/postflop-engine), the big blind's
`flop_approx.range_dist` goes from 0.1495 to 0.1495, 0.1437 to 0.1437, 0.1648 to 0.1647 and 0.1419 to 0.1417: a hair
closer, nowhere further.

**13 to 19bb.** Above push/fold (12bb) and below the shallowest moved chart (20bb) the charts were the 100bb ones,
unmoved: the 6-max button opened 45.1% at 13 to 19bb, as at 100bb, and 36.6% at 20bb. Those depths now play the 20bb
game's moves, re-priced to the table's depth as any chart's are: the button opens 36.6%, and the big blind defends its
open 53.4% at 15bb (48.4% before; 53.4% at 20bb). The answer's note says so: "the 20bb chart, played at 15bb (the 100bb
chart moved by solves of the 20bb game)" (upstream's wording, "of this game", was wrong at 15bb). 12bb is push/fold as
before. No flop library spot is at these depths (`test_pf_charts.py` `Shallow`).

**Tournament presets.** The 115 stored presets were solved on upstream's flop model (`pf_study.flop_model`), whose join
at a library range's edge valued a class just outside it above its neighbours inside (section 18.6 has the cash grid's
case): the Early preset's hijack opened QTo 100% and folded QJo. They are re-solved on the cash grid's calibrated model
(`engine/pf_model.py`; `engine/pf_icm.py` `flop_model`, the key tagged `cal1` so no cached solve of the old model is
read), 1,500 iterations each as before. The tag carries the model's inputs: `pf_icm.model_digest` hashes the class
equities (`gto/pf_equity.py`) and the calibration (`engine/pf_calib.py`), and with any other digest every game keys as
`cal1-<digest>`, so the stored presets stop being read and `test_pf_icm_stored.py` fails until they are solved again
(`scripts/pf_icm/build_stored.py all --missing`). Now the hijack opens QJo 51% and folds QTo. [M] Over every preset's non-rough
nodes (the same thresholds, an inversion EV-backed where the weaker hand's best EV over folding is 0.05bb or more above
the stronger's):

| 115 presets | Before | After |
|---|---:|---:|
| Hands out of order | 13,726 | 11,019 |
| EV-backed | 8,823 | 6,275 |
| Raising first in | 544 | 87 |
| Raising first in, EV-backed | 240 (in 59 presets) | 0 |
| mbb/hand from equilibrium, median and most | 0.18, 1.62 | 0.16, 2.09 |

The most is the 3-left, 10bb-average final table with the short stack in the big blind. `scripts/engine/test_pf_icm_order.py`
holds the EV-backed first-in count at 0 over all 575 first-in nodes. A hand's EV for a move it never takes is read off
the replies to the hands that do take it, so "EV-backed" is the solve's own reading, not a measured price.

**Not re-solved: the cash grid.** The stored cash grid (`engine/pf/lz3_*.bin`) is not rebuilt here, and its hands out of
order stay. Its audit (the same thresholds, non-rough nodes): 9,600 inversions in 114 of the 132 games, 7,914
EV-backed. None raising first in; 192 heads-up facing an open; 1,416 heads-up in 3-bet and bigger pots (facing a 3-bet
949, a 4-bet 338, a 5-bet 128, a 3-bet over a limp 1); 6,306 multiway (facing an open and a call 1,991, a 3-bet 1,087, a
4-bet 2,798, a 5-bet 430). In the 6-max games at the charts' sizes, which Practice grades 6-max by: 2,872 (71 facing an
open, 318, 116 and 42 heads-up facing a 3-bet, 4-bet and 5-bet, 2,325 multiway). A grade there takes the solve's EVs as
they are, within section 18.8's noise allowance; nodes at or after a 3-bet are labelled approximate (section 18.7).

### 18.10 Heads-up: moves a hand never makes, and where the solve parts from the charts (2026-11-18)

The Practice QA sweep (`docs/QA.md`) found the heads-up 100bb small blind's chart play graded a Mistake or Blunder on
one hand in seven: SB 8dTd limped as the chart does 99%, and the solve called it a 0.65bb Blunder (its raise 1.0bb, its
limp 0.35bb). Two causes, two fixes.

**A move a hand never makes was valued as that move and then folding [M].** `pf_study.pack` stores every class a player
never brings to a node as folding there, and the node's EVs are read off the stored strategy, so the limp of a class the
solve never limps was the limp and then a fold to the big blind's iso-raise. T8s's limp read 0.352bb against its raise's
1.0; AA's limp 1.19bb. Now each player's classes with no reach at a node of theirs play their best response there,
against the others' strategies, on a line the solve trained the others against (every move of the seat's own on the way
made by at least 0.5% of its range, pfGrade.ts `UNTRAINED_SHARE`), taking only moves the solve trained, a fold, or a
move that ends the betting (`engine/pf_offpath.py`, mixed into `engine/pf_solve.py`'s and `engine/pf_icm_study.py`'s
Solve; tests `scripts/engine/test_pf_engine.py` `OffPathValues`). Nothing else moves: those classes have no reach, so no
other player's value changes, nor the solve's mixes, its on-path EVs or the range's EV; solving, exploitability and the
stored files are untouched. T8s's limp reads 0.90bb now and AA's 3.26. Over 30,000 hands of chart play
(`scripts/pf_practice_coverage.py --policy chart`, seed 20261105), graded by section 18.8's rule:

| Table | Best | Correct | Inaccuracy | Mistake | Blunder | Mistake or Blunder | EV lost a decision |
|---|---:|---:|---:|---:|---:|---:|---:|
| Heads-up 100bb, before | 74.8% | 13.2% | 2.2% | 5.1% | 4.7% | 9.8% | 0.0614bb |
| Heads-up 100bb, the fill | 75.3% | 15.0% | 2.7% | 5.0% | 2.0% | 7.0% | 0.0421bb |
| Heads-up 20bb, before | 80.3% | 13.6% | 3.5% | 1.9% | 0.7% | 2.6% | 0.0204bb |
| Heads-up 20bb, the fill | 80.3% | 13.8% | 3.7% | 1.9% | 0.3% | 2.2% | 0.0190bb |
| 6-max 100bb (charts' sizes), the fill | 92.1% | 6.6% | 0.5% | 0.6% | 0.1% | 0.7% | 0.0181bb |

**Where it parts from the charts, it isn't noise [M].** Measured as section 18.8 measured 6-max (where the charts play a
hand 15-85% one way, the 90th percentile of the stored game's gap, % of the pot), against 4 + 2.75 ln(pot):

| Decision | 6-max 100bb (again) | Heads-up 100bb | Heads-up 20bb | 3-max 100bb | The curve |
|---|---:|---:|---:|---:|---:|
| First in (1.5bb) | 4.7% | 7.6% | 5.7% | 6.0% | 5.1% |
| Facing an open (4bb) | 7.8% | 15.7% | 6.5% | 11.6% | 7.8% |
| Facing a 3-bet (13bb; 23bb at 20bb) | 11.9% | 12.2% | 2.9% | 16.3% | 11.1% |
| Facing a 4-bet (33bb) | 14.1% | 9.9% | - | 7.0% | 13.6% |

(Plays at mixed hands: 536, 1,703, 212 and 26 at 6-max; 1,943, 827, 141 and 29 heads-up at 100bb; 3,875, 246 and 28 at
20bb; 592, 94, 89 and 12 at 3-max.) At 20bb heads-up the curve fits; at 100bb the gap is 1.5 to 2 times it. But most of
the heads-up verdicts aren't at mixed hands: of the 1,742 Mistakes and Blunders at 100bb, 1,209 (69%) are at hands the
charts play 85% or more one way, where the stored game plays them another. It raises 32o, 42o and 43o first in where the
charts fold them (by 0.11-0.20bb), raises 65o and 54o where they limp, and limps QTo and 92s where they raise; its small
blind raises 52% and limps 41% where the charts raise 59% and limp 30%. Scaling the noise doesn't reach that: twice the
curve still leaves 2.4% Mistake or Blunder at 100bb (three times, 0.8%).

**The rule.** A grade by the heads-up preflop solve can't condemn a line (`web/src/grading/grade.ts` `HEADS_UP_PF`, read
off the answer's `players` by `grading/basis.ts` `basisOf`): past the noise it stops at Inaccuracy, the EV lost shown as
measured, and says "The heads-up preflop solve often parts from the published solves' charts, by more than its noise, so
it can't condemn a line"; a clear blunder (20% of the pot or more past the noise) is still a Blunder, so folding aces
first in still is. Every surface that grades a preflop-solve answer passes the answer in (Practice, the preflop and live
drills, Review's retries, Analyze). The same 30,000 hands:

| Table | Best | Correct | Inaccuracy | Mistake | Blunder | Mistake or Blunder |
|---|---:|---:|---:|---:|---:|---:|
| Heads-up 100bb | 75.3% | 15.0% | 9.6% | 0.0% | 0.1% | 0.12% |
| Heads-up 20bb | 80.3% | 13.8% | 5.9% | 0.0% | 0.0% | 0.00% |

The sweep's `--pf-agree` (every class at nine spots through the Practice path, the chart's most played move graded by
the solve; `docs/QA.md`, "Preflop: the chart against the solve") by combos, before and after both fixes. The heads-up
rows now have no Mistake or Blunder; by each class's loss past the noise, without the cap, they would have 9.4% (100bb
small blind: 92o's raise 14% of the pot past the noise, QJs's limp 11%, 43o's fold 8.5%), 2.3% (100bb big blind: 77's
3-bet, 14%), 0% and 1.7% (20bb). 3-max and 6-max are as they were, up to the 6-max small blind's 3.6% (98o, T8o and 87o
folded where the solve raises, A2o raised where it folds; 0.11-0.18bb).

| Spot | Below Correct, before → now | Mistake or Blunder, before → now |
|---|---:|---:|
| Heads-up 100bb, SB first in | 16.4% → 12.5% | 14.0% → 0.0% |
| Heads-up 100bb, BB facing a raise to 3 | 2.7% → 2.3% | 2.7% → 0.0% |
| Heads-up 20bb, SB first in | 3.9% → 3.6% | 0.6% → 0.0% |
| Heads-up 20bb, BB facing a raise to 3 | 2.6% → 2.6% | 1.7% → 0.0% |
| 3-max 100bb, BTN first in | 2.7% → 2.7% | 0.9% → 0.9% |
| 6-max 100bb, four spots | 0.5-3.6% → 0.0-3.6% | 0.0-3.6% → 0.0-3.6% |

**Not established.** 3-max 100bb is not capped: its chart play is a Mistake or Blunder 1.3% of the time (12,274
decisions), twice 6-max's and a fifth of heads-up's, and its mixed-hand gap is 1.2-1.5 times the curve on under 100
plays facing an open or a 3-bet. 4 and 5 players and other depths are unmeasured. The tournament presets' heads-up
answers (`engine/pf_icm_study.py`) are capped the same way without a measure of their own. Heads-up chart play is now
graded Inaccuracy one decision in ten at 100bb: what the heads-up model says is shown, not counted against you.

**Measured again on the no-rake charts; the cap holds at every depth (later 2026-11-18) [M].** The tables above were
taken before the charts moved to no rake where the game has none (section 18.9) and jam ranges followed the advice's
own jams. The same 30,000 hands of chart play each (`scripts/pf_practice_coverage.py --policy chart`, seed 20261105,
the chart's own sizes where they're the solve's; the script now also counts each verdict without the heads-up cap):

| Table | Best | Correct | Inaccuracy | Mistake | Blunder | Mistake or Blunder | EV lost a decision |
|---|---:|---:|---:|---:|---:|---:|---:|
| Heads-up 20bb | 82.6% | 13.0% | 3.5% | 0.8% | 0.0% | 0.8% | 0.0158bb |
| Heads-up 20bb, 5% capped at 3bb | 87.4% | 11.0% | 1.3% | 0.3% | 0.0% | 0.3% | 0.0109bb |
| Heads-up 25bb | 77.2% | 17.4% | 3.0% | 2.2% | 0.2% | 2.4% | 0.0197bb |
| Heads-up 30bb | 71.8% | 14.3% | 5.3% | 5.3% | 3.3% | 8.6% | 0.0288bb |
| Heads-up 40bb | 81.7% | 12.5% | 3.0% | 2.1% | 0.6% | 2.7% | 0.0329bb |
| Heads-up 60bb | 78.1% | 13.5% | 4.6% | 2.4% | 1.4% | 3.8% | 0.0282bb |
| Heads-up 100bb | 77.4% | 14.2% | 2.3% | 5.1% | 1.0% | 6.1% | 0.0383bb |
| 3-max 100bb | 93.5% | 4.8% | 0.8% | 0.8% | 0.1% | 0.9% | 0.0175bb |
| 6-max 100bb (charts' sizes) | 93.6% | 5.7% | 0.3% | 0.3% | 0.1% | 0.4% | 0.0136bb |

(Without the cap; the 3-max and 6-max rows have none.) With the cap, every heads-up row has no Mistake, and Blunders,
clear ones (20% of the pot or more past the noise), on 0.5% of 30bb decisions, 0.2% at 60bb, 0.1% at 100bb and none at
20, 25 or 40bb.

By its rate, heads-up 20bb (0.8%, 0.3% raked) is 3-max's (0.9%), which isn't capped, so the cap was tried there off
(only deeper than 20bb, by the answer's depth). It was put back: at 20bb what the solve condemns is still the chart's
main move at hands the charts play one way. The sweep's `--pf-agree` (`docs/QA.md`) found three, all the big blind
facing a raise to 3: A9o calling (the chart's 97%) where the solve shoves, 0.45bb; 77 calling (98%) where it shoves,
0.42bb; KQs shoving (100%) where it calls, 0.43bb: 1.7% of the hands dealt there. The matrix's 2max-20bb hand 3 is the
A9o, graded a Mistake with the cap off: the one grade the change moved in that config. Nothing says the solve is right
there over the charts, so the grade would condemn the chart's own advice on a disagreement of two models, which is what
the cap is for. 3-max's rate stays a question of its own (above). Not measured: 50, 80 and 125 to 200bb heads-up.

### 18.11 Where the charts and the solve part (2026-11-18)

Practice graded four 6-max 100bb chart moves as Mistakes by the stored preflop solve (lz3_6max_100bb_blind_3bet4,
no rake, the charts' sizes): the small blind first in raising A2o (the chart's 100%) and folding 87o (71%), and the big
blind over a button open to 2.5 3-betting AJo and A5o (60% each). The solve folds A2o (its raise -0.145bb), raises 87o
(+0.114bb), and calls AJo (1.357bb against the 3-bet's 0.893) and A5o (0.236 against -0.169).

**Why the solve parts there [M].** Not the charts: they agree with `solver/tests/preflop_refs.py` (A5o 3-bets 40-90%
there, AQs, AKo and JJ+ always). The small blind's pair comes of `advisor._river_fix`, a hand-shape term (offsuit
non-connectors -0.05, suited +0.10, connectors to J-high +0.15, 22-66 +0.10, times equity) applied to single-raised
pots' flop values at r1 = 0.626. It sets 87o above A2o, and nothing measured settles which is right (the full
reference's small blind limps, so its A2o at 0% is limp-or-fold, not a fold over a raise). The big blind's pair is a
defect of the flop model. r2 = 0.734 applies the same term to the 3-bet pots' library values, which were solved with
the river dealt, so the river counts twice. The term goes on both players' targets, so `LibraryModel._solve_ac`, which
fits the caller exactly, charges the surplus to the 3-bettor as a flat -0.026 of the pot. A re-solve of the big blind's
subgame with r2 = 0 takes AJo's gap from 0.46bb to 0.03 and A5o's from 0.40 to 0.24 (most of the rest is ext=2's low
A6o-A9o, which s2's smoothing pulls A5o down with). Ruled out: the button 4-betting too much (10.1% of its range, the
published 10.3%) and missing blockers (rank-level card removal is in `PAIR_COMPAT`).

**How wide [M].** A sweep graded the chart's most played move by the solve for every class at every first-in node and
at the blinds facing one open, in 14 stored games: 6-max 20, 40, 100 and 200bb at the charts' sizes, and 3- to 5-max
100bb, each raked and not, 20,280 class-spots in all. It found a Mistake or Blunder at 133 of them, 70 of those at
hands the charts play one way. The largest group, 50 hits (23 without rake, 27 raked), was the 20bb small blind facing
an open: the chart flatted 99, 88, AQo and AJs where the solve jams. That one was the charts' bug (below).

**A model fix, tried and not shipped [M].** One variant replaced the river term with the library's measured correction
(river dealt minus blind, 1,755 `srp_btn_bb` flops) and smoothed only classes in range. It fixed three of the four
classes (AJo stays a Mistake, at the boundary), but doubled 6-max 100bb's hard hits (8 to 16): the big blind over a CO
open 3-bet J9s, T9s, 98s and 87s pure where the chart calls 60-80%. It also took the 3-bet hand order from 3 hands out of
order to 7-8. That fix waits for a later model, which must be no worse in any of the 14 games.

**The rule.** A grade by the preflop solve can't condemn a move the charts play 10% or more at the same spot (MIX, at
the page's 0.1% precision). Past the noise the grade stops at Inaccuracy, the EV lost is shown as measured, and the
words say the charts (not a solve) play it N% and the solve M%: "they part here by more than the solve's noise, and
nothing here settles which is right" (`web/src/grading/grade.ts` `CHART_PARTS`). A clear blunder (20% of the pot or more
past the noise) is still a Blunder, and the heads-up cap (18.10) comes first. It counts only the charts or push/fold
(`CHART_SOURCES`): a rules or equity fallback isn't chart play. A tournament's prize-equity answer and the solve's own
sizes (`pfOptions`, the ICM presets) have no chart beside them. The charts' frequencies travel in the grade's basis on
every surface that grades by the solve:
- Practice, lined up by move and size, a jam only with a jam (`pfGrade.ts` `chartFreqs`).
- The preflop drill, which asks the chart once per node (`PreflopDrill.tsx`).
- Review's retries, matched by action name (`mistakes.ts` `retried`).
- Analyze.

The QA sweep counts the capped grades as `pf.parts` (soft), and `pf.chart` (hard) fires where a surface lost the
chart or the cap didn't hold (`docs/QA.md`). Tests: `gradeAnswer.test.ts`, `pfGrade.test.ts`, `checks.test.ts`,
`DrillsPanel.test.tsx`.

**The 20bb small blind's flats: the charts' own bug [M].** At short stacks a raise becomes a jam drawn from the
push/fold equilibrium, with the hand's flat as the alternative it must beat (`advisor._flat_ev`, section 26). That flat
was weighed by how often the chart continues, raise share included. So a hand the chart only 3-bets counted a flat's EV
it never plays, and the equilibrium jammed other hands in its place. In the stored 20bb game, 99 over a CO open jams for
2.765bb against the call's 1.343, yet the chart flatted it. Now the flat is weighed by the chart's call share alone
(`engine/pf_charts.py` `flat_ev`, installed over `advisor._flat_ev`; nodes that feed a published library spot keep
upstream's). For a hand the chart raises and never flats, the jam is weighed against folding (what the jam doesn't
take still calls, below). Over CO and BTN opens, 99, 88, AQo and AJs
now jam, and A9o over a BTN open goes from jamming 56% to folding 98%, which the solve agrees with (its jam -0.038bb).
Tests: `scripts/engine/test_pf_charts.py` `FlatAlternative`.

Class-spots it moved:

| Games | Moved | Moved by 0.25+ |
|---|---:|---:|
| 20bb, no rake | 150 | 89 |
| 20bb, raked | 192 | 129 |
| 40bb, no rake | 63 | 35 |
| 40bb, raked | 79 | 50 |
| 100bb, 200bb and 3- to 5-max | 0 | 0 |

At 20bb, by combos, the chart's mix gives up less against the solve: 0.448 → 0.385% of the pot without rake and
0.436 → 0.287% raked. The share of the mix graded Mistake or Blunder falls from 1.11% to 0.82%, and from 0.87% to 0.51%
raked. At 40bb the solve's tree 3-bets to a size where the charts jam, so nothing grades the jam there. Read as the
solve's 3-bet, the moved mixes give up less as well:

| 40bb | EV given up, % of the pot | Better by 0.5%+ of the pot | Worse by 0.5%+ |
|---|---|---:|---:|
| No rake | 2.85 → 1.53 | 36 | 9 |
| Raked | 2.97 → 1.22 | 39 | 8 |

An example from the small blind over a 40bb CO open, where the chart 3-bets A5s-A3s and folds A6s. The old weighting
flatted A5s-A3s, which the chart never calls, and jammed A6s 95%. Now A5s-A3s jam 94-95% and A6s folds (the solve calls
it there; the chart's fold costs 3.9% of the pot, one of the 9 worse).

**The implied odds, tried twice and kept [M].** `_flat_ev` sets the flat's realization so the chart's weakest flats
(the bottom 5% by equity) break even, then adds implied odds on the stack behind: 6% of it for 22-99, 3% for suited
hands below the broadways. At the 20bb small blind the weakest flats are those same hands, so their implied odds count
twice. Two changes were measured over the 20bb and 40bb games (no other game moves):
- No implied term. The small blind then jams 77 and 66 over a button open, as the solve does, and 20bb chart play past
  the noise falls (0.057% to 0.047% of the pot without rake, 0.055% to 0.046% raked). But the big blind's weakest
  flats are offsuit hands with no implied weight, so it lost odds it had earned: it jams 22-66, A2s and K8s where the
  solve calls. The chart's mix then gives up more without rake (0.385% to 0.398%), and at 40bb the moved mixes, read
  as the solve's 3-bet, give up more too (1.96% to 2.70% without rake, 1.56% to 1.96% raked).
- The realization set with the weakest flats' own implied odds counted. Better at 20bb (0.385% to 0.375%, and 0.287%
  to 0.279% raked) and at 40bb without rake (1.38% to 1.23% over the 39 class-spots it moved). Worse at 40bb raked:
  1.34% to 1.72% over 21, with 3 worse by 0.5% of the pot or more and none better.

Neither is better in every game, so the flat keeps upstream's implied odds.

**What the jam doesn't take [M].** Upstream's `_push` serves the share of the chart's continuing range that doesn't jam
as a call, and the fix leaves that alone. So a hand the chart only 3-bets, whose jam the equilibrium now weighs against
folding, is still served as a flat where the jam loses. Over a 20bb HJ open without rake, A2s, A3s, A5s, 65s, 76s, 98s
and T9s flat 100%; A4s flats 64% and jams the rest, and AJo flats 93%. The solve has those flats inside its noise there
(A2s's is -0.207bb against folding, the noise 0.31bb). A4s's mix is one neither model would play alone: its jam share
is where the equilibrium has jamming level with folding, while upstream's flat EV for it is positive. The solve has
A4s's jam level with folding (-0.002bb) and its flat at -0.124bb, so the mix gives up less than upstream's 100% flat.
A review (2026-11-19) found that this file and `engine/pf_charts.py` had said such hands fold. Two ways to fold that
share were measured over the 20bb and 40bb games:
- The call held to the chart's call share, the rest folding. Worse in three of the four. At 20bb without rake the
  chart's mix gives up 0.385% → 0.409% of the pot, and Mistake or worse goes from 0.82% to 1.06% of the mix (AJo over
  a HJ open folds 93%, where the solve jams it for +0.558bb). At 40bb, read as the solve's 3-bet, 1.64% → 1.89% of the
  pot, and 0.70% → 1.06% raked. 20bb raked is about even (0.287% → 0.293%).
- Only the combos the equilibrium never jams folding. Better at 20bb raked: the small blind's 33, 44, 55, 76s, 87s and
  T9s flats over CO and button opens stop being hard hits, and Mistake or worse goes from 0.51% to 0.48% of the mix.
  Better at 40bb: 2.26% → 2.19%, and 0.55% → 0.51% raked. Worse at 20bb without rake: 0.385% → 0.393%, and 0.82% →
  0.96%.

Neither is better in every game, so the rest still calls. Count the 20bb class-spots where the served call takes 5% or
more from the chart's raise share: 144 without rake, 131 raked. The solve grades none of those calls Mistake or worse
without rake, and 8 raked, at 2.1-3.4% of the pot past the noise:
- QTs over a HJ open (the advice's 10%).
- 44-66 and 76s over a CO open.
- T9s, 87s and 76s over a button open.

Where the advice plays them 10% or more, the cap shows them as Inaccuracies, though the chart itself only 3-bets those
hands.

**The sweep after both.** Hard hits fell from 133 to 119 with the flat fix (20bb: 23 → 18 without rake, 27 → 18
raked; the other games as they were). With the cap, 3 remain, down from 12 before the flat fix: all clear blunders, all
the raked 20bb small blind flatting a pair where the solve jams:

| Hand | Opener | The chart's call | Past the noise |
|---|---|---:|---:|
| 99 | UTG | 75% | 25.2% of the pot |
| 77 | HJ | 100% | 20.0% |
| 77 | BTN | 90% | 29.2% |

The chart's top move is graded Inaccuracy instead of Mistake at 128 class-spots.

**Practice, measured [M].** `scripts/pf_practice_coverage.py` plays 6,000 seeded 6-max hands per game through the
Practice path. Every seat plays the charts at the charts' sizes, and each decision the stored solve can grade is graded.
Its new `--upstream-flat` switch plays the flat as upstream's, for the charts before the flat fix. The table gives the
share of those decisions graded Mistake or Blunder, with neither change, each alone, and both:

| Game | Neither | The cap alone | The flat fix alone | Both | EV lost per decision |
|---|---:|---:|---:|---:|---|
| 20bb, no rake | 0.9% | 0.0% | 0.5% | 0.0% | 0.0155 → 0.0117bb |
| 20bb, raked | 0.3% | 0.1% | 0.2% | 0.0% | 0.0128 → 0.0112bb |
| 40bb, no rake | 0.8% | 0.1% | 0.8% | 0.1% | 0.0087 → 0.0088bb |
| 40bb, raked | 0.7% | 0.0% | 0.6% | 0.1% | 0.0116 → 0.0117bb |

At 40bb the flat fix changes no graded decision: the spots it moved are those where the solve's tree 3-bets to a size
and the charts jam, which the solve doesn't grade. What stays is Blunders: clear ones, or moves the charts play under
10%. Of the chart's own most played move, the solve graded these Mistake or worse:
- 20bb without rake: 2 of 4,813 before (the small blind flatting 99 over a CO open, the chart's 97%), and 1 of 4,733
  after. That one is the big blind calling 44 (the chart's 100%) after a button open and a small blind call, 1.75bb.
- 20bb raked: 5 of 4,678 before (88 and 99 flatted over CO, HJ and UTG opens) and 2 of 4,706 after (99 over a UTG
  open, the chart's 75%).
- 40bb: none of about 4,300 in either game, before or after.

The script lacked Practice's untrained-move rule (`pfGrade.ts` `untrainedMoves`, section 18.9) until now, so its
counts before 2026-11-19 graded those moves by their untrained EVs. At 6-max 40bb the HJ's 3-bet over a UTG open is
-7.5bb for every class, AA's included. That alone gave 8 Blunders of the chart's main move in 4,489 decisions, and
0.0279bb lost per decision instead of 0.0088. Practice never graded them so: it grades that node by the chart. Its
untrained nodes are 9.9% of 20bb decisions (9.4% raked) and 4.4% at 40bb (1.1% raked). None of the 222 nodes of the 14-game
sweep above has an untrained move, so its counts stand.

`node scripts/qa/run.mjs --pf-agree` now covers 14 spots and adds a column for the grades the cap stopped. It finds no
hard `pf.follow` or `pf.chart`, so it exits 0 (it exited 1 on the four 6-max classes before). The capped grades are
listed below.
- 6-max 100bb: the small blind's A2o and 87o, the big blind's AJo and A5o over a button open, the small blind's AQo over
  a UTG open, and the big blind's A8s and KJo over a small blind open: 0.11-0.64bb.
- The 20bb small blind over a button open: 77-44 flatted where the solve jams, 0.43-1.11bb.
- The 40bb small blind first in: seven classes, 0.12-0.31bb. It folds T8o, 98o and 87o where the solve raises, and
  raises 73s, 63s, 85o and K4o where the solve folds.
- The 200bb small blind first in: A2o and 87o again.

The heads-up spots have none.

**Not established.**
- The model's river term stays: the solve still calls AJo and A5o and folds A2o, and the grades say so as
  Inaccuracies. The fix (no river term on river-dealt spots, a term that sums to zero, a clamp on ext=2's edge) is a
  model change: a new model tag and a rebuilt grid, behind the 14-game no-worse gate.
- The 20bb small blind still flats small pairs where the solve jams. Over a button open that is 77-44 without rake
  (capped Inaccuracies). Raked, it is 99 over a UTG open and 77 over HJ and button opens, clear blunders at 20-29% of
  the pot past the noise. The doubled implied odds above are one cause (without them 77 and 66 jam), but removing them
  moves the big blind the wrong way. A fix that separates the two seats is not measured.
- The cap takes the charts' word that a move is played. The charts are themselves approximate, so a capped Inaccuracy
  can be the charts' error rather than the solve's. At a short stack the word is the advice's: a flat the jam left over (above) counts as
  the charts', though the chart itself only 3-bets the hand.
- 40bb is checked only by reading the jam as the solve's 3-bet.

### 18.12 The grade at the charts' raise sizes, unequal stacks in Analyze, a straddle from any seat, 5bet rules (2026-11-22)

Every figure here is of the `lz4` model (section 31). The work was first measured on `lz3` on 2026-11-17 and measured
again on lz4 after it landed, so lz3 figures appear only where they are named as such.

**The charts' whole raise rule [V].** Section 18.5 stored the 6-max games at the charts' 3bet size only (a blind's
3bet to 4x the open). The grade then still refused most decisions after a 3bet, because the charts size the rest
differently from the tree too (`gto/advisor.py` `_default_size`):
- a cold 4bet adds the opener's chips: 20bb over an open and a 3bet to 7.5bb, where the tree's is 17.25bb;
- a squeeze adds a caller's chips beyond its blind: 12bb, not 12.5bb;
- every size goes to the half big blind: 17bb, not 17.25bb.

The tree now takes the whole rule (`engine/pf_engine.py` `build(sizing="chart")`, `pf_tree {"sizing": "chart"}`, key
suffix `_ch`, its words in the label and `pf_limits`). Test `test_chart_sizes_are_the_charts` walks 40 raise nodes
each at 6-max 100bb and 200bb, 5-max 40bb and heads-up 100bb, and asks the charts (`Advisor.advise`) at each. Every
raise is theirs to the cent, and every all-in is where they go all-in.

The grid is stored at those sizes at 2 to 6 players: 11 depths, no rake and 5% capped at 3bb, 110 games
(`engine/pf/lz4_*_ch.bin`). Each ran 1,500 iterations through slot.sh, 3,726 s in all, 996 KB. The farthest is 1.236
mbb/hand a seat (`lz4_5max_50bb_ch`). They replace the 22 `_blind_3bet4` files. Practice's and Analyze's grade asks
for them in every cash game of 2 to 6 players (`pfStored.ts` `pfGradeSizes`, `pfChartKey`). Study's Solver source
keeps the tree's own sizes, which are the published solves'.

`scripts/pf/build_stored.py --missing` had the flaw section 31 found in the tournament builder, in another form: it
skipped a game whose file existed. The key names the model tag and every tree option, so a game on another model or
table already got its own file; but a tree rule changed under the same key (as the charts' raise rule did while this
was built) left the old file standing. It now reads the file's header (`PFS1` and the tree's decision count) and
rebuilds a file that isn't its game's tree.

A crash found on the way. With unequal stacks and the charts' sizes, a raise could follow three all-ins. The
showdown evaluator takes three players at most, so four all-in crashed it ("2 is not in list" in `_prep_terminals`). A
raise is no longer offered over three all-ins, as a call's cap already had it. Test `test_no_raise_over_three_all_ins`
covers two unequal tables, sizes the tree's and the charts', and checks the 6-max 100bb chart tree still has 5,091
nodes.

**What it answers [V]** (`scripts/pf_practice_coverage.py --chart-sizes`, playing the charts, 6-max 100bb, 30,000
hands a run; before is lz4's `_blind_3bet4` games at b3ace5f):

| | No rake, before | No rake, `_ch` | 5% capped at 3bb, before | 5% capped at 3bb, `_ch` |
|---|---:|---:|---:|---:|
| Decisions answered | 92.3% | 98.2% | 93.2% | 98.9% |
| Facing an open | 97.4% | 99.5% | 99.0% | 100.0% |
| Facing a 3bet | 20.3% | 83.2% | 23.6% | 88.2% |
| Facing a 4bet | 22.3% | 67.0% | 25.0% | 72.9% |
| Facing a 5bet or more | 20.0% | 44.4% | 30.2% | 72.1% |
| Lowest seat | BB 77.8% | BTN 96.5% | BB 81.9% | CO 98.0% |
| Hands holding a decision it can't grade | 2,324 (7.9%) | 541 (1.84%) | 2,060 (7.0%) | 345 (1.17%) |
| EV lost per graded decision | 0.0133bb | 0.0193bb | 0.0119bb | 0.0150bb |

Before, most misses were sizes (no rake: 1,822 own-size, 221 line-size). After, none is. Without rake, 300 decisions
are a move the solve never trains (section 18.9's rule leaves them to the chart: 289 of them a raise, 258 facing a 3bet,
such as the CO's cold 4bet over UTG's open and the HJ's 3bet, which the solve never makes and prices as folding to
whatever comes next), 146 a class the
solve's range never holds there, 56 an option the tree lacks (a call where the tree has only a raise or a fold), 39 a
line the solve rarely reaches. On lz3 these figures were 99.2% answered and 0.83% of hands; the gap is section 18.9's
untrained-move rule, which came after that measurement and now refuses those 4bets instead of grading them by an EV
nobody trained. The EV lost per decision rises because the newly graded decisions are 3bet and 4bet pots, where the
charts and the solve differ most. Playing every option evenly answers 90.2% (7.8% of decisions are classes the solve
folds earlier). Playing the solve's own mix answers 98.8%.

At 2 to 5 players (10,000 hands each, playing the charts, no rake, 100bb):

| Players | Answered | Facing a 3bet | Facing a 4bet | Hands with a decision it can't grade | EV lost a decision |
|---|---:|---:|---:|---:|---:|
| 2 | 97.8% | 74.4% | 67.5% | 234 of 9,595 (2.4%) | 0.0419bb |
| 3 | 99.3% | 92.9% | 74.2% | 62 of 9,035 (0.69%) | 0.0315bb |
| 4 | 99.2% | 93.8% | 71.4% | 77 of 9,509 (0.81%) | 0.0255bb |
| 5 | 99.0% | 91.2% | 76.6% | 97 of 9,717 (1.0%) | 0.0221bb |

None of the misses is a size: they are classes the range never holds there, options the tree lacks, lines the solve
rarely reaches, and at 4 and 5 players a few untrained moves (4 and 24). Heads-up misses more: 4.0% of decisions facing
an open and 25.6% facing a 3bet, all classes the solve's range doesn't hold there. These figures are what Practice's
form now says at each table size ("about 1 hand in 40" heads-up, 145 at 3 players, 125 at 4, 100 at 5, 55 at 6;
`SetupForm.tsx` `PF_UNGRADED`). Before this the grade read the tree's own sizes at 2 to 5 players, which this script
doesn't measure, so there is no before column.

**What the charts' sizes cost against the published solves [V]** (`scripts/pf/measure_tree.py --chart`, 700
iterations at the references' 5% capped at 4bb, scored as section 18.4):

| Game | Mean error | Spots out | Facts off | mbb/hand |
|---|---:|---:|---:|---:|
| The tree's own sizes (lz4) | 1.96 | 5/26 | 11 | 0.92 |
| The charts' sizes (lz4) | 2.84 | 8/26 | 11 | 1.30 |
| The charts themselves (section 31) | 1.14 | | | |

As in section 18.5, the rise is where the two games are different spots. The worst are the opener facing a blind's 3bet
(10bb in the charts' game, 12bb in the references): BTN vs SB 8.3 points (2.5 in the tree's own game), BTN vs BB 7.3
(3.0), CO vs BB 4.4 (2.3). Then UTG vs the BTN's 3bet at 7.4 (5.2), where the 4bet behind it is 17bb against 17.25bb.
So the grade's games are further from the published solves than Study's, and the charts stay the default (target 5 of
the plan changes nothing). Both are labelled the class-level model, approximate, after a 3bet with section 18.7's
reason. (On lz3: 2.90 for the charts' sizes, 2.01 for the tree's own, the charts 0.96.)

**Unequal stacks in Analyze's grade [V].** A site's hand is rarely at a stored depth with equal stacks, and Analyze had
graded those by the charts only. Three ways were weighed:
- solve each hand's own stacks live (Lizard's solver takes them): about 30 s to 5 minutes a hand at 6 players, too slow
  for a history import;
- read the stored game at the hero's own stack: wrong whenever a covering or covered opponent changes the spot;
- read the stored game nearest every live seat's effective stack, and only where all of them are near it.

The third is built (`web/src/features/analyze/grading.ts` `pfDepthAt`). At each decision:
- the seats still in are those not folded before it;
- each one's effective stack is its own or the deepest other live stack, whichever is smaller;
- the stored game is the depth nearest the hero's effective stack, by ratio;
- the deviation is the largest |effective / depth − 1| over the seats still in.

At 15% or less (`PF_DEPTH_TOL`) the decision is asked of that game, as equal stacks at its depth. Each move is still checked against
the hand's real chips, so an all-in for less or a raise the game sizes differently is refused, not misread. Past it the
chart grade stays and says why, naming the nearest depth and how far off which seat is. A grade made this way says so
in its note ("read against the stored 80bb game, the nearest your stacks: you have 87bb effective, and every seat still
in is within 9% of 80bb"), and the record keeps the depth (`pfDepth`). Practice is unchanged: it deals equal stacks at
a stored depth, so its grade is the exact game.

The tolerance is measured (`scripts/pf_depth_tolerance.py`). Each test table was solved at its own stacks, natively at
the charts' sizes and 1,500 iterations like the grid (0.80 to 1.05 mbb/hand a seat on lz4). Then 3,000 hands were played on
it with the charts' mix and 3,000 with every option evenly, and each decision was graded both by its own solve and by
the nearest stored game read as Analyze reads it. The tables, UTG to BB:
- equal at 89, 110, 69, 35 and 170bb (each between two stored depths);
- 100/90/110/100/85/120;
- one short seat (UTG 40, the rest 100);
- one deep seat (UTG 200);
- a short big blind (BB 60);
- 70/130/100/80/120/100.

By each decision's deviation, decisions both ways could read (the charts' mix / every option evenly), lz4:

| Deviation | Decisions | Same verdict | Two or more classes apart | Mean \|EV lost diff\| | p95 \|EV lost diff\| |
|---|---:|---:|---:|---:|---:|
| 0-5% | 6,356 / 6,221 | 98.4% / 97.9% | 0.6% / 0.7% | 0.003 / 0.042bb | 0.005 / 0.073bb |
| 5-10% | 3,458 / 3,338 | 98.2% / 98.0% | 0.7% / 0.4% | 0.004 / 0.061bb | 0.006 / 0.101bb |
| 10-15% | 14,212 / 14,058 | 98.1% / 97.5% | 0.9% / 0.8% | 0.003 / 0.036bb | 0.006 / 0.111bb |
| 15-20% | 675 / 672 | 98.8% / 98.2% | 0.6% / 0.1% | 0.002 / 0.067bb | 0.002 / 0.200bb |
| 20-30% | 773 / 812 | 96.9% / 95.8% | 1.6% / 1.2% | 0.004 / 0.101bb | 0.012 / 0.234bb |
| Over 30% | 4,717 / 4,628 | 98.8% / 97.2% | 0.5% / 0.9% | 0.002 / 0.076bb | 0.000 / 0.175bb |

The stored game could not read 0.3% to 1.0% of decisions in the buckets up to 15%, mostly an all-in whose chips differ
from the stored game's (91 of them at 35bb against the 40bb game, playing the charts).

**The tolerance stays 15% [I].** Up to 15%, the stored game's verdict matches the table's own solve on 97.5 to 98.4% of
decisions, about as often as at 0-5%. Past 15% the lz4 figures are less one-sided than lz3's were (on lz3 the 15-20%
bucket's mean EV gap was 5 to 8 times the 10-15% one). Playing the charts, 15-20% agrees as well as below it (98.8%,
0.002bb). Playing every option evenly, the mean EV gap is 1.8 times the 10-15% figure (0.067 against 0.036bb) and so is
the p95 (0.200 against 0.111bb). From 20% to 30% both ways get worse: verdicts agree on 96.9% and 95.8%, with the
largest two-class shares and p95 gaps in the table. The 15-20% bucket is small (675 decisions), so the data doesn't argue
for 20% clearly enough to widen the tolerance; 15% stays. The over-30% bucket agrees well again. Those decisions come from the tables with one short seat (UTG 40, BB 60) while that seat
is still in, and from the most uneven table (70/130/100/80/120/100). Many are likely opens with the far-off seat yet
to act, which it barely changes. The script doesn't break this down, so that is a guess. A rule that weighed only the seats that can still change the decision might admit them.
(Since 2026-12-15 one does, at 40bb and up: section 50.)

Two more things the tables show:
- With UTG at 200bb and the rest at 100bb, every decision falls in the 0-5% bucket, since UTG plays 100bb effective.
  The deep seat costs nothing.
- While a short seat is in, the rule refuses the decision. A site's table with one short stack will often keep the
  chart grade until that seat folds.

These are verdict agreement and EV gaps between two class-level solves. The stored grid's own error, against a fuller
solve, is on top of them.

**A straddle from any seat [V].** `pf_tree {"straddler": "BTN"}`, with a straddle in the setup, or `straddle: "BTN"`
in the request. The straddler posts 2bb and acts last before the flop (a Mississippi straddle). The first to act is the
seat after the big blind, and an open is 2.5x the straddle. Key suffix `_s{POS}`, words in the label and `pf_limits`.
On the first seat it is the old straddle exactly (same key, same tree), and the blinds can't straddle. Test
`test_straddle_from_any_seat` covers the action order, folding to the straddler, the sizes, and convergence: both of
its games stay under 1.5 mbb/hand a seat in 1,500 iterations (`test_pf_engine.py`, 43 tests OK on lz4). Study's
Tree form doesn't offer it. Its table and the charts play the first seat's straddle only, so a node shown from another
seat's tree would not match the table it is shown on. A request can ask for it.

**5bet rules [V].** `pf_tree {"five": ...}`, Study's Tree form ("5bet": all-in, none, or a raise times the 4bet), and
`pfs=5x:0` or `5x:2.2` in the link:
- unset or `"jam"`: the 5bet is all-in, as before (no new key);
- `"none"`: facing a 4bet, call or fold;
- a number from 1.8 to 3.5: a 5bet to that many times the 4bet, then the 6bet all-in.

A 5bet pot's flop is valued as a 4bet pot's. Key suffix `_5x{v}`, words in the label. Test `test_five_bet_rules` checks
the deepest raise count (4 with the default, 3 with none, 5 sized at 3-handed 200bb) and the size of every 5bet, and
both games converge under 1.5 mbb in 1,500 iterations (passing on lz4). `pfSolve.test.tsx`
covers the form and the link. No published solve has a sized 5bet, so neither rule is measured against one.

**The limp trees [V].** `scripts/pf/measure_limps.py`, 1,500 iterations, lz4:

| Game, spot | Lizard (lz4) | Published |
|---|---|---|
| 6-max 100bb, 5% capped at 4bb, the SB may complete: SB folded to | raise 41.7, limp 7.7, fold 50.6 | gtopreflop raise 43.4 / limp 2.3; thinkgto raise 33.1 / limp 20.5 |
| the same, BB facing the complete | raise 44.4, check 55.6 | none |
| the same without the complete (the stored tree): SB folded to | raise 45.7, fold 54.3 | raise-only solves 43.5 |
| Heads-up 50bb, 0.12bb ante, no rake: SB first in | raise 56.0, limp 39.8, fold 4.2 | GTO Wizard raise 64, fold 4 (limp about 32, derived) |
| the same, BB facing the limp | raise 46.6, check 53.4 | GTO Wizard raise 34 |

What this shows:
- The two published 6-max solves disagree by 18 points on the small blind's limp, so there is no single figure to meet.
  Lizard's 7.7% limp sits between them, nearer gtopreflop's, with the raise share 1.7 points under gtopreflop's.
- The complete costs the rest of the tree a little: the 26-spot score is 2.16 points with it (10 of 26 out) and 2.02
  without (8 of 26 out), 9 facts off either way, both at 1,500 iterations, 0.39 mbb/hand a seat.
- Heads-up, the fold share matches, but Lizard limps about 8 points more and raises 8 less than GTO Wizard. Its big
  blind raises over a limp 12.6 points more often (46.6% against 34%).

That big blind's raise is the largest miss. The 26 spots the flop values were calibrated to (section 18.4) hold no
decision inside a limped pot, so a limped pot's value is among the model's least supported [I].

**Opens by position.** No published solve or chart set found gives a game whose seats open different sizes. The 26
reference spots (`solver/tests/preflop_refs.py`) all open 2.5bb from every seat but the SB's 3bb. So that tree is not
measured against any reference. The 6-max 100bb tree with limps from every seat needs about 2.1 GB, over this
machine's 1 GB a process. Only the small blind's limp has published shares, so that tree isn't measured either.

**The class-level model** is section 31's `lz4` (1.96 points in sample; held-out error not measured again). The rows stay
APPROXIMATE.

**Checked on lz4:** `test_pf_engine.py` (43 tests) and `test_pf_stored.py` (4) OK; `test_pf_offpath.py` quick and with
`PF_OFFPATH_ALL=1`; the full vitest suite; the e2e steps changed for the `_ch` files (7g, 7h, 7j in `e2e/qa.e2e.ts`, and
the "both boxes ticked" step of `e2e/checks.e2e.ts`) against a built preview. The untrained-move fixture
(`pf_untrained.json`, `scripts/pf/untrained_nodes.py`) was rebuilt on the `_ch` games: the rare move that stays graded is
now the BTN's call of a 60bb all-in over an open and a 3bet (0.48% of its range, AA +58.7bb), since in the chart-sized
50bb game UTG's call of a squeeze is 2.5% of its range and no longer rare.

**Not checked in a browser:** the Analyze note, Practice's form at 2 to 5 players and Study's 5bet field are covered by
unit tests only (`grading.test.ts`, `SetupForm.test.tsx`, `pfSolve.test.tsx`).

### 18.13 Stored games with antes and straddles (2026-11-24)

**The set** (`engine/pf_solve.py` `forced_games`, 240 games, keyed by `Spec.key` like the grid: `lz4_6max_100bb_s`,
`lz4_6max_100bb_s_r5c3_ch`, `lz4_9max_40bb_a0.11_ch`):

| | Players | Depths (bb) | Rake | Sizes | Games |
|---|---|---|---|---|---|
| 2bb straddle from the first seat (UTG from 4 players, the button at 3) | 3 to 9 | 50, 100, 150, 200 | none, 5% capped at 3bb | tree's, charts' | 112 |
| a 1bb big-blind ante's share a seat, to the cent | 2 to 9 | 20, 25, 30, 40, 50, 60, 80, 100 | none | tree's, charts' | 128 |

The ante is what a 1bb big-blind ante comes to a seat (0.5 heads-up, then 0.33, 0.25, 0.2, 0.17, 0.14, 0.13, 0.11 at 9
players), the convention Practice's tables already use (`stageAnte`), so a Practice ante asks the stored key exactly. A
site's hand averages its antes over the seats (a 1bb big-blind ante at 6 players is 0.1667bb a seat); within 0.005bb of
the stored share it is read against the stored game, and the grade says so (`grading.ts` `pfSiteGame`, `pfAnteNote`).
Only the first seat's straddle is stored, as it is the only one the tables and the history parser play. Rake is stored
with straddles only (the cash games that straddle are raked; the antes are tournament-like). The ante depths stop at
100bb: a 6-max 200bb anted game is about 1.1 GB to solve, past what a process here keeps under. Order: the straddled
100bb and 200bb games, then the antes at 20 to 60bb, then the rest, so a build stopped part way has the most played.

**The charts' sizes hold with a straddle and an ante.** Over 40 sampled nodes each of the chart-sized trees (6-, 9- and
4-max straddled; 6-, 9-, 8- and 2-max anted, and 6-max at 100bb anted), every raise size in the tree was the Advisor
charts' own size at that node: 0 mismatches.

**Target.** The grid holds a game to 1.5 mbb/hand a seat. Straddled games don't get there: the 4-max 100bb straddled
chart game measured (stored strategy, mbb/hand a seat) 2.82 at 500 iterations, 2.45 at 1,500, 2.44 at 3,000, 2.45 at
4,500 and 2.47 at 9,000, a floor of the class-level game rather than a lack of iterations. A straddle's and an ante's
chips make every pot bigger, and a strategy's error costs in proportion, so a forced game is held to 1.5 mbb per 1.5bb
of chips in before anyone acts (`build_stored.py` `target`): 3.5 with a straddle (1.5 in units of its 2bb and 1bb
blinds), 2.52 at 6-max with the 0.17 ante, 2.49 at 9-max with 0.11. It is solved 1,500 iterations at a time until
within that or 4,500, and installed if within it at 1,500 or within 1.2 times it after more, as the grid's games are
held to 1.8 against 1.5.

**The sample** (built through the CPU slot, one process; the first nine ran before the target above, to 4,500 where the
old 1.5 target wasn't met):

| Game | Iterations | Seconds | mbb/hand a seat | Bytes |
|---|---|---|---|---|
| `lz4_4max_100bb_s_ch` | 4,500 | 12.9 | 2.450 | 1,982 |
| `lz4_4max_100bb_s` | 4,500 | 17.9 | 2.264 | 2,584 |
| `lz4_6max_100bb_s_ch` | 4,500 | 129.4 | 3.049 | 13,068 |
| `lz4_6max_100bb_s` | 4,500 | 237.3 | 3.008 | 16,908 |
| `lz4_6max_100bb_s_r5c3_ch` | 1,500 | 40.8 | 1.027 | 15,057 |
| `lz4_9max_100bb_s_ch` | 1,500 | 52.3 | 0.184 | 13,442 |
| `lz4_9max_100bb_s` | 1,500 | 51.9 | 0.181 | 15,917 |
| `lz4_6max_30bb_a0.17_ch` | 4,500 | 37.7 | 1.962 | 4,380 |
| `lz4_6max_30bb_a0.17` | 4,500 | 97.3 | 1.887 | 6,922 |
| `lz4_3max_40bb_a0.33_ch` | 1,500 | 0.7 | 0.781 | 477 |
| `lz4_3max_40bb_a0.33` | 1,500 | 1.3 | 0.480 | 769 |
| `lz4_9max_40bb_a0.11_ch` | 1,500 | 22.1 | 0.113 | 6,030 |
| `lz4_9max_40bb_a0.11` | 1,500 | 58.2 | 0.159 | 13,745 |
| `lz4_6max_100bb_a0.17` | 4,500 | 651.8 | 2.132 | 49,876 |
| `lz4_6max_100bb_a0.17_ch` | 1,500 | 86.9 | 2.173 | 32,163 |

Raked and 9-handed games converge fast; unraked straddled ones level off between 2.3 and 3.0. The largest game of the
set, 6-max 100bb with antes, peaked at 828 MB resident (957 MB footprint) while solving and measuring in place
(`stored_mbb` measures the packed strategy on the solving game itself instead of a second copy). The 15 files are 193 KB;
at the sample's 10 bytes per decision (7 to 34) the 240 come to about 1.7 MB. The whole set was estimated at about 3.75
CPU hours at 1,500 iterations each, plus the games that need 3,000 or 4,500.

**The stored answer is a live solve's** (`scripts/engine/test_pf_forced.py` `SameAsLive`). Run for the file's
iterations, a live solve's strategy is the file's within 2.5/255 wherever a class reaches a node (the file's 1/255 steps).
A live solve run to its own stop (the worker's Solve: its target, the stall rule or 2,000 iterations), against the file,
first in:

| Game | Live iterations | Live mbb | Stored mbb | Largest gap, an action's share of the range | Mean class gap | Largest single class |
|---|---|---|---|---|---|---|
| `lz4_4max_100bb_s` | 2,000 | 2.341 | 2.264 | 0.08% | 0.16% | 0.311 |
| `lz4_4max_100bb_s_ch` | 2,000 | 2.454 | 2.450 | 0.08% | 0.11% | 0.179 |
| `lz4_3max_40bb_a0.33` | 2,000 | 0.475 | 0.480 | 0.10% | 0.10% | 0.196 |
| `lz4_3max_40bb_a0.33_ch` | 2,000 | 0.733 | 0.781 | 0.22% | 0.17% | 0.305 |
| `lz4_6max_30bb_a0.17_ch` | 2,000 | 1.964 | 1.962 | 0.10% | 0.13% | 0.408 |
| `lz4_6max_100bb_s_ch` | 1,000 | 3.282 | 3.049 | 0.15% | 0.25% | 0.409 |
| `lz4_9max_40bb_a0.11_ch` | 200 | 1.378 | 0.113 | 0.65% | 0.97% | 0.615 |

The ranges agree within a quarter of a percent wherever the live solve gets near the stored game's distance; a single
class near indifference between two moves can sit 0.2 to 0.4 apart, as two runs of the same game settle it differently.
The 9-handed live solve stops after 200 iterations by its own rule, 12 times further from equilibrium than the file, and
is 0.65% of the range off: the stored game is the better answer there. The test holds the two small games to 0.5% (share)
and 0.5% (mean class gap).

**Not measured:** how far these games are from a fuller solve with antes or a straddle. The model's flop values are
fitted to published solves without either, and every answer says so. The rows stay APPROXIMATE.

## 19. Nut advantage on Reports (2026-11-06)

Reports' Nut adv is each range's nut share and the lead between them, by flop: a range's weight at 80% equity or more against the
other range, over its weight with an equity. That's Study's definition, from the same two solver functions, read from
`ranges.json` by `scripts/library/nuts.py` and published as `<spot>/nuts.json`. No solve stores it, so it is calculated, not
solved, and the page and CSV say so. It covers two-player spots; a 3-way spot has no column.

The equity behind it runs over a sample of runouts, thinned to bound the work (`breakdown._runouts`). Against every runout, in
20 flops drawn at random:

| Flops | Share off, on average | Share off, at most | Lead off, at most |
|---|---|---|---|
| 8 of `srp_btn_bb` | 0.71 points | 4.1 | 2.5 |
| 12 of `srp_btn_bb` and `3bp_bb_btn` | 0.41 | 2.1 | 1.6 |

That is noisier than the stored range equity (0.04 of a point on average, under Aggregate reports in `FEATURE_MATRIX.md`),
because a share is a count across a line: a group of hands that sit near 80% can cross it together on a small change. Random
runouts did no better: 540 of them, at three times the time, were off by 0.35 on average and 4.4 at most. Every runout would
take about 2.5 s a flop, about 19 hours on one core over the library, so the step keeps Study's sample and the page states the
error. A small lead may be no lead. This sample of flops is small, and no flop's share has been checked by a second engine.

## 20. Tournament preflop solved in prize equity (2026-11-11)

`engine/pf_icm.py` solves a tournament's preflop as a game in which every outcome is paid in prize equity, and
`engine/pf_icm_study.py` answers Study's Solver source with it when a spot has payouts or bounties. The worker imports it
through a build-time edit declared in `solver/UPSTREAM.json`. It's the cash solve's game (`pf_game.py`: 169 hand
classes, card removal by `PAIR_COMPAT`, discounted CFR, the same flop model) with these changes:

- Each seat plays its own stack less its ante. A short blind posts what it has. A jam is offered beside the open at 25bb
  effective or less. A raise over a short all-in plays to the deepest stack that can call it.
- Every terminal is paid by `icm.Model.value_batch` (Malmuth-Harville, at most 12 seats plus field stand-ins, bounties by
  the proportional model) in chip equivalents of prize equity, so a winner-take-all pays chips exactly. A pot with
  unequal all-ins splits into side pots, and a bust pays its bounty to whoever wins the busted player's last chips.
- A seat that has folded is paid its prize equity as the hand plays out (`ICMGame.bystanders`). If the two players
  left can bust each other, a folded seat gains. Chips give it nothing either way.
- Three players at most reach a showdown (two from 7-handed on), as in the cash game. A raise is refused once three
  others are all-in for less, since they can't fold.
- The sizes are the cash game's: 2.5bb opens (3bb from the small blind, which may also limp), and 3bets to 3x, or 4.8x
  from a blind. Practice's chart opponents play these sizes, which a stored preset needs (20.5). The first version
  opened 2.2bb (2bb at 25bb or less), as solved MTT charts do. The spec's key includes the sizes, so a stored file with
  other sizes is never loaded.

### 20.1 Checks against the engine's own models (`scripts/engine/test_pf_icm.py`, 13 tests, about 15 s)

| Check | Result |
|---|---|
| In chips at equal stacks, against `pf_game.Game` on the same tree (2- and 3-handed) | Strategies equal to 1e-12, same exploitability |
| Winner-take-all prizes against chips (4-handed, unequal stacks) | Payoffs equal to 1e-14, strategies to 1e-12 |
| Heads-up push/fold against `pf_classes.push_fold` | Jam 72.85% vs 72.84% at 5bb, 58.70% vs 58.66% at 10bb, 45.9% vs 45.4% at 15bb |
| 3-handed 10bb jam-or-fold, 50/30/20, against the advisor's push/fold in prize equity, with the same game (no overcalls, folded seats paid nothing) | Button jams 38.4% vs 38.3%; BB calls a small blind's jam 23.3% vs 23.2% |
| The same, 4-handed (CO first in) | 42.3% vs 42.3% at equal 10bb stacks; 25.8% vs 24.9% at 8/15/6/11bb |

### 20.2 What prize equity changes (3-handed, 10bb each, jam or fold)

| Prizes | Button jams | BB calls an SB jam |
|---|---|---|
| Chips (and winner-take-all, identical) | 32.7% | 37.3% |
| 50/30/20 | 25.6% | 23.3% |
| Satellite, 2 seats | 19.7% | 9.8% |

KO bounties of 20 on every head (3-handed, 20/8/20bb, 60/40) widen the big blind's call of the 8bb small blind's jam
from 30.7% to 43.0%, since it covers.

The full model jams tighter than the advisor's push/fold because folded seats gain (BTN 25.5% against 38.4% in the
same 3-handed spot). A fold by the button there is worth +0.17bb of prize equity, because the blinds may bust each other.
The advisor values a fold at nothing. A direct best response checks this for 72o (EV 0.0267bb against the game's own
0.0267). Which is closer to real play is a modelling question: the bystander gain is real ICM, while a range-average
share of who busts is the model's simplification.

### 20.3 Convergence (mbb/hand of prize equity a seat, the solve's own game)

Measured by `scripts/pf_icm/convergence.py` with the 2.5bb opens. Figures are the mean over seats, with the worst seat
in brackets where it stands out.

| Game | Nodes | Exploitability by iterations |
|---|---|---|
| 3-handed 15/9/22bb, 0.1bb ante, 50/30/20 | 60 | 6.8 at 100, 0.65 at 200, 0.15 at 400, 0.064 at 800 |
| Sit & go bubble: CO 24, BTN 16, SB 9, BB 18bb, 0.25bb ante, 50/30/20 | 202 | 1.29 at 500, 1.28 at 1,000, 1.29 at 2,000 (BB 4.2) |
| The same in chips | 202 | 4.6 at 500, 4.7 at 2,000 (BB 10.5) |
| The same in chips at equal 24bb (the cash solve's game) | 197 | 3.1 at 300, 2.8 at 1,200 |
| The same in chips, heads-up pots only | 112 | 0.034 at 300, 0.0018 at 1,200 |
| 6-max, 20bb each, 0.125bb ante, 50/30/20 | 1,525 | 9.1 at 100, 2.2 at 300, 1.5 at 600 |
| 6-max, 25/12/40/18/30/22bb, 50/30/20 | 2,703 | 3.7 at 100, 0.85 at 300, 0.61 at 600 |
| The same two in chips | 1,525 / 2,703 | 2.2 / 0.64 at 600 (the equal one is the cash solve's game) |

The solve levels off rather than converging to zero, and the cause is the 3-way pot. A game with heads-up pots only
converges to 0.002. The cash solve at equal stacks levels off at 2.8 in the same table, which is what upstream's
`STALL` rule is for. A 3-way showdown is valued from each player's range-average share against the other two (six
hand orders, weighted by those shares). That makes the payoff depend on the strategies, so CFR settles on a floor.
With unequal stacks the side pots raise the floor (4.7 in chips on the sit & go bubble). Prize equity lowers it (1.3
there), since a bubble makes 3-way all-ins rarer. With the first version's 2.2bb opens the same tables levelled off
higher: 1.83 on the sit & go bubble (267 nodes), and 2.1 and 2.5 at 6-max (3,311 nodes for the unequal one).

A small tree runs to `pf_study.MAX_ITERS` (2,000) and reports its distance. The badge shows it ("1.28 mbb/hand from
equilibrium"), so a game that stopped above the 1.5 target says how far.

### 20.4 Speed and size

Natively, the sit & go bubble (202 nodes) runs 2,000 iterations in about 5 s. 6-max at 20bb (1,525 nodes) runs 600 in
about 19 s, and the unequal 6-max (2,703 nodes) 600 in about 24 s. A browser takes roughly 1.75x that, pf_study's
measured ratio. In the dev build's browser worker, the first version's sit & go bubble ran 2,000 iterations in 31 s with
the pane hidden, which throttles the page. The panel had estimated 5 s, so `estimate_seconds` (pf_study's rule, scaled
by nodes and seats) runs low on these trees. The browser takes up to 70,000 nodes x seats (`BROWSER_WORK`), and the
local server 300,000:

| Table | Nodes | Browser |
|---|---|---|
| Heads-up, 3 left, sit & go bubble (2-4 players) | 22-202 | yes, seconds |
| Final-table bubble (5 players, 8-40bb) | 895 | yes |
| 6-max at 20bb | 1,525 | yes |
| MTT bubble (8 players, 6-48bb) | 13,088 (with 2.2bb opens) | no: local server |
| Final table (9 players, 6-62bb), Early (8 at 60bb) | 24,924 / 33,978 (with 2.2bb opens) | no: local server |

### 20.5 Stored presets, and Practice graded by them (2026-11-11)

Six stage and format presets are solved once (`scripts/pf_icm/build_stored.py`, 1,500 iterations, as for the cash grid)
and stored in `engine/pf_icm/` with a manifest (`stages.json`). The worker reads them from the site's `pf/` folder. So
Study answers them at once, and Practice grades a session set to one of them, as long as it is set up as the preset
sets it, not played out, and has no bounties. The 8- and 9-player presets were left out here, as their trees were over the
browser's size cap and took 2-5 GB to build natively; they are stored since 2026-11-13 (20.6).

| Preset | Nodes | mbb/hand a seat | Build | File |
|---|---|---|---|---|
| Final-table bubble (5 players, 20/40/8/28/14bb, 9 paid, another table of 5) | 895 | 0.95 | 20 s | 7.3 KB |
| Three left (30/55/15bb) | 78 | 0.12 | 2 s | 1.1 KB |
| Heads-up (40/60bb) | 22 | 0.015 | 1 s | 0.4 KB |
| Sit & go bubble (24/16/9/18bb, 50/30/20) | 202 | 1.28 | 5 s | 2.3 KB |
| Sit & go, 6 players (75bb, 65/35, no ante) | 7,542 | 1.13 | 176 s | 50.8 KB |
| Double or nothing (6 at 50bb, 3 paid, no ante) | 4,667 | 0.57 | 87 s | 23.5 KB |

`scripts/pf_icm/coverage.py` measures how much of Practice's preflop the solve grades. It plays 1,000 hands a preset,
moving your seat each hand, and makes the checks `pfGrade.ts` makes:

| How the hand is played | Decisions graded by the solve |
|---|---|
| The charts' opponents and buttons, as before (`--charts`) | 4.8% on the sit & go bubble (100 hands). The charts open 2.5bb where the tree opened 2bb, and offer no jam beside the open |
| The opponents drawn from the solve and your buttons its options. You play the solve's mix where it answers, else the chart's | 100.0% on every preset (12,897 decisions) |
| The same, but you pick any option evenly | 93-97% a preset. The rest are lines the solve doesn't take with your class ("it holds no EV for it"), or rarely plays |

So in these sessions the preflop is played on the solve's tree (`PracticeHand.pfOptions`). Where the solve reads the
spot, your options are its own. Each opponent's preflop move is drawn from the solve's mix for that hand class
(`pf_icm_study.play`, asked by the request's `pf_play`, and only for a stored key). Two details keep the table and the
tree alike:

- A jam bigger than anyone left can call is played on the tree to the deepest of them. The node reports the rest
  (`uncalled_bb`), which `chipsOff` takes off the table's pot.
- An opponent's raise keeps the tree's size to the cent (4-bets to 17.25bb).

Checked in a browser (dev build, 2026-11-11) over 18 hands of the sit & go bubble: 17 preflop decisions were graded by
the solve and one by the push/fold model. That one came after my test loop raised T4s from the small blind, a class the
solve had folded by then, and the grade says so.

### 20.6 Seven to nine players, and the final-table set (2026-11-13)

From 7 players the tree drops one more family of lines, as `engine/pf_engine.py`'s 7+ tree does: once the pot has been
raised twice, a player who hasn't put chips in by choice can only fold. There are no cold 4bets, and no cold calls of a
3bet or of a jam over a raise (`build(cold4=False)`). At most two players see a flop, as before. The solve's label and
each answer (`pf_limits`, shown on the badge) say so, and the key hashes it, so 2 to 6 player keys are unchanged. These
lines are rare at a full table, but they made most of its nodes:

| Table | Nodes before | Nodes now | Browser (70,000 nodes x seats) |
|---|---|---|---|
| Bubble (8 players, 6-48bb) | 12,226 | 1,310 | yes |
| Early (8 at 60bb) | 24,470 | 2,148 | yes |
| Final table (9 players, 6-62bb) | 23,356 | 2,096 | yes |
| 9 players at 200bb, equal | over the native cap | 5,593 | yes |

Every table up to the 250bb stack limit now fits the native cap (the biggest is 6 players at 200bb or more: 14,157 nodes,
85,000 of 300,000). Stored at 1,500 iterations (`scripts/pf_icm/build_stored.py`, one process a game):

| Preset | Nodes | mbb/hand a seat | Build | File |
|---|---|---|---|---|
| Early | 2,148 | 0.12 | 49 s | 14.9 KB |
| Bubble | 1,310 | 0.24 | 32 s | 8.6 KB |
| Final table | 2,096 | 0.20 | 55 s | 12.6 KB |
| Sit & go, 9 players (75bb, 50/30/20, no ante) | 3,318 | 0.08 | 65 s | 17.8 KB |

The final-table set (`pf_icm_stored.FINAL_TABLE_SET`, the page's `finalTableStacks`) is 105 spots: 3 to 9 left; 10,
15, 20, 30 or 40bb average; equal stacks, the chip leader on the button with twice the average, or a short big blind
with 40% of it (the rest share what's left, to 0.1bb). Every spot pays a 9-paid final table's prizes left
(30/20/14/10.5/8/6.5/5/3.5/2.5) and has the stages' 1bb big-blind ante as each seat's share, no other tables and no
bounties.

| Players left | Nodes | mbb/hand a seat | Build (15 spots) | Files |
|---|---|---|---|---|
| 3 | 42-82 | 0.04-1.62 | 17 s | 15 KB |
| 4 | 137-401 | 0.08-0.75 | 54 s | 34 KB |
| 5 | 378-1,552 | 0.11-0.80 | 225 s | 81 KB |
| 6 | 924-5,002 | 0.15-0.80 | 658 s | 179 KB |
| 7 | 632-1,102 | 0.02-0.10 | 228 s | 82 KB |
| 8 | 985-1,720 | 0.02-0.10 | 333 s | 118 KB |
| 9 | 1,464-2,542 | 0.02-0.08 | 528 s | 161 KB |

That is 34 minutes of one core and 670 KB; the 115 stored files are 809 KB in all. The 7 to 9 handed spots converge
further than the 5 and 6 handed ones because their trees end sooner. Each number is the solve's distance from the
equilibrium of its own simplified game, not from a full-tree solve (20.3). The 1.62 mbb spot is 3 left at 10bb with a
short big blind, where most hands are jams.

### 20.7 The tournament preflop on the cash grid's engine, and the 767-spot set (2026-11-17, rebuilt 2026-11-22)

**Two engines, one game.** `engine/pf_icm_calib.py` (2026-11-17) plays `engine/pf_icm.py`'s tournament tree on the cash
grid's engine instead: `engine/pf_engine.py`'s game, `engine/pf_model.py`'s calibrated flop values, and every outcome paid
by the prize model through pf_engine's pluggable payoff. It prices folded seats in one vectorised pass, and pays a bust's
bounty to the seat that won the busted player's chips. Neither `pf_engine.py` nor `pf_model.py` is edited. At the time,
pf_icm's own game (`ICMGame`) valued flops with upstream's library flop model, and the new engine was closer on all four
published chip-EV references:

| Reference (source) | Upstream flop model (11-17) | pf_engine + calibrated (11-17) |
|---|---|---|
| 40bb MTT, SB vs CO open (Poker Academy, 9-handed, 1bb BB ante) | 10.57 | 7.57 |
| 40bb MTT, SB vs BTN open (same) | 19.07 | 12.17 |
| Heads-up 50bb, SB first in (GTO Wizard, 0.12bb ante) | 9.07 | 4.47 |
| Heads-up 50bb, BB vs SB limp (same) | 17.10 | 11.90 |
| Mean | 13.95 | 9.03 |

The numbers are mean absolute errors over the node's fold / call / raise shares, in percentage points
(`scripts/pf_icm/compare_models.py`, 1,000 iterations each).

From 2026-11-18, `ICMGame` takes `pf_model.py`'s calibrated flop values itself (section 18.9, tag `cal1`). From
2026-11-22 it runs on the exact equity table (tag `cal2`, section 31). The comparison was then
run again on that base (`compare_models_refs.json`, `compare_models_icm.json`,
`library-build/runs/w1_check2.log`):

- **Chip EV:** the two engines read the same on all four references to 0.1 point: 6.77, 10.53, 5.10 and 12.40, a mean of
  8.70.
- **Prize equity:** over 22 spots (16 final-table spots at 3, 5, 6 and 9 left, 15 and 30bb, in the new shapes and the
  top-heavy structure, plus the Final-table bubble and the Sit & go bubble), first-in raise-or-jam shares by seat differ
  by 0.0 to 1.43 points on average per spot (mean 0.29), 3.7 at most.
- **Class by class:** at 300 iterations the two differ by about 0.02 of a class's frequency on average. Each prices a
  three-way pot and a folded seat its own way (`test_pf_icm.py` `Calibrated.test_close_to_pf_icms_game`).
- **Speed:** pf_engine's version takes 1.1 to 3.6 times as long (median 1.8): 654 s against 365 s for the 22 spots.

So `ICMGame` stays the game that Study and the stored spots solve. `pf_icm_calib.py` is a cross-check from the cash
grid's engine, and its tests run with the engine tests.

One fault was found and fixed while writing the cross-check. pf_engine's nonlinear payoff (prize equity) gives a
three-way all-in's side pot to the deeper of its two contenders whenever the main pot's winner can't take it, which
favours the deeper stack. `pf_icm_calib.Game` splits it evenly between the two, the same even weighting pf_engine gives
the losers of the main pot. Chip EV, being linear, splits it by heads-up equity per class. `ICMGame` orders the hands by
their range-level shares, which is finer than either.

**The stored set** (`engine/pf_icm_stored.py` `ALL`, written out as `engine/pf_icm/sets.json`, which the web's
`PF_ICM_PRESETS` is tested equal to) grows from 115 spots to 767:

| Set | Spots | What varies |
|---|---|---|
| Stages and formats | 10 | as before (the spin is the cash grid's) |
| Final table | 490 | 3 to 9 left at 10, 15, 20, 30 or 40bb average. The 105 as before (equal, chip leader on the button, short big blind; Lizard's 9-paid prizes); the same 105 on each of three posted structures (flat, standard, top-heavy: the first nine places of WSOP Online's top 20%, 15% and 10% paid tables); and 70 more with the chip leader in the big blind or the short stack on the button |
| Bounty | 36 | KO and PKO on Early, Bubble, Final-table bubble and Final table (3 levels each), and PKO 2.5 or 5 a head on the final-table set at 6 and 9 left, 15 and 30bb, in its three shapes. Every seat has the same bounty, and the field's is the same |
| Satellite | 117 | 3 to 9 left with one or two fewer seats than players (2 seats at least), 10, 15 or 25bb average, the three shapes |
| Chip EV | 114 | every stage but Double or nothing (the cash grid holds it), and the final-table set's 105 stacks in chips |

**Keys.** A stored key is the game's key as the worker computes it, with `pf_icm.FLOP_MODEL_TAG` in it. `cal2` means the
exact equity table and the calibration whose digest is `MODEL_DIGEST`; any other table or calibration keys as
`cal2-<digest>`. A file solved on another table is therefore never read.

- `build_stored.py` counts an entry as current only when its file is there under the key its request's game has now.
- `index` writes `web/src/features/practice/pfIcmBuilt.json`: the tag, and the spots built under it. The page matches
  only those spots.
- The 115 presets re-solved on main under `cal2` keep their keys, so only the 652 new spots were built.

**The build** (`library-build/runs/w1_pf_icm_build.log`): 652 spots built through slot.sh on 2026-11-22, 2 workers,
14,755 s of solving (4.1 CPU hours), no failures, about 285 MB a process at most. With the 115 presets, all 767 are
current under `cal2` keys, 5.24 MB in all.

| Set | Built | Seconds | mbb/hand a seat (min to max, median) | Size |
|---|---|---|---|---|
| Final table (new) | 385 | 8,461 | 0.019 to 3.41, median 0.19 | 2,591 KB |
| Bounty | 36 | 1,632 | 0.039 to 14.45, median 0.78 | 400 KB |
| Satellite | 117 | 2,159 | 0 to 1.69, median 0.014 | 718 KB |
| Chip EV | 114 | 2,502 | 0.088 to 12.43, median 1.56 | 687 KB |

Prize-equity spots level off under 4 mbb/hand a seat (the highest, 3.41, is the top-heavy 3 left at 10bb with a short
big blind). Chip-EV and bounty spots level off higher: a short big blind's three-way side pots set a floor the solver
doesn't get under in its iterations, up to 12.4 in chips and 14.45 with bounties (Bubble, KO 0.4 a head). Even 14.45
mbb is 1.4% of a big blind: under 1% of the smallest preflop pot (1.5bb), below the grade's Inaccuracy line of 2% of the
pot (`grade.ts` `INACCURACY_PCT`). The tests hold prize-equity spots under 4 and chip-EV and bounty spots under 15
(`test_pf_icm_stored.py`, `pfIcmBuilt.test.ts`).

A slice on pf_engine's version before the switch, at 1,500 iterations (files not kept):

| Spot | Nodes | mbb/hand a seat | Build | Peak memory |
|---|---|---|---|---|
| 3 left, 10bb, equal stacks, chip EV | 54 | 1.23 | 1.0 s | 95 MB |
| Satellite, 2 seats for 3 left, 10bb, chip leader on the button | 42 | 0.000 | 1.9 s | 94 MB |
| 3 left, 15bb, short big blind, top-heavy payouts | 54 | 0.31 | 2.9 s | 98 MB |
| 6 left, 15bb, chip leader on the button, PKO 2.5 a head | 1,407 | 0.45 | 43.6 s | 198 MB |
| 9 left, 30bb, chip leader on the button | 1,713 | 0.04 | 49.4 s | 285 MB |

## 21. Flop abstraction error (2026-11-11)

A live flop solve doesn't play the game it is asked about. Below the flop it plays the turn by rank class, the turn and
river by hand bucket, and the river cards by sample (docs/research/03 §2.5). The exploitability on its badge is
measured inside that smaller game. `scripts/benchmarks/abstraction.py` measures what the badge can't see, in the way
upstream measured its library against an outside solver, but with Lizard's exact mode (section 14) as the full game:

1. solve the spot in one of the app's flop models, natively, to its own iterations (Fast 400, Accurate 1,000, the
   library 300);
2. solve the same spot and menu exactly, with every turn and river dealt per combo, for 1,000 iterations;
3. for each player, solve the exact game again with that player's every flop decision held, combo by combo, at the
   model's mix (`engine/nodelock.py` `hold_strategy`), and everything after the flop re-solved, that player's own
   later play included.

**Given up** is the player's value in step 2 minus their value in step 3, in % of the pot. It is the EV the model's
flop strategy loses against every card dealt when both players play the turn and river perfectly afterwards. As a
control, the exact solve's own flop held the same way (`exact-self`) must give up nothing beyond convergence.

**The models.** Fast and Accurate are the browser's (`solver/gto/static/worker.js`). Fast plays the turn by rank class
and the turn and river by 32 hand buckets, over every third river. Accurate uses 64 buckets over every river. The
library model is `flop_library.library_config`: the turn by rank class per combo, the river dealt, and 64 buckets on
each card. Three variants show which part costs what: Fast with 8 buckets (`fast-k8`), and one part alone with the rest
exact, either the turn classes (`turn-classes`) or the river by 32 strength buckets without its card (`river-strength`).

**The spots.** The ranges are narrow on purpose, because the exact game holds every turn and river per combo at about 34 bytes
a cell: about 30 combos a player, 24M to 28M cells and 830 to 950 MB a solve. The flop menu is 33/75% with a 50% raise
and one raise a street. The turn and river play one size, 75%, which is the menu every live flop solve plays below the
flop (`Config.later_sizes`), so what's measured is the card and hand abstraction, not a smaller menu.

| Spot | Board | Pot, stack | Ranges |
|---|---|---|---|
| `srp-K72` | Ks7d2c | 5.5, 97.5 | 77, 22, K9s, QJs, JTs, 98s, 65s / AA, KK, AKs, KQs, QQ, A5s |
| `srp-JT8` | JdTd8c | 5.5, 97.5 | 88, T9s, 97s, Q9s, AdXd, 65s / AA, JJ, AJs, KQs, 98s, KdQd, A5s |
| `3bp-AJ3` | AhJd3c | 20, 80 | AA, KK, AKs, AQs, A5s, KQs, 76s / AJo (half), QJs, JTs, TT, 33, KJs |

**Measured [M]**, `results/abstraction.json`, native, one thread, through `slot.sh`. Given up is in % of the pot, OOP
then IP. "Own game" is the figure the model's badge would show. The exact solves were 0.019% to 0.087% from
equilibrium, and 0.009% to 0.074% with a flop held.

| Model | K72 own game | K72 given up | JT8 own game | JT8 given up | AJ3 own game | AJ3 given up |
|---|---|---|---|---|---|---|
| exact-self (control) | 0.087 | 0.001, 0.000 | 0.029 | 0.000, 0.000 | 0.019 | 0.000, 0.000 |
| Fast | 0.036 | 2.17, 2.25 | 0.031 | 1.00, 4.85 | 0.069 | 0.64, 0.22 |
| Accurate | 0.005 | 2.23, 2.33 | 0.006 | 0.78, 5.41 | 0.027 | 0.47, 0.26 |
| Library | 0.499 | 0.25, 0.34 | 0.143 | 0.48, 2.14 | 0.113 | 0.09, 0.12 |
| Fast at 8 buckets | 0.116 | 1.72, 0.88 | 0.040 | 2.13, 5.41 | 0.068 | 1.84, 1.16 |
| Turn classes alone | 0.096 | 0.26, 0.25 | 0.029 | 0.15, 0.02 | 0.022 | 0.09, 0.13 |
| River strength alone | 0.005 | 2.39, 1.62 | 0.007 | 0.38, 2.10 | 0.010 | 1.22, 2.14 |

Over the six player-spots, Fast gave up 1.85% of the pot on average and 4.85% at most. Accurate gave up 1.91% and
5.41%, and the library model 0.57% and 2.14%. Their own badges read 0.005% to 0.5%. The largest flop frequency gaps
against the exact solve, per spot and model, were 24 to 75 points on one decision's action, range-wide.

**What it shows.**

- **The badge understates the distance from the full game.** It does so by one to three orders of magnitude, on every
  spot and model. The control gives up nothing (0.001% at most), so the gap is the abstraction, not the method.
- **Accurate is no closer than Fast.** Its extra buckets and iterations bring its own-game figure to 0.005%, but the
  full-game cost stays the same or grows: its game is solved better, not made closer to the full one.
- **The library model is 3 to 8 times closer** than either browser model, though its own figure is the largest of the
  three. It keeps the river card and buckets on each card.
- **Most of the cost is the river abstraction,** in particular playing the river by strength without its card. That
  variant alone gave up up to 2.4%; the turn classes alone at most 0.26%. The parts don't add up to the whole:
  equilibria aren't unique, and errors from different parts can cancel.
- **Fewer buckets isn't consistently worse.** Fast at 8 buckets gave up less than Fast on K72 for IP, and more on AJ3.
  These ranges put one or two combos in a bucket, so bucket count isn't what limits the models here.

**Surfaced.** Since this measures the answers people see, a heads-up flop answer from the browser's Fast or Accurate
(live, or a node lock on it) or from the flop library carries it in its provenance, beside its own figure
(`web/src/solver/abstraction.ts`): "this flop model gave up 1.9% pot on average, up to 4.9%, against the full game on 3
narrow test spots". It isn't put on Quick, a local server's solves (their configs are the server's own), turns, rivers,
multiway pots or tournament spots, none of which were measured. The band and the approximate flag are unchanged: they
describe convergence in the solved game, which the figure beside them still is.

**Not established.**

| Not covered | Why it matters |
|---|---|
| Real ranges | 30 combos a player, not 500 to 600. With real ranges a bucket holds 10 to 20 combos where here it holds one or two, which could push the cost either way; the 8-bucket variant didn't move it one way consistently |
| Bigger menus | One raise a street, two flop sizes; the turn and river at one size in both games |
| More spots | Three boards. JT8, the wet board, cost most; a spread over many boards would need a faster exact game |
| The browser | Native, compiled core. The browser runs the same configs on the wasm core, which section 16 found to agree with native |
| Turns | A turn solve deals every river per combo and buckets nothing on the turn itself; only river classes were measured here (section 16's river-class lock notes) |

The solves took about 1.2 hours of one core through `slot.sh`: 1 to 3 minutes a held solve, 830 to 950 MB, and up to
990 MB for the library model's own solve on JT8.

## 22. Bigger heads-up trees (2026-11-11)

The Solve page offers up to 5 bet and 5 raise sizes a street and a raise cap of 1 to 4 bets and raises a street.
Settings offers a tree cap: Phone 12M, Standard 24M (upstream's `MAX_CELLS`) or Large 32M cells; native runs allow
up to 64M (`engine/tree_depth.py`, `web/src/solver/treeDepth.ts`). These apply to heads-up solves only. A tree past
the cap is cut to fit by upstream's `TRIMS`: fewer sizes, then fewer raises, with a note saying so. On a turn or river,
upstream also caps the tree by what the mode's time allows (`advisor.py` `_cells_cap`), so on a slow device a bigger
cap helps only where that time allows.

**Cells [M].** `scripts/benchmarks/tree_depth.py cells` counted them by walking the tree, with no arrays built. The
setup: BTN open against a BB defence, 594 and 574 combos, at the worker's Fast config; Accurate's turns and rivers are
the same trees, and its flops are a little larger. The menus are the same each street: `app` is 33/75% with a 50%
raise; `3x3` is 33/75/125% with 50/100/200% raises; `5x3` is 25/33/50/75/125% with those raises; `5x5` also adds
33/50/75% raises. Millions of cells at a raise cap of 1, 2, 3 and 4:

| Root | app | 3x3 | 5x3 | 5x5 |
|---|---|---|---|---|
| Flop `Ks7d2c`, pot 5.5 | 0.1, 0.4, 0.6, 0.6 | 0.2, 0.9, 1.5, 1.8 | 0.3, 1.6, 2.8, 3.4 | 0.3, 2.4, 6.9, 14.3 |
| Turn `Ks7d2c5h`, pot 11 | 1.3, 4.2, 6.2, 6.5 | 2.8, 12.4, 17.7, 18.0 | 7.0, 39.1, 54.7, 55.6 | 7.0, 91.4, 200.7, 250.7 |
| River `Ks7d2c5h9s`, pot 22 | under 0.05 at every cap | 0.0, 0.1, 0.1, 0.1 | 0.0, 0.1, 0.1, 0.1 | 0.0, 0.2, 0.3, 0.4 |

The turn is where the cap binds, because a turn solve deals every river per combo. A flop solve plays the turn and
river at one size by bucket (`Config.later_sizes`), so even its largest menu stays under Phone's cap. On a turn:

- 3 sizes and 3 raises (17.7M) fit Standard;
- 5 sizes at 2 raises (39M) pass every browser cap and are cut;
- 5x5 at 4 raises (251M) passes even the native 64M.

The raise cap counts the bet: at 2, a bet and a raise; after that, the player facing a bet may only fold, call or go
all-in. That is the engine's `Config.max_raises`, and the page's words say it the same way.

**Memory [M].** `tree_depth.py memory` solved each tree briefly in a process of its own, natively on one thread, and
read its peak resident memory. For turns, from 2.8M to 17.7M cells (136 to 602 MB), the peak fits 47 MB plus 33 bytes
a cell. That gives about 424 MB at Phone's 12M, 801 MB at Standard's 24M and 1,052 MB at Large's 32M. A flop's cell costs
more, about 51 bytes (772 MB for the 14.3M-cell 5x5 flop at 4 raises), but no flop menu the page allows builds past
19M. Upstream notes that Pyodide's heap ran about 10% under native on the same tree (`advisor.py`, above `MAX_CELLS`),
so these figures are the high end for the browser. The worker's heap is 2 GB, shared with the solves it keeps; before a
solve bigger than the room left, `engine/tree_depth.py` evicts kept solves to make room (`_make_room`).
`web/src/solver/treeDepth.ts` shows these figures in Settings ("12M cells, up to ~0.4 GB").

**Not established.**

- **A browser's own peak.** It wasn't measured in a browser, and a phone's tab may be killed before the worker's heap
  fills. Standard is the default on every device; Phone is offered for small ones, not set from a measured limit.
- **Time.** The cap is in cells, and a turn or river solve's time cap still applies (`_cells_cap`), so a slow device may
  solve a smaller tree than its cap allows. How long a Large tree takes to converge in the browser wasn't measured.
- **Accuracy at depth.** Bigger menus aren't compared against an outside solver here. They are the same engine on a
  bigger tree, with its exploitability measured in that tree as before.

The Solve page's controls (the raise cap and up to 5 sizes) and the Settings tree cap were checked in the browser on
2026-11-11, on a local build without a solve.

## 23. Bunching (2026-11-13)

An option on the Solve page and in Study (`engine/bunching.py`): the ranges entering the flop are weighed by the hands
the seats that folded preflop were holding. Each remaining combo h gets F(h) = P(no folder holds a card of h), from the
folders' card moments under their fold ranges (the charts' or the preflop solve's), and every street is solved live on
the weighted ranges. Measured by `scripts/engine/measure_bunching.py` (through the shared slot, 5 min, peak 496 MB).

### 23.1 The combinatorics (`scripts/engine/test_bunching.py`, 23 tests, about 17 s)

- One and two folders: the moments are exact (matrix sums), and match brute force over every deal of small random fold
  ranges to 1e-12, F and the next card's odds included.
- Three or more: rejection-sampled, 60,000 deals. Against brute force on three folders, every combo's F is within 4.5
  of its stated standard errors, with the mean |z| under 1. The stated error, sqrt(F(1-F)/60,000), is 0.26-0.31% of F
  on the spots below, and the badge says it.
- The plan (moments, factors, the next card's odds) takes 0.02-0.07 s natively for the charts' folds; reading the
  preflop solve's folds adds about 0.5 s the first time.

### 23.2 How much the folds move the ranges

From the charts' folds, at 100bb: each remaining range's combos before and after weighting, and the lowest factor F in
the range over its highest (the weight the most-blocked combo keeps against the least-blocked one):

| Spot | Folders | Remaining combos (even -> weighted) | Lowest F / highest F |
|---|---|---|---|
| UTG vs BB, Kd7c2h | HJ, CO, BTN, SB | UTG 223 -> 210, BB 337 -> 319 | UTG 0.89, BB 0.91 |
| BTN vs BB, Kd7c2h | UTG, HJ, CO, SB | BTN 535 -> 474, BB 513 -> 469 | BTN 0.78, BB 0.83 |
| BTN vs SB and BB, Kd7c2h | UTG, HJ, CO | BTN 535 -> 486, SB 50 -> 46, BB 353 -> 333 | BTN 0.82, SB 0.86, BB 0.86 |

("Weighted" is relative to the combo the folds block least, so only the ratios inside a range matter.) A BTN open faces
four tight folds that hold most of the low cards: 22's factor is 0.64 and AA's 0.82, so 22 keeps 78% of the weight AA
keeps. UTG faces folds from wide
ranges that hold every card more evenly, so the effect there is about half as big.

### 23.3 What it changes in the solve

Each spot's flop solved twice at the worker's Accurate config (to 0.01-0.02% of the pot, natively), once on the even
deal and once bunched, every library put aside both times. Read at the first actor's root and at the last actor's node
after checks: the range's frequencies (check / bet 33% / bet 75%, %), the class-weighted mean change of each hand
class's mix (points) and EV (bb), and the node's EV (bb). For scale, the last two columns are the same spot unbunched
at Fast against Accurate.

| Spot, node | Even deal | Bunched | Class mix Δ | Class EV Δ | Node EV even -> bunched | Fast vs Accurate: mix Δ, EV Δ |
|---|---|---|---|---|---|---|
| UTG vs BB Kd7c2h, BB first | 100 / 0 / 0 | 100 / 0 / 0 | 0.0 | 0.023 | 1.58 -> 1.57 | 0.0, 0.125 |
| UTG vs BB Kd7c2h, UTG after a check | 1.0 / 85.1 / 13.9 | 0.2 / 88.7 / 11.2 | 5.9 | 0.033 | 3.920 -> 3.932 | 21.6, 0.069 |
| UTG vs BB 8h6d4c, BB first | 91.3 / 0 / 8.7 | 91.4 / 0 / 8.6 | 3.1 | 0.042 | 2.284 -> 2.265 | 6.8, 0.089 |
| UTG vs BB 8h6d4c, UTG after a check | 45.0 / 45.2 / 9.8 | 44.6 / 46.3 / 9.1 | 9.0 | 0.040 | 3.257 -> 3.272 | 16.3, 0.091 |
| BTN vs BB Kd7c2h, BB first | 100 / 0 / 0 | 100 / 0 / 0 | 0.0 | 0.031 | 1.94 -> 1.93 | 0.0, 0.071 |
| BTN vs BB Kd7c2h, BTN after a check | 26.7 / 58.3 / 14.9 | 24.2 / 64.2 / 11.6 | 12.4 | 0.029 | 3.561 -> 3.576 | 17.3, 0.075 |
| BTN vs BB 8h6d4c, BB first | 90.4 / 3.1 / 6.5 | 92.1 / 3.3 / 4.7 | 4.5 | 0.045 | 2.372 -> 2.367 | 6.1, 0.107 |
| BTN vs BB 8h6d4c, BTN after a check | 56.4 / 0.2 / 43.4 | 56.2 / 0.3 / 43.4 | 6.0 | 0.036 | 3.243 -> 3.228 | 19.3, 0.095 |
| 3-way Kd7c2h, SB first | 61.1 / 35.2 / 3.7 | 63.9 / 32.0 / 4.2 | 5.3 | 0.038 | 3.173 -> 3.146 | 12.0, 0.135 |
| 3-way Kd7c2h, BTN after two checks | 59.4 / 40.5 / 0.1 | 59.7 / 40.0 / 0.3 | 6.1 | 0.040 | 3.199 -> 3.202 | 13.7, 0.230 |

(3-way: BTN opens 2.5bb, SB and BB call; the 3-player solver's Accurate game, 400 iterations, 0.07% of the pot mean
best-response gain.)

What that says:

- **Range frequencies move up to 6 points.** The largest: BTN's small c-bet on Kd7c2h, 58.3% -> 64.2%, its big bet
  14.9% -> 11.6% (the BB's range keeps fewer of the low pairs and gutshots the folds hold, so it is a little stronger
  and BTN bets smaller). Most nodes move 0-3 points.
- **EVs move by hundredths of a bb**: a node's EV by at most 0.027 bb (0.5% of the pot), a hand class's by 0.02-0.05 bb
  on average. Both are about half of how far Fast and Accurate are apart on the same spot.
- **A hand class's mix moves 3-12 points** (combo-weighted mean), less than Fast against Accurate (6-22). Two converged
  solves of nearly the same game can also differ in classes that are indifferent between actions, so part of that
  column is the solution's own freedom, not the folds.

So bunching is a real but small correction on these spots, smaller than the gap between the two speeds. It matters most
where tight folds face a late-position open (BTN vs BB), and least where the folds come from wide early ranges.

### 23.4 What the model leaves out

- **Each player's factor alone.** The exact weight of a pair of hands (one per remaining player) is J = P(no folder
  holds a card of either), not F(h1) F(h2). Over 400,000 sampled folder deals and about 2,700 pairs drawn from the two
  ranges, J / (F1 F2), normalised to its mean, has a root-mean-square spread (the two halves' covariance, so sampling
  noise of 0.04-0.07% is taken out) of 0.29% (UTG vs BB), 0.41% (BTN vs BB) and 0.30% (3-way, BTN and BB), with 95%
  of pairs within 0.58-0.84%. That is a twentieth or less of how far F itself varies across a range (9-22%). The 3-way spot's third player isn't in
  this measurement.
- **The runouts are dealt evenly.** The folds make the next card's odds uneven too: on BTN vs BB Kd7c2h a turn ace is
  8.80% likely against 8.16% even (+7.8% of itself), a king 6.37% (6.12%), a deuce 5.88% (6.12%); on UTG vs BB the ace
  is 8.49%. The solves still deal every turn and river card evenly (upstream's chance nodes, buckets and compiled core
  would all need the weights); Study shows these odds under the switch, said as not played.
- **The flop only.** The factor is conditioned on the flop; a turn's solve narrows from the same weighted flop ranges.
  The turn card's own effect on the folds is the size of the odds above.
- **Postflop folds** aren't counted: their hands are a postflop range, not a preflop fold.

### 23.5 Cost

- **Natively**, a bunched flop solve takes the same time as an even one on the same tree (heads-up 2.7-3.4 s against
  2.8-3.5 s at Accurate; the 3-way 27 s against 19 s, within what the shared machine's load moves a run by), plus the
  plan's 0.02-0.07 s.
- **The real cost is the library.** The flop libraries hold solves of the even deal, so a bunched flop is always solved
  live. In a browser (dev build, threaded core, Fast) on 2026-11-13: BTN vs BB 8h6d4c answered from the library in 0.6
  s, bunched by a live solve in 0.8 s (300 iterations, 0.11% of the pot); 3-way Kd7c2h from the 3-way library in 1.0 s,
  bunched in 5.6 s (400 iterations, 0.07%); UTG vs BB Ts8s3d from the preflop solve's folds in 1.6 s. A device without
  threads takes longer (Fast's flop budget is 8 s).

**Not established.** 4-way pots take the weighted ranges the same way but weren't measured or tested. No comparison with
another solver's bunching was made.

## 24. Custom flop reports against the library (2026-11-13)

(Numbered 24 because the bunching branch took 23 the same day.)

A flop report of your own spot (Reports, "Report over flops" from Solve or Study) solves one flop at a time in the
browser's worker at Fast or Accurate, over the solver's representative set of 9, 25, 49, 95 or 184 flops. Each flop
stands for 1/n of all 22,100. The library's own report of a stored spot holds all 1,755 flop classes, each weighted by
how often it is dealt, solved offline in the library's flop model. To see what a custom report gets wrong,
`scripts/benchmarks/custom_report.py` reports a spot the library stores with the library turned off, the way a custom
report solves a spot the library doesn't store, and compares it with the library's report.

**How.**

- The spot is 6-max 100bb, BTN opens 2.5bb and BB calls (`srp_btn_bb`): 5.5bb pot, 97.5bb behind.
- The live side is the worker's Fast Advisor as `solver/gto/static/worker.js` builds it with 4 or more threads, which
  most browsers give it: Accurate's turn tree, the river inside at 33/75/125%, and the heads-up solve stopped once
  0.2% of the pot from equilibrium, from its 300th iteration.
- It asks the same two questions the page's report asks (`customReport.ts` `solveFlop`): the flop's root, then in
  position after BB's check. Both are study requests.
- It runs natively on one thread, through the shared slot. A solve's numbers don't depend on its threads.
- Every flop stopped at 300 iterations, as in the browser checks, at 0.06% to 0.16% of the pot from equilibrium in its
  own game (mean 0.10%). The time budget never cut a solve short.
- 1.0 to 3.5 s a flop natively (1.7 s on average), 2.6 minutes for 95 flops, 425 MB peak.
- The library side is `library-build/lizard-library/srp_btn_bb/report.json`, the assembled release.
- Results: `scripts/benchmarks/results/custom_report_srp_btn_bb_25.json` and `…_95.json`.

**The averages** (each weighted as its report weights it):

| Column | Library, all 1,755 flops | Library, the 25 | Live Fast, the 25 | Library, the 95 | Live Fast, the 95 |
|---|---|---|---|---|---|
| BB checks | 98.8% | 98.9% | 98.5% | 98.3% | 97.7% |
| BTN bets after the check | 56.1% | 56.0% | 59.5% | 55.0% | 58.2% |
| of those bets, at 75% | 71.8% | 72.9% | 56.1% | 71.4% | 56.4% |
| BB's EV (bb) | 2.04 | 2.04 | 2.03 | 2.06 | 2.05 |
| BB's EV (% pot) | 37.0 | 37.0 | 36.8 | 37.4 | 37.2 |
| BB's equity | 45.5% | 45.5% | 45.6% | 45.6% | 45.7% |

**The differences**, split into their two causes:

- **Sampling** is the library over the set minus the library over every flop: the error of using n flops, not 1,755.
- **Model** is live Fast minus the library, on the same flops: Fast's flop model against the library's.
- **Report** is what a user sees: the live report minus the library's report, both causes together.
- **Per flop** is the mean (and largest) absolute difference flop by flop, live against the library.

| Column | Sampling, 25 | Sampling, 95 | Model, 25 | Model, 95 | Report, 25 | Report, 95 | Per flop mean (max), 25 | Per flop mean (max), 95 |
|---|---|---|---|---|---|---|---|---|
| BB checks (points) | 0.1 | -0.2 | -0.4 | -0.6 | -0.3 | -0.8 | 0.4 (3.0) | 0.9 (8.0) |
| BTN bets after the check (points) | -0.1 | -0.6 | 3.5 | 3.1 | 3.4 | 2.5 | 4.0 (10.4) | 3.8 (17.1) |
| of those bets, at 75% (points) | 1.1 | 0.5 | -16.8 | -15.0 | -15.7 | -14.5 | 18.0 (42.2) | 16.3 (49.3) |
| BB's EV (bb) | -0.00 | 0.01 | -0.01 | -0.01 | -0.01 | -0.00 | 0.02 (0.04) | 0.02 (0.06) |
| BB's EV (% pot) | -0.0 | 0.2 | -0.2 | -0.2 | -0.2 | -0.0 | 0.3 (0.7) | 0.3 (1.1) |
| BB's equity (points) | -0.0 | 0.1 | 0.1 | 0.1 | 0.1 | 0.1 | 0.2 (0.6) | 0.2 (0.8) |

**What this says.**

- **Sampling is small on this spot.** The representative sets are drawn by texture and weight, and 25 flops land
  within about 1 point of the full library's averages on every column (0.6 at 95). A spot whose strategy changes more
  from flop to flop than this one could need more flops; the set sizes stay offered for that.
- **EV, equity and BB's check agree.** EVs are within 0.3% of the pot a flop on average (1.1% at most, on 6d6c5h), and
  the report's average EV within 0.2%. Equity is within 0.2 points. BB checks within 1 point on average. These
  columns can be read as the library's.
- **In position bets a little more often, and much smaller.** Fast bets after the check 3 to 4 points more often than
  the library. Of its bets, 56% are at 75% pot where the library's are 71-73%. That is 15-17 points lower on
  average, lower on 76 of the 95 flops, and up to 49 points on one flop (Qc7d5c).
  - This is the flop model below the flop, not the sample. Fast plays the turn by rank class and the turn and river by
    32 hand buckets over every third river (section 21). The library plays the turn per combo, deals the river and
    uses 64 buckets.
  - Section 21 measured what each model gives up against the full game: Fast 1.9% of the pot on average, the library
    0.6%. So where they disagree, the library is the better guide.
  - The size split sits where the two sizes are close in value. A coarser game below the flop moves it a long way at
    little cost, which is why the EVs still agree.
- **Accurate wasn't measured here.** Its flop model is closer to the library's (64 buckets over every river), but it
  takes longer a flop. Section 21's Accurate figure (1.9% mean, 5.4% at most) is what a report at Accurate shows.

**On the page.** A custom report's provenance says it was solved live at its tier over n sampled flops of the
representative set, with each solve's distance from equilibrium and the iterations, and its flop model's abstraction
error from section 21. A Fast report also carries this comparison in its abstraction line (`FAST_VS_LIBRARY` in
`customReport.ts`): "EVs were 0.35% pot off a flop on average and in position's bet size split 16 points".

**Not established.**

- Other spots. Only BTN vs BB single-raised was compared. 3bet pots, shallower stacks and other positions may differ,
  most likely in the size split.
- Accurate against the library.
- The turn. A custom report stops at the flop.
- The browser's own numbers. The browser runs the same engine through Pyodide, and a solve's numbers don't depend on
  the threads, but this comparison ran natively. The browser checks (2026-11-13: 6-max 60bb CO vs BB, 9 and 25 flops, and
  40bb BTN vs BB, 9 flops, at Fast) stopped every flop at 300 iterations, 0.04% to 0.12% of the pot from equilibrium, as here.

## 25. Player profile re-solve (2026-11-13)

`engine/profile_solve.py` holds one player to an assumed profile at every decision of theirs and re-solves the other
player against it. The profile is derived from the equilibrium by a fixed, documented rule: at each of the profiled
player's decisions, the equilibrium's mix with the engine's `TendencyLock` laid on it (`gto/exploit.py`; folds move by
hand strength, their weakest calls folding first and their strongest folds calling first; bluffs move among their weak
hands; bets and raises scale every hand alike), each node's range being the one the profile itself brings there. Those
mixes are pinned with `engine/nodelock.py`'s pins and the rest re-solved by CFR on the same tree. With every decision of
one player held, the restricted game's equilibrium for the other player is their best response to the held strategy,
so the re-solve should equal a best response computed apart.

**What the figures mean.** *Convergence* is what the exploiting player's best response still gains against the held
profile, in % of the street's root pot: 0 once the re-solve is that best response. *Gap* is the re-solve's value against
an independent best response: the engine's best-response walk over the equilibrium solve's tree with `TendencyLock` laid
on during the walk, a code path apart from the re-solve's CFR and its pins. *Pins* compares that walk's best response
with the re-solve's own best response to its pinned strategy: it checks that the pins are the strategy the rule gives.

**Method.** `scripts/benchmarks/profile_bench.py`, through `slot.sh`, 34 s, raw numbers in
`scripts/benchmarks/results/profile.json`. Exact trees (every card dealt, per combo), pot 10, stack 40: two rivers
(`2c7d9hJsKd` at bets 50% and 100% with one raise, 5 profiled decisions; `Ah8d5c3s3h` at 33/75/150% with two raises,
9) and a turn with every river dealt (`2c7d9hJs`, bet 75%, 12 decisions and 13,920 to 18,705 pinned cells). Each spot
runs the four presets on both players, 64 runs in all.

**Measured [M]: every run within 0.0034% of the pot of the independent best response.**

| Spot | Iterations | Worst convergence (% pot) | Worst gap (% pot) | Worst pins (% pot) | Time |
|---|---|---|---|---|---|
| River, 2 sizes | 300 / 1,000 / 3,000 | 0.00047 / 0.00021 / 0.00015 | 0.00047 / 0.00021 / 0.00015 | 0.0000096 | up to 0.03 s |
| River, 3 sizes, 2 raises | 300 / 1,000 / 3,000 | 0.00091 / 0.00062 / 0.00032 | 0.00091 / 0.00062 / 0.00032 | 0.0000065 | up to 0.04 s |
| Turn, every river | 100 / 400 | 0.0034 / 0.0012 | 0.0034 / 0.0012 | 0.0000058 | up to 0.17 s |

- The gap tracks the convergence figure, as it should: the re-solve approaches the best response from below.
- The held player can't move: their best-response gain under their own pins is at most 0.0000061% of the pot.
- The check has power here: in every run the exploit beat the exploiter's equilibrium strategy against the profile by
  0.63bb or more (6.3% of the pot), so a re-solve that ignored the profile would miss by that much.
- Warm (from the equilibrium) and cold starts reach the same value (`test_profile_solve.py`).

**Spoiled on purpose.** The re-solve run with the wrong profile and checked against the right one (river, 2 sizes,
3,000 iterations, both players): all 8 caught.

| Fault | Gap (% pot), OOP / IP profiled |
|---|---|
| Calling station checked as Nit | +1.23 / -0.73 |
| Fold -20 checked as fold -25 | +2.00 / +1.94 |
| Bluff -50 checked as bluff -45 | -0.063 / -0.37 |
| The equilibrium (bet -1) checked as Calling station | +6.29 / +11.22 |

The smallest, five points of bluffing, is 0.063% of the pot, 200 times the worst gap above.

**The app's trees [M].** Through Study's request at the worker's Fast config (`scripts/engine/test_study_lock.py` FAST,
the engine natively, on a loaded machine), the values the panel shows, bb per pair dealt at the street's root:

| Spot | Exploiter at equilibrium | Their equilibrium strategy vs the profile | Re-solved exploit | Best response apart | Convergence | Time |
|---|---|---|---|---|---|---|
| River, BTN Calling station | 0.855 | 0.960 | 2.587 | 2.587 | 0.0004% | 3.9 s |
| River, BB Nit | -0.855 | -0.753 | 0.325 | 0.325 | 0.0004% | 0.1 s |
| Turn, BB Calling station | 0.367 | 0.570 | 2.795 | 2.795 | 0.0029% | 9.5 s |
| Turn, BB Calling station, from the flop | 2.115 | 2.403 | 4.674 | 4.674 | 0.0027% | 14.6 s |
| Flop, BB Calling station | 0.805 | 2.284 | 11.118 | 11.118 | 0.0004% | 1.3 s |
| Flop, BTN Maniac | -0.805 | 0.652 | 13.113 | 13.113 | 0.0002% | 1.1 s |

These are inside the abstract game each street's solve plays (buckets, card classes, its bet menu), so they say how close
the re-solve is to the best response *in that game*, not in the full game; the flop's abstraction error is section 21.

**In a browser, on the wasm core [M].** Study, 6-max 100bb, BTN opens and BB calls, `Kd7c2h5s9d` after a called flop
c-bet and a checked turn, BB to act, BTN held to Calling station at Fast: 300 iterations, 0.0004% of the pot left; BB's
exploit 2.61bb against 0.97bb for its equilibrium strategy and 0.86bb at equilibrium, and the best response computed apart
2.61bb; BB's 250% bet 0.0% → 27.3%. The turn `Kd7c2h5s` with BB held from the flop: flop re-solve 300 iterations
(0.0006%), turn 129 iterations in its 8 s budget (0.0061%), BTN's exploit 4.68bb against 2.41bb. Exploit practice against Calling
station at Quick: the flop's advice stopped at Quick's aim (10 iterations, 0.50% of the pot left), the turn's re-solved
on the flop and turn to 0.0000% in 257 iterations.

**Not established.**

- Profiles are heads-up, after the flop, cash only. "From the flop" holds the profile in every postflop solve of the
  hand; preflop the ranges are the equilibrium's (the charts or the preflop solve).
- The rule is one fixed derivation from the equilibrium. GTO Wizard describes its profiles as incentives the solver
  re-solves under, so the profiled player also adjusts; here they don't, which is what makes the answer the exploiter's
  best response, checkable as above.
- The equilibrium side is a live solve with the flop library left out, so it can differ a little from a stored flop
  answer shown above it.

## 26. The charts' multiway calls and short-stack jams out of order (2026-11-17)

A report: Study's BB over a CO open and a BTN call called T9o 3% but T8o 55-60% and J9o 45%. Charts source (the
default), not the preflop solve: every class's combos share one mix there, so it is not an aggregation or index error.
`scripts/engine/test_pf_mw_equity.py` holds what follows.

**Cause 1: multiway equity from one 400-board sample.** The chart's heads-up calls are re-drawn for the callers
(`Advisor._priced`) by each class's equity against both ranges, and continue frequency ramps over 2 points of it
(`PRICE_BLEND`). That equity (`_preflop_equity_multi_calc`) was a Monte Carlo average over the same 400 boards everywhere,
and a class's estimate moved 1.1-1.9 points from one sample to another (sd over 12 samples), as much as the whole ramp.
The fixed sample read T9o at 24.9% (12 samples: 26.6%) and T8o at 25.7% (24.4%), so at 100bb without rake the BB called
T9o 7.4%, T8o 36.3%, J9o 86.6%, 98o 0.4%. The same luck sits in every spot, so T9o fell below T8o in 11 of the 60
multiway spots swept (BB and SB over every open and call, 100 and 40bb, with and without rake).
Fix: control variates. The same boards' estimate of each villain's heads-up equity has the same luck and that equity
has a closed form (`pf_classes.equity_vs`), so each class's estimate moves by its regression on those errors
(`_multi_control`). Sample-to-sample sd 1.24 → 0.32 points (0.40 against three ranges); error against an independent
6,400-board reference 1.18 → 0.59 points RMS in four spots (the reference's own noise is 0.31). The BB now calls JTo
100%, J9o 92%, T9o 33%, T8o 0%, 98o 1%.

**Cause 2: a sliver of a flat weighed as a whole one.** A short-stack raise is a jam from the push/fold equilibrium,
against the hand's flat as its alternative (`_flat_ev`), and every hand the chart continued with at all took the whole
flat's EV. At 40bb over a UTG open and a HJ call the button's re-priced calls left A9s 0.6%, A8s 1.8%, A7s 0: A8s and A9s
were held to 1.4bb flats and folded, A7s jammed 87%. Fix: the flat's EV times how often the chart continues. Since
2026-11-18 (section 18.11) that is how often it flats, its raises left out (`engine/pf_charts.py` `flat_ev`): a hand
the chart only 3-bets counted a flat it never plays, so the 20bb small blind flatted 99, 88, AQo and AJs where both
class-level solves jam.

**Sweep, true dominance only** (same top card, next kicker; A6/A5 left out for the wheel): continuing 25 points or more
below the dominated hand, 19 cases before, 14 after, none of them T9o/T8o. (Same kicker over a higher top card, 74s
over 64s, is not dominance in a multiway pot and wasn't counted.) Of the 14: 7 are one marginal class jamming among
near-equal ones (A8s over A9s, A3s over A4s and A5s: the equilibrium jams the class whose jam beats its alternative,
A8s +0.02bb, A9s -0.34bb); 5 are K5s/K4s with the BB over an open and a small-blind call (K4s's equity is 0.6 points
above K5s's against those ranges in the larger sample; the fixed sample reads 1.2); 2 are the SB at 40bb, where the 40bb
chart itself 3bets K9s 78% and KTs 1% (the moves data: a pure class-level solve's bluff choice).

**Not established.**
- The class-vs-class equity table (`solver/gto/pf_equity.py`) is itself 3,000 random boards: against 60,000 boards an
  entry is off by 0.55 points (sd, up to 2.3) and whole rows by up to 0.5 (T9o -0.48, T8o -0.33, J9o -0.05). The
  correction above takes it as exact, so its error remains, and it feeds the heads-up re-pricing, push/fold and the
  class-level preflop solve. An exact table moves the stored preflop solves' model (a new model tag and a rebuild).
- The format charts' moves (`gto/pf_format_data.py`) carry the class-level solves' pure choices between neighbours.

## 27. One grading rule for every surface (2026-11-18)

An audit went over every place Lizard grades a decision: Practice, the live drill, Review's retries (asked again and
kept), Analyze and its leak drill, the stored flop drills, the preflop drill and PLO. What it found:

- **One answer, three verdicts.** The same river answer and pick (a live solve's 2% bet giving up 4.5% of the pot)
  graded through each surface's own path:

  | Answer | Practice | Live drill | Retry, asked again | Retry, kept | Analyze |
  |---|---|---|---|---|---|
  | Converged (0.25%) | Mistake | Mistake | Mistake | Mistake | Mistake |
  | Rough band (12%) | Mistake | refused | Mistake | Inaccuracy | Inaccuracy |
  | Short of target | Mistake | Inaccuracy | Mistake | Inaccuracy | Inaccuracy |
  | Ranges partly from the rules | Mistake | Inaccuracy | Mistake | Mistake | Mistake |
  | Rules fallback | Mistake | refused | Mistake | Mistake | not graded |

  A preflop-solve Blunder in Practice was an Inaccuracy in the preflop drill, which capped every grade.
- **A tie of 0.011bb, far finer than the answers.** Every answer but the preflop solve called a gap over a cent a miss,
  so the solve's own noise was graded as your mistake (below).
- **Words against the tables.** The "why" rounded to whole percents ("never plays this" beside 0.4%, "always" beside
  another action at 0.4%, "only 10%" on a grade below Correct); a 50/50 chart hand's other half was graded below Best;
  an action played 0% was named best over the hand's main play by a cent; a Correct printed its loss and added it to the
  score; Practice's range line called the class's average "your hand"; Analyze named the most frequent action best and
  sorted misses by raw EV; empty, NaN and all-zero answers threw or printed "?". A property check over random answers
  found 20 invariants broken.
- **Drill bets priced off the tree.** A library drill labelled "bet 33% (1.82bb)" where the tree bets 2bb (the solver
  rounds a bet to the half big blind, 1bb at least: `solver/gto/solver.py:1244`), and the pots and study links after it
  carried the difference.

**The rule [V].** Every surface now grades through `gradeAnswer` (`web/src/grading/grade.ts`) with what it knows of the
answer, built from the answer's provenance by `basisOf` (`web/src/grading/basis.ts`):

- **Noise.** The preflop solve keeps its own (section 18.8). Any other answer with EVs: at least 0.5% of the pot (the
  engine's own tie, `advisor.py` `BR_TIE_MIN`), at least twice the solve's measured distance from equilibrium, and for
  the flop library at least two stored EV steps (2% of the flop's starting pot). An action within the noise of the best
  is Correct, and past it only the excess is graded against the 2% and 8% thresholds. The EV given up is shown as
  measured.
- **Best.** Yours where it holds the top EV to 0.011bb; else, of the actions within the noise of the top, the most
  played, so an action played 0% is never named over one the hand plays that close. The EV lost is measured against the
  top EV (yours where you hold it, else the most played of the actions at it), and the words name that action, so the
  loss said is its EV less yours to the cent; where the best named differs, both are named, the best as the most played
  within the answer's noise of the top EV. Analyze's miss cards and tables add "(top EV raise)" the same way.
- **A rough move.** A move the engine marks `rough_ev` (the range at the node takes it under 1%, `advisor.py`
  `RARE_BRANCH`) has its measured error added to its noise: 6.0% of the pot at 100 iterations, 2.4% at 300, 1.6% at 400,
  0.6% at 1,000, between them by the log of the iterations (`grade.ts` `roughErrPct`; the mean gap of such actions'
  EVs to postflop-solver's on single-raised heads-up turns, `docs/cfr_research.md`). Past both, the excess is graded as
  any other. The stored flop drills mark rough the same way, from the range reaching the node (`drills.ts` `roughAt`),
  and so do Review's retries of a stored answer, so a drill and Practice grade a pick alike. The engine marks
  `rough_ev` on heads-up answers and on Study's 3-way reads (`advisor.py` `_postflop`, `_study_node`,
  `_study_mw_node`), not on 3-way advice (`_multiway_solve`), so a 3-way Practice answer's rare moves get no allowance;
  the library drills are heads-up (two seats), so no drill differs from Practice there.
- **What can't condemn a line.** Where the answer's error isn't measured the verdict stops at Inaccuracy and says why:
  the rules or equity fallback; a solve cut short before it measured itself; ranges that lean on the betting rules; a
  rough or short-of-target band; a read of another solution whose error is unmeasured. A filled range and a resolved rare
  line don't cap: the solve measured those. The preflop drill's blanket cap is gone, so its grades match Practice's.
- **A clear blunder still counts.** Past the noise, a loss of 20% of the pot or more is a Blunder even from an answer
  that can't condemn a line (`grade.ts` `CLEAR_PCT`), with its reason kept ("… but this gives up 39.2% of the pot past
  its noise, 20% or more: a clear blunder, graded as measured") and shown in Practice, the drills, Review, Analyze's
  miss cards and tables, the leak drill and PLO. 20% was set by judgment, not measured: it is well past the gaps
  measured between a quick answer and a reference (below: under 1.4% of the pot at the 95th percentile; a rough EV's
  mean error, 6% at 100 iterations). Since 2026-12-14 it is measured (section 42.6: the lowest line where the capped
  answers Practice grades are confirmed Mistake or worse 95% of the time), and a rules or equity fallback no longer
  calls a clear blunder: its grade stops at Inaccuracy however much it gives up.
- **Leaning on the rules: one test.** `provenance.ts` `leansOnRules`, kept on the provenance and read by `basisOf`: an
  opponent's rare line the rules read and nothing resolved, a range the rules widened, an earlier street narrowed by the
  rules, or one narrowed by a solve followed under half the time (`LEAN_TRUST`, 50); the answer's notes are read where it
  gives no structured flags. A narrowing followed half the time or more is said in the provenance label but doesn't cap.
  Before, any unsettled narrowing capped, whatever its trust.
- **The score.** A Best or Correct counts nothing, and a decision below Correct counts only what it gave up past the
  noise. Each decision still shows the loss as measured, labelled "within the answer's noise, not counted", "just past
  the answer's noise, too little to grade, not counted" (where the two rounded numbers read the loss larger but the
  excess is under 0.01bb or 0.1% of the pot), or "part of the hand's mix, not counted". The score's help says so, and
  History says its EV lost per stretch counted all of it before this date. Analyze's report totals (EV lost, mean per
  decision, by kind, the mistakes list and its order), its Winnings card and the Plan count the same past-the-noise loss
  (`report.ts` `countedBb`), and say so; a decision graded before this date counts all of it. The hands list's "EV lost"
  filter still searches each decision's loss as measured, the number the hand shows.
- **Words.** One decimal, as the tables; "never" and "always" only at 0.0% and 100.0%; frequencies within half a point
  of the top are all Best. Analyze's tables and miss cards use the grade's best and the noise. Practice's range line
  reads "AKo, all combos: … · your A♥K♦: … (graded on this)".
- **Retries keep the answer's basis.** Practice's "retry this spot" grades with the basis the spot was first graded on
  (`SessionRetry.tsx`), so a rough or capped answer grades the same the second time.
- **Drill bets** follow the tree's rounding everywhere a drill prices one (labels, pots, the hand so far, study links).

`web/src/grading/crossSurface.test.ts` grades one answer through all eight surfaces' paths and checks they agree on the
verdict, the cap, the EV lost and what the score counts. Each surface is driven through its own entry point, not a copy
of it: Practice's `practiceBasis` and `flopPotOf` (the flop's pot off the table), Analyze's `gradeDecision` on an
imported hand (the pot off the hand) with what it keeps, the drill's stored pot less the bet, the session retry's
`retrySpot`, and a PLO solve's own provenance (`ploRiverProvenance`, converged and cut short). `grade.props.test.ts`
checks 15 invariants over 12,000 seeded answers of every kind and the odd inputs.

**How the live noise was set [M].** Four heads-up turn spots (single-raised: BB first to act, BTN facing a check, BB
facing a bet; 3-bet: CO first), each solved at Fast (169-305 iterations, 0.09-0.28% of the pot from equilibrium; the
3-bet spot ran to 1,000 iterations, 0.01%) and at 1,000 iterations as the reference (0.01-0.02%). Every combo and action,
6,819 pairs. Fast's EV gap from an action to the best is off the reference's by 0.11-0.18% of the pot at the median and
0.32-1.09% at the 90th percentile, 2.3-3.9 times the solve's distance from equilibrium (95th: 0.42-1.39%, 3.0-5.0 times);
on actions either solve plays 0.5% or more, 0.11-0.12% at the 90th and 0.21-0.36% at the 95th. Fast's grades against the
reference's, each at its own noise (the first and third columns are shares of all 6,819 pairs, played or not):

| Rule | Fast below Correct | of them, the reference OK | Fast OK, the reference below | Played picks below Correct | Picks played 0.5-10% below Correct |
|---|---:|---:|---:|---:|---:|
| Before (0.011bb) | 60.5% | 5.3% | 1.0% | 2.6% | 20.5% |
| 2×, floor 0.25% | 55.9% | 2.7% | 1.3% | 0.8% | 6.4% |
| **2×, floor 0.5%** | **51.5%** | **5.0%** | **0.6%** | **0.5%** | **4.3%** |
| 3×, floor 0.5% | 51.0% | 4.5% | 0.9% | 0.4% | 3.1% |
| 2×, floor 1% | 45.3% | 3.2% | 0.7% | 0.2% | 1.2% |

(Played picks: actions Fast plays 0.5% or more, 2,569 of the pairs; 0.5-10%, 327.) Nowhere does Fast call OK what the
reference grades Mistake or worse. The verdict differs from the reference's on 9.3% of pairs against 7.4% before: the
new Correct/Inaccuracy line sits where Fast and the reference differ by a few hundredths of a bb. At these solves'
distances twice the exploitability is under the floor in three spots of four, so the floor does the work and the factor
of 2 moved nothing measurable (0×, 1× and 2× give the same table row to 0.1 point); the factor was set from the ratio
above, for solves further out.

**The flop library [M].** The library's own answers played exactly, 4-5 flops from each of its 22 spots (`index.json`;
multiway spots included), every node short of a raise (the first column weighted by how often a hand reaches the
node, the others counting hand and action pairs):

| Noise | Playing the stored mix, below Correct | Picks played 0.5-10% below Correct (20,862) | of them facing a bet (8,689) |
|---|---:|---:|---:|
| Before (0.011bb) | 0.23% | 30.5% | 46.8% |
| 1 step | 0.09% | 9.9% | 21.9% |
| **2 steps** | **0.04%** | **5.5%** | **12.7%** |
| 3 steps | 0.03% | 3.4% | 8.2% |

(Single-raised at 2 steps: 4.9% and 12.7%; 3-bet: 7.3% and 12.6%.) An equilibrium plays only actions of equal EV, so a
stored action's gap to the best is the library's own error. First to act, actions played 0.5-10% sit within one step
98.0-98.8% of the time and within two 99.5-99.9%. Facing a bet they sit further: a call within one step 65-79% and
within two 80-87%, a raise 84-86% and 92-93%, a fold 42-64% and 65-77%, an all-in in a 3-bet pot 6% and 16% (150
plays); the 90th percentile is 2-6 steps (12 for that all-in). Two steps covers nearly all of the first and most of the second, and what's
left past it is graded on the excess.

**Preflop [M].** Section 18.8's measure stands (the charts graded below Correct 7.4% → 1.4%); the drill now gives the
same grades.

**Fixes after review (2026-11-18) [M].** A review of the change found the caps too blunt and some surfaces still apart.
Measured after the fixes (`web/src/grading` tests; the scratch scripts graded through `gradeAnswer` itself):

- **Caps on 244 recorded Practice decisions** (real Advisor answers from three audit sessions: live solves, loose
  play, Quick on any spot; each of their 784 actions graded as a pick): capped 137 → 128 (leaning on the rules 98 → 89,
  as narrowings followed half the time or more no longer cap; the rules or equity fallback 39). Picks giving up 8% of
  the pot or more graded Blunder: 27 → 117 of 190; 20% or more: 10 → 89 of 89. Of the 73 picks past 8% still short
  of Blunder (63 Inaccuracy, 9 Mistake, 1 Correct), 37 lean on the rules, 25 are the fallback, 6 are inside a rough
  move's allowance and 5 inside the answer's noise.
- **Rough moves on the four live turns above** (2,435 picks of moves Fast marks rough, against the 1,000-iteration
  reference graded uncapped): the old cap at Inaccuracy agreed with the reference on 982, the allowance on 986. Of the
  reference's 51 Blunders the cap called all 51 Inaccuracy; the allowance calls 10 Blunder and 41 Mistake. Of its 1,183
  Mistakes the cap called all Inaccuracy; the allowance 580 Mistake, 462 Inaccuracy and 141 Correct. Where the
  reference calls a pick OK, the cap graded 95 below Correct and the allowance none. Over all 6,819 pairs, of the
  reference's 724 Blunders Fast gives 674 Blunder, 45 Mistake and 5 Inaccuracy, none capped.
- **The drill against Practice** on the same stored answers (`srp_hj_bb`, up to 400 flops, the first decision and
  facing a bet, every combo and action): 62,237 picks, 0 graded differently, against 5,430 before the drill marked rough
  moves.
- **One-off checks:** an unsettled narrowing followed 95% of the time no longer caps a clear blunder (it read
  Inaccuracy); a Correct whose loss reads larger than its noise by a rounding says "just past", not "within"; a loss is
  named against the action it's measured from; a Practice retry of a capped spot is capped again (it was graded
  uncapped); Analyze's totals no longer add losses its decisions label "not counted".

**Not established.**
- The live noise is measured on four heads-up turn spots at Fast, all within 0.3% of equilibrium. Solves further out
  (the fair band, 3-10%, where twice the distance is 6-20% of the pot), rivers, 3-way pots and Quick are unmeasured; the
  factor and the floor are tuned on those four spots, not derived. (Since 2026-12-14 measured on 462 spots, flops,
  turns and rivers, 3- and 4-way flops, Quick and solves cut short: section 42. Both stay.)
- The library's two steps are measured on 4-5 flops a spot, and facing a bet a fold the library itself plays 0.5-10% is
  still past two steps 23-35% of the time.
- The clear-blunder line (20% of the pot past the noise) is set by judgment, not derived; between 8% and 20% an answer
  that can't condemn a line still stops at Inaccuracy (62 of the 73 picks above short of Blunder). (Since 2026-12-14
  both measured, section 42.6: 20% stays, and the 8-20% band stays Inaccuracy, as a solve confirms only 86-88% of those
  picks as Mistakes. The "20% or more: 10 → 89 of 89" above counted the fallback's picks, which are Inaccuracies again;
  the recorded decisions aren't in the repo to count again.)
- A rough move's error is measured on single-raised heads-up turns (`solver/docs/cfr_research.md`); 3-bet pots ran
  lower (0.2-0.6% of the pot), rivers and the flop library's stored rare moves are unmeasured, and the allowance calls
  141 of the reference's 1,183 Mistakes among rough moves Correct.
- A 3-way answer marks no rough moves on the advice path, so its rare moves get no allowance in Practice.
- Decisions graded and kept before 2026-11-18 carry no basis; the leak drill still caps those by their old `capped`
  flag, clear blunders included, and Analyze's totals count all of their loss.
- History's EV lost before 2026-11-18 counted all of it, so an older stretch reads higher; the page says so.
- The cross-surface test drives each surface's grading code with one answer, not each page in a browser.

## 28. The 3-way library after a chart change, and Quick's 3-way answers (2026-11-18)

Measured natively on this Mac (no browser), through `slot.sh` beside two library builds, so the times are a busy
machine's. `scripts/engine/test_mw_near.py`, `test_mw_quick.py` and `scripts/library/test_published_fps.py` hold what
follows. `engine/mw_near.py` and `engine/mw_quick.py` run in the browser worker only (`scripts/pyodide/worker-edits.mjs`
imports them, as it does `tree_depth` and `bunching`). A local `python -m gto.server` answers as upstream does: these
four spots unread, and Quick's 3-way streets behind a bet narrowed by the rules.

**The 3-way library went unread.** A 3-way spot is found by the fingerprints of the three ranges its preflop line gives
entering the flop. b10afc8 (2026-11-17, section 26) moved the big blind's range in all four spots, so from then on no
pot matched one and every 3-way flop was solved live (Quick in its small game). Nothing said so.

The spots are now served as built (`engine/mw_near.py`). The ranges they were built on come from the solver at the
build's commit, 5b49b94 (2026-11-16): `scripts/library/mw_built_ranges.py` recomputes them offline, checks them against
the published fingerprints and writes `engine/mw_built.py`. A pot whose ranges are what the spot's own line gives today
reads the stored entries when today's ranges are near the built ones. Near means the three distances
(`flop_approx.range_dist`, 0-2; half of it is the share of weight that moved) sum to at most `NEAR_DIST` = 0.25, and
each built range holds at least `NEAR_COVER` = 0.9 of today's weight. Upstream borrows another table's pot at up to
0.5 (`MW_BORROW_DIST`); 0.25 is half again the largest move here (0.165) and well inside that.

| Spot | Range that moved | Distance | Weight moved | Cover |
|---|---|---|---|---|
| CO opens, BTN and BB call | BB | 0.150 | 7.5% | 96.6% |
| BTN opens, SB and BB call | BB | 0.144 | 7.2% | 98.5% |
| HJ opens, BTN and BB call | BB | 0.165 | 8.2% | 97.9% |
| UTG opens, BTN and BB call | BB | 0.142 | 7.1% | 97.7% |

The other two ranges of each spot are unchanged.

Priced as `solver/scripts/bench_mw_formats.py` prices a borrowed spot, on 6 stored flops a spot (KcTd5h, AcQd5h,
KcQcJd, QcTc3d, JcTd4h, AcJd3h). Each seat's first decision with checks in front of it gives 72 decisions. Today's
ranges were solved on the library's game until settled (300-400 iterations, 0.05-0.10% of the pot from equilibrium).
Each mix was then priced by that solve's EVs, as the share of the pot it gives up:

| Mix played | Mean | Max |
|---|---|---|
| The stored entry, as built | 0.010% | 0.044% |
| The live Fast solve at 200 iterations (what answered without the library) | 0.057% | 0.16% |
| Floor: the built ranges' own re-solve against the entry | 0.0001% | 0.005% |

By spot, the stored entries' means are 0.0098-0.0108%. Only first decisions behind checks were priced, not lines with
a bet or raise in them, and only 6 flops a spot.

The answer carries `precomputed.borrowed` with `built` ({commit, date, seats, pot_seats}). Its text reads, for example,
"this spot as built on the charts of 2026-11-16, which have changed since: BB's range differs from this pot's by 7.5% of
its weight; CO and BTN's are the same". It names the pot's seats. HJ's open called by CO and BB reads the HJ, BTN and BB
spot, and its text ends "HJ and CO's are the same; CO sits where the spot's BTN did". The web's badge is that text
(`provenance.ts` reads `built`; another table's spot still reads "another table's spot read as this one (...)"). The
answer is approximate. The stored solve's iterations and distance from equilibrium aren't shown, since they were
measured on the built ranges. Its mix and per-action EVs are shown, and graded, as stored, and every surface grades it
as a read of another solution (section 27): a verdict stops at Inaccuracy short of a clear blunder (20% of the pot past
the noise), and says why (test `provenance.approxReason.test.ts`).

`scripts/library/test_published_fps.py` recomputes every published spot's fingerprints (53 heads-up, 4 three-way) from
today's code in under a second, so CI fails a chart change that moves a spot. The four stale spots are held to today's
fingerprints, and must stay within `NEAR_DIST`. The rebuild on today's ranges is written, not run
(`docs/DEPLOYMENT.md`, "Rebuilding the 3-way spots after a chart change"). One entry took 16 s and 0.52 GB (300
iterations, 0.086% of the pot), so all 7,020 come to about 38 CPU hours.

**Flop lines the library stores in part.** A stored 3-way flop holds only the first decisions behind checks (the
street's start, after one check, after two). Once someone bet before your decision, the walk through the stored solve
met a line it doesn't hold. Upstream then narrowed the whole flop by the betting rules, at both speeds: the library's
answer stood in for the street's solve, so the solve from the street's start that any other 3-way flop gets never ran.
Now the street is walked again with the library set aside, and solved from its start as a pot outside the library is
(`engine/mw_near.py`). Six-max 100bb, BB's decision after a bet and a call:

| Decision (BB's) | Before (Quick) | Now, Quick | Now, Fast |
|---|---|---|---|
| Qs7s6d, UTG opens 2.5, BTN and BB call; BB checks, UTG bets 4, BTN calls. Kh7h | 0.92 s, the rules; fold | 3.2 s: 51 iterations, 1.7% of the pot, followed 72%, 2.0 s; fold (raise -2.19, call -2.83) | 9.7 s: 117 iterations, 0.6%, followed 98%; fold (raise -3.99, call -4.27) |
| Kd7s2c, CO opens 2.5, BTN and BB call; BB checks, CO bets 4, BTN calls. QhJh | 0.61 s, the rules; fold | 2.3 s: 100 iterations, 0.5%, followed 100%, 1.7 s; fold | 9.0 s: 206 iterations, 0.2%; fold |

The answers didn't change here; the ranges under them did. A decision whose line the stored solve holds (BTN's after BB
checks and UTG bets 4 on Qs7s6d) is still narrowed through it, at no added time (1.8 s at Quick).

**Later streets narrowed through a spot served as built.** That BTN decision stood on the stored solve's ranges, built
on the old charts. So does any turn or river after a flop line the library holds. The answer itself was a live solve,
and nothing said so. Now the narrowing note names the spot as built ("ranges narrowed through the precomputed 3-way
solve of this spot as built on the charts of 2026-11-16 (...)", or "through the solve your advice came from, the
precomputed 3-way solve of this spot as built ..." when your flop advice was the library's). The answer carries
`ranges_built` (street, spot, commit, date, distance, cover and text), `solver.approximate`,
`solver.approximate_reason`, and a note that starts "Approximate: the ranges through the flop come from the
precomputed 3-way solve of this spot as built". The web shows the answer approximate today (the band). It shows the
reason once it reads `approximate_reason` or `ranges_built`. Checked at both speeds on BTN's decision above (distance
0.142) and on BB's turn after CO's open is called and Kd7s2c checks through (0.150).

**Quick 3-way streets behind a bet.** Before, when someone bet or raised before your decision on a 3-way street, Quick
narrowed that street by the betting rules alone; Fast solves it from its start (`mw_current_solve`, section 26's
Qs7s6d). Now Quick solves it too (`engine/mw_quick.py`), in Quick's own small game (6 buckets on the flop, 8 on the
turn, the river's own game). The solve runs for at most 2.0 s on the flop, 1.5 s on the turn and 0.6 s on the river. It
stops early once the narrowing would follow it fully (0.5% of the pot on the flop, 2% on the turn and river), checked at
25, 50, 100, 150, 200, 300, 400 and 700 iterations. The node's own solve keeps its whole budget after it.

That first version broke Quick at narrowing budgets of 1.2 s and up. Upstream's build deadline for a Quick 3-way solve
(0.75 of 1.8 s from the request's start) passed during the narrowing, so the rules answered. The deadline now counts
from the narrowing's end. The narrowing solve's own game is built against a deadline too: 0.75 of its seconds
(`MW_QUICK_BUILD`, upstream's share for a Quick solve). A game not built by then leaves the street to the rules, and a
note says so ("a quick answer's narrowing solve of this street wasn't built in 1.5 s, so the betting rules narrow it").

The library's spots are now narrowed through their stored solves (above), so this was measured on pots outside it: UTG
or CO opens to 3 rather than 2.5, BTN and BB call. Six-max 100bb, after a warm-up request, two runs each (the times are
the runs' range):

| Decision (BTN's) | Answer time, before → now | Narrowing solve | Answer, before → now |
|---|---|---|---|
| Qs7s6d, UTG opens 3; BB checks, UTG bets 4.5. Kh7h | 1.0-1.2 → 3.3 s | 79-85 iterations, 0.8-0.9% of the pot, followed 92-94%, 2.0 s | raise 100% (+0.25bb, call -1.81) → fold (raise -0.65 to -0.69, call -1.27; Fast folds too) |
| Kd7s2c, UTG opens 3; BB checks, UTG bets 3. KhQh | 0.6-0.7 → 2.8 s | 145-148, 0.3%, 100%, 2.0 s | raise 100% (+15.48, call +14.42) → call 100% (call +18.55, raise +18.35; Fast calls) |
| 9h8d3c, CO opens 3; BB checks, CO bets 3.5. Tc9c | 0.8 → 3.0 s | 100, 0.5%, 100%, 1.6 s | raise 100% → raise 100% (Fast raises) |
| Turn 2h after the flop checks through; BB checks, UTG bets 7. Kh7h | 0.3 → 1.8-1.9 s | 50, 1.2%, 100%, 1.3 s | raise 100% → raise 100% (call -0.41 → +1.17) |
| River 4c after the turn checks through; BB bets 6, UTG calls. Kh7h | 0.04 → 0.14 s | 25, 1.1%, 100%, 0.1 s | raise 100% (+1.38, call +1.11) → raise 100% (+0.39, call -1.04) |

So outside the library a Quick 3-way decision behind a bet takes about 2.1-2.3 s longer on the flop, 1.5 s on the turn
and 0.1 s on the river. On the flop that is three to four times the time it took before. This wasn't measured in a
browser. The narrowing stops on time, not
at a number of iterations, so a slower browser should add about the same time and run fewer iterations. Those leave
it less settled and followed less (`trust_of`), and the note says by how much. Upstream measured a 3-way flop solve in
the browser at about native speed (`advisor.py` above `MW_FAST_STREETS`: 203 iterations in 8 s against 111-125 in
5 s natively on a loaded machine), so a browser 2-3x slower is the worst case. Peak RSS over these requests (one
process each, `cache_mb` 400) rose from 308-347 MB to 308-408 MB; the Fast library-line requests above peaked at 703 MB
over 11 requests in one process. The narrowing solves sit in the worker's 3-way cache under `cache_mb`. 4-way and larger
streets are unchanged (upstream solves only 3-way streets from their start), so the 1.36 GB a 4-way Quick turn reached
in the audit is untouched.

**Fast after Quick at the same node stood on the rules.** The hand's 3-way solves are kept by their place in the hand,
not by mode. A Quick answer stored its node solve there, and a Fast request at that node then took it as its own line
and skipped the street's narrowing. On the turn decision above, Fast after Quick answered in 0.67 s by the rules. Now
it narrows through a 183-iteration solve (0.1% of the pot) in 9.3 s. On the Qs7s6d flop, Fast after Quick raised K7s
100% (+0.89); now it folds, as a fresh Fast request does. A Quick request's keys now carry the mode. The street being
advised on never takes the node's own solve for its narrowing, so a repeated request narrows as the first did.

**A rare earlier line at Quick.** After a line an earlier heads-up street's solve rarely takes (3% or less), Fast solves
the street again from that node; Quick used the rules' range. Quick now re-solves too, for at most 0.5 s. That reaches
a library flop, or a street already solved in the hand; a street Quick doesn't solve keeps the rules and says so. The
re-solve is kept only when the narrowing would follow it fully (`trust_of` 1: 0.5% of the pot on the flop, 2% on the
turn and river). One short of that, which a slow device's 0.5 s can be, is dropped: the rules' range stays, and
`off_solution` doesn't call the line resolved. Two
library-flop lines (BTN's 33% bet on Qs8d4c, which the stored solve plays 3%; BTN's 33% bet on JhTc4s before a
check-raise, 0%) were re-solved in 300 iterations. The answer took 1.94-1.96 s instead of 1.86, and 1.92-1.93 s instead
of 1.87. The node's own solve ran 81-91 iterations instead of 105 (0.46-0.54% of the pot instead of 0.26%), and 74-76
instead of 83 (0.77-0.82% instead of 0.48%). The Qs8d4c answer still checks; the JhTc4s one moves from bet 75% 57% to
bet 33% 53%. Rechecked with that gate, the Qs8d4c line's re-solve reached 0.04% of the pot in 300 iterations and was
kept; the answer took 1.87-1.89 s over three runs and still checks.

**Quick's 3-way flop game is small.** A Quick 3-way flop is solved with 6 hand buckets a player on the turn and river
and one bet size of half the pot. Upstream measured those buckets' values 5.3-10.9% of the pot from a 32-bucket
game's, against 2.2-3.1 for Fast's 12. Its distance from equilibrium is measured in that small game, so a full run read
"converged". The answer now carries `solver.approximate` (the provenance band "approximate"), `solver.approximate_reason`
and a note that starts with "Approximate: a quick answer's 3-way flop is solved in a small game". The reason is there
because the answer has no `target_pct`, so the band's "short of its target" reading doesn't fit it. The web keeps it
(`Provenance.approximateReason`), says it in the approximate label, and a grade on the answer stops at Inaccuracy short
of a clear blunder with that reason ("This answer is approximate: a quick answer's 3-way flop is solved in a small
game ..."), not "short of its target" (`grade.ts` `capGist`; test `provenance.approxReason.test.ts`). The same goes for
a later street narrowed through a spot served as built (`ranges_built`). Quick's 3-way turn game (8 buckets) isn't
marked.

## 29. Practice's Quick grades re-checked at Fast (2026-11-18)

Practice plays at Quick unless the setting is Accurate (a Fast setting plays Quick's budgets after the flop, as the
classic trainer does). Quick's answer is a shorter solve. Advisor's own measure over 1,000 hands against Fast gave the
same grade 88% of the time for a Quick solve within 1% of the pot (settled), and 62% for nearest-flop and
earlier-street reads (section 3, and FEATURE_MATRIX's Decision grading row). An unsettled Quick solve and the betting
rules weren't measured. So a settled Practice grade at Quick reads differently at Fast about one time in eight; for the
rest the rate isn't known.

**What changes.** While the solver has nothing else to do, the Room asks each graded decision of this session again at
Fast and grades your same move against that answer (`web/src/features/practice/recheck.ts`, `room.ts`). It goes
through the one grading entry point every Practice grade uses (`practice.ts` `decide`, so `gradeAnswer` on
`practiceBasis`), on Fast's answer with Fast's own provenance: mode `fast`, its distance from equilibrium and band, its
caps. Fast's grade then replaces Quick's in the decision and its hand, the session's score, cells and sources,
History's record, the table's tally, Review's list, Retry and Copy for AI. The decision keeps what Quick said (`quick`:
verdict, best action, EV lost, source), so those surfaces say "Re-checked at Fast: Mistake → Correct" or "Re-checked at
Fast: same grade", and the sentence beside it names each answer by its source: "a Quick solve" or "the Fast solve" only
for a solve, otherwise what it was ("Quick's answer, Heuristic rules (not a solve)"). How settled Fast's solve is, is
its band's to say (the badge: "(converged)" under 3% of the pot, as for any answer); the sentence says Fast's is a short
solve too and points to the badge, never "converged" or "not converged" by itself. A retry of a re-checked spot is
asked at Fast at least (`retry.ts` `askedAt`), and a retry open when its decision's re-check lands starts again at
Fast, so a Quick answer never stands beside a Fast grade. A kept miss moves with the grade: still a miss, the same
record gets Fast's answer and grade (`recheckedMiss`); now Best or Correct, the miss is taken back from the record it
went into, found by id or, as `keepMistake` found it, by spot (`data/mistakes.ts` `takeBackMiss`, `takenBack`). The
record goes where that miss was its only one; where it went into an earlier record, that record comes back as it was
before (`prior`, which `missedAgain` keeps beside a Practice miss at Quick), with any retries made since. A record
whose only miss it was but that you've retried keeps it as it was. The Review page's queue shows a re-checked miss with
Fast's provenance, without the "Re-checked" words.

**What isn't asked.** Anything Fast answers the same way: the charts, the preflop solve, push/fold, the library's own
spot (a borrowed one is approximate and is asked), and the betting rules where Fast also leaves the spot to them (five
or more players in before the river, six or more on it). Nor a decision after Reveal, off a read's profile, ungraded,
partial, or answered at Fast or Accurate already. Nothing is re-checked in Accurate, nor with the setting off
(Settings, "Re-check Quick grades at Fast when the solver is idle", on by default), nor where a stop isn't cheap. A
Fast answer that falls back to the betting rules or an equity estimate where Quick's answer didn't isn't taken: the
decision is marked with why, and Quick's grade stands.

**Order and priority.** Only hands that have ended are asked. Quick and Fast share one Advisor and its solve cache, and
a solve's key has no budget, so Fast's request for a hand still played would find that hand's Quick street solve and
run it on, and the hand's later streets would then read a different solve (measured natively by the reviewers: the
turn spot's call EV went from -2.68 to -5.22 and it was solved again). Order is hand by hand: the hands with a flagged
read first, as Analyze's triage checks its flagged reads first (below Correct or capped, rough or approximate, leaning
on the rules, low confidence, or 2% of the pot given up: `triage.ts`'s `DEEP_LOSS`, held equal by a test), then the
other hands, each the latest first, and a hand's decisions in street order, as Analyze asks them, since a flop's solve
narrows its turn (`recheck.ts` `recheckQueue`); at most 60 wait, the oldest hands dropped. A re-check is the
scheduler's lowest group (`scheduler.ts` `RECHECK`, below your spot, a short or long one and every look-ahead). A new
one starts only while no table has anything coming on its timer and every table is between hands or has waited for you
at your turn for 5 s (`RECHECK_IDLE`): a move of yours stops it, and what the move asks waits for that stop (about
0.1 s on the worker, more where the solver doesn't read the stop flag). It's stopped the moment anything else wants the
solver, then asked again later. One that fails for its spot, or that something outside the Room cancels twice, is
marked (the decision keeps why: "Not re-checked at Fast (...): this grade is on ...") and never asked again. A solver
that can't be reached, or a worker that didn't start, says nothing of the spot: every re-check waits, unmarked, and
none goes until a table's request has an answer ("Re-checks at Fast paused" in the score strip).

**What it doesn't do.** The backlog is in memory: a reload rebuilds it only from the hands still on the tables (above
one table), so older hands of a reloaded session keep Quick's grade. Its counts (done, changed, couldn't be graded) are
kept with the session (`session.ts` `rechecked`), so a reload above one table keeps them. A re-check run while you
think at your turn adds Fast's solves to the cache the tables share (700 MB in the worker, least recently used out
first, the latest two always kept), so under memory pressure it can push out an earlier street's solve of the hand in
play, which that hand's next street would then solve again or narrow by the betting rules (traced in `advisor.py`
`_keep`, not measured). A hand kept in Analyze holds the moves and cards, not the grades (`practice/history.ts`
`practiceRecord`), so it has nothing to update and is never kept twice. Measured only on a fake client (tests
`recheck.test.ts`, `room.test.ts`, `scheduler.test.ts`, `session.test.ts`, `grade.test.ts`, `SessionRetry.test.tsx`,
`data/mistakes.test.ts`): how often Fast changes a Practice grade on the real worker, and how many re-checks a session
gets through, are not yet measured. The QA sweep's native measure of the same question, each answer asked in its
hand's context, is section 30: the move made got the same verdict at Quick and Fast 90.7% of the time at live nodes.
Checked once in a browser on the real worker (2026-11-18, 3-max single-raised pot): a turn call graded by a live
solve waited as "Re-checking at Fast: 1 left" until the hand ended, then both postflop decisions were re-checked
("Re-checked at Fast: 2 done"), the river's Blunder reading "Re-checked at Fast: same grade" with Fast's EVs.

## 30. Quick against Fast and Accurate in Practice (2026-11-18)

The Practice QA sweep (`docs/QA.md`, seed 1, natively through `slot.sh`) asks a sample of your postflop decisions again
at Fast, and a few at Accurate, in a process of their own that is first asked the hand's earlier requests at that speed,
then grades every action of the decision by both. Measured after the day's fixes, on the harness that asks each
reference in the hand's context. A reference whose context was lost on the way (the solve cache evicted a 3-way street
it narrows through, or its rules-narrowed streets aren't among Quick's) is left out (`ref.context`, 4 in the matrix),
and one without the move Quick graded (`ref.missing`, 3: Fast had no 50% bet where Quick's small 3-way flop game offers
one) has nothing to compare. Where either answer was a live solve:

| Run | Reference | The move made: same verdict | Every action: same verdict | Same side of Correct | Quick condemns what the reference passes | Quick passes what it condemns |
|---|---|---:|---:|---:|---:|---:|
| Default matrix (21 configs, 324 hands) | Fast | 97/107 (90.7%) | 333/378 (88.1%) | 351/378 (92.9%) | 2 (0.5%) | 2 (0.5%) |
| | Accurate | 4/5 | 8/16 | 13/16 | 0 | 0 |
| `--quick` (4 configs, 42 hands) | Fast | 14/14 | 49/55 | 50/55 | 0 | 0 |

(Library flops included, the matrix's moves agree 124 of 134 times at Fast, 92.5%, and 6 of 7 at Accurate; `--quick`'s
26 of 26 at Fast and 2 of 2 at Accurate, both of those at library flops.) "Condemns" is a Mistake or Blunder against a
Best or Correct. So Quick and Fast give a different verdict to about one action in eight at a live node and one in
fourteen crosses between Best/Correct and the rest, mostly Best or Correct against Inaccuracy. The four crossings were
at three nodes: a 125% river bet in a heads-up 100bb limped pot (Quick Best, Fast Mistake), a 6-max 200bb river 33% bet
neither plays (Quick Correct, Fast Mistake), and two turn bets in a 6-max ante pot (Quick Mistake, Fast Correct; EVs
1.14 and 1.07 against 1.40 and 1.33).

The triage's three serious flips (6max-100bb-loose-any hand 9: QsQd facing a 3-way turn bet, Fast fold Best and call
Blunder against Quick's call Best) were the harness, not Quick: the Fast reference was asked cold, so the rules narrowed
the hand's flop. Asked in context, Fast says call Best, as Quick does. Nothing in Quick was changed for it; Practice's
re-check of Quick grades at Fast (section 29) is not part of these runs, which ask each reference in its own process.

**Not established.** One seed: 107 moves at live nodes against Fast and 5 against Accurate, so a rate of 0.5% each way
is two decisions. The times are native; Quick stops on a time budget, so in a slower browser it runs fewer iterations
and may part from Fast more often than this. Library flops agree by construction (both read the same entry) and are
counted only in the bracketed totals.

## 31. The class equity table enumerated exactly; preflop model lz4 (2026-11-22)

Section 26 left one cause open: the 169x169 all-in equity table between hand classes (`solver/gto/pf_equity.py`) was
3,000 random boards. It feeds the charts' heads-up and multiway re-pricing (`pf_classes.equity_vs`, the control
variates' target), push/fold, Lizard's class-level preflop solver (`engine/pf_solve.py`) and the tournament solver
(`engine/pf_icm.py`).

**The table.** `solver/scripts/build_preflop_equity.py exact` (declared in `solver/UPSTREAM.json`) sums every board: the
134,459 boards distinct up to a relabelling of the suits, each weighted by the number of boards it stands for. A
relabelling maps each class onto itself, so a class pair's sum is the same on all of them (a single combo pair's is not,
and the builder checks the class sums of live boards, C(48,5) per pair of combos that don't share a card). About 7
minutes. Checked by brute force over all 1,712,304 boards of the remaining cards: AKs vs QQ 46.049% and T9o vs 87s
62.121%, both equal to the table. Known values: AA vs KK 81.95% (old table 82.31), AKo vs QQ 43.24% (42.71). The old
table was off by 0.68 points RMS and 2.44 at most.

**The model, lz4.** The calibrated flop values (`engine/pf_calib.py`) are unchanged; the stored grid (132 games,
`engine/pf/lz4_*.bin`) was re-solved on the new table: 10,966 s, mean 0.51 mbb/hand a seat (lz3 0.56), the highest the
6-max 40bb game at the charts' 3bet size, 1.507 (1.524). Against the published 6-max 100bb solves at their rake
(`scripts/pf/calibrate.py eval`, 700 iterations, the same parameters): 1.96 points, 5 of 26 spots out, 11 of 15 hand facts
off, 1 hand out of order facing a 3bet; the same run on the old table reproduces lz3's 2.01, 6, 11 and 3. Held-out error
not measured again. First-in raises at 6-max 100bb move by at most 1 point (the SB 48.6 -> 47.9% without rake).

**Hand order facing a 3bet** (`engine/pf_order.py`, stored 6-max 100bb): 2 out of order without rake (lz3 3) and 7 at 5%
capped at 3bb (lz3 4), none of them pairs. All 9 are suited aces from A7s to ATs facing a blind's 3bet, choosing between
a 4bet bluff and a fold whose EVs are within 0.1bb (raked, HJ vs the BB: A7s 4bets 99% at +0.07bb, A8s 55% at +0.03, A9s
51% at -0.01). That is a choice among near-indifferent bluffs, which the class-level model plays one way per class where
a solve mixes; the test's bound (`test_pf_engine.py` `MAX_OUT_OF_ORDER`) is 7 now, with that reason beside it.

**The charts' multiway calls** (section 26's sweep, true dominance, today's code with each table): 18 cases on the old
table, 17 on the exact one. The K5s/K4s cases (the BB over an open and a small-blind call) are gone. What remains is not
the table's: the SB over a UTG open and a call, without rake, folds JTs and calls J9s 24% on the old table and 33% on the
new, and calls Q9s over QTs; the chart and its no-rake move (`gto/pf_norake.py`) do that on either table.

**The charts against the published spots** (`solver/tests/preflop_refs.py`, through the re-priced advice): on the exact
table the big blind defends 0.5-1.1 points more against every open (BB vs UTG folds 75.6%, was 76.3%; published 78.6%),
and the mean error over the certain references goes from 0.96 to 1.14 points. Two shares now sit past their tolerance by
under half a point (BB vs UTG open 3.04 points off within 3; BTN open vs SB 3bet 4.35 within 4), and the raked BB's Q9o
against a button open continues 52% (was 33%; published 27%, bound 50%), at the edge of the re-pricing's ramp. The
re-pricing is quantile-based (`Advisor._priced`): nothing in it was fitted to the old table's numbers that could be
re-fitted alone, so it is left as it is and the test names these three (`test_gto.py` `OVER`, the Q9o bound 0.55).

**Tests whose numbers came from the old table** (each with its reason beside it): the push/fold and tree solvers part on
one class at 5bb heads-up (96o mixed 16% against 75%, both converged; bound 1 point of the range, as the test's second
check); at 40bb the button jams one marginal suited ace among near-equal ones (A7s now, A8s before; at most one of
A7s-A9s); `3bp_bb_btn`'s A2o past the range's edge is 2.1 points of flop share over A3o (1.5 before, the gap 2); the
chart nodes feeding library spots hold 24 inversions (the 200bb big blind's weakest suited hands); upstream's t^8
averaging is compared with t^3 at 200 iterations (at 120 it sits on a bump of the new game's descent); its 2-way game
reaches 0.64 mbb at 600 iterations (bound 0.7, was 0.6); the off-path fill takes the 20bb SB's AJo jam-call gap from
0.505 to 0.332bb (0.02bb past the noise; the grade stops at Inaccuracy, the chart calling).

**The tournament presets** (`engine/pf_icm/*.bin`, 115 games) were solved again on the new table under keys tagged `cal2`
(`pf_icm.FLOP_MODEL_TAG`, `MODEL_DIGEST` 7ab4dad9426f). `scripts/pf_icm/build_stored.py all --missing` had skipped every
game, as it compared each game's request and not its key; it now compares the key too.

**The published library spots.** The new table moves the 200bb big blind's range at its edge (K5o, 83s, T2s, 93s,
74o, K3s, J8s), so all four published 200bb spots (srp BTN, CO and SB vs BB, the BB's 3bet of the BTN; built
2026-11-13 to 16) no longer match the fingerprints the library finds them by; no other heads-up spot moved. Each
range moved 0.0-1.2% of its weight (range_dist 0.000-0.024; each spot's two sum to 0.0015, 0.0028, 0.0223 and 0.0239),
and every built range holds all of today's. Rebuilding them is the depths build's 200bb batch, about 18 hours on a
heavy slot at 1.5 GB a worker (over the 1 GB a process the gtosolver builds leave). Instead `engine/hu_near.py` serves
such a spot as built, as `engine/mw_near.py` serves the 3-way spots: today's ranges of the spot's own line read its
entries through upstream's own borrowing (`flop_approx.near_exact`, within its bars `NEAR_EXACT_COVER` 0.97 and
`NEAR_EXACT_DIST` 0.6), labelled approximate with the difference ("this spot as built on the charts of 2026-11-16, which
have changed since: BB's range differs from this pot's by 1.2% of its weight"). The built ranges are
`engine/hu_built.py`, recomputed at eca8152 by `scripts/library/hu_built_ranges.py` and checked against the published
fingerprints. The four 3-way spots, already served as built, moved again and stay inside `mw_near.NEAR_DIST`;
`scripts/library/published_fps.json` says why for all eight.

**Not rebuilt here.**
- The four 200bb library spots (above): served as built until the 200bb batch is rebuilt.
- `solver/gto/pf_norake_data.py` (the no-rake move, `MODEL = 'lz3'`) is from lz3's solves; its builder isn't in this
  repo. It moves the charts by no-rake/raked ratios, which the table's error enters on both sides.
- The format charts' moves (`gto/pf_format_data.py`) and upstream's two stored files (`gto/static/pf/`) are from solves
  on the old table; upstream's model grid (`engine/pf/` without a tag) is no longer reached (cash goes to
  `engine/pf_solve.py`, tournaments to `engine/pf_icm_study.py`).
- Sections 18.8 to 18.11 measured grades on the lz3 grid and were not measured again.

## 32. The format charts' moves smoothed along hand families (2026-11-22)

A report: 6-max 40bb, the small blind facing a HJ open 3bet K9s 78% and KTs 1%, and called QTs 41% where Q9s 3bet 39%.
The format charts (other depths, antes, 7 to 9 players, a straddle, heads-up) are the 100bb chart plus a per-class move,
the format game's class-level solve minus the 100bb one (`solver/gto/pf_formats.py` `moves`/`apply`, data
`gto/pf_format_data.py`, built by `solver/scripts/build_pf_formats.py`). Among near-indifferent bluffs a class-level
solve plays each class purely and picks which one arbitrarily, and the two solves pick differently, so the difference
flips sign between neighbours (K9s +0.78 raise, KTs 0).

**Sweep** (`scripts/engine/pf_format_inversions.py`): every heads-up chart line of every format game (raise first in,
facing an open, the opener facing a 3bet, the 3bettor facing the 4bet, the opener facing the 5bet; 691 decisions), as
upstream's `preflop.strategy_for` serves it, counting a weaker class continuing 25 points or more more often than the
one dominating it (the next kicker up with the same top card, A5/A6 left out; the suited twin; the next pair up).

| game | decisions | before | after |
|---|---:|---:|---:|
| 6-max 20bb | 41 | 22 | 7 |
| 6-max 40bb | 50 | 28 | 18 |
| 6-max 60bb | 57 | 26 | 4 |
| 6-max 20bb ante | 41 | 53 | 10 |
| 6-max 40bb ante | 50 | 76 | 51 |
| 6-max 100bb ante | 65 | 63 | 6 |
| 7-handed 100bb | 86 | 11 | 2 |
| 8-handed 100bb | 107 | 32 | 24 |
| 9-handed 100bb | 128 | 42 | 31 |
| 6-max straddle | 54 | 57 | 5 |
| heads-up 20bb | 3 | 17 | 10 |
| heads-up 40bb | 4 | 10 | 0 |
| heads-up 100bb | 5 | 9 | 9 |
| total | 691 | 446 | 177 |

13 of them are in the 100bb chart the moves are added to, before and after; all are kicker steps. 271 went, 175 stayed,
2 are new (K7s over K8s, the SB facing a BTN open with the ante, at 40 and 100bb).

**Fix, in the build.** Each decision's per-class move is replaced by its family's around it before it is encoded
(`build_pf_formats.py` `family_smooth`, `SMOOTH = 1.0`): pairs form one family, and each high card's suited and offsuit
hands by kicker one each, and the move is a Gaussian-weighted average over one kicker step (weights 1, 0.61, 0.14 for the
class, its neighbours, theirs), weighted by how often the class reaches the decision in both solves (the move's existing
reach guard), then multiplied by that guard as before. The value hands (JJ, QQ, KK, AA, AKs, AKo: `VALUE`, each the top of its
family) are left out of the families, keeping their own moves and lending none: their move is no pick among
near-indifferent neighbours, and smoothed with them a first build moved a premium's action 25 points or more 615 times
over the sweep's decisions (the 9-handed UTG facing a squeeze raised AKs 31% and flatted 65%, taking AQs's flats, where
it had raised 100%; `scripts/engine/test_pf_charts.py` HandOrder caught it); now none. Nothing is hand-edited; unsmoothed (`SMOOTH = 0`) the build from
the same solves is byte-identical to the shipped file. The known case: KTs 3bets 20%, K9s 35%, K8s 26%; QTs calls 17%,
Q9s 3bets 6% and calls 10% (the range raises 7.2% and calls 3.2%; before, 7.5 and 3.2).

**Solves used.** The format games' class-level solves of 2026-10-29 (the shipped file's own), on the old 3,000-board
equity table: the moves come from their stored strategy sums, so the exact table of section 31 does not enter a rebuild
without re-solving. No 8-handed solve of today's tree is on disk, and re-solving it needs about 3 GB (stopped at 2.9 GB,
over the 1 GB a process the gtosolver builds leave), so the stored 8-handed moves are kept and smoothed once with unit
weights (`--keep players:8 --smooth-kept players:8`; never pass `--smooth-kept` again on a smoothed file).

**Held decisions.** The published flop library's spots at 40bb, heads-up and 8 players take their ranges from these
moves (`engine/pf_charts.py` `PUBLISHED`), and their flops were solved on the old ranges
(`scripts/engine/test_pf_charts.py` LibrarySpots checks the fingerprints); smoothing moved 16 of them. So every move
entry read on a published spot's line, for a player who reaches the flop, keeps its old move: 38 decisions (40bb 11,
the same 11 with the ante, 8 players 14, the heads-up limp 2), listed by `scripts/pf/format_held.py` and passed as
`--hold`. A held 40bb decision holds its ante move too, since the chart with the ante adds both and their pure choices
cancel only while both come from one build (holding the depth alone made 9 new inversions with the ante). No published
spot's range moves. Most of what remains is at these decisions, at 9 players (which plays the 8-handed moves), and at
lines the 100bb solve never reaches (the guard: J9s over JTs facing a 5bet at 60bb and with the straddle). Since
2026-11-18 the browser repairs the served charts' order anyway (`engine/pf_dominance.py`, section 18.9) except at nodes
feeding a library spot; this sweep measures upstream's answer, which is the repair's input and what a local server
serves.

Rebuild (from `solver/`, with DIR holding the format solves):

    HOLD=$(../.venv/bin/python ../scripts/pf/format_held.py)
    slot.sh ../.venv/bin/python scripts/build_pf_formats.py --write --dir DIR --keep players:8 --smooth-kept players:8 --hold "$HOLD"

**Published references** (`solver/scripts/preflop_format_reference.py`): the 6 certain ones all inside tolerance, mean
0.92 points, as before. The 40bb MTT small blind against a CO open goes from fold 78.1 / call 11.1 / raise 10.8 (outside
the ±4 against 72.6 / 14.4 / 13.1) to 76.3 / 12.2 / 11.5; against a BTN open 74.5 / 11.7 / 13.8 (was 75.2 / 10.9 /
13.9); heads-up 50bb SB first in limps 37.2% (36.9). Tests: `solver/tests/test_gto.py` TestPreflop, TestTableSizes,
TestPreflopSubgame, TestOpenerVs3bet, TestPublishedBlindFrequencies, TestPublishedPreflopReferences, TestRake,
TestAdvisor (76, OK) and `scripts/engine` (369). `test_pf_charts.py` FlatAlternative's example hands for a share a
20bb small blind's jam doesn't take are A4s, 65s and A5s now (A2s, 76s and AJo were the ones the chart only 3-bet
before).

**Not established.**
- The format games re-solved on the exact equity table (section 31) and with `engine/pf_model.py`'s
  `LowerEdgeLibraryModel`: the 8-handed BB against UTG1 and heads-up 20bb keep a diagonal pattern (63s, 74s, 85s over
  the next kicker) that looks like the library's edge-join overvaluation (section 18.6). Needs the 8-handed game at about
  3 GB.
- The 38 held decisions keep their pure choices until the 16 library spots they feed are rebuilt on smoothed ranges.
- Smoothing is a prior (neighbouring classes play alike), not a solve: σ = 1 kicker step was picked by the sweep and
  the references, not measured against a combo-level solve of a format game.

## 33. Leaks read by chance's bar, measured by simulation (2026-11-22)

Analyze's leak list (`web/src/features/analyze/report.ts` `readLeaks`) used to mark a leak by fixed lines: a frequency
10 points or more off the answer's with its 95% range clear of that, a preflop situation under 80% in the mix, a spot
losing 0.5bb a decision, each over 30 decisions. Those lines ignore how much a sample can say: a 6-point shift is never
a leak however many hands show it, and a database read on many rows at once gets no correction for the number of looks.

**Now** (`web/src/features/analyze/leakStats.ts`): every row is a test against the answer for the same hands.

- A frequency row pairs each decision's action (took that kind of action or not) with that hand's own answer share; the
  test is on the mean difference, its spread no narrower than the answer's own mix makes (`pairTest`: the larger of the
  sample variance and the mean m(1 - m)), so a player who draws from the answer's mix is no leak.
- A preflop situation graded by frequency (the charts, push/fold) is tested on how often you were in the mix against how
  often the answer's own mix would be (`okChance`: the most played, any tied with it, anything 10% or more, as
  `grade.ts` grades), one-sided.
- Rows graded by EV (the flop library, the preflop solve's class-level model, kept apart) test the EV given up past the
  answer's noise against zero (`meanTest`).
- The bar is Bonferroni over the tests a report makes on rows of 30 decisions or more: |z| at least the normal quantile
  of 1 - 0.05/(2m), so about one report in twenty shows any false leak however many rows it reads (1.96 for one test,
  3.48 for a hundred). Rows of 10 to 29 decisions past the bar, and rows of 30 or more between 1.96 and the bar, are
  listed as thin ("not yet past the bar"), not as leaks.
- Leaks that cost EV come first, by bb per 100 hands (the EV given up past the noise over the report's hands, times
  100); frequency-only leaks follow by the size of the gap. Each preflop row is also read per seat, the seat named when
  one seat says more than the pooled row; rows that are the same decisions as another (VPIP and PFR when only opens are
  in the sample) are listed once.

**Simulation** (`web/src/features/analyze/leaks.sim.test.ts`, `LEAK_SIM=1`, about 30 s through `slot.sh`): seeded
6-max databases of made-up hands through the real `readLeaks` and `grade`: RFI from each seat, BB defence, SB facing an
open, facing an open, facing a 3bet, mixes shaped like the charts (70% of hands pure, the rest split between two
actions), and a flop c-bet in about one hand in six graded by EV. Play is drawn from the answer's own mix, or with one
leak that moves a share of the rest of the mix to one kind of action. A false alarm is a database whose report shows
any leak at all; a leak is found when a row naming its situation is listed. The same databases through the old lines
(the `report.ts` of commit 1d02275):

| case | 500 hands | 1,500 hands | 5,000 hands | old lines at 500 / 1,500 / 5,000 |
|---|---:|---:|---:|---:|
| no leak: any false leak, of 400 databases | 0.5% | 2.0% | 1.8% | 0% / 0% / 0% |
| BB folds 20% of the rest more (about 11 points), of 100 | 51% | 100% | 100% | 0% / 2% / 5% |
| BB folds 10% of the rest more (about 5.5 points) | 3% | 62% | 100% | 0% / 0% / 0% |
| opens 15% of the rest more (about 10 points) | 100% | 100% | 100% | 0% / 0% / 0% |
| c-bets 30% of the rest more, graded by EV | 63% | 100% | 100% | 7% / 36% / 94% |

The false-alarm rate stays under the 5% the bar is set for (it is conservative because the tests overlap: VPIP, PFR and
Open read many of the same decisions). The old lines never cried wolf, and found almost nothing either: a leak had to
be over 10 points and its whole 95% range past the line. The suite runs a small version (40 databases of 1,500 hands
with no leak: 10% at most; 20 of 3,000 hands with the 20% BB leak: 80% found at least).

**Limits.** The preflop rows are tested against whatever graded them: outside the stored preflop games that is the
charts, which are approximate, so a "leak" there is a gap to the charts, said on the row ("against the charts, by
frequency, not a solve"). The simulation's mixes are chart-shaped, not the charts themselves; real databases have
correlated decisions (one player, one style), which this does not model. Report time over 150,000 decisions is 1.45 s
(`scale.test.ts`, limit 6 s).

## 34. A browser flop model closer to the library's, and four-way rivers against an exact reference (2026-11-22)

Two questions from the gap plan (W9), each measured before anything changed in the app. Neither change was shipped:
what was measured is below, with why.

### 34.1 The river dealt by card class inside a flop solve

Section 21 found the browser's flop models give up 1.9% of the pot on average against the full game (up to 4.9% Fast,
5.4% Accurate), where the library's model gives up 0.6% (up to 2.1%), and that most of the cost is the river played
blind: by 32 buckets of river strength without its card. The library deals every river card and plays each by 64
buckets of strength there, with the turn per combo. That model doesn't fit in the browser: natively, one thread, with the
compiled core run as the browser runs it (no deferred games, no BLAS leaf batches), a single-raised flop with real
ranges (BTN vs BB, 100bb, the worker's 33/75/125% turn and river menu) is 5.8M cells, 0.32 s an iteration and 690 MB on
Ks7d2c with 8 buckets a card, and 10.5M cells on JdTd8c, where Fast's whole solve is 0.44M cells and 3.3 ms an
iteration. Even one river card per class with the turn per combo (8 buckets a card) was 452 ms an iteration and
1.34 GB on JdTd8c. The size comes from entering 13-46 river boards under each turn line combo by combo, not from the
bucket count.

**What was built** (`scripts/benchmarks/flop_model.py`, Lizard-side, patching `gto.solver` at import; `solver/` is
unchanged): the turn stays in Fast's or Accurate's hand buckets, and the river is dealt as one card per class of the
turn's board (a rank's cards, a suit with two or more board cards apart: 13 rivers on a rainbow turn, about 24 with a
flush suit), with `river_dealt` buckets of strength on each card. The compiled core has no chance node in bucket space,
so the river is upstream's river-strength entry with tables that deal the card: its buckets are (class, strength) pairs,
the showdown and fold tables block diagonal (a pot is contested on one card), and a turn bucket enters each pair with the
root-weighted share of its combos that land there, scaled so that a pair of hands meets on each class with the share of
the rivers that class stands for. It stays zero-sum; a config without `river_dealt` builds upstream's tree cell for cell
(`scripts/engine/test_flop_model.py`). It replaces the blind river only where upstream plays one (root stack to pot of 8
or more): dealt in the 3bet pot too, it gave up more there than the river on the turn's boards (below).

**Against the full game**, section 21's harness and spots (`results/abstraction_w9.json`; given up, % of the pot, OOP
then IP; the exact solves as there). Fast was run again as a control and reproduced its earlier figures to the third
decimal. The `-d` rows on AJ3 deal the river in the 3bet pot, which the shipped gate wouldn't (there the gated model is
Accurate's own row).

| Model | K72 own game | K72 given up | JT8 own game | JT8 given up | AJ3 own game | AJ3 given up | Mean, most |
|---|---|---|---|---|---|---|---|
| Fast (control, run again) | 0.036 | 2.17, 2.25 | 0.031 | 1.00, 4.85 | 0.069 | 0.64, 0.22 | 1.85, 4.85 |
| Accurate (section 21) | 0.005 | 2.23, 2.33 | 0.006 | 0.78, 5.41 | 0.027 | 0.47, 0.26 | 1.91, 5.41 |
| Library (section 21) | 0.499 | 0.25, 0.34 | 0.143 | 0.48, 2.14 | 0.113 | 0.09, 0.12 | 0.57, 2.14 |
| Fast, dealt by class, 4 a card | 0.031 | 1.79, 6.68 | 0.069 | 2.78, 15.49 | 0.073 | 1.48, 1.57 | 4.96, 15.49 |
| Fast, dealt by class, 8 a card | 0.291 | 0.41, 0.36 | 0.052 | 1.08, 5.56 | 0.060 | 1.22, 0.98 | 1.60, 5.56 |
| Accurate, dealt by class, 8 a card | 0.102 | 0.69, 0.38 | 0.014 | 1.08, 5.79 | 0.013 | 1.20, 0.99 | 1.69, 5.79 |
| the same, gated (3bet pot as Accurate) | | | | | | 0.47, 0.26 | 1.44, 5.79 |

On the dry flop the dealt river does what section 21 suggested: Ks7d2c's cost falls from 2.2% of the pot to 0.4-0.7,
the library's level. On the two-tone flop it doesn't move (in position 5.4 to 5.6-5.8: the turn's hand buckets, which
merge draws with made hands, look like the larger part there, and dealing the river doesn't touch them), and 4 buckets a
card is far worse than the blind river (15.5% on JT8).

**Against the library on real ranges**, section 24's harness (`custom_report.py --model`, 6-max 100bb BTN vs BB, the
representative 95 flops, the library off, each flop stopped as Fast's are, from its 300th iteration at 0.2% of the pot;
per flop, mean absolute difference from the library's report):

| Model | BB checks (points) | BTN bets after the check (points) | of those, at 75% (points) | BB's EV (% pot) | Time, 95 flops | Peak |
|---|---|---|---|---|---|---|
| Fast (section 24) | 0.9 | 3.8 | 16.3 (max 49.3) | 0.35 (max 1.09) | 157 s | 425 MB |
| Accurate | 0.9 | 2.9 | 13.5 (max 40.4) | 0.26 (max 0.91) | 184 s | 527 MB |
| Accurate, dealt by class, 8 a card | 0.9 | 5.0 | 23.5 (max 72.7) | 0.40 (max 1.46) | 2,289 s | 774 MB |

On the representative 25 the same order holds (Fast 18.0 points of split and 0.29% EV, Accurate 14.9 and 0.17%).
At 16 a card (`--model accurate-d16`, the representative 25) the first 10 flops, all rainbow, came closer than Accurate
on in position's betting after the check (2.0 points off per flop against 2.9, its average lean 0.4 points against
2.8), at 25 s a flop natively against 1.1. The 11th flop, the first two-tone one, took the process past 900 MB, and the
run was stopped there to keep under the 1 GB a process may use on this machine; it has no size-split figure (the
harness writes its columns at the end).

With real ranges a bucket on each card holds about 75 combos where on section 21's spots it held four, and the dealt
river at 8 a card moves in position's betting further from the library's than the blind river's 32 buckets did: it bets
4.5 points more often than the library after the check and puts 23 points less of it at 75%. The narrow spots flattered
it, as section 21 warned they might.

**Cost.** Natively, one thread, as the browser runs the core, real ranges: an iteration of Accurate's flop takes 4.7 ms
on Ks7d2c and 8.2 ms on JdTd8c; dealt by class at 8 a card, 26-30 ms (166 MB) and 130 ms (364 MB), 6 and 16 times as
long; a 3bet pot's 1.2 ms becomes 14 ms. In the custom report a rainbow flop took about 9 s and a two-tone one 30-38 s
where Accurate took 1.4 s. The showdown tables are dense across classes (the core multiplies the whole block-diagonal
matrix), which is most of the extra on two-tone turns, where the widest turn sets the width for all.

**Decision: nothing shipped.** The one setting the browser affords where it helps (8 a card) helps the dry flop of a
narrow benchmark, not the two-tone one, and on real ranges takes Accurate further from the library at 6-16 times the
cost. Fast and Accurate keep their models, and the figures on their answers (section 21's, `abstraction.ts`) stand.
What changed for users: an Accurate custom report now says what Accurate measured against the library's report (the
second row above: 0.26% of the pot, 13.5 points of split), as a Fast report has said its own since section 24
(`customReport.ts` `ACCURATE_VS_LIBRARY`). The turn's hand buckets are the next thing to measure on two-tone flops;
`abstraction.py` has no variant that isolates them yet.

### 34.2 Four-way rivers against an exact reference

Section 14's reference solved three-way rivers by brute force over triples of hands. It now takes four players
(`refsolver/mw.py`: an (n0, n1, n2, n3) table with every quadruple that shares a card removed, the same DCFR and exact
best responses; `test_reference.py` `FourWay`). The engine's four-player solve removes cards pair by pair
(`multiway_solver._term_pw`); with three players it removes them for all three at once and matches the reference to
0.0001% of the pot (section 14). Three four-way rivers (Ks7d2c3h9s, 40bb pot, 80bb behind, 50% pot bets, 7-8 combos a
player; `spots.py`), the engine as the app runs a four-way river (`exact=True`, which is pairwise from four players):

| Spot | Hands | Iter | Value diff (% pot) | NashConv by the reference (% pot) | NashConv, engine's own (% pot) | Engine's own values against the reference's walk of its strategy (bb) | Largest TV | Engine s | Ref s |
|---|---|---|---|---|---|---|---|---|---|
| `4way-river-one-bet` (ranges share cards) | 8x7x7x7 | 300 | 2.77 | 5.89 | 0.36 | 1.31 | 0.96 | 5.8 | 14.2 |
| | | 3000 | 2.29 | 5.99 | 0.59 | 1.12 | 0.82 | 38.6 | |
| `4way-river-raise` (the same, a raise allowed) | 8x7x7x7 | 300 | 0.89 | 6.44 | 1.55 | 0.62 | 1.00 | 20.8 | 78.4 |
| | | 3000 | 0.88 | 6.95 | 2.10 | 0.62 | 1.00 | 209.1 | |
| `4way-river-no-overlap` (no card in two ranges) | 6x6x6x6 | 300 | 0.16 | 0.28 | 0.14 | 0.02 | 0.42 | 3.7 | 12.1 |
| | | 3000 | 0.11 | 0.24 | 0.05 | 0.02 | 0.37 | 36.7 | |

(`results/benchmark.json`; the reference's own NashConv 0.00004%, 0.07% and 0.002%; the engine ran in numpy, no
four-player core.)

Where no card is in two ranges, removing cards pair by pair is exact, and the engine's four-player CFR lands within
0.11% of the pot of the reference's values and 0.24% from equilibrium in the exact game: the four-player solve itself
is sound. Where the ranges share cards (the first two spots put the same kings, queens and aces in several ranges, on
purpose), the engine's own game is a different game: its values for its own strategy are 0.6-1.3 bb (1.5-3.3% of the
pot) from what the same strategy earns with every card removed exactly, and in the exact game it is 6-7% of the pot from
equilibrium however long it runs. These ranges are small and overlap far more than real ones (a real range of a few
hundred combos blocks a few percent of another's), so this bounds the error from above rather than measuring a real
pot; it is still the reason four-way answers are labelled approximate, and now a measured one.

**What could be made sounder, and wasn't.** Exact removal for four ranges takes inclusion-exclusion over every pair,
triple and quadruple of hands sharing cards: the three-player exact term the engine has already costs O(n x 52) a
terminal, and the four-player one would need the triple overlaps on top. It would be a change to
`solver/gto/multiway_solver.py`, and only fixes the river: four-way flops and turns are also the engine's reduced game
(8 or 6 hand buckets, one bet a street, the shortest stack), which no reference here can solve exactly. A four-way
river in the app is already solved per combo on one bet a street; with ranges that overlap as real ones do, the measured
error above should shrink, but that was not measured. Five or more players stay on the betting rules. Nothing was
changed in the app for multiway; FEATURE_MATRIX's Multiway row carries these figures.


## 35. gtosolver's 3-way spots against Lizard's live 3-way solve (2026-11-24)

Measured natively on this Mac (no browser), through `slot.sh` beside gtosolver's builds. The command was
`scripts/library/bench_mw_game.py --stage library-build/runs/w12/stage --flops 6 --live-iters 200`. It took 561 s of
solving, single-threaded, at 0.5 GB peak, and the rows are in `library-build/runs/w12/bench_mw_game.jsonl`.
`bench_mw_game.py --report` prints the table below from them.

**What was measured.** gtosolver's 3-way library (`.work/oneshot/mw-all/lib`, read only) holds all eight 3-way 6-max
100bb spots. Its game is gto-solver 5e7dbc8's:
- Lizard's own library tree: flop bets of 33% and 75%, one raise, and all-in; turn and river bets of 50%; later
  streets played by 16 hand buckets;
- but those buckets are split into equal shares of weight times equity (`bucket_power` 1.0, which is part of that
  tree's key). That is the only way the spots' tree differs from the index's.

Its ranges are the charts as they were at Lizard's ee80ff5 (2026-11-17). `mw_built_ranges.py` reproduced every
fingerprint from them. The four spots Lizard didn't publish now go in on their own tree (`assemble.py` `add_mw_game`):
- UTG opens, HJ or CO and BB call (`mw_utg_ip_bb`), with all 1,755 flops;
- CO opens, SB and BB call (`mw_co_sb_bb`), with all 1,755 flops;
- HJ opens, SB and BB call (`mw_hj_sb_bb`), with 1,655 flops so far (the stage of 2026-11-24);
- UTG opens, SB and BB call (`mw_utg_sb_bb`), with 185 flops so far.

Their entries settled at 300-400 iterations, with a mean best-response gain of 0.05-0.10% of the pot on their own
ranges (with three players that is not a distance from equilibrium).

Today's charts give each spot other ranges. One range moved in each spot:

| Spot | Range that moved | Distance | Cover |
|---|---|---|---|
| `mw_utg_ip_bb` | BB | 0.216 | 98.4% |
| `mw_co_sb_bb` | BB | 0.143 | 98.2% |
| `mw_hj_sb_bb` | BB | 0.314 | 99.1% |
| `mw_utg_sb_bb` | BB | 0.318 | 97.7% |

**How.** The pricing is the same as section 28's.
- For each spot, 6 stored flops: section 28's six where the spot holds them, otherwise 6 at random from its flops.
  `mw_utg_sb_bb` holds only one of the six.
- Today's ranges were solved on Lizard's library game (`mw_library.library_config()`) until settled: 200-800
  iterations, target 0.1% of the pot, reached at 300-400.
- Each seat's first decision with checks in front of it was priced by that solve's EVs. The figure is the share of the
  pot the mix gives up against the solve's own mix, weighted by the acting range.
- Two mixes were read. The stored entry is what the library would serve. The live Fast 3-way solve of today's ranges at
  200 iterations is what answers without it; those solves were 0.06-0.28% of the pot from equilibrium.

| Spot | Flops | Stored entry: mean (max) | Live Fast: mean (max) | Flops where the stored entry gives up less |
|---|---|---|---|---|
| `mw_utg_ip_bb` | 6 | 0.047% (0.117) | 0.059% (0.161) | 5 of 6 |
| `mw_co_sb_bb` | 6 | 0.041% (0.143) | 0.059% (0.193) | 5 of 6 |
| `mw_hj_sb_bb` | 6 | 0.051% (0.156) | 0.047% (0.179) | 3 of 6 |
| `mw_utg_sb_bb` | 6 | 0.080% (0.657) | 0.048% (0.249) | 2 of 6 |
| All | 24 | 0.055% (0.657) | 0.053% (0.249) | |

**Reading it.** These entries give up 4-8 times what section 28's own spots did (0.010%). That gap isn't the ranges
alone: the build's game differs from the one Lizard prices in by how its later streets are bucketed (weight times
equity; the bet tree and the 16 buckets are the same). The flop mixes inherit that, even where the ranges barely
moved.

Even so, the two spots within `NEAR_DIST` (0.25) beat the live Fast solve on 5 of 6 flops each, and on the mean:
- `mw_utg_ip_bb`: 0.047% against 0.059%;
- `mw_co_sb_bb`: 0.041% against 0.059%.

`engine/mw_near.py` serves those two as built. The answer is labelled approximate, and its text names the build, its
later streets' bucketing, and the stored solve's iterations and mean best-response gain on its own ranges.

The two spots past 0.25 don't beat Fast:
- `mw_hj_sb_bb`: 0.051% against 0.047%.
- `mw_utg_sb_bb`: 0.080% against 0.048%. Its worst decision, BB's after two checks on Ac4d3h, gives up 0.66% of the pot,
  against 0.07 for Fast.

So `NEAR_DIST_SPOT` stays empty, and those two are solved live. They are withheld everywhere
(`mw_near.withheld`): not served as built, and not borrowed by another table's pot or read as an instant stand-in
either. Once published, all four spots' flop reports are on the Reports page,
marked approximate with the build named.

**Not measured:**
- lines behind a bet;
- turns and rivers;
- a browser run;
- `mw_utg_sb_bb` on section 28's flops, which it doesn't hold yet.

Rerun the bench once gtosolver's build finishes `mw_hj_sb_bb` and `mw_utg_sb_bb`. It would only change what is served
if a rebuild on today's charts brought them within `NEAR_DIST`.

**Rerun on the full build (2026-11-25).** gtosolver's build now holds all 1,755 flops of `mw_hj_sb_bb` and
`mw_utg_sb_bb` (gto-solver b0adda8d; the same entries, game and tree key as before). The two withheld spots were
benched again with 12 flops each: section 28's six, all held now, plus six at random. The command was
`bench_mw_game.py --stage library-build/stage --spots mw_hj_sb_bb,mw_utg_sb_bb --flops 12 --live-iters 200`, through
`slot.sh`, and the rows are in `library-build/runs/w12-rebench/bench.jsonl`.

| Spot | Flops | Stored entry: mean (max) | Live Fast: mean (max) | Flops where the stored entry gives up less |
|---|---|---|---|---|
| `mw_hj_sb_bb` | 12 | 0.057% (0.164) | 0.045% (0.179) | 5 of 12 |
| `mw_utg_sb_bb` | 12 | 0.050% (0.149) | 0.042% (0.161) | 5 of 12 |

The full build removed `mw_utg_sb_bb`'s outlier: its worst decision is now 0.15% of the pot, where it was 0.66 on
Ac4d3h. But on today's charts neither spot beats the live Fast solve, on the mean or on most flops. So
`NEAR_DIST_SPOT` stays empty, and both spots stay withheld and solved live.

gtosolver measured these spots on its own game and charts, against a native Accurate 30 s solve, and found they give
up 0.042% and 0.058% of the pot, about the same as `mw_co_sb_bb`. That doesn't contradict this result. Lizard serves
today's charts, whose BB ranges moved 0.31-0.32 from the ones those spots were built on.

**Review fix (2026-11-24).** The first version withheld those two only from `near_built`. Upstream's `borrow` and
`stand_in` still read them through the built ranges. So a 6-max hand where HJ opens and SB and BB call got
`mw_hj_sb_bb`'s stored mixes as the instant answer on Kc9d4h, with upstream's text "the same pot; the ranges differ by
16.0%", and the build wasn't named. Now `_spot_ranges` gives upstream nothing for a withheld spot. Checked against the
stage, natively, with `engine/pf_charts.py` installed:
- `near()` and `solution()` return nothing for that line, and for UTG opens, SB and BB call, at 6-max and 9-max;
- `mw_co_sb_bb` and `mw_utg_ip_bb` are still served as built at 6-max;
- asked as another table's pot (players 9, the same ranges), they are borrowed, and the text now names the build
  and its convergence.

With the worker's repaired charts (`engine/pf_charts.py`), the distances are 0.215, 0.142, 0.320 and 0.320 (the table
above is without them), so the same two are served.

## 36. A full-tree preflop prototype: every combo, card removal across seats (2026-11-24)

**Not shipped.** `engine/pf_full.py` is a research prototype on its own branch. The site, the stored games
(`engine/pf/lz4_*.bin`) and every answer still come from the class-level solver (`engine/pf_solve.py` on
`engine/pf_engine.py`, "lz4"). The question was how far that solver is from a fuller solve, and whether moving closer
is worth the cost. The prototype wraps an `engine.pf_engine.Game` and reuses its tree, terminal payoffs, rake, flop
values (`engine/pf_calib.py` by default) and DCFR schedule. It changes two things:

- **Every hand.** `level="combo"` plays the 1,326 combos, each with its own regrets and strategy. Card removal between
  two seats is exact (two combos meet only when they share no card). The 1326 x 1326 products are summed by class and
  by card, so the 6-max tree fits under 1 GB: float32, the values go up the tree a depth at a time, and terminals are
  valued in batches of 256. `level="class"` runs the same code on lz4's 169 classes.
- **Card removal across seats** (`cross=True`, at either level). lz4 removes cards between the hand being valued and
  each other seat on its own, so at a showdown the caller's range is the one it reached with, as if the folders had
  held nothing. With `cross`, each live opponent's combos are also weighed by the folders' hands:
  rho(c) = prod_f m_f(c), normalised to a mean of 1 over that opponent's range. This is the first order of the exact
  pair weight prod_f m_f(h, c), as `engine/bunching.py` does on the flop (section 23), and it covers heads-up and
  three-way pots. Left out: collisions between folders, and the two live opponents' collision with each other in a
  three-way pot.

Not supported (each raises an error): side pots in a three-way pot with unequal stacks, a nonlinear (prize-equity)
payoff, and a game rooted inside the tree. `scripts/engine/test_pf_full.py` has 5 tests (3.7 s, run with and without
BLAS):

- the card-removal sums equal the direct products;
- `level="class", cross=False` is lz4: values agree to 1e-10, and regrets and the average after 3 iterations to 1e-9;
- the combo level without `cross` is the class game;
- `cross` leaves heads-up games untouched;
- a 3-max 40bb solve converges with its combos staying together.

### 36.1 What the combo level adds: nothing to an even solve

Within a class every combo is the same hand up to a relabelling of the suits. Nothing in the game tells the suits
apart, so a solve that starts even keeps every combo of a class on one strategy. On 6-max 100bb the largest difference
within a class is 2.4e-5 after 700 iterations and 5.2e-5 after 1,500, which is float32 rounding. Every figure below is
the same, to the digits shown, for `combo` + `cross` and `class` + `cross`. The combo level only matters for a strategy
that tells suits apart (node-locked or exploitative) or for suit-aware flop values.

### 36.2 Measured on 6-max 100bb

**Setup.**

- **Game:** 6-max 100bb at the published references' rake (5%, capped at 4bb), on the stored games' tree
  (`pf_solve.Spec`) with `pf_calib`'s flop values.
- **Runs:** `scripts/pf/measure_full.py`, every solve through the shared slot, detached under
  `library-build/runs/w14-pf-full/`, about 45 minutes in all.
- **Published references:** `pf_equilibrium.report` over the 26 certain published spots and the 15 hand facts, as in
  section 31. The spots are `solver/tests/preflop_refs.py`, the set `TestPublishedPreflopReferences` checks the charts
  against.
- **Opener facing a 3bet:** `scripts/pf/vs3bet.py`.
- **Distance to lz4:** at each decision, half the L1 distance between the class strategies, weighted by the acting
  seat's reach. The table gives the mean and the maximum over the decisions played in more than 1% of hands: 45 at 700
  iterations, 46 at 1,500, 41 with upstream's flop values. `compare` names the decision with the maximum (`max_node`).
- **Exploitability:** mbb/hand a seat, measured in each model's game.

| Solve | Iterations | Mean error (points) | Spots out / 26 | Facts off / 15 | Out of order vs 3bet | Distance to lz4: mean, max | In lz4's game | In the cross game |
|---|---:|---:|---:|---:|---:|---|---:|---:|
| lz4 | 700 | 1.955 | 5 | 11 | 1 | — | 0.922 | 1.020 |
| class, no cross (= lz4) | 700 | 1.955 | 5 | 11 | 1 | 0.0%, 0.01% | 0.922 | 1.020 |
| class / combo + cross | 700 | 1.874 | 4 | 11 | 1 | 0.79%, 4.2% | 1.048 | 0.925 |
| lz4 | 1,500 | 2.020 | 8 | 9 | 5 | — | 0.386 | 0.551 |
| class, no cross (= lz4) | 1,500 | 2.020 | 8 | 9 | 5 | 0.0%, 0.02% | 0.386 | 0.551 |
| class / combo + cross | 1,500 | 1.976 | 5 | 11 | 7 | 0.75%, 3.0% | 0.536 | 0.386 |
| lz4, upstream's flop values (`pf_model.Params()`) | 700 | 2.755 | 14 | 11 | 10 | — | 1.417 | 1.476 |
| class + cross, upstream's flop values | 700 | 2.780 | 14 | 11 | 12 | 0.91%, 3.5% | 1.356 | 1.276 |

What the table says:

- **The model gap is smaller than the solve's own error.** lz4's 1,500-iteration strategy gives up 0.551 mbb/hand a
  seat in the cross game, against 0.386 in its own game, so removal across seats is worth about 0.15-0.17 mbb/hand a
  seat. The stored grid is converged to a mean of 0.51 (section 31), and a live solve stops at 1.5.
- **Ranges barely move.** A node's range moves 0.5-0.8% of its weight on average. The largest move at 1,500 iterations
  is 3.0%, for the BB facing a BTN open after the SB folds, where the four folds are tightest. At 700 iterations it is
  4.2%, for the CO facing the BTN's 3bet after both blinds fold (a line reached in 1.9% of hands); the BB facing a BTN
  open moves 1.9% there.
- **No clear direction against the published solves.** With removal across seats the mean error falls by 0.04-0.08
  points and 1-3 fewer spots are out. Hand facts are equal or 2 worse, and so are the hands out of order facing a 3bet.
- **Iteration count moves the scores as much.** lz4 itself goes from 1.955 to 2.020 points, from 5 to 8 spots out and
  from 1 to 5 out of order between 700 and 1,500 iterations. Part of that is classes that are indifferent between two
  actions changing sides.
- **The calibration favours lz4.** `pf_calib`'s flop values were fitted to the class-level game without removal across
  seats, at 700 iterations, against these same spots. The reference columns are in-sample for lz4 and not for `cross`.
- **Flop values matter far more.** Swapping `pf_calib` for upstream's model moves the mean error by 0.8 points and the
  spots out by 9, 10 to 20 times what removal across seats moves.

**What the first order leaves out at showdowns** (`measure_full.py pairterm`). This takes the 60 heads-up showdowns
(flops and all-ins) the 1,500-iteration solve reaches most often. Each live hand's expected result is computed three
ways:

- lz4's, with the folders ignored;
- the prototype's, with rho(c);
- exact per folder given both live hands: m_f(h, c) = M_f - rem_f(h) - rem_f(c) + the folder's weight on combos holding
  a card of each. Collisions between folders are still left out.

Results, weighted by how often each terminal is reached:

- lz4 is off from the exact value by 0.0285 bb on average (RMS 0.098). The prototype is off by 0.0013 bb (RMS 0.0054),
  so the first order removes 95% of the error. On lz4's own strategy the two figures are 0.0277 and 0.0013.
- In single-raised flop pots: lz4 about 0.01 bb, the prototype 0.0004.
- In 3bet and 4bet pots: lz4 0.03-0.18 bb, the prototype 0.001-0.008.
- At 4bet and 5bet all-ins: lz4 0.2-1.1 bb (0.1-0.6% of a 200bb pot), the prototype 0.01-0.05 bb.

These are the folders' effect on the values of the hands that reach the terminal, the same size as section 23's
bunching effect. They reach the strategy only through the small moves above.

**Time and memory.** Measured natively on a machine at a load average of 10-13 on 10 cores during the runs, so the
times compare with each other and not with section 20.4. Peak is the process's resident peak and includes an
exploitability pass.

| Solve | s / iteration | Peak |
|---|---:|---:|
| lz4 (float64) | 0.15-0.17 | 716-724 MB |
| class + cross (float32) | 0.08 | 234 MB |
| combo + cross (float32) | 1.15-1.26 | 799 MB |
| class + cross, no BLAS (`PF_FULL_NO_BLAS=1`: numpy's own loops, as in Pyodide) | 0.18 | — |
| combo + cross, no BLAS | 2.5 | — |

**In the browser.** Pyodide's numpy has no BLAS, and its wasm is slower still: `pf_study.estimate_seconds` puts lz4's
Pyodide iteration at 1.75 times its native one.

- **Combo level:** about 3.5-4.5 s an iteration in the worker, so 45-55 minutes for 700 iterations and 1.5-2 hours for
  1,500. Its 0.8 GB is near the panel's 1 GB cap (`pfCap.ts`) and over the 768 MB a touch device is allowed. Not
  practical, and it would buy nothing over the class level (36.1).
- **Class level with `cross`:** costs about what lz4 does or less (float32, a third of the memory) and could run in the
  worker. Not run in a browser here.

**Three-way flops** are 1.05% of hands in this game. The rest: heads-up flops 26.3%, heads-up all-ins 0.59%, folds
before a flop 72.1% (lz4's 1,500-iteration strategy, without card removal: `measure_full.py shares`, in
`library-build/runs/w14-pf-full/shares_lz4_1500.json`). The 3-way library
(`.work/oneshot/mw-all/lib`, read through `scripts/library/assemble.py`) stores only check lines
(`solver/gto/mw_library.py`), so it has no value for a player facing a bet, and its 8 spots cover a few of the tree's
three-way flop terminals. Replacing `pf_model`'s three-way realisation factors with it was not attempted.

### 36.3 Recommendation

**Don't switch to the combo level.** On an even solve it gives the class level's strategy at 15 times the time and 3.4
times the memory, and it is too slow for the browser.

**Don't switch to removal across seats on its own either.** It is cheap at the class level: same tree, float32, faster
than lz4 here. Its effect is real but small: 0.15-0.17 mbb/hand a seat, with ranges moving 0.5-0.8% (3-4% at most).
Against the published solves it is mixed and inside the solve's own noise. That is not worth re-solving the stored grid
(132 cash games, about 3 hours of CPU) and the tournament presets (115 games) for it alone.

**What it would take to get closer to a full solve, largest effect first:**

1. **Solved flop values instead of the calibrated model.** Which flop model is used moves the reference error 10 to 20
   times more than card removal does. That means reading each heads-up flop terminal's values from the flop library's
   solves (which exist for the stored 6-max spots), or fitting them per terminal. Section 18 and `AFTER_3BET` already
   name the values in 3bet and 4bet pots as the least certain.
2. **Removal across seats in the class-level engine,** added to the next lz rebuild rather than shipped alone. The
   rho(c) weight is a few lines in `pf_engine._term_values`. The rest of the work is refitting `pf_calib` under it
   (`scripts/pf/calibrate.py`, whose fit is to lz4's game), rebuilding the grid and presets, and timing it in the
   worker.
3. **The combo level only together with suit-aware flop values** (flush draws and blockers per combo). Without them it
   adds nothing. With them it is out of the browser's reach and would be a precompute on a server or in the library.
4. **The exact pair term** (the last 5% at showdowns, about 0.001 bb) and three-way library values facing a bet. Both
   are small, and the second needs new 3-way builds.

Not established: there was no comparison with another solver's full preflop solve (none is available locally). The
Pyodide times are estimated from native no-BLAS runs, not measured in a browser.

## 37. Single-size spots in ante and straddle games: the preflop solve's ranges and the entries' quality (2026-11-24)

W13 built six heads-up single-size spots in two games (`docs/single-size-library.md`, "Ante and straddle games"), each on
the ranges entering the flop from Lizard's stored preflop solve of that game (`engine/pf_solve.py`: ante game
`lz4_6max_100bb_a0.17_ch`, file sha1 `7fd4d92bdcb4`; straddle game `lz4_6max_100bb_s_ch`, sha1 `2b1a4c92c767`), not the
charts. These are what was measured before and during the build.

### 37.1 How far the preflop solve's ranges are from the charts'

Combos entering the flop (sum of weights over the 1,326 combos), first the preflop solve's, then the charts' for the same
game (`flop_library.spot_setup` with the ante or straddle):

| Spot | Out of position | In position |
| --- | --- | --- |
| BTN vs BB, ante (BB, BTN) | 935 vs 815 | 692 vs 648 |
| CO vs BB, ante (BB, CO) | 865 vs 649 | 463 vs 464 |
| SB vs BB, ante (SB, BB) | 810 vs 727 | 876 vs 748 |
| BB 3bet vs BTN, ante (BB, BTN) | 173 vs 184 | 269 vs 211 |
| BTN vs UTG, straddle (UTG, BTN) | 607 vs 517 | 448 vs 448 |
| CO vs UTG, straddle (UTG, CO) | 512 vs 432 | 331 vs 324 |

The defending seat defends wider in the solve than in the charts in every single-raised spot (by 15-33%), which is the
direction the better price of an ante or a straddle points to; the openers' ranges are within 11% of the charts'. The solve is a class-level model at the
charts' raise sizes, so these ranges are approximate, and every answer read from these spots says so.

### 37.2 The entries

Each entry is solved like the 100bb single-size library's (at least 200 iterations, then to under 0.15% of the pot from
equilibrium, at most 1,000), on one flop bet size chosen by the automatic sizing. The 3-flop proof (5c4d2h, 6c5d2h,
7c4d3h): 18 entries, none failed, 0.080-0.148% of the pot from equilibrium, 3-22 s an entry, 525 MB peak. The first 200
entries of the full build (34 flops):

| Spot | Entries | From equilibrium, mean / max (% pot) | s an entry | Bytes an entry | Peak MB | Sizes picked (most used) |
| --- | --- | --- | --- | --- | --- | --- |
| BTN vs BB, ante | 34 | 0.112 / 0.142 | 13.3 | 6,100 | 556 | 33% (18), 25% (14) |
| CO vs BB, ante | 33 | 0.110 / 0.146 | 8.5 | 5,000 | 493 | 33% (14), 25% (13), 200% (4) |
| SB vs BB, ante | 33 | 0.116 / 0.134 | 13.5 | 8,900 | 544 | 25% (32) |
| BB 3bet vs BTN, ante | 33 | 0.089 / 0.145 | 12.5 | 9,800 (with the turn file) | 680 | 200% (14), 33% (7), 50% (5) |
| BTN vs UTG, straddle | 34 | 0.102 / 0.137 | 3.6 | 4,500 | 278 | 25% (15), 200% (13) |
| CO vs UTG, straddle | 33 | 0.100 / 0.125 | 2.5 | 3,800 | 241 | 200% (17), 25% (8) |

At 2 workers that is about 10 entries a minute, so the 552 flops take about 5.5 hours and the 14-hour run reaches about
1,400 of the 1,755 flops. Every process stayed under 700 MB.

### 37.3 That the stored entry is what's read

Through the native advisor at the worker's Fast config (`scripts/engine/test_study_lock.py`'s `FAST`) against the
proof's source: a single-size request in each game on each of the 6 lines on 5c4d2h read the stored entry (`stored`,
the game and the preflop solve named, the note present), and a turn after check-check stood on the stored flop. The same
line without the ante, or with a 0.2bb ante, plays the charts and reads nothing
(`scripts/engine/test_single_size_games.py`).

## 38. A 3-way single-size set: its fixed flop size and its answers against the multi-size game (2026-11-24)

W15 built a single-size set for six 3-way 6-max 100bb lines (`docs/single-size-library.md`, "3-way single-size set";
`scripts/library/build_single_size.py --set mw3`): the 3-way library's game with one flop bet size and 50% on the turn
and river, solved by three-player CFR to a mean best-response gain under 0.1% of the pot (at most 800 iterations). Three-player
CFR has no Nash guarantee, so "gain" below is each player's best-response gain against the others' strategies, averaged,
not a distance from an equilibrium. Every measure here is on the flop's stored decisions: the first to act, the second
after a check, the third after two checks.

### 38.1 The fixed flop size

The engine's automatic sizing (one size a node, picked by the full menu's own use of each size) is heads-up only, so
the 3-way set uses one flop size on every flop, chosen on a sample (`build_single_size.py size-sample --set mw3`, log
`library-build/runs/ss-mw3/size-sample.log`, rows `size-sample.jsonl`). On 4 flops spread over representative_flops(184)
(JcTd7h, KdKc4h, Qc9c2d, 7d7c3c) for each of the 6 spots, 24 pairs: the full menu's game (the 3-way library's tree with
flop bets 25, 33, 50, 75, 100, 150 and 200%; 300-600 iterations, mean gain 0.081% of the pot, about 155 s a pair) and each
candidate's one-size game, all to the same rule. Each candidate's one-size mix is priced by the full menu's EVs against
the full menu's own mix, weighted by the acting range (section 35's measure): what playing it gives up in the
multi-size game, as % of the pot. Also each player's value in the one-size game against the full menu's (mean |change|),
and how much the full menu itself bets the size.

| Flop size | Gives up, mean (% pot) | Worst decision | Mean value change (% pot) | Full menu's use of the size | Least given up on |
| --- | --- | --- | --- | --- | --- |
| 25% | 0.293 | 3.23 | 1.04 | 0.328 | 11 of 24 |
| 33% | 0.300 | 2.82 | 0.82 | 0.082 | 2 |
| 50% | 0.307 | 2.18 | 0.69 | 0.096 | 3 |
| 75% | 0.367 | 1.63 | 0.79 | 0.023 | 2 |
| 100% | 0.421 | 1.73 | 0.98 | 0.008 | 6 |

25, 33 and 50% give up the same within noise: over the 24 pairs, 25% minus 33% is -0.007 ± 0.021 and 50% minus 33% is
+0.007 ± 0.038 (mean ± standard error of the paired difference). The medians separate them more: 0.15 (25%), 0.18 (33%),
0.30 (50%). 33% moves the players' values less than 25% (paired difference 0.22 ± 0.05% of the pot), and it is the
3-way library's smaller flop size, so the set uses 33% (`MW3_FLOP_PCT`). The flop matters more than the size: on 7d7c3c
and KdKc4h the small sizes give up least (25%: 0.07 and 0.06), on JcTd7h the large ones (100%: 0.25, 25%: 0.62), and on
Qc9c2d every size gives up about 0.4. By spot, BTN opens with SB and BB calling favours small sizes most (25%: 0.04,
100%: 0.43); UTG opens with HJ and BB calling favours 50-75% (0.43 and 0.42, against 0.55 at 25%). A fixed size is the
set's main approximation; per-flop sizing for 3-way pots is not implemented.

### 38.2 The entries

The 3-flop proof (`run --set mw3 --limit 18`, log `library-build/runs/ss-mw3/proof.log`): 18 entries, none failed, mean
gain 0.049-0.096% of the pot after 300-400 iterations, 9-11 s an entry, 435-450 MB peak, 4.2-7.2 KB an entry. The full
build (2 workers, started 10:49) runs slower than the proof: its first 249 entries averaged 13.8 s (8-30 s; the Q-high
flops 17-26 s). At 14-18 s an entry the 552 flops' 3,312 entries take about 13-16 CPU hours (not the 9-10 first written
here) and about 17 MB. Its 8-hour deadline on 2 workers caps it at 16 worker-hours, so the last of the 552 flops may be
left for a later `start`.

### 38.3 The stored answer, the live one-size answer and the live multi-size answer against the settled multi-size game

`scripts/library/ss_mw3_accuracy.py`, rows `library-build/runs/ss-mw3/accuracy.jsonl`. On 2 flops of representative_flops(184),
spread over its order and never one of 38.1's (QcTd6h and QcJdTd), for each of the 6 spots (12 pairs), four games from the
flop's start:

- ref: the multi-size answer, settled: the 3-way library's tree (flop bets 33 and 75%) by the set's rule.
- stored: the set's entry, solved as the build solves it.
- live: the engine's answer to a single-size request on a flop the set doesn't hold, the advisor's Fast 3-way flop
  game (12 hand buckets, every third river) with the one size, 200 iterations (what the browser's Fast reaches in its
  budget). Study doesn't send that request (see below).
- live_ms: the same Fast game on the library's own flop bets (33 and 75%), 200 iterations: the live multi-size solve, as
  a baseline.

Each mix is priced in ref's EVs as in 38.1.

12 pairs, about 53 s each; ref settled after 200-400 iterations (mean gain 0.069% of the pot), the stored game after
200-400 (0.073%). Means over the pairs:

| Answer | Gives up in ref, mean / median (% pot) | Worst decision | Players' mean value change against ref (% pot) | Bet frequency | Its own gain (% pot) |
| --- | --- | --- | --- | --- | --- |
| stored (one size, settled) | 0.102 / 0.077 | 0.74 | 0.37 | 0.245 | 0.073 |
| live (one size, Fast, 200 iterations) | 0.134 / 0.101 | 0.74 | 0.50 | 0.259 | 0.172 |
| live_ms (33 and 75%, Fast, 200 iterations) | 0.044 / 0.045 | 0.13 | 0.25 | 0.245 | 0.156 |

ref bets 0.236 of the time at these decisions. By pair (gives up, % pot; bet frequency stored / ref; live against
stored as the mean total-variation distance of the mixes):

| Spot | Flop | stored gives up | stored value change | Bet freq stored / ref | live gives up | live vs stored (TV) | live_ms gives up |
| --- | --- | --- | --- | --- | --- | --- | --- |
| btn_sb_bb | QcTd6h | 0.028 | 0.106 | 0.20 / 0.21 | 0.083 | 0.108 | 0.059 |
| btn_sb_bb | QcJdTd | -0.002 | 0.057 | 0.21 / 0.20 | 0.020 | 0.043 | 0.025 |
| hj_ip_bb | QcTd6h | 0.193 | 0.604 | 0.23 / 0.21 | 0.241 | 0.148 | 0.052 |
| hj_ip_bb | QcJdTd | 0.078 | 0.133 | 0.30 / 0.29 | 0.098 | 0.058 | 0.040 |
| utg_btn_bb | QcTd6h | 0.188 | 0.567 | 0.24 / 0.22 | 0.231 | 0.120 | 0.051 |
| utg_btn_bb | QcJdTd | 0.076 | 0.190 | 0.31 / 0.30 | 0.082 | 0.038 | 0.036 |
| co_btn_bb | QcTd6h | 0.179 | 0.863 | 0.24 / 0.21 | 0.237 | 0.123 | 0.051 |
| co_btn_bb | QcJdTd | 0.073 | 0.113 | 0.27 / 0.28 | 0.101 | 0.052 | 0.025 |
| utg_ip_bb | QcTd6h | 0.260 | 0.936 | 0.25 / 0.22 | 0.276 | 0.116 | 0.043 |
| utg_ip_bb | QcJdTd | 0.093 | 0.291 | 0.28 / 0.27 | 0.101 | 0.029 | 0.047 |
| co_sb_bb | QcTd6h | 0.035 | 0.358 | 0.19 / 0.20 | 0.103 | 0.128 | 0.069 |
| co_sb_bb | QcJdTd | 0.025 | 0.215 | 0.23 / 0.22 | 0.036 | 0.042 | 0.026 |

What this says:

- The stored answer gives up 0.10% of the pot on average (median 0.08) in the multi-size game (33 and 75%). stored is
  ref's game with one flop size, on the same buckets and to the same stopping rule, so that 0.10% is the price of one
  size a node, up to ref's own 0.1% stopping noise. (live_ms gives up 0.04%, but it is a different abstraction, Fast's
  12 buckets and 200 iterations, so the 0.058 ± 0.023 difference between the two mixes Fast's error into the size's
  price and is not that price.) It is larger on QcTd6h (0.03-0.26) than on QcJdTd (0.00-0.09; the one slightly negative
  pair is within ref's own 0.1% stopping rule). The bet frequency barely
  moves (0.245 against ref's 0.236: the one size stands in for both of ref's).
- The live one-size answer gives up 0.032 ± 0.006% of the pot more than the stored one (paired over the 12), the cost
  of the live abstraction (12 buckets, every third river, 200 iterations); its mixes are 0.084 (mean total variation)
  from the stored ones and its values 0.25% of the pot from them. Study never plays it: on a flop the set doesn't hold,
  its Single size source sends no single-size request (`ssRequest` has no size for that flop), so the node is asked as
  usual, and for these six lines the 3-way library holds every flop (1,755 each), so Study shows the library's stored
  multi-size answer (ref's game, 33 and 75%; mw_co_sb_bb's as gtosolver built it, section 35). The live one-size answer
  is only what a direct single-size request on such a flop gets (the worker's API, `engine/single_size.py`).
- This measures the single-size tree against the multi-size game with the library's two sizes; 38.1 measures it
  against a 25-200% menu (0.30% of the pot). Neither is against an equilibrium: no three-player answer here has a Nash
  guarantee, and ref is itself a CFR answer to 0.1% gain.

### 38.4 That the stored entry is what's read

Through the native advisor at the worker's Fast config (`scripts/engine/test_study_lock.py`'s `FAST`, with the flop in
the 3-way solve streets as `worker.js` sets it) against the proof's source: a single-size request on each of the 6 lines
and the 2 alias lines on 5c4d2h read its stored entry (`stored`, `players: 3`, the spot named). The engine tests
(`scripts/engine/test_single_size_mw.py`) check the read at three decisions with its note (the "3-way single-size
tree", the size, the stored solve's iterations, "no Nash guarantee"), that a flop the set doesn't hold is solved live on
the same tree and says so, that a turn after the stored flop stands on it, and that the heads-up rows read as before.

A review fix the same day: a turn after Study's flop answer named no stored flop. Upstream's walk reads a later street's
flop from the hand's 3-way lines (`Advisor._mw_lines`), where the flop's answer kept the stored solve, so the set wasn't
asked again and the answer said "this flop isn't in the 3-way single-size set" on a flop it holds (the turn test failed
when run after the flop's). The set's solves now carry their read record and the answer names it from there
(`_cached_read`), and the 3-way set's lines are kept apart from the library's (`_ss_mw_lines`, one per flop size, swapped
in for the set's requests), so switching Library and Single size mid-hand never walks a turn through the other tree's
flop. The engine tests check the turn both ways (asked first, and after the flop's node) and that the lines stay apart.

## 39. Stored full-ring games: 7 to 9 players with no ante or straddle (2026-11-26)

**Why.** Practice's and Analyze's preflop EV grade had a stored game for 2 to 6 players (the grid, section 18.3) and, at
7 to 9, only for a table with an ante or a straddle (section 18.13). A plain 7-to-9-handed cash table was graded by the
charts' frequencies alone. **[V]**

**The set** (`engine/pf_solve.py` `forced_games`, after the 240 forced games: `RING_PLAYERS` 9, 8, 7; `RING_DEPTHS` the
grid's 11; `RING_RAKES` the grid's two), 132 games keyed as the grid is (`lz4_9max_100bb`, `lz4_7max_40bb_r5c3_ch`):

| | Players | Depths (bb) | Rake | Sizes | Games |
|---|---|---|---|---|---|
| no ante, no straddle | 7, 8, 9 | 20, 25, 30, 40, 50, 60, 80, 100, 125, 150, 200 | none, 5% capped at 3bb | tree's, charts' | 132 |

They are solved on the 7-to-9 tree (`LIMITS_7UP`: at most two see a flop, no cold 4-bets or cold calls of a 3-bet), as
any 7-to-9-player request is. The order was 100bb and 200bb first, so a build stopped part way has the most played. **[V]**

**The build** (`library-build/runs/pf-ring`, `scripts/pf/build_stored.py --forced`, one process through the CPU slot,
1,500 iterations each, 2026-11-26 03:23 to 04:43): every game within its target at the first 1,500 (1.5 mbb/hand a
seat, the grid's: no forced chips in), so none needed more. **[M]**

| Players | Games | CPU seconds | mbb/hand a seat (stored strategy) | Bytes |
|---|---|---|---|---|
| 7 | 44 | 857 | 0.014 to 0.277 | 452,898 |
| 8 | 44 | 1,519 | 0.022 to 0.590 | 660,702 |
| 9 | 44 | 2,369 | 0.026 to 0.335 | 915,699 |

The worst is `lz4_8max_200bb_r5c3_ch` at 0.59; the slowest `lz4_9max_200bb_ch` at 105 s. 2.0 MB in all, fetched by the
worker only for the game asked (`siteFetch "pf/<key>.bin"`), so a page load doesn't grow. **[M]**

**What the grade answers** (`scripts/pf_practice_coverage.py --chart-sizes --policy chart --hands 10000`, 100bb, no rake,
your moves from the charts' mix, the opponents the charts):

| Players | Decisions answered | Hands with a decision the solve can't grade | First in | Facing an open | Facing a 3-bet | EV lost a graded decision |
|---|---|---|---|---|---|---|
| 7 | 90.0% | 1,020 of 9,839 (about 1 in 10) | 100% | 91.0% | 28.7% | 0.021bb |
| 8 | 88.7% | 1,150 of 9,899 (about 1 in 9) | 100% | 87.6% | 26.5% | 0.021bb |
| 9 | 87.6% | 1,254 of 9,915 (about 1 in 8) | 100% | 87.3% | 18.2% | 0.022bb |

Against 6-max's 98% (section 18.12), the gap is the tree: most unanswered spots are "options", the table offering a move
the solve's node doesn't have (a cold call of an open that already has a caller, a call or cold 4-bet against a 3-bet);
those keep the chart's grade under the chart's name, as any spot the solve can't answer does. The charts' most played
move was graded Mistake or worse 1, 2 and 3 times in 9,008, 8,905 and 8,741 graded decisions: QQ's 4-bet against a blind
3-bet (7.7 to 12.4bb lost), AQs's and JJ's fold to a squeeze (6.9 to 7.7bb), and the big blind's JJ 3-bet (1.3bb). These
are where the class-level model and the charts part, as at 6-max: section 18.8's largest was the same QQ 4-bet against
a 3-bet, "lost" 8.8bb, and its 4-bet pots are the model's least certain EVs (90th percentile gap 4.4bb). They are rare
(at most 3 in about 9,000) and past CLEAR_PCT, so the grade calls them Blunders as it does at 6-max. **[M]**

**Practice's setup note** says the share for 7 to 9 players as for 2 to 6 (`SetupForm.tsx` `PF_UNGRADED`). A 7-to-9-player
game off the grid's depths says the grid's depths and the nearest, as at 2 to 6 (`practice.ts` `pfBlocked`). **[V]**

### 39.1 Full-ring games with 3-way flops (2026-11-26)

Most of what the 2-way tree left ungraded facing an open was an overcall: an open with a caller, the table offering a
call the solve's node didn't have. The engine already builds the 7-to-9 tree with 3-way flops (`Spec(flop3=True)`,
key `_f3`). With cold calls of a 3-bet as well (`_c1`), a solve passes the gigabyte at every table size (7 players 100bb:
1,129 MB; 9 players 100bb: 6.2 GB, `Spec.estimate_mb`), so only the 3-way flops are stored, where their solve keeps under
a gigabyte. **[V]**

| Players | 3-way flops stored at | Largest solve (MB, estimate) |
|---|---|---|
| 7 | every depth, 20 to 200bb | 827 (200bb) |
| 8 | 20 to 125bb | 818 (125bb; 150bb would be 1,264) |
| 9 | 20 to 60bb | 760 (60bb; 80bb would be 1,231) |

52 games (`RING3`), raked or not, at the charts' sizes only, as only the grade asks them. Reading one is cheap: the 7-max
100bb file read natively peaks at 147 MB, against 234 MB for the stored 6-max 200bb game the site already serves. The
grade asks the 3-way game where it's built and the 2-way one elsewhere (`pfStored.ts` `pfGradeSizes`, request
`pf_tree: {sizing: "chart", flop3: true}`); the answer's limits then say only "nobody cold 4bets or cold-calls a 3bet".
**[V]**

**The build** (`library-build/runs/pf-ring3`, one process through the CPU slot, 06:50 to 07:43): every game within target
at 1,500 iterations. **[M]**

| Players | Games | CPU seconds | mbb/hand a seat | Bytes |
|---|---|---|---|---|
| 7 | 22 | 1,103 | 0.032 to 0.787 | 635,844 |
| 8 | 18 | 1,211 | 0.038 to 0.587 | 526,739 |
| 9 | 12 | 840 | 0.043 to 0.479 | 261,449 |

**What the grade answers** (`scripts/pf_practice_coverage.py --chart-sizes [--flop3] --policy chart --hands 10000`): **[M]**

| Game | Tree | Decisions answered | Facing an open | Hands with a decision it can't grade |
|---|---|---|---|---|
| 7 players 100bb | 2-way | 90.0% | 91.0% | 1,020 of 9,839 (1 in 10) |
| 7 players 100bb | 3-way | 93.6% | 99.5% | 655 of 9,839 (1 in 15) |
| 8 players 100bb | 2-way | 88.7% | 87.6% | 1,150 of 9,899 (1 in 9) |
| 8 players 100bb | 3-way | 93.6% | 99.2% | 654 of 9,899 (1 in 15) |
| 9 players 40bb | 2-way | 87.8% | 86.3% | 1,248 of 9,946 (1 in 8) |
| 9 players 40bb | 3-way | 93.6% | 99.2% | 649 of 9,946 (1 in 15) |

What stays ungraded is mostly a cold call or cold 4-bet against a 3-bet (facing a 3-bet, about 30% answered). The newly
graded overcalls added two small Blunders of the chart's main move at 8 players (the big blind's 99 overcall after an open
and a call, 1.76bb; the button's 99 flat of a CO open, 1.22bb); the chart's main move was graded Mistake or worse 1, 4 and
2 times in 9,358, 9,384 and 9,371 graded decisions. EV lost a graded decision, playing the charts: 0.021, 0.020 and
0.014bb. **[M]**

## 40. Preflop on solved flop values (lz5): built, measured, not shipped (2026-12-14)

**Not shipped.** The site, the stored games (`engine/pf/lz4_*.bin`) and every answer still come from lz4
(`engine/pf_solve.py`, `pf_calib`'s calibrated flop values). lz5 values each heads-up flop of the class-level game from
the flop library's own solves, with nothing fitted to preflop references. Against the published 6-max 100bb solves it
is much further off than lz4: 3.19 points against 1.96, 17 spots out of 26 against 5, and 21 hands out of order facing
a 3bet against 1. Neither the tree's pot sizes (40.4), one level per pot type (40.6) nor the move to the preflop solve's
own ranges explains it: solved again at those ranges, the library's spots pay the aggressor still more (40.7). The ship
bar (at least as close as lz4 on the published solves, with flop values that truly come from solves) is not met.
Nothing in `web/` changed. The code stays, measured and unused: `engine/pf_flopvals.py` (model),
`engine/pf_flopvals_data.py` (generated, 64.5 KB), `scripts/pf/library_values.py`, `build_flopvals.py`,
`flopvals_transfer.py`, `eval_flopvals.py`, `resolve_at_game.py`, and `scripts/engine/test_pf_flopvals.py` (9 tests).

### 40.1 What the library holds

Every entry stores each combo's EV for each action at the stored flop decisions (chips relative to folding there,
later bets included, no rake) and the strategies. Upstream's reader (`solver/scripts/pf_library_values.py`
`spot_values`) turns that into each hand class's mean share of the pot at the flop root, weighted by how often each combo
meets each flop, at the ranges the spot was solved for (the charts' ranges entering the flop). A class outside a range
has no value. `scripts/pf/library_values.py` read all 53 heads-up spots of the library's build stage on the mini
(48,825 flop entries, about 5 minutes): **[M]**

| Game | Single-raised | 3bet | 4bet | Flops a spot |
|---|---:|---:|---:|---|
| 6-max 100bb | 13 | 13 | 9 | 1,755 (9 SRP, 13 3bet), 552 (3 SRP, 4bet), 294-318 (5 3bet on the river-blind tree) |
| 6-max 40bb | 3 | 1 | — | 184 |
| 6-max 200bb | 3 | 1 | — | 184 |
| 8-max 100bb | 8 | — | — | 552 |
| Heads-up 100bb | 1 (+ the limped pot) | — | — | 1,755 |

None for: limped pots at 3 or more players, three-way flops (the 3-way library stores check lines only, section 36),
7- and 9-max, depths other than 40, 100 and 200bb, and the ante and straddle games. Each spot's two ranges' shares add
up to the pot to within 0.0013 (the solves' own leftover).

### 40.2 The model

- **Per spot, a pair fit.** S[i, j] = eq[i, j] + a[i] - c[j]: all-in equity plus the aggressor's and the caller's excess,
  a constant-sum pair. a and c are solved so every class in the spot's ranges meets the other range with exactly its
  solved share (`pf_game.LibraryModel`'s fit; the leftover split between the sides): all 53 fits meet the library to
  7e-5 of the pot. A class outside the range gets lz4's `ext = 2` extrapolation (the lower of upstream's edge join and
  the smooth fit on hand shape, section 18.6). Nothing is fitted to preflop references.
- **Which spot values a terminal** (`pf_flopvals.choose`): the same pot type, position and seats at this table size
  ("exact"); else the same seats counted from the button at another table size ("seats": a 9-max UTG2 open reads 8-max
  UTG1's, a 7-max LJ open reads 6-max UTG's); else the nearest seat pair ("near"). A heads-up game reads heads-up spots
  first; a bigger table never reads heads-up ones. A limped pot reads heads-up's limped spot, else the single-raised spot
  of the same seats ("limp"). No spot: lz4's value ("model"). Three-way flops keep lz4's model.
- **Depths.** A spot's own depths are interpolated. Past them the excess over equity is scaled by a depth factor fitted on
  the spots solved at several depths, on the same flops (`build_flopvals.py`, upstream's `pf_depth_values` method):
  single-raised 0.994 at 40bb and 0.951 at 200bb, 3bet 0.768 and 0.861 (upstream's `DEPTH_SCALE`: 0.977 and 0.956, 0.762
  and 1.034); 20bb takes upstream's 20bb/40bb ratio; 4bet pots take the 3bet factors and limped pots the single-raised
  ones. The 3bet pots' 40bb factor leaves 10.6% of the spread unexplained, single-raised pots under 1%. **[M]**
- **Provenance.** Each terminal's source is recorded (`SolvedModel.source`: spot, how, depth). In the 6-max 100bb solve
  at the references' rake (700 iterations), of the hands that see a heads-up flop or an all-in: exact 86.6%, near 6.4%,
  all-in 4.0%, three-way (model) 3.0%. At 9-max 100bb: seats 60%, near 34%, all-in 5%, three-way 0.5%. **[M]**
- **Cost.** The same tree and arrays as lz4: building the model takes 0.06-0.15 s, an iteration costs what lz4's does
  (6-max 1.22 s for 10 against 1.30; 9-max 0.62 against 0.62, natively), and the model and its data would add 44 KB
  (compressed) to the worker's `solver.zip`, nothing to the first script. While lz5 isn't shipped,
  `scripts/pyodide/bundle_engine.py` keeps both files out of the bundle (`NOT_BUNDLED`). **[M]**

### 40.3 Moving a value to other ranges

The library's values are at the charts' ranges; the preflop solve meets each flop with its own. lz5 moves a value by the
pair fit: a class keeps its excess over equity and its equity follows the range it meets. Measured by leaving each 100bb
spot out and predicting its class shares, against its own ranges, from the nearest other spot that `choose` would pick
(`flopvals_transfer.py`, 44 spots): mean absolute error per class, in pot shares, with the signed mean (positive: the
aggressor given too much). **[M]**

| Method | All 44 | Single-raised (22) | 3bet (13) | 4bet (9) | Same seats, another table (10) | Another seat pair (34) |
|---|---:|---:|---:|---:|---:|---:|
| All-in equity alone | 0.157 | 0.135 | 0.173 | 0.187 | 0.162 | 0.156 |
| Copy the other spot's shares | 0.042 | 0.029 | 0.052 | 0.057 | 0.009 | 0.051 |
| Scale the excess | 0.047 | 0.028 | 0.062 | 0.072 | 0.010 | 0.058 |
| **Pair fit (lz5)** | **0.028** (+0.000) | 0.021 | 0.034 | 0.036 | 0.009 | 0.033 |
| lz4's calibrated model | 0.045 (-0.029) | 0.034 | 0.049 | 0.066 | 0.026 | 0.051 |

The pair fit moves values best and without a lean. lz4 leans one way everywhere: the library gives the aggressor's range
more of the pot than lz4 does (deal-weighted, lz4 against each spot's own values): 1.3 points of the pot in
single-raised pots with the aggressor in position and 4.7 out of position, 0.5 and 4.0 in 3bet pots, 3.0 and 5.8 in
4bet pots. Read on the same flops, the spots on
the river-dealt tree give the aggressor about 0.6 points more than the river-blind tree's. **[M]**

### 40.4 Against the published solves

Measured as section 18.4: the 6-max 100bb game at the references' rake (5% capped at 4bb) on the stored games' tree,
`pf_equilibrium.report` over the 26 certain spots of `solver/tests/preflop_refs.py` and the 15 hand facts, the opener
facing a 3bet by `scripts/pf/vs3bet.py` (hands out of order; the per-hand gap to PokerData's 6-max 100bb reference, in
points). Halves are `calibrate.fold_of`'s split. `scripts/pf/eval_flopvals.py`, every solve on the mini under `heavy`
(`library-build/runs/w16-eval`). **[M]**

| Model | Iterations | Mean error (halves 0 / 1) | Spots out / 26 | Facts off / 15 | Out of order vs 3bet | Gap vs 3bet | mbb/hand a seat |
|---|---:|---:|---:|---:|---:|---:|---:|
| **lz4** (shipped) | 700 | **1.96** (2.08 / 1.81) | **5** | 11 | **1** | 25.6 | 0.92 |
| lz4 | 1,500 | 2.02 (2.10 / 1.93) | 8 | 9 | 5 | 26.2 | 0.39 |
| **lz5** | 700 | **3.19** (3.36 / 2.99) | **17** | 10 | **21** | 29.3 | 1.64 |
| lz5 | 1,500 | 3.25 (3.42 / 3.05) | 15 | 11 | 17 | 29.8 | 0.44 |
| lz5, removal across seats | 700 | 3.30 (3.40 / 3.18) | 15 | 12 | 19 | 29.6 | 2.11 |
| lz5, removal across seats | 1,500 | 3.37 (3.55 / 3.16) | 15 | 11 | 20 | 30.1 | 0.61 |
| lz5 with lz4's 3bet and 4bet smoothing (s2 = s3 = 0.5) | 700 | 3.29 (3.52 / 3.03) | 16 | 12 | 7 | 28.3 | 1.85 |
| lz4, removal across seats | 700 | 1.87 (2.01 / 1.71) | 4 | 11 | 1 | 25.9 | 0.92 |

**In sample and held out.** lz4's ten corrections were fitted to these 26 spots, so 1.96 is in sample; its held-out
error (each half scored in the solve fitted on the other) was 2.26 for the same parameters on the old equity table
(lz3, section 18.7), not measured again. lz5 has nothing fitted to them: its 3.19 is a held-out figure as it stands.
Either way lz5 is the further.

**Which pot type moves it.** lz5's values for one pot type at a time, lz4's for the rest (700 iterations): **[M]**

| Solved values for | Mean error | Spots out | Facts off | Out of order vs 3bet |
|---|---:|---:|---:|---:|
| none (lz4) | 1.96 | 5 | 11 | 1 |
| single-raised and limped pots | 2.38 | 9 | 10 | 2 |
| 3bet pots | 3.04 | 13 | 8 | 16 |
| 4bet pots | 1.88 | 6 | 12 | 1 |
| all (lz5) | 3.19 | 17 | 10 | 21 |

The 3bet pots carry most of it and the single-raised pots the rest; the 4bet pots' solved values alone are no worse
than lz4's.

**How the strategy moves**, lz5 against lz4 at 700 iterations, published share in brackets where it says more:

- The opener facing a 3bet calls less and 4bets more: CO against the BTN's 3bet calls 7 points under the published
  share (lz4: 1 over) and 4bets 6 over (lz4: 2); CO against the BB's 3bet, 8 under and 7 over (lz4: 3 and 3); HJ against
  the CO's 3bet, 10 under and 6 over (lz4: 6 and 5).
- The big blind facing a UTG, HJ or CO open calls 4-6 points under the published share and 3bets 2-3 over (lz4: within
  2); against the SB's open it calls 6 under and 3bets 7 over (lz4: 5 over and 1 over).
- First-in raises: the SB raises 49.3% (lz4 45.0%), the CO 27.4% (29.1%), the HJ 20.5% (21.3%).
- Hand facts: two come in, the BTN opens A4o (lz4 19%, lz5 100%) and UTG flats QQ facing the BTN's 3bet (3% → 73%); one
  goes out, the BTN calls AQs facing the SB's 3bet (100% → 65%). Two that were off go further: the BTN opens A2o 100%
  (26%; A2o is past the BTN range's edge, valued by extrapolation) and UTG opens KTo 100% (44%).

All of it is what a postflop that pays the aggressor more does: raising gains and calling loses.

**EV against lz4** (the hero's classes at each reference node, reach-weighted mean |EV difference|, bb): 0.02-0.07 at
first-in raises, 0.05-0.10 for the big blind facing an open (0.10 against the SB), 0.02-0.04 at cold calls and 3bets,
and 0.18-0.46 for the opener facing a 3bet (CO against the BTN 0.46, HJ against the CO 0.42, UTG against the BTN 0.39,
SB against the BB 0.38, CO against the BB 0.31, BTN against the SB 0.28, BTN against the BB 0.18). Each seat's EV moves
by at most 0.006bb a hand except the SB's, which gains 0.020bb (-0.197 against -0.216). **[M]**

**On the library's own pots.** The stored games' tree 3bets to 12bb from the blinds where the library's spots (and the
charts) 3bet to 10bb, so lz5 reads a 20.5bb pot's values for a 24.5bb pot. On the tree at the charts' raise sizes
(`Spec(chart=True)`, `eval_flopvals.py --chart`), whose pots are the library's, both models are further from the
published solves and lz5 is still the further: lz4 2.84 points (2.94 / 2.73), 8 spots out, 4 hands out of order facing a
3bet; lz5 3.77 (3.74 / 3.81), 17 out, 22 out of order (700 iterations). The pot sizes don't explain the gap. **[M]**

### 40.5 The preflop solve's ranges against the library's

The library solved each spot at the charts' ranges entering the flop; the preflop solve reaches the same flop with its
own. How far apart they are, per 6-max 100bb spot at 700 iterations (total variation distance between the two ranges'
combos, 0 the same range and 1 none in common; mean over the spots of each pot type): **[M]**

| Pot type (spots) | Aggressor, lz5 | Caller, lz5 | Aggressor, lz4 | Caller, lz4 |
|---|---:|---:|---:|---:|
| Single-raised (13) | 0.14 | 0.68 | 0.11 | 0.61 |
| 3bet (13) | 0.41 | 0.62 | 0.39 | 0.54 |
| 4bet (9) | 0.43 | 0.79 | 0.43 | 0.58 |

The opening ranges are close to the charts'; every range after a call or a 3bet is far from them, under lz4 as much as
under lz5 (the BTN's flat against the CO's open: 0.79 under lz5, 0.81 under lz4). So the transfer of 40.3 is not a small
step here: the pair fit carries each class's excess to ranges about half made of other hands.

Where a class the solve plays is outside the spot's range, its value is the pair fit's extrapolation (`ext = 2`), not a
solve's. Share of each range's mass on such classes, with each pot type's share of the heads-up flops: **[M]**

| Pot type | Share of the flops | Aggressor's mass extrapolated | Caller's mass extrapolated |
|---|---:|---:|---:|
| Single-raised and limped | 80.3% | 3.4% | 10.7% |
| 3bet | 16.1% | 23.8% | 9.0% |
| 4bet | 3.6% | 23.3% | 33.3% |

About 9% of the hands that reach a heads-up flop are valued by extrapolation, and a quarter of the 3bettor's: the 3bet
pots, which carry most of lz5's error (40.4), are also where the most is extrapolated.

### 40.6 Is it a level? Five shifts fitted on top (a diagnostic, not shipped)

If lz5's distance from the published solves were one level per pot type (the library paying the aggressor a constant too
much), moving a constant share of the pot from the aggressor to the caller per pot type and position would close it. Five
shifts with lz4's names (single-raised and 3bet pots in and out of position, 4bet pots), on lz5 with lz4's 3bet and 4bet
smoothing (3.29 points as it stands), linearised from one solve per shift at -2 points (`eval_flopvals.py --fit`, ridge
1), then each fit verified by a solve at it (700 iterations): **[M]**

| Fitted on | Shifts (points of the pot to the aggressor: SRP in / out of position, 3bet in / out, 4bet) | Predicted | Solved at the fit | Spots out |
|---|---|---:|---:|---:|
| All 26 | -0.8 / -1.3, -1.7 / -0.7, +0.7 | 2.67 | 2.71 (2.68 / 2.74) | 14 |
| Half 0 | -0.9 / -1.2, -2.0 / -1.0, +0.9 | 2.48 | 2.63 (2.57 / **2.69**) | 13 |
| Half 1 | -0.7 / -1.0, -0.6 / -0.5, +0.7 | 2.79 | 2.82 (**2.86** / 2.78) | 14 |

Held out (each half scored in the solve fitted on the other half): **2.78 points**, 14 spots out, against lz4's 1.96 in
sample and 2.26 held out (lz3). The shifts the published solves ask for are 1-2 points, a fraction of how far lz4 sits
from the library (1-6 points, 40.3), and even fitted they leave lz5 0.8 points further than lz4. So the gap isn't one
level per pot type. These shifts are global fitted corrections, which is what lz5 was meant to replace, so they are a
diagnostic only.

### 40.7 The library's spots solved again at the preflop solve's own ranges

40.3 measured the transfer between the charts' ranges of different spots. The transfer lz5 really makes is to the preflop
solve's own ranges, which are much further away (40.5), so it was measured directly on eight 6-max 100bb spots
(`scripts/pf/resolve_at_game.py`, `library-build/runs/w16-resolve`). The ranges are lz5's own at 700 iterations, each
spot's line walked on the stored games' tree; classes the line reaches with under 2% of their combos are left out (at most
4.4% of a range, in the 4bet caller's). Each spot's representative flops (92, or 46 for the single-raised pots) were
solved as the library's builder does (200 iterations and then 100 at a time until under 0.15% of the pot) twice: at those
ranges and at the charts' ranges. The library's current tree (the river dealt) needs 1.4 GB a process for a 3bet pot
whatever the ranges, so both solves are on its older river-blind tree (0.3 GB for a 3bet pot, 0.9 GB for a single-raised
one), which pays the aggressor about 0.6 points less (40.3). 1,288 solves, every one under 0.15% of the pot, 0.8 CPU
hours. **[M]**

Per side, over the preflop solve's range at the flop (each class weighted by its deals there): the mean absolute error
per class in pot shares of (a) the pair fit of the same flops' chart-range solve (the transfer alone: same tree, same
flops), and the signed error of the aggressor's range share, positive when the values give the aggressor too much, for
(a), lz5 as the game reads it and lz4:

| Spot | Aggressor's share, charts' ranges → the solve's | Aggressor's deals outside the library's range | Transfer error, aggressor / caller | Signed: transfer / lz5 / lz4 |
|---|---|---:|---:|---|
| `srp_btn_bb` | 0.621 → 0.588 | 2% | 0.019 / 0.026 | -0.014 / -0.013 / -0.023 |
| `srp_co_btn` | 0.469 → 0.543 | 2% (the caller's: 54%) | 0.194 / 0.244 | -0.193 / -0.193 / -0.199 |
| `3bp_bb_btn` | 0.582 → 0.511 | 26% | 0.043 / 0.041 | -0.013 / -0.038 / -0.049 |
| `3bp_btn_co` | 0.602 → 0.672 | 13% | 0.061 / 0.043 | -0.025 / -0.054 / -0.081 |
| `3bp_sb_btn` | 0.607 → 0.519 | 9% | 0.071 / 0.095 | -0.057 / -0.100 / -0.108 |
| `3bp_hj_utg` | 0.650 → 0.667 | 8% | 0.109 / 0.126 | -0.109 / -0.082 / -0.036 |
| `4bp_btn_bb` | 0.581 → 0.703 | 40% | 0.124 / 0.088 | -0.087 / -0.078 / -0.046 |
| `4bp_utg_btn` | 0.637 → 0.705 | 27% | 0.103 / 0.124 | -0.102 / -0.103 / -0.163 |

- **The transfer is the weak step.** To the preflop solve's own ranges the pair fit misses by 0.02-0.12 of the pot per
  class (0.19-0.24 where the BTN's flat against the CO is half outside the library's range), against 0.02-0.04 between
  the library's own spots (40.3). A pair fit can't carry how much a big pair earns against a range that pays it off:
  facing the BTN's call of the SB's 3bet, the SB's AA earns 0.48 of the pot more than the fit says and KK 0.42, while
  the BTN's KQo, KQs and AQo earn 0.10-0.19 less.
- **It leans one way, the other way from lz4's fix.** In all eight spots the solve at the preflop solve's ranges gives the
  aggressor more than the transferred values do (1.3 to 19 points of the pot), and more than lz4 does. Solved values
  at the solve's own ranges would make raising pay still more, moving the preflop solve further from the published
  solves, not nearer: lz5's distance from them isn't the transfer's error.
- One step only: with those values the preflop ranges would move again; iterating to a fixed point was not run (each
  round is a full set of spot solves).

### 40.8 Removal across seats

Section 36.3's second item, measured in the same runs (`pf_engine.Game(cross=True)`: each live range weighed by the
folded seats' card removal, equal to `pf_full`'s class-level `cross` to 1e-10, `test_pf_flopvals.py`). On lz4 it moves
the mean error 1.96 → 1.87 and the spots out 5 → 4, with the hand facts and the hands out of order facing a 3bet
unchanged (both halves gain: 2.08 → 2.01 and 1.81 → 1.71); on lz5 it makes things worse (3.19 → 3.30 at 700
iterations, 3.25 → 3.37 at 1,500). The gain on lz4, 0.09 points, is about what the iteration count alone moves (1.96 →
2.02 from 700 to 1,500 iterations), as section 36 found it small.
**[M]** It stays in the engine, off by default; it is worth switching on in the next rebuild of the grid if one happens
for another reason, not worth a rebuild by itself.

### 40.9 Recommendation

**lz5 is not shipped and the grid is not rebuilt.** It misses the bar on the published solves by every measure but the
hand facts (40.4), and its flop values come from solves only in part: the preflop solve's ranges are far from the
charts' after any call or 3bet, and a quarter of the 3bettor's and the 4bettor's hands (about 9% of all the hands that see
a heads-up flop) are valued by extrapolation past the library's ranges (40.5). No lz5 files were built, `pfStored.ts`, the
provenance labels and the worker's on-demand solve are unchanged, and no grade in `FEATURE_MATRIX.md` moves: the four
preflop rows stay APPROXIMATE (the class-level model with calibrated flop values), now with this measurement in their
notes.

**What the measurement says.** The library's own solves give the aggressor 1-6 points more of the pot than lz4's
calibrated values in every pot type (40.3), and a preflop solve on them raises more and calls less than the published
solves do, most of it through the 3bet pots. It isn't the tree's pot sizes (40.4: on the library's own pots lz5 is still
0.9 points further), nor one level per pot type (40.6: five fitted shifts leave it at 2.78 held out), nor the move to the
preflop solve's ranges (40.7: solved at those ranges the values pay the aggressor more still, in all eight spots tried).
lz4's corrections were fitted to the published solves and lean the other way; the library's postflop and the one the
published preflop solves imply can't both be right, and only lz4's matches the published solves.

**What would decide it, largest first:**

1. **Which postflop is right.** Solve one library spot (a 3bet pot, `3bp_bb_btn`) in an independent postflop solver at
   the same ranges, sizes and stacks, and compare each class's pot share. If the library's tree (its bet sizes, its
   0.15%-of-the-pot stopping rule, the river-blind and dealt trees' abstraction) pays the aggressor too much, that is the
   fix, for the library as well. If the library is right, the published preflop solves' postflop (their own
   abstractions) is what lz4's corrections imitate, and the owner chooses which reference the preflop solver should match.
   Answered in section 43: the library is right on its own tree, and neither a richer menu nor the rake explains the gap.
2. **A class-level game can't carry the values.** The pair fit misses by 0.02-0.12 of the pot per class at the solve's
   own ranges (40.7), and the misses are largest where a range pays off big pairs. A preflop solve on solved values would
   need values solved at its own ranges and iterated to a fixed point: on the library's current tree a 3bet spot takes
   about 25 s a flop at 1.4 GB (over 150 CPU hours a round for the thirteen 6-max 100bb 3bet spots alone, at 1,755
   flops), and the single-raised spots 2-3 GB, over the 1 GB a process gets while gtosolver's builds run. That is a
   project of its own, worth starting only after item 1.
3. **Removal across seats** (40.8) in the next rebuild of lz4's grid, whenever one happens for another reason.

**For the tournament presets (W18).** Nothing to move to: lz5 is not the shipped model, so the presets stay on cal2
(`pf_icm.FLOP_MODEL_TAG`). If the owner later wants them on solved flop values, the source plugs in as any flop model:
`pf_icm.game(..., model=pf_flopvals.flop_model(eff, n))`, and in `pf_icm_calib` the `model_at` becomes
`lambda d: pf_flopvals.flop_model(max(10.0, min(250.0, d)), len(positions))`, with a new `FLOP_MODEL_TAG` whose digest
covers `engine/pf_flopvals_data.py`. `pf_icm.ICMGame` keys a limped pot as `G.LIMP_KEY` (line 346); it should take
`getattr(self.model, "limp_key", G.LIMP_KEY)`, as `pf_engine` now does, so a heads-up limp reads the library's limped
spot. The library has no spot below 40bb (20bb is upstream's factor), where most tournament presets sit.

**On the mini** (`~/projects/poker/lizard/library-build/runs/`): `w16-libvals` (the library's class values, 0.5 MB),
`w16-eval` (every preflop solve above, `runs*.jsonl`), `w16-resolve` (40.7's ranges and flop solves, 14 MB). About 2
CPU hours of the mini in all.

## 41. Preflop graded by EV wherever a solve can be had: games solved on demand, and EVs off the solve's path (2026-12-14)

Before this, a preflop decision was graded by EV only where a stored preflop solve (`engine/pf/*.bin`,
`web/src/solver/pfStored.ts`) held that game and the solve's range reached the decision. Everywhere else the charts
graded it by frequency, with no EV lost counted: any game off the stored grid (a depth between its steps, a forced-bet
set it doesn't have), a site's hand whose stacks sit more than 15% from every stored depth (section 18.12), and a hand
class the solve folds before the decision. This section adds two things, and measures what they cover. Neither changes
the preflop engine (`engine/pf_*`) or the stored game list: both go through the worker's existing preflop-solve request,
so they pick up whatever model the worker serves (lz4 today; section 40's lz5 isn't shipped).

### 41.1 Games solved on demand for the grade [V]

Where no stored game answers a cash game's preflop decision, the grade solves that game in the browser's solver worker
and reads the decision off it once the solve has finished (`web/src/grading/pfDemand.ts`, loaded only when a game needs
it). It is Study's Solver source, the same requests (`features/study/pfSolve.ts`): `preflop_solve` with `{run}` chunk
after chunk, then `{export}` into the browser's `lizard-pf` store (IndexedDB, `features/study/pfStore.ts`, now shared by
Study and the grade, keyed by the solver build and the game, the 12 most recent kept), and `{load}` to hand a kept solve
back to a worker that no longer holds it (it holds 3). The game is solved at the charts' raise sizes
(`pf_tree: {sizing: "chart"}`), as the stored games the grade asks are, to the engine's own target (1.5 mbb/hand a seat
or 2,000 iterations, its stall rule).

- **Analyze.** Beside Grade, "Solve preflop games": none, up to 5 minutes, up to 15 (the default) or up to an hour. Each
  game is solved once for every hand played in it, and kept, so a later run or Study's Solver reads it with no solve. A
  game is started only while its estimate (the engine's, at Pyodide's pace) fits what's left of the budget; one it can't
  fit, or that the budget stops part way, keeps the chart's grade and says why ("… stopped at this run's time budget of
  15 min, 40% of the way; it goes on from there next time"), and a run with budget asks it again (`answeredIds`,
  `pfSolve: "later"`). The run's status line shows the solve's progress ("Solving this game's preflop in this browser
  (<the game>): <share>"), and its end line how many games were solved.
- **Which game a site's hand is solved in.** Its table size, ante and straddle, no rake (a history doesn't say its rake,
  and the decision says so), and a depth: the nearest of 29 steps from 10 to 250bb (about a tenth apart,
  `grading.ts` `PF_SOLVE_DEPTHS`) where every seat still in is within 15% of it, the stored games' tolerance; else the
  hand's own stacks, each capped at the deepest other and rounded to the half big blind (`pfOwnStacks`). So a session's
  hands share a few games, and a hand with a short stack in it is solved at its own stacks.
- **Practice.** A cash game no stored solve is of (2 to 9 players; not a tournament, carried chips or your own postflop
  sizes) offers "Grade preflop by the preflop solve (solved in this browser first)", unticked by default for such a game.
  Ticked, the session solves its game beside the table in 1.5-second chunks (the table's own requests wait behind one at
  most), and the charts grade your preflop until it's done, said under the table ("Solving this game's preflop in this
  browser for the grade (<the game>): <share>, <time> in of about <estimate>. Until it's done your preflop is graded by the
  charts; it's kept in this browser for next time."). A game whose estimate passes 20 minutes is left to Study
  (`PRACTICE_PF_MAX_S`). Kept as Analyze's are, so the next session of the same game reads it at once.
- **What it says.** The decision is the preflop solve's, the class-level model as before ("Preflop solve (class-level
  model) … run in this browser, not a full solve"), approximate. Its version is the build and the game
  (`build:<v>+pf:<game key>:solved`, a stored game's `…:stored`; `grading/version.ts`), kept with the decision and in the
  report's CSV and JSON. The game key starts with the model's tag (`lz4_…`), and the version reads it as a part of its
  own, so a leak, report row or comparison whose preflop grades span models says so, as one spanning solver builds
  already did; different games are different spots, not versions, as the library's spots are.
- **What still goes to the charts.** A site's hand with a raise more than 10% off the charts' sizes (the solve's tree
  raises at the charts' sizes; one within 10% is read at the solve's size, 41.5); tournaments (prize equity is W18's
  stored presets); Practice with your own postflop sizes or carried chips; a game the worker can't solve in a tab (its
  memory estimate past the worker's cap); and, as before, a decision the solve's own tree or training can't answer
  (41.3). Solving each hand at its own raise sizes was not done: the tree's size options
  don't cover every raise (the big blind's 3bet against the small blind is fixed), and it would be a game per size
  combination.

Tests: `pfDemand.test.ts` (solved chunk by chunk and kept, one solve for many decisions, a kept one handed back and a
broken one dropped, the budget not started and stopped part way, too big for a tab, Practice's way), `pfRoom.test.ts`
(Practice grades by the charts while it solves, by EV once done; none for a stored game), `GradePanel.pfSolve.test.tsx`
(Analyze solves within the budget and says how far; with the budget off nothing is solved and a run that solves asks
again), `grading.test.ts`, `version.test.ts`, `provenance.test.ts`, `SetupForm.test.tsx`. In a browser on the real
worker, headless (`web/e2e/qa.e2e.ts`): **7l**, Practice at 2 players 33bb with the box ticked, the game solved beside the
table and a decision graded by "Preflop solve (class-level model)", its title "run in this browser", nothing fetched from
the stored games and the game kept in `lizard-pf`; **10e**, two Analyze hands of a 4-player table with the small blind on
62.40 of 100bb, the game solved once at its own stacks (`lz4_4max_s100-100-62.5-100_ch`) with its progress shown, every
preflop decision graded by the solve with an EV lost and one version between them.

### 41.2 EVs off the solve's path [M]

A node's answer lists the hand classes its range holds (`pf_study` `LIVE_W`). A class the solve folds earlier (the charts
open K9o from the hijack, the solve doesn't) had no row, so its decision went to the charts. The worker now adds that
class's own EVs where they stand (`engine/offrange.py`, routed in `scripts/pyodide/worker-edits.mjs` and
`scripts/qa/advserver.py`; a request without a hand, Study's, is answered as before). They are the class-level game's
counterfactual values, which the solve already works out for every class at every node: the move, then the class's best
response after (`engine/pf_offpath.py`), against the other seats' strategies, which see only the betting. That stands
only where those strategies were trained against this line: the node isn't one the solve rarely plays (its rough), and
every seat still in reached it by moves each made by at least `pf_offpath.UNTRAINED_SHARE` of its range; a move the solve
never trained there leaves the node to the charts (`pfGrade.ts`). Such a grade is labelled "off the solve's path: it
folds your hand's class before here, so these are that class's own EVs against the solve's play, its best response
after" (`pfGrade.ts` `PF_OFF_PATH`), approximate.

**Stability [M].** `scripts/pf/offrange_stability.py` solved three games fresh with the worker's solver and read every
class's EV of every move at every node where `offrange.py` answers, at 250, 500, 1,000 and 2,000 iterations, on the
path (the classes the range holds) and off it (the ones this adds), each against the 2,000-iteration read: the EV gap of
each move to the class's best in % of the pot (what the grade reads), the verdict at the preflop solve's noise, and
whether the best move is the same. On the mini under `heavy`, about 2 minutes (`library-build/runs/w17-offrange/offrange.json`).

| Game (distance at 2,000, mbb/hand a seat) | Iterations | Pairs on / off | Gap p95 on / off | Verdict same on / off | Best same on / off |
|---|---:|---:|---:|---:|---:|
| Heads-up 50bb (0.06) | 250 | 1,976 / 728 | 2.36 / 2.17 | 94.3 / 94.2 | 94.9 / 97.9 |
| | 500 | 2,152 / 890 | 1.17 / 1.52 | 97.5 / 96.2 | 96.7 / 99.2 |
| | 1,000 | 2,152 / 890 | 0.55 / 0.87 | 98.8 / 98.3 | 96.6 / 99.7 |
| | stored | 2,152 / 890 | 0.33 / 0.41 | 99.2 / 99.2 | 97.8 / 99.7 |
| 3 players 40bb (0.54) | 250 | 4,211 / 1,704 | 1.21 / 0.93 | 97.5 / 97.4 | 98.4 / 99.5 |
| | 500 | 4,211 / 1,704 | 0.66 / 0.61 | 98.8 / 98.1 | 98.8 / 99.9 |
| | 1,000 | 4,211 / 1,704 | 0.37 / 0.23 | 99.5 / 99.5 | 99.1 / 99.9 |
| | stored | 4,211 / 1,704 | 0.18 / 0.73 | 99.6 / 99.0 | 99.1 / 99.8 |
| 6-max 100bb (0.86) | 250 | 50,640 / 71,378 | 18.0 / 5.53 | 93.1 / 95.0 | 96.5 / 99.5 |
| | 500 | 62,310 / 120,379 | 11.1 / 4.40 | 95.2 / 95.2 | 97.4 / 99.8 |
| | 1,000 | 70,417 / 162,972 | 4.31 / 2.50 | 97.1 / 97.1 | 98.1 / 99.8 |
| | stored | 73,649 / 184,414 | 1.87 / 1.38 | 98.4 / 98.2 | 98.4 / 99.9 |

(All in %. "Stored" is the stored game's solve, made separately, against the fresh one at 2,000 iterations: two solves of
one game. The 6-max game's distances were 5.07, 1.82 and 1.09 mbb/hand at 250, 500 and 1,000; it has 34,001 class-node
pairs on the path and 109,987 off it, the heads-up game 817 and 366. Fewer pairs at fewer iterations: nodes still rough
there are left out, as the grade leaves them.)

- **Off the path is as stable as on it.** At every iteration count and in every game the verdict off the path agrees with
  2,000 iterations within 1.3 points of the verdict on it. Its EV gaps' 95th percentile is no larger at any iteration
  count in the 3- and 6-player games, and up to 1.6 times larger heads-up (0.87% against 0.55% at 1,000). Two separate
  solves of a game (the stored one and a fresh one) agree on 98.2-99.2% of off-path verdicts against 98.4-99.6% on the
  path (95th percentiles 0.41, 0.73 and 1.38% off it against 0.33, 0.18 and 1.87% on it).
- **Graded Mistake or worse where 2,000 iterations calls it OK,** off the path: none in the heads-up and 3-player games
  at any count; in the 6-max game 0.07% of pairs at 1,000 iterations (0.21% on the path), 0.07% between the two solves.
- **The best move off the path is almost always the same** (99.2-99.9% from 500 iterations), as most of these classes'
  best is plain (the fold that took them off the path).
- What this doesn't measure: whether the class-level model's values are right (section 18's references measure the
  model on the path; nothing measures it off it), and a class's best response after the node is the class-level game's,
  not a full solve's.

### 41.3 What's graded by EV now: Practice [M]

`scripts/pf_practice_coverage.py` (`--off-range`, `--fresh`) plays 10,000 hands as Practice's table does, at the charts'
sizes, and asks of the solve's node what `pfGrade.ts` asks: once playing the charts' mix ("chart"), once every option
the table offers evenly ("uniform", who leaves the solve's lines most). "Fresh" solves the game as Practice now does
for a game no stored solve is of. On the mini under `heavy` (`library-build/runs/w17-coverage/run.log`), about 30 minutes.

| Game | Policy | Before: by EV | Now: by EV (on the path + off it) | Hands with a decision not by EV, before → now |
|---|---|---:|---:|---:|
| 6-max 100bb (stored) | chart | 98.3% | 98.8% (98.3 + 0.5) | 177 → 127 |
| | uniform | 90.2% | 97.8% (90.2 + 7.6) | 1,013 → 227 |
| Heads-up 50bb (stored) | chart | 98.2% | 100% (98.2 + 1.8) | 182 → 0 |
| | uniform | 96.1% | 100% (96.1 + 3.9) | 402 → 0 |
| 3 players 40bb (stored) | chart | 98.9% | 100% (98.9 + 1.1) | → 7 |
| | uniform | 95.2% | 99.9% (95.2 + 4.7) | → 11 |
| 6-max 90bb (not stored) | chart | 0% (charts) | 98.9% (98.4 + 0.5) | all → 110 |
| | uniform | 0% | 97.7% (90.1 + 7.6) | all → 244 |
| Heads-up 33bb (not stored) | chart | 0% | 100% (97.2 + 2.8) | all → 0 |
| | uniform | 0% | 100% (96.2 + 3.8) | all → 0 |
| 4 players 70bb (not stored) | chart | 0% | 100.0% (99.2 + 0.8) | all → 5 |
| | uniform | 0% | 99.7% (92.9 + 6.8) | all → 33 |

(The 3-player game's before is its on-path share from the same run. The 6-max 90bb game was solved here to 600 iterations,
1.32 mbb/hand, the run's cap; the heads-up 33bb game to 2,000, 0.05 mbb/hand, in 1 s; the 4-player 70bb game to 2,000,
0.81 mbb/hand, in 10 s. Hands with a decision: about 9,100-9,800 of each 10,000.)

- **Facing a 3bet** at 6-max 100bb playing the charts: 84.5% by EV before, 88.0% now (3.5 points off the path; the rest
  of what's left is moves the solve never plays there, 9.5%, and the tree lacking a flat, 1.7%). Facing a 4bet: 65.8% →
  89.5%. (The EV-loss row's "facing a 3bet is still 21.1% answered" dated from before the charts-sized games of section
  18.12, which took it to 83.2%.)
- **What's left at a stored game** (6-max 100bb, charts): 0.9% a move the solve never plays at the node (its EV is
  untrained), 0.2% a node the tree has no such option at (a flat where it only raises or folds), 0.2% a node the solve
  rarely plays (rough), 0.1% a class off the path where `offrange.py` doesn't stand.
- **Not stored, solved in the browser:** a game Practice solves beside its table grades like a stored one once it's done
  (6-max 90bb: 98.9% against the stored 100bb game's 98.8%; 4 players 70bb facing a 3bet 99.7%, a 4bet 96.9%); before,
  none of it was graded by EV.
- **Playing every option evenly** leaves the solve's lines most: facing a 3bet at 6-max 100bb 44.4% → 89.0%, a 4bet
  10.3% → 85.8%. What's still left there is a move the solve never trains (8.0% facing a 3bet) and nodes it rarely plays.

### 41.4 What's graded by EV now: Analyze's sample hands [M]

`scripts/qa/run.mjs --pf-analyze` (`scripts/qa/pfanalyze.ts`) grades Analyze's sample hands (`features/analyze/samples.ts`:
8 hands, 10 preflop decisions of the hero's) as the page does (`prepare`, `gradeHands`, the panel's `PfDemand` on the
solver client), on the native advisor (`scripts/qa/advserver.py`, the worker's routing) instead of the browser's worker:
once with nothing solved, once solving each game the hands are played in with no budget, and it says what a browser run
of the default 15-minute budget would have solved (the engine's estimates ×1.75). Run on this Mac under `heavy`, about
4 minutes (the mini's two slots were held all day by W18's and W16b's builds).

| | Preflop decisions by EV |
|---|---:|
| Before W17: stored solves only, a line at the solve's own sizes only | 1 of 10 |
| Games solved on demand, sizes read as before | 2 of 10 |
| Now: solved on demand, and a raise within 10% of the solve's read at it (41.5) | 6 of 10 (4 on a stored game, 2 on a game solved here) |
| Now, within the default 15-minute budget at a browser's pace | 6 of 10 |

Two games were solved, both 6-max, both to the engine's target: the small blind on 62.5bb (600 iterations, 1.29 mbb/hand
a seat, 78 s natively against an estimate of 60 s, about 105 s in a browser by the estimate), and one hand's own stacks,
102.5/100/67/102.5/96/100 (800 iterations, 1.45 mbb, 131 s against 66 s; 116 s in a browser). Native times on a busy
machine ran 1.3 to 2 times the estimate (119 and 166 s on the loaded mini earlier the same day). None of the six is off
the solve's path. Of the four left to the charts, three are raises past 10% (heads up, the small blind's 2.5bb open
against the solve's 3bb, 16.7% off; a straddled pot's 7bb open against 5bb; a 9bb 3bet against 7.5bb, 20% off) and one
is the tree (a limped 4-way pot: the solve lets at most three players see a single-raised flop). Every decision is Best
before and after (the sample's hero plays near the charts), so this measures coverage, not verdicts. Output:
`out/pfanalyze.md` and `.json` from the run.

### 41.5 A site's raise near the solve's size [M]

A site's raises are seldom the charts' (a 2.2bb or 2.6bb open, an 11bb 3bet where the charts' is 10bb), and the solve's
tree raises at the charts' sizes. The worker's walk follows such a line by kind, each raise at the solve's size ("SB's
raise to 2.5bb is played as the solve's size, 3bb"), and until now the grade left every decision after one, and your own
raise at another size, to the charts: 7 of the sample's 10 preflop decisions once games were solved on demand (41.4).
Now `pfGrade.ts` `pfPlayed` (a site's hand only) reads the decision where every raise on the line is within
`PF_SIZE_TOL`, 10%, of the solve's size, and grades your own raise within 10% of the solve's one raise as that raise.
The chips are checked as far off (each level of chips in the pot, the bet you face and your own, within that share of
the tree's, besides the walk's own 0.05bb). The label says so ("read at the solve's raise sizes: CO's raise to 2.2bb as
2.5bb, your raise to 11bb as 10bb, each within 10% of it"). A raise farther off leaves the decision with the charts, and
the reason says how far is read. Practice's table plays the solve's own sizes and reads none. A site's decision kept
from before with the charts' grade for a size is asked again by the next run (`grading.ts` `answeredIds`). Tests:
`pfGrade.test.ts` ("a site's raise near the solve's size"), `grading.test.ts`; in a browser, `web/e2e/qa.e2e.ts` 10f (a
3bet to 11bb over the stored game's 10bb, graded by EV, its label naming it).

**How far [M].** `scripts/pf/size_tolerance.py` solves a game at the charts' sizes (the base: what the grade reads) and
variants with one size moved, each fresh to 1,000 iterations with the worker's solver (`pf_engine` tree sizing, the
charts' rule but for its rounding). It plays 4,000 hands on each variant's tree, every raise at the variant's size: the
other seats' moves' kinds from the charts as Practice's table plays them, the hero's once from the charts' mix
("chart") and once every option evenly ("uniform"). At each of the hero's decisions it reads the variant's solve (the
game the hand was played in: the truth) and the base's (the line walked at its sizes) as `pfGrade.ts` reads a node, and
grades the move on each as `grade.ts` grades the preflop solve. A decision's deviation is the largest |hand's size /
solve's size − 1| over the line's raises and the hero's own. Variants: heads-up 100bb, small-blind opens of 2.5, 2.75,
2.85 and 3.3bb (the solve's 3bb) and 4bets of 2.0, 2.2 and 2.6x (2.3x); heads-up 50bb, the same opens; 6-max 100bb,
opens of 2.2, 2.4, 2.75 and 3.0bb (2.5bb), in-position 3bets of 2.6, 3.15 and 3.5x (3x), blind 3bets of 3.4 and 4.6x
(4x), 4bets of 2.0, 2.2 and 2.6x (2.3x). On this Mac under `heavy`, about 50 minutes (`sizetol.json`).

| Game | Deviation | Decisions (chart / uniform) | Same verdict | OK alike | Two grades or more apart | Mistake+ where the played game says OK | Mean \|loss difference\| (% of pot) |
|---|---|---:|---:|---:|---:|---:|---:|
| Heads-up 100bb | 0 (same sizes) | 19,122 / 20,181 | 96.4 / 94.4 | 99.4 / 98.2 | 0.07 / 0.47 | 0.05 / 0.39 | 0.18 / 0.72 |
|  | 0-5% | 2,396 / 1,899 | 96.1 / 88.9 | 98.7 / 95.7 | 0.00 / 0.00 | 0.00 / 0.00 | 0.16 / 0.71 |
|  | 5-10% | 4,737 / 3,746 | 93.5 / 84.7 | 98.8 / 94.7 | 0.00 / 0.24 | 0.00 / 0.00 | 0.24 / 0.99 |
|  | 10-15% | 49 / 50 | 89.8 / 76.0 | 100.0 / 90.0 | 0.00 / 4.00 | 0.00 / 0.00 | 0.48 / 1.34 |
|  | 15-20% | 2,368 / 1,871 | 88.6 / 73.4 | 97.9 / 91.2 | 0.89 / 3.96 | 0.72 / 0.80 | 0.47 / 2.02 |
| Heads-up 50bb | 0 (same sizes) | 5,994 / 8,030 | 91.3 / 90.8 | 97.1 / 97.0 | 0.75 / 1.16 | 0.72 / 0.46 | 0.31 / 1.18 |
|  | 0-5% | 2,545 / 1,924 | 94.9 / 90.2 | 99.3 / 96.8 | 0.00 / 0.00 | 0.00 / 0.00 | 0.17 / 0.57 |
|  | 5-10% | 5,088 / 3,847 | 92.6 / 85.1 | 98.8 / 96.4 | 0.00 / 0.68 | 0.00 / 0.21 | 0.24 / 0.89 |
|  | 15-20% | 2,522 / 1,906 | 88.3 / 78.0 | 96.8 / 91.9 | 1.43 / 3.15 | 0.48 / 0.73 | 0.52 / 1.77 |
|  | >30% | 19 / 27 | 68.4 / 59.3 | 78.9 / 77.8 | 21.05 / 11.11 | 0.00 / 3.70 | 2.94 / 2.69 |
| 6-max 100bb | 0 (same sizes) | 38,000 / 34,481 | 99.3 / 97.4 | 99.9 / 99.4 | 0.01 / 0.05 | 0.01 / 0.03 | 0.03 / 0.38 |
|  | 0-5% | 2,551 / 3,066 | 96.6 / 94.9 | 99.9 / 98.5 | 0.00 / 0.16 | 0.00 / 0.07 | 0.10 / 0.83 |
|  | 5-10% | 2,396 / 3,054 | 96.1 / 89.6 | 99.5 / 97.7 | 0.08 / 0.65 | 0.08 / 0.07 | 0.17 / 1.43 |
|  | 10-15% | 2,977 / 4,091 | 90.4 / 86.3 | 98.7 / 96.0 | 0.40 / 1.54 | 0.13 / 0.71 | 0.34 / 2.41 |
|  | 15-20% | 2,555 / 3,197 | 93.8 / 84.2 | 99.3 / 96.3 | 0.12 / 2.35 | 0.08 / 0.50 | 0.24 / 2.53 |

(Each cell is playing the charts / playing evenly. "Mistake+ where the played game says OK": the base's verdict is Mistake
or Blunder where the variant's is Best or Correct. "0 (same sizes)" is the baseline: decisions with no size moved,
read on two solves of games that differ elsewhere in the tree. The 10-15% bucket is the 6-max 3bets and 4bets of 2.6x
and 3.4x and heads-up's 4bets; heads-up 50bb has none there, and >30% is a few lines where two moved sizes compound.)

Pooled, every game and both ways of playing:

| | Decisions | Same verdict | Two grades or more apart | Mistake+ where the played game says OK |
|---|---:|---:|---:|---:|
| Same sizes | 125,808 | 86.1-99.3% by game and play | 268 (0.21%) | 182 (0.14%) |
| Within 10% | 37,249 | 86.1-96.4% | 62 (0.17%) | 14 (0.04%) |
| Past 10% | 21,632 | 73.5-92.0% | 353 (1.63%) | 110 (0.51%) |

- **Within 10%** reading the line at the solve's sizes calls a Mistake or worse where the game played calls the move OK
  on 0 to 0.14% of decisions in each game and play (none heads-up playing the charts), no more often than decisions
  with no size moved, and puts the verdict two grades or more apart as rarely.
- **Past 10%** both rise: Mistake or worse where the played game says OK on 0.11-0.78% (13 times the rate within 10%),
  two grades or more apart on 0.27-3.96%, and the EV lost read differs about twice as much (0.29-2.46% of the pot on
  average, against 0.13-1.13% within 10%).
- **Within 10% is still not the same sizes:** the verdict moves one grade more often (Best and Correct trade places, or
  Correct and Inaccuracy) playing evenly, 86.1-92.3% the same against 90.8-97.4%, less playing the charts (93.3-96.4%
  against 91.3-99.3%), and the EV lost read differs by 0.13-1.13% of the pot on average (0.03-1.18% at the same sizes).
  So such a grade carries its label and stays approximate.
- **So 10%, inclusive.** A 3.3bb small-blind open against the solve's 3bb, an 11bb 3bet against 10bb and an 18bb
  3bet against 20bb are exactly 10% and read; a 2.5bb small-blind open against 3bb (16.7%) and a 9bb 3bet against 7.5bb
  (20%) are not.
- What this doesn't measure: one size moved at a time (a hand with several raises near the solve's compounds them; the
  grade takes the largest, as the deviation here does); three games; hands played by the charts and evenly, not real
  players' mix of sizes; and the class-level model on both sides (the truth here is its solve of the game played, not
  a full solve).

### 41.6 Time in a browser [M]

The engine estimates a game's solve at 0.12 s an iteration natively and 0.21 s in Pyodide (1.75 times; `pf_study`
`estimate_seconds`, what Study's Solver shows and what the grade's budgets go by). Measured natively: a heads-up game
about a second, the 4-player game of 41.1 15 s (2,000 iterations, estimate 8 s), a 6-max game at its own stacks
(100, 143.5, 100, 100, 62.5, 100) 66 s estimated, so about 2 minutes in a browser. In headless Chromium on the real
worker, Analyze's test 10e (the 4-player game, page load and the worker's boot included) took 22.7 s in all, and
Practice's 7l (heads-up 33bb) 4.3 s.

### 41.7 Not established

- **Site hands far from the charts' sizes.** A site's raise more than 10% off the solve's size (a 2.5bb small-blind
  raise heads up, 16.7% off the solve's 3bb; a 9bb 3bet over a 2.5bb open, 20% off its 7.5bb) went to the charts at a
  stored game and a solved one alike; since 2026-12-15 it's solved at its own sizes (section 46). The 10% is measured on
  three games with the charts' play and even play (41.5), not on real site hands' mix of sizes.
- **The model off the path** is measured for stability, not against a reference (41.2).
- **Browser times** beyond the two tests above, and the 6-max game at its own stacks in a browser, are the engine's
  estimates, not measured.
- **Tournaments** (W18) and the decisions the solve's tree or training can't answer (41.3) still go to the charts.
- **Grades kept before 2026-12-14** have no game in their version (`build:<v>` alone). The build still tells them
  apart from grades of another build, but not which game or model they read; within one build that's the same model.

## 42. The grading scale's noise and clear-blunder line, measured (2026-12-14)

Section 27 set the live noise on four heads-up turn spots and the clear-blunder line by judgment. This section measures
both on a wider set. Every grade below comes from `gradeAnswer` itself, with each answer's basis built as Practice
builds it.

**42.1 Method [M].**
- **Harness.** `scripts/benchmarks/grade_noise.py` runs the browser worker's Advisor natively
  (`scripts/qa/advserver.py`, Fast's config: 8 s budget, 3 s prior). It uses `QA_NOLIB=1`, so flops are solved live
  rather than read from the library.
- **Heads-up spots.** 420 spots: 5 preflop lines × 6 boards × 14 decisions.
  - Lines: single-raised BTN v BB, SB v BB, CO v BTN; 3-bet BB v BTN, BTN v CO.
  - Boards: Kd7c2h dry, Th9h7c wet, As8d4c ace-high, 8s8d3c paired, 9h6h3h monotone, 5c4d2s low, each with a fixed turn
    and river.
  - Decisions: 4 on the flop, 5 on the turn, 5 on the river. Each is first to act, after a check, facing a bet after
    checking, or facing a lead. Earlier streets are bet-and-called or checked through, each bet at its bettor's most
    played size. The 74 lines the solve plays under `RARE_LINE` are left out.
- **3-way spots.** 18: CO opens, BTN and BB call; each player's first flop decision on the six boards.
- **4-way spots.** 24: CO, BTN, SB and BB. SB, BB and CO first to act or after checks; BTN facing a bet.
- **Recorded per spot:**
  - Fast's answer: the whole range, every combo's mix and per-action EV, unrounded, plus Practice's own answer for its
    provenance;
  - the same game solved again from scratch and read at 10, 25, 50, 100, 200, 300 and 500 iterations (answers further
    out);
  - that solve run on to 1,000 iterations as the reference (0.00–0.05% of the pot from equilibrium, median 0.01%);
  - Quick's Practice answer, on its own tree, with the earlier streets narrowed by the betting rules;
  - for 4-way spots, the betting rules' answer for 30 hands drawn by reach.
- **Fast's distance from equilibrium:**

  | Game | Iterations | Distance from equilibrium (median) |
  |---|---|---|
  | Heads-up | 300–400 | 0.00–0.20% (0.08%) |
  | 3-way | 400–700 | 0.03–0.09% (0.04%) |
  | 4-way | 100–400 | 0.03–0.09% (0.04%) |

- **Report.** `scripts/benchmarks/grade_noise_report.mjs` grades every combo and action.
- **Cost.** 462 spots on the Mac mini under `heavy`, about 4–5 CPU hours, up to 1.5 GB per process. The data is on the
  mini in `library-build/runs/w17-noise/` (`grade_noise.jsonl`, `run.log`), the report from `grade_noise_report.mjs`.

**42.2 EV-gap error [M].** The table shows Fast's EV gap from each action to the best, off the reference's, per combo,
in % of the pot. "÷ distance" divides by the solve's distance from equilibrium, pooled; spots near 0% inflate it.
"Played" means actions Fast plays 0.5% or more. Rows exclude moves marked rough.

| Answers | Spots | Pairs | p50 | p90 | p95 | p90 ÷ distance (per-spot median) | Played p90 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Fast, all heads-up | 346 | 314,607 | 0.05 | 0.54 | 0.86 | 8.0 (4.2) | 0.13 |
| flops | 97 | 95,989 | 0.05 | 0.36 | 0.52 | 3.4 (2.7) | 0.15 |
| turns | 124 | 114,151 | 0.04 | 0.40 | 0.62 | 3.5 (3.0) | 0.09 |
| rivers | 125 | 104,467 | 0.08 | 0.91 | 1.41 | 20.9 (19.0) | 0.19 |
| single-raised | 214 | 255,461 | 0.06 | 0.56 | 0.90 | 7.3 | 0.14 |
| 3-bet | 132 | 59,146 | 0.03 | 0.43 | 0.72 | 11.8 | 0.09 |
| out of position / in position | 225 / 121 | | 0.04 / 0.06 | 0.51 / 0.59 | 0.80 / 0.97 | | 0.10 / 0.17 |
| first to act / after a check / facing a bet | 90 / 78 / 178 | | 0.01 / 0.06 / 0.07 | 0.31 / 0.60 / 0.60 | 0.48 / 1.01 / 0.94 | | 0.11 / 0.18 / 0.10 |
| boards (dry, wet, ace, paired, mono, low) | 50–63 each | | 0.04–0.06 | 0.44–0.62 | 0.67–1.00 | | 0.11–0.17 |
| Quick heads-up flops (uncapped: Fast's solve) | 92 | 91,102 | 0.04 | 0.35 | 0.51 | 3.2 | 0.14 |
| Fast, 3-way flops | 18 | 17,706 | 0.03 | 0.24 | 0.34 | 5.0 | 0.08 |
| Fast, 4-way flops | 24 | 11,892 | 0.01 | 0.27 | 0.39 | 5.8 | 0.05 |

Including rough moves, all heads-up is p90 0.85% and p95 1.57%.

The same games read further out (not rough, heads-up):

| Distance from equilibrium | Pairs | p50 | p90 | p95 | p90 ÷ distance | Played p90 |
|---|---:|---:|---:|---:|---:|---:|
| 0.25–0.5% | 207,753 | 0.17 | 1.55 | 2.50 | 4.6 | 0.66 |
| 0.5–1% | 227,260 | 0.31 | 2.48 | 4.12 | 3.3 | 1.41 |
| 1–2% | 130,536 | 0.52 | 3.57 | 5.96 | 2.8 | 2.15 |
| 2–3% | 93,521 | 1.22 | 8.52 | 13.30 | 3.6 | 6.63 |
| 3–10% | 323,724 | 1.11 | 9.02 | 14.83 | 1.7 | 7.73 |
| 10%+ | 549,367 | 3.64 | 23.08 | 31.30 | 0.9 | 22.07 |

**42.3 Grades against the reference [M].** Each answer is graded at its own noise. "The reference" is the
1,000-iteration solve graded under the same rule. "Truth" is that solve graded under the current rule. "Low picks" are
picks Fast plays 0.5–10% (13,844 here).

Fast, heads-up, not rough (314,607 pairs):

| Rule | Below Correct | of them, the reference OK | OK, the reference below | Played picks below Correct | Low picks below Correct (of them truth OK) | Below Correct, truth OK | OK, truth below Correct | OK, truth Mistake+ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Before (0.011bb) | 49.1% | 4.8% | 2.1% | 3.4% | 40.0% (74.3%) | 14.5% | 0.9% | 0.0% |
| 2×, floor 0.25% | 46.4% | 4.5% | 1.7% | 2.0% | 23.0% (60.3%) | 9.9% | 1.3% | 0.0% |
| **2×, floor 0.5% (now)** | **43.2%** | **4.8%** | **1.3%** | **1.0%** | **12.1% (39.6%)** | **4.8%** | **3.0%** | **0.0%** |
| 3×, floor 0.5% | 43.1% | 4.8% | 1.3% | 1.0% | 11.9% (39.1%) | 4.8% | 3.1% | 0.0% |
| 4×, floor 0.5% | 42.7% | 4.3% | 1.5% | 0.9% | 11.0% (37.5%) | 4.3% | 3.6% | 0.0% |
| 2×, floor 0.75% | 40.1% | 4.5% | 1.0% | 0.5% | 6.2% (25.1%) | 2.1% | 7.4% | 0.0% |
| 2×, floor 1% | 37.5% | 4.2% | 0.9% | 0.3% | 3.6% (19.1%) | 1.0% | 12.4% | 0.1% |

Other checks at the current rule:
- **Disagreement with the reference.** The verdict differs on 5.2% of pairs (6.5% before). Of the reference's 89,674
  Mistake-or-worse grades, Fast grades 1.9% under Mistake and none OK.
- **By street** (below Correct with truth OK / OK with truth below Correct / low picks below Correct):

  | Street | Truth OK | Truth below | Low picks |
  |---|---:|---:|---:|
  | Flops | 6.7% | 3.9% | 17.1% |
  | Turns | 4.4% | 1.8% | 4.0% (§27 measured 4.3%) |
  | Rivers | 3.8% | 3.3% | 19.1% |

- **Multiway, Fast.** 3-way: 1.6% and 1.3%. 4-way: 1.4% and 1.4%. Neither grades any of the reference's Mistakes OK, and
  the factor changes nothing there.

Answers 0.25–2% from equilibrium (not rough, 565,549 pairs), floor 0.5%:

| Factor | Below Correct, truth OK | OK, truth Mistake+ | OK, truth below Correct |
|---|---:|---:|---:|
| 1× | 10.3% | 2.9% | 13.2% |
| **2× (now)** | **6.5%** | **4.4%** | **19.6%** |
| 3× | 4.0% | 7.4% | 26.9% |
| 4× | 2.6% | 11.3% | 33.1% |

By distance, false condemnation against Mistakes graded OK:
- 0.25–0.5%: 2× 7.5% / 1.3%; 3× 4.7% / 1.5%.
- 0.5–1%: 2× 6.3% / 3.9%; 3× 3.7% / 6.1%.
- 1–2%: 2× 4.8% / 10.0%; 1× 9.1% / 5.3%.

**42.4 Decision: the noise stays [M].**
- **The floor.** For Fast, the 0.5% floor sits at Fast's p90 error (0.54%). It keeps false condemnation (4.8%) and
  missed below-Correct (3.0%) both under 5%, with no missed Mistakes. 0.25% doubles the first; 0.75% more than doubles
  the second. 0.5% minimizes their sum (11.2, 7.8, 9.5 and 13.4 points at 0.25, 0.5, 0.75 and 1%).
- **The factor.** `NOISE_K` only matters for answers past 0.25%. There the binding trade is false condemnation against
  missed Mistakes, and 2× sits between 1× and 3×, with the per-distance crossing running from about 3–4 down to 1.5.
  Missed Inaccuracies inside a wide noise are the rule working: an answer that noisy can't resolve them.
- Neither constant moves.

**42.5 Capped answers against the reference [M].** These are answers whose error can't be measured (`capReason`). Each
pick they would grade Mistake or Blunder uncapped is binned by its loss past the noise. A pick of a bet size the
reference lacks is read between the reference's two sizes either side; a size with only one neighbor is left out (the
rules' "bet 66%"). The kinds:
- **Leaning ranges:** Quick heads-up turns and rivers whose ranges lean on the betting rules.
- **Approximate:** reads over 2% from equilibrium, which the advisor bands approximate.
- **Cut short:** reads at 10–100 iterations, graded as `partial`.
- **Small game:** Quick's 3-way flop.
- **4-way rules:** the betting rules' own answers.

Picks past the 20% line, and in the 8–20% band (both columns are the reference's verdict; intervals are 95%, by spot):

| Kind | Picks 20%+ (spots) | Blunder (interval) | Mistake+ | OK | Picks 8–20% | Mistake+ (interval) | Blunder | OK |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Leaning ranges (Quick heads-up) | 30,305 (203) | 89.0% (85.5–92.8) | 95.8% | 2.0% | 31,276 | 88.0% (85.5–90.6) | 66.1% | 6.7% |
| Approximate (over 2%) | 50,821 (244) | 90.9% (86.6–95.3) | 95.2% | 1.9% | 36,685 | 93.6% (92.0–95.3) | 80.8% | 2.8% |
| Cut short (10–100 iterations) | 182,748 (331) | 85.4% (83.1–87.8) | 92.5% | 3.9% | 163,633 | 85.7% (84.1–88.2) | 63.2% | 7.1% |
| 3-way Quick small game | 192 (4) | 75.5% (42–100) | 100% | 0% | 1,602 (6) | 98.4% (96.5–99.8) | 36.3% | 0.1% |
| 4-way rules | 326 (22) | 44.8% (24.4–58.6) | 58.6% | 34.0% | 296 | 36.1% (24.4–49.7) | 20.9% | 57.4% |

Mistake-or-worse confirmation as the line moves (picks past the line):

| Kind | 8% | 12% | 15% | **20%** | 30% | 40% | 60% |
|---|---:|---:|---:|---:|---:|---:|---:|
| Leaning ranges | 91.8 | 94.0 | 94.7 | **95.8** | 97.3 | 98.8 (Blunder 94.9) | 99.0 (Blunder 98.3) |
| Approximate | 94.5 | 95.0 | 95.4 | **95.2** | 95.8 | 95.8 | 97.3 (Blunder 95.6) |
| Cut short | 89.3 | 90.6 | 91.4 | **92.5** | 94.8 | 95.8 | 96.8 (Blunder 94.3) |
| 4-way rules | 47.9 | 52.0 | 54.0 | **58.6** | 64.3 | 67.6 | 58.9 |

- **Leaning ranges, just past the line.** In the bins just past 20%, leaning ranges are confirmed 92–94% (20–25%: 94.0%;
  25–30%: 92.4%; 30–40%: 94.2%). The 40%+ tail is 98–99%.
- **Cut short, by iterations** (Blunder / Mistake+ / OK at 20%+): 10 iterations 65.9% / 82.0% / 9.7%; 25 iterations
  91.4% / 96.2% / 1.6%; 50 iterations 99.3% / 99.8% / 0%; 100 iterations 100%.
- **By street.** Leaning ranges at 20%+: rivers 94.0% Mistake+ (2.9% OK), turns 99.0% (0.5% OK). Approximate at 20%+:
  rivers 91.5%, turns 99.7%, flops 99.5%.
- **By action.** A leaning check at 20%+ is OK 12.3% of the time.
- **4-way rules, by seat.** BTN facing a bet is confirmed (20%+: Blunder 69.1%, OK 12.3%). The first-to-act seats are
  mostly refuted (OK 66–82%).
- **4-way rules, by action** (OK at 20%+): bets 79.5%, checks 65.4%, folds 21.6%, raises 10.2%.

**42.6 Decision: the clear-blunder line [M].**
- **The line.** `CLEAR_PCT` stays at 20. It is the lowest line where the capped kinds Practice grades are confirmed
  Mistake-or-worse at least 95% of the time (leaning ranges 95.8%, approximate 95.2%, small game 100%), with at most 2%
  refuted. Cut-short reads, which only other surfaces grade, are 92.5% confirmed and 3.9% refuted; from 25 iterations
  on, 96% or more.
  - The criterion is "the reference agrees it is at least a Mistake", because the cap's alternative is an Inaccuracy.
  - A strict 95% Blunder line would need 40% for leaning ranges and 60% for approximate answers, and cut-short reads
    never reach it. Raising the line that far would turn into Inaccuracies picks the reference calls Mistake-or-worse
    92–94% of the time.
- **The 8–20% band** stays Inaccuracy. The reference confirms a Mistake only 88.0% of the time for leaning ranges (6.7%
  OK) and 85.7% for cut-short reads. The approximate band (93.6%) and the small game (98.4% on 6 spots) come closer, but
  not across the kinds.
- **A rules or equity fallback** no longer calls a clear blunder (`grade.ts clearable`). Against a solve, its EVs are
  refuted 24–34% of the time at every line, and no line reaches two-thirds confirmed. Its grade stops at Inaccuracy
  "however much it gives up", and its loss past the noise is kept as measured.

**42.7 Side findings [M].**
- **Rough-move allowance.** Fast grades OK 4.7% of what the reference calls Mistake-or-worse on rough moves (2,773 of
  58,529; flops 2.9%), and answers 0.25–2% from equilibrium 30.5% (of 71,431). Overall, 21.6% of the reference's
  Mistake-or-worse on rough moves is graded under Mistake. `ROUGH_ERR` is set wide.
- **Unplayed actions on rivers.** River EVs of actions Fast doesn't play are the noisiest (p90 0.91%, p95 1.41%). Played
  actions stay at 0.19%.
- **Low picks on flops and rivers.** A pick Fast plays 0.5–10% is graded below Correct 17–19% of the time on flops and
  rivers (4% on turns). About 37–40% of those the reference finds OK.
- **Memory.** The harness's RSS reaches 1.5 GB on single-raised SB-vs-BB turns.

**42.8 Not established.**
- **Equity and 5+-way fallbacks.** The equity fallback and 5+-way rules answers are unmeasured; their exclusion is
  inferred from the 4-way rules.
- **Thin samples.**
  - The small game: 6 spots, BB first to act only.
  - 3-way: no turns, and none facing a bet.
  - 4-way rules: 24 spots.
- **Not measured at all:** the flop library's noise (§27's two steps stand), Accurate, PLO, and the preflop solve's caps
  and noise.
- **Distance-dependent factor.** A factor that varies with distance (about 3 near 0.3%, 1.5 near 1.5%) would fit better
  than a flat 2; not tried.
- **Old decisions.** Decisions kept before 2026-11-18 still count all their loss. Fallback decisions kept with a
  `clearWhy` before this change keep their stored Blunder.


## 43. Which postflop is right: library spots solved exactly by the independent reference (2026-12-14)

Section 40.9's first question. The flop library's solves give the preflop aggressor 1-6 points of the pot more than
lz4's calibrated flop values (40.3), and a preflop solve on them is further from the published 6-max 100bb solves than
lz4 (40.4). Either the library's postflop pays the aggressor too much (its tree, its card abstraction, its stopping
rule), or the postflop the published solves imply pays it less than a full solve of the same game does. Here three
library spots are solved again, flop by flop, with every turn and river card dealt to every combo, by the reference of
section 14, which shares no code with the engine. Each hand class's share of the pot is compared three ways: the
library's stored value, the exact solve of the same game, and lz4's. Then the same flops are solved on a richer bet-size
menu, and with the published solves' rake. Research only: nothing in `engine/`, `web/` or the stored games changed, no
grade moved, and lz4 stays shipped. **[M]**

**Answer: (c).** On the library's current tree its values are right to 0.2 points of the pot or better. The older,
river-blind tree pays a 3bet pot's aggressor 1.5 points too much, but that is a fraction of the gap. Neither the
stopping rule (0.01 points), a richer menu (0.2 points toward the caller) nor the rake (0.4 points, toward the
aggressor) closes the 2.5-5.3 points between an exact solve and lz4. Nor do they close the 0.7-1.3 point level shifts
the published solves ask for on top of the library (40.6). So the postflop that lz4's calibration implies is not the
full solve of the library's game.

### 43.1 The reference at a flop root

`scripts/benchmarks/refsolver/flop.py` plays `hu.py`'s game laid out by street, so that a library spot fits: the tree
from `rules.hu_tree`, its chips and rake, its DCFR and its exact best response.

- **Layout.** The flop's nodes hold one row, the turn's one row per turn card, and the river's 48 rows per turn card.
- **Showdowns.** Each one is a single matrix product per turn card: the 48 rivers' win tables (int8, from
  `refsolver.cards.score`) times the opponent's reach.
- **Turn cards** are dealt up to the flop's suit symmetries. This is exact for suit-symmetric ranges, which is checked.
- **Speed and size.** The turn cards are split over worker processes, and the arrays are float32.
- **Independence.** It imports nothing from the engine; `test_reference.py`'s check covers the package.

`scripts/benchmarks/flop_exact.py` drives it from a job file, one flop after another, to a target exploitability. The
exploitability is half the sum of both sides' gains by the exact best response, in % of the pot, checked every 25
iterations. For each flop it writes:

- each combo's pot share at the flop root, and its deal weight;
- the root's strategies;
- the iterations, time and memory, and both range shares at each check.

`scripts/pf/exact_flops.py` (engine side) writes the jobs from the library's build stage (`prep`) and compares
(`compare`).

**Checked.** `test_reference.py`, class `FlopRoot`, has 7 tests; the whole suite (40 tests) passes.

- **Against `hu.HUGame` on the same game** (a 14bb stack, so that the board game fits): values, both best responses and
  strategies agree to 1e-9 of the pot after 12 iterations. This holds with the turn symmetry on and off, and with two
  workers.
- **With a 5% rake capped at 1.5:** they agree to 1e-15 for 6 iterations. At the 7th, a regret within 1e-15 of zero
  changes sign in one solver and not the other, as it may between any two orders of float operations.
- **Other checks:** shares add up to the pot; float32 stays within 0.03% of the pot of float64 after 30 iterations; combos
  are read in any spelling.
- **Same tree as the engine:** at the four pots used here, the reference's tree (`rules.hu_tree` with the library's
  sizes) equals the engine's full-deal `Config` node for node (`compare.hu_tree_diff`: 521, 521, 895 and 1,023 nodes).
- **Deal weights:** on every flop below, each class's deal weights equal the library's to 2e-16.

**Cost.** On this Mac, one thread, a rainbow flop: an iteration takes

- 1.3 s for `3bp_bb_btn` (34 MB of state per turn card);
- 1.6 s for `srp_utg_hj` (44 MB);
- 0.6 s for `3bp_sb_utg` (1.5 s on the richer menu; 33 MB).

On the mini under `heavy` (utility QoS), 2-3 times that in CPU. Every process stayed under 0.72 GB with the turn cards
split two to five ways.

### 43.2 Setup

Three 6-max 100bb spots, at the library's own ranges (its build stage's `ranges.json`, the charts' ranges entering the
flop), pot, stack and bet sizes, with no rake (the library has none):

| Spot | Aggressor | Pot / stack | Combos (oop / ip) | The library's tree | Aggressor's share: library / lz4 |
|---|---|---|---|---|---|
| `3bp_bb_btn` | BB, out of position | 20.5 / 90 | 276 / 278 | river dealt (1,755 flops) | 0.5725 / 0.5452 |
| `3bp_sb_utg` | SB, out of position | 21 / 90 | 96 / 128 | river dealt on 249 of its 552 flops, river blind on 303 | 0.6575 / 0.5949 |
| `srp_utg_hj` | UTG, out of position | 6.5 / 97.5 | 282 / 84 | river blind (1,755 flops) | 0.5192 / 0.4745 |

`3bp_sb_utg` is the 3bet spot furthest from lz4 (6.3 points); `3bp_bb_btn` is the one 40.9 named.

**The library's menu.** Flop bets of 33% and 75% of the pot, a flop raise of 50%, turn and river bets and raises of 75%,
at most two raises a street, all-in when the stack is at most 2.5 pots.

**The library's solves.** Each flop on its abstraction: turns by class, and the river either dealt in 64 strength buckets
per river card or, on the older tree, played blind on the turn's boards. It runs 200 iterations, then 100 at a time
until under 0.15% of the pot by its own measure. On the flops here that took 231, 238 and 350 iterations on average and
ended at 0.110%, 0.102% and 0.107% (`3bp_bb_btn`, `3bp_sb_utg`, `srp_utg_hj`).

**The reference's solves.** Every turn and river is dealt to every combo, on the same menu, from 200 iterations (250 in
the single-raised pot), checked every 25, until under 0.15% of the pot by the exact best response.

**Flops.** A systematic sample by weight in texture order (`flop_library.representative_flops(16)`, each flop standing
for 22,100/16 deals), as `resolve_at_game.py` samples.

- `3bp_bb_btn`: all 16.
- `srp_utg_hj`: every second, 8 flops, to keep within the CPU budget.
- `3bp_sb_utg`: its 552 flops don't hold that sample, so it takes 16 flops spread the same way over its own largest
  representative set, 10 of them on the river-blind tree.

**Estimates.**

- **The source data.** Per flop and class, the deal-weighted sums of each source's shares. The library's share over all
  its flops is known (W16's `libvals.json`).
- **The exact share over all flops** is the library's share less the paired difference library − exact on the sample: a
  ratio estimator over the flops, with its standard error from the flops' spread. The flop-to-flop spread is large (one
  aggressor's share runs from 0.24 to 0.75 across the flops), but it mostly cancels in the pairing.
- **Per-class errors** are means of |error| over the side's deals, with standard errors by resampling the flops (1,000
  draws).
- **lz4's value for a class** is `pf_model.flop_model(100)`'s share against the other side's class range in the library's
  ranges, as `resolve_at_game.py` reads it.
- **Standard errors** count only the flop sample; the solves' own leftover is in 43.4.

### 43.3 The library against the exact solve of its own game, and both against lz4

The aggressor's share of the pot over all the spot's flops (the caller's is the mirror, to the solves' leftover):

| Spot (flops solved) | Library | Exact | Library − exact | lz4 | Exact − lz4 |
|---|---:|---:|---:|---:|---:|
| `3bp_bb_btn` (16), river dealt | 0.5725 | 0.5706 ± 0.0006 | +0.0018 ± 0.0006 | 0.5452 | +0.025 |
| `3bp_sb_utg` (16) | 0.6575 | 0.6483 ± 0.0023 | +0.0092 ± 0.0023 | 0.5949 | +0.053 |
| ... its river-dealt flops (6) | | | −0.0001 ± 0.0015 | | |
| ... its river-blind flops (10) | | | +0.0150 ± 0.0019 | | |
| `srp_utg_hj` (8), river blind | 0.5192 | 0.5224 ± 0.0035 | −0.0031 ± 0.0035 | 0.4745 | +0.048 |

Per class, the mean |error| in pot shares, aggressor / caller:

| Spot | Library vs exact | Exact vs lz4 | Library vs lz4 | Exact vs lz4, signed (aggressor) |
|---|---|---|---|---:|
| `3bp_bb_btn` | 0.003 ± 0.000 / 0.007 ± 0.001 | 0.033 ± 0.001 / 0.028 ± 0.001 | 0.034 / 0.032 | +0.025 ± 0.001 |
| `3bp_sb_utg` | 0.011 ± 0.005 / 0.013 ± 0.004 | 0.055 ± 0.002 / 0.080 ± 0.002 | 0.063 / 0.086 | +0.053 ± 0.002 |
| `srp_utg_hj` | 0.010 ± 0.003 / 0.012 ± 0.003 | 0.048 ± 0.004 / 0.048 ± 0.004 | 0.045 / 0.046 | +0.048 ± 0.003 |

**The library is right on its own tree.**

- **River dealt (its current tree).** It is within 0.2 points of the exact solve over a spot. Per flop, the aggressor's
  shares agree to within 0.006 on all 22 river-dealt flops (e.g. `3bp_bb_btn` on 8c6d4h: 0.431 against 0.425). Per class
  the error is 0.003-0.007 of the pot, a tenth of how far either source is from lz4.
- **River blind, single-raised pot.** In `srp_utg_hj` it is just as good: −0.3 ± 0.4 points.
- **River blind, 3bet pot.** In `3bp_sb_utg` it pays the aggressor 1.5 ± 0.2 points too much, on each of the ten flops
  (0.8 to 2.5 points). That is real, but it is a quarter of that spot's gap to lz4.

**Its strategies match less well than its values.**

- In `3bp_bb_btn`, the BB's first action on the library: check 0.23, bet 33% 0.42, bet 75% 0.35. Exact: 0.24, 0.37, 0.39.
- In `3bp_sb_utg`: library 0.09 / 0.60 / 0.31 against exact 0.13 / 0.32 / 0.55. Mostly on the river-blind flops.

The two sizes are near substitutes, so the pot shares hardly move.

**lz4 is not a level away.** Per class, lz4 differs from the exact solve by 0.03-0.08 of the pot, with a shape of its
own. Facing the SB's 3bet, lz4 gives UTG's JJ 0.667 of the pot, and the exact solve 0.488; AQs 0.511 against 0.316; AKo
0.625 against 0.500. Meanwhile the SB's AQo gets 0.323 against 0.403.

### 43.4 Convergence

- **The pilot flop.** Jc7d3h, solved to the stopping rule and on to 500 iterations: `3bp_bb_btn` at 275 iterations
  (0.134% of the pot) against 500 (0.040%) moves the aggressor's share by 0.0001; `srp_utg_hj` at 350 (0.143%) against
  500 (0.093%), by 0.0001.
- **Across all 56 solves**, from the first check under 0.3% of the pot to the stop, the aggressor's range share moves by
  at most 0.0008.

The 0.15% stopping rule costs nothing measurable, for the library or for these solves.

### 43.5 A richer menu, and the rake

**Richer menu.** `3bp_sb_utg`'s first 8 flops (every second of its 16) on:

- flop bets of 33%, 75% and 125%;
- turn bets of 50% and 100%;
- river bets of 50%, 100% and 150%;
- a raise per street (flop 50%, turn and river 75%), at most two;
- all-in when the stack is at most 4 pots.

This is closer to the several-size menus of commercial solves. The aggressor's share moves −0.0018 ± 0.0009 (paired
against the library's menu on the same flops), so 0.6465 ± 0.0025 over all flops. Per class it moves 0.004 (aggressor)
and 0.007 (caller), and its distance from lz4 is 0.053 / 0.078 against 0.055 / 0.080. The menu moves value toward the
caller, as expected, but by a tenth of a 3bet pot's 0.7-point fitted shift (40.6) and a thirtieth of the gap to lz4.
Cost: 334 iterations on average to 0.140%, 1.97 CPU hours, 0.66 GB a process.

**Rake.** The same 8 flops on the library's menu at the published solves' rake: 5% of the pot, capped at 4bb, taken on
folds and showdowns alike (the board game's rule).

- **How much it takes.** 0.0965 of the pot (2.0bb of 21).
- **How it splits.** Aggressor 0.5421, caller 0.3615. The aggressor's fraction of what is left, less its unraked share,
  is +0.0041 ± 0.0031, and per class +0.004 / −0.004. The preflop engine assumes this is 0: `pf_game._pot_eff` takes the
  rake off every class's share alike. Within its error that holds, and if anything rake pays the aggressor slightly more.
  It doesn't explain the gap.
- **What the engine charges.** A pot that sees a flop is short `RAKE_GROWTH` 2.5 times the flop pot's rate: 2.6bb, 0.125
  of a 21bb pot, against the 0.097 a full solve of this spot actually pays. A side finding, taken up in 43.6.

### 43.6 Conclusion and recommendation

**(c).** In full:

- **The library's abstraction is not what's off.** On its current tree its values are within 0.2 points of the exact
  solve. On the older river-blind tree, one 3bet spot is 1.5 points high on the affected flops; the single-raised spot is
  not off.
- **The convergence is not it.** 0.01 points.
- **The menu is not it.** A richer menu moves 0.2 points to the caller.
- **The rake is not it.** It moves 0.4 points the other way.
- **What remains.** An exact solve of the library's game pays the aggressor 2.5-5.3 points more than lz4 in these three
  spots.
- **The fitted shifts are not met either.** The level shifts that the published solves themselves ask for on top of the
  library (40.6: −1.3 points in a single-raised pot and −0.7 in a 3bet pot with the aggressor out of position) are not
  met by anything measured here.

So the postflop that lz4's calibration implies is not a full solve of this game, on this menu or a richer one.

**What lz4's calibration implies need not be the published solves' own postflop.** lz4's ten corrections were fitted
inside Lizard's class-level game, whose other parts are approximations too, and they absorb whatever those get wrong.
Two parts fit the direction (a postflop that pays the caller more makes calling look better):

- **The rake charge.** The engine charges a 3bet pot 0.125 of the pot, where the exact solve pays 0.097. The extra rake
  makes calling a 3bet worse, and lz4's extra caller share is one way to pay it back. It would account for at most about
  a point of the caller's share, not five.
- **The class-level structure itself.** 40.7: the pair fit misses by 0.02-0.12 of the pot per class at the preflop
  solve's own ranges.

The published solves' own postflop (their card abstraction and menu) is the third candidate.

**How to show which.** Each candidate gets a direct test:

- **The published postflop, directly.** Take per-hand EVs from a published preflop solution at a node where a hand flats
  a 3bet (BTN against the BB's 3bet). Turn them into flop shares: share = (EV of the call + what the hand has put in) /
  the pot after rake. Compare those with the exact shares here, at the published ranges. The sources in
  `solver/tests/preflop_refs.py` give frequencies only, so this needs a source that shows EVs (an owner step).
- **The rake, by Lizard alone.** Measure the rake per pot type exactly: here 0.097 of a 3bet pot; a single-raised spot
  takes one raked run, 8 flops and about 3 CPU hours. Then score lz4 and lz5 on the published solves (`eval_flopvals.py`)
  with the engine's rake charge set to those fractions instead of `RAKE_GROWTH`. Cost: about 4 CPU hours of the mini in
  all.
  - If lz5 comes within lz4's 1.96 points, the rake charge was what lz4's corrections were absorbing, and solved flop
    values become shippable.
  - If it doesn't, the published solves' postflop is the remaining explanation. The owner then chooses which reference
    the preflop solver should match: the published solves (lz4, as now) or a full postflop solve (lz5's path, which then
    needs values solved at the preflop solve's own ranges, 40.9 item 2).

Measured in section 45: the single-raised pot pays what the engine charges (growth 2.50 against 2.5), and with the 3bet
pots charged as measured lz5 scores 3.24 points and lz4 2.07, so the rake charge is not it either.

**For the preflop solver: lz4 stays shipped**, with no grade or engine change. The data doesn't say lz5's values are
wrong; it says they are not what the published solves imply. The next step is the rake measurement and rescore above,
about 4 CPU hours.

**For the library:** its entries on the older river-blind tree over-pay a 3bet pot's aggressor by about 1.5 points. 40.1
lists five 3bet spots with 294-318 of their flops on that tree. Re-solving those entries on the dealt tree (about 25 s
and 1.4 GB a flop, 40.9) would fix it: about 10 CPU hours for some 1,500 flops. That is worth doing before library
values feed a preflop solve, not urgent otherwise.

**Runs.** On the mini, `~/projects/poker/lizard/library-build/runs/w16b-exact/`:

- `out/<job>/<flop>.json`: each solve's per-combo shares, deal weights, root strategies, history and cost; 2.6 MB in all.
- `res/<spot>.json`: the comparisons above.
- `jobs/`: the job files.
- `code-*`: the frozen code. `code-bb28188` and `code-07e1079` are this branch's `b439134` and `ea9bb35` before the
  rebase.

The 56 solves, two convergence checks and two pilots took **10.9 CPU hours** in all:

- `3bp_bb_btn`: 2.9 hours;
- `srp_utg_hj`: 2.9;
- `3bp_sb_utg`: 0.8;
- the richer menu: 2.0;
- the rake: 0.45;
- the convergence checks and pilots: 1.9.

They ran beside W17 and W18 under `heavy`, each process under 0.72 GB.

## 44. Tournaments (W18): the stored set's memory, a wider set, the bounty model, multiway pots, on-demand solves, rooms' payouts and hand histories (2026-12-14)

W18 of the third run (`docs/GAP_PLAN.md`). Every preflop here is `engine/pf_icm.py`'s class-level game on cal2
(`pf_icm.FLOP_MODEL_TAG`), as W16's lz5 wasn't shipped (section 40). Sections 41 and 42 are W17's, 43
W16b's.

### 44.1 Memory: prizes priced in slices, the stored test in child processes

**The Bubble game at 1.1 GB.** The first run's final report had the stored test peaking at 1.7 GB, over the 1 GB a
process gets. The cause was `engine/pf_icm.py`'s `Prizes.values`: it handed every outcome of a node to upstream's
`icm.Model.value_batch` at once, and upstream's `equities_batch` works 4,096 rows at a time. Over a 12-player model (the
Bubble preset's 8 seats and a field of stand-ins) each of its (rows, finishing-order transitions) temporaries is about
180 MB, 1.1 GB at once. `Prizes` now prices `ROWS` = 256 outcomes at a time, the same numbers row by row: the Bubble
game's build went from 1.12 GB to 332 MB. No `solver/` change. **[M]**

**The checks in child processes.** With that fixed, the test's per-spot checks (each file is its game's tree; each spot
answered as Practice asks it) still grew to 1.07 GB in one process across spots. They now run in child processes
(`scripts/pf_icm/check_stored.py`, 15 spots a child, 3 for 8- or 9-handed spots and spots with a field, and since
2026-12-15 20,000 nodes at most): run with the order test below, the stored test on its sample, 0.91 GB at most in any
process (`test_pf_icm_stored.py` alone was 1.7 GB). By default the test checks a sample (every stage preset,
every sixth spot of each set, and each set's biggest game at every table size: about 650 of 3,600), and every spot with
`PF_ICM_STORED_ALL=1`, after a build. **[M]**

**The first-in order test too.** `test_pf_icm_order.py` reads every stored spot's file. In one process, over the 767
spots of 2026-11-22, it grew to 1.39 GB (the 6-player sit & go alone took it from 0.17 to 0.65 GB; upstream's prize
tables, cached for the process's life, did the rest). It now reads them in child processes in the same batches
(`check_stored.py` `in_children`). Over the 3,595 spots built by 2026-12-15, a batch of 15 of the deepest 6-left spots
(50bb, about 75,000 nodes) still reached 1.3 GB, as a child's memory grows with the distinct trees it reads. That's why
a batch now also stops at 20,000 nodes (a limit of 30,000 still let one run reach 1.03 GB). Over every stored spot the
order test's children peak at 0.84 GB, and the two tests' runs at 0.91 GB. **[M]**

### 44.2 A wider stored set, and what it costs the site

**How the spots were chosen.** GTO Wizard's final-table library has 70,000+ spots. Lizard's had 490 final-table spots
(section 20.7). W18 widens it along every axis a final-table spot has, within about a day of the mini's CPU:

| Set | Spots | What varies |
|---|---|---|
| Final table | 3,024 (490 before) | Players left 2 to 9; average stack 10, 15, 20, 25, 30, 40 or 50bb; four payout structures (Lizard's 9-paid final table, and the first nine places of WSOP Online's posted top 20%, 15% and 10% paid tables); and every shape `ft_shapes` has at that table: equal stacks, the chip leader (twice the average) in each seat, a short stack (0.4 of it) in each seat, and two ladders (1.6 times the average in the first seat falling to 0.4 in the big blind, and the reverse). Heads-up has equal stacks and the short stack in either seat. So each seat is, in turn, the stack that covers everyone and the stack everyone covers. 25bb is where open-jams start; 50bb is where 3-bets and 4-bets are played |
| Bounty | 267 (36 before) | PKO 2.5 or 5 a head across the 105-spot final-table grid (3 to 9 left, 10-40bb, three shapes): 186 more. Unequal PKO heads: 19 spots (Bubble, Final-table bubble and Final table, heads grown with stacks; 6 and 9 left at 15 and 30bb, heads by stack, the short stack's head three times the rest, or the button's three times on equal stacks). Mystery: 26 spots (Final-table bubble, Final table, and 6 and 9 left at 15 and 30bb in three shapes, 2.5 or 5 an envelope) |
| Satellite | 117 | as before |
| Chip EV | 177 (114 before) | adds heads-up and the 25bb and 50bb depths |
| Stages and formats | 10 | as before |

The full grid is 3,595 spots (`engine/pf_icm_stored.py` `ALL`). Each is Lizard's own shape, not any site's. The web
mirrors every set (`tournament.ts`; `pfIcmStored.test.ts` checks it equal to `engine/pf_icm/sets.json`), and the
Tournaments page's picker offers each axis.

**Unequal heads in Practice.** A Practice session's Bounties row takes each seat's head, and a mystery session its
envelopes. Practice matches a stored spot by bounty format, each seat's head and the field's.

**The build.** The 2,828 new spots are being built on the mini (`library-build/runs/w18-stored`, `build_stored.py all
--missing --jobs 2` under `heavy`, 1,500 iterations each). They total 3.62 million nodes. From the first 373 spots built,
that is about 6.5 bytes and 0.026 s of one core a node: an estimated 23.5 MB and 26 CPU hours. Built: all 2,828, none
failed, from 2026-12-14 16:34 to 2026-12-15 03:39 on the mini (11 hours, two at a time):

| Set (new spots) | Spots | CPU | Distance from equilibrium, mbb/hand a seat: median, most | Bytes |
|---|---|---|---|---|
| Final table | 2,534 | 18.9 h | 0.076, 1.54 | 21.4 MB |
| Bounty | 231 | 2.4 h | 0.48, 12.5 | 1.5 MB |
| Chip EV | 63 | 0.4 h | 0.28, 11.9 | 0.3 MB |
| All new | 2,828 | 21.6 h | | 23.2 MB |

3.62 million nodes, 6.4 bytes and 0.022 s of one core a node. The whole stored set is now 3,595 spots and 29.0 MB, a
median of 0.12 mbb/hand a seat from equilibrium (the final-table set's median 0.09, most 3.4). The large distances are
short-stack spots, as before W18: the worst new one is "Final table, 6 left, 30bb average, short stack in the big blind,
mystery 5 an envelope" (12.5), and among the chip EV spots the 3-left 25bb short big blind (11.9); the bounty set's most,
14.45, is one of the 36 from before. The slowest spot took 240 s (6 left, 40bb, short stack in the big blind, PKO).
`build_stored.py index`: 3,595 stored games, all under their games' keys now; `pfIcmBuilt.json` is one run,
`[[0,3594]]`. **[M]**

**What it costs the site.**

- **The first script: nothing.** `pfIcmBuilt.json`, which the page imports to know what's built, is now runs of indexes
  into the set list (`{"model":"cal2","ranges":[[0,499],...]}`, 60 bytes; a list of names grew with every spot). It is
  in Practice's chunk, as are the sets' names (`tournament.ts`). Built here with `vite build` (no `VITE_*` flags set),
  the first script (`index-*.js`) is 361,321 bytes with all of W18 (item 6's on-demand hook included) and on main at
  fc66157 (W17 merged) alike, byte for byte: W18 adds nothing to it. Item 6's code lands in Practice's, the scenarios'
  and `pfGrade`'s chunks. That flagless build is over `scripts/postbuild.mjs`'s `FIRST_SCRIPT_MAX` (358,400) on main
  too; the deploy's build, with its flags (`VITE_SYNC`, `VITE_EXPLAIN`, `VITE_ARENA`), is 350.2 kB live, and W18
  doesn't change it. **[M]**
- **The worker's bundle.** The stored keys moved from a dict in `engine/pf_icm_stored.py` (89 KB raw, 17.8 KB
  compressed, with names) to `engine/pf_icm_keys.py`, written by `build_stored.py index`. At 3,595 keys that is about
  79 KB raw and 40 KB compressed. Built: `solver.zip` went from 903,456 bytes with 767 keys to 932,884 with 3,595,
  29.4 KB more, which a browser fetches once per version. **[M]**
- **The files.** One `pf/<key>.bin` per spot, 8.2 KB on average. The worker fetches only the spot asked; nothing is
  precached. The site grows by 23.2 MB (the tournament files 29.0 MB in all; `pf/` holds 4,349 files with the cash
  grid's), well inside GitHub Pages' 1 GB. `manifest.json` lists every file: 53.0 KB before, 154.8 KB now. It is
  fetched when the solver starts, with `no-cache` (a 304 once a browser has it); nothing reads its file list.

### 44.3 The bounty model: proportional against who busts whom

**The question.** Upstream's `icm.py` gives each player the bounty money still in play (every head, or a mystery's
envelopes left) in proportion to its chips: s_i / T x P. A bust pays its cash: KO the whole head, PKO half (the other
half onto the winner's head), mystery an envelope. That is exact when whoever busts a player is drawn in proportion to
chips. Then every unit on any head is worth s_i / T to player i, whoever's head it is on, and a PKO's half added to the
winner's head is worth the winner's chip share of it. Real elimination odds aren't proportional: a short stack is busted
more often by the stacks that cover it. So how far off is it?

**The measurement** (`scripts/pf_icm/bounty_models.py`). It models a tournament's dynamics by Monte Carlo. Two of the
players left, drawn at random, play a fair all-in for the smaller stack ("allin"), or a fair bet of a tenth of the
average stack ("small"), until one is left. The other tables' players get stacks drawn around their average (gamma(2),
one draw a game). Each bust pays by its format's own rules: KO the whole head, PKO half in cash and half onto the
winner's head, mystery an envelope of the average left. The winner collects its own head. Under both dynamics a player's
chance of winning is its chip share, as in the proportional model. What differs is who busts whom, and so whose head is
worth what to whom.

- `start`: each seat's future bounty money by each model, at the stored bounty spots' start states.
- `solve`: the spot re-solved with its terminals' bounty money from the dynamics. It reports the strategy distance and
  the proportional strategy's EV loss in the dynamics' game, each against the noise of two dynamics solves with
  different random numbers.

**The start states** (all 128 stored bounty spots, 10,000 games each; 68 distinct starts, as the depths share them).
Each seat's future bounty money by the dynamics against proportional, the largest seat's gap as a share of the pool:

| Format | Spots | All-in dynamics: median, most | Small-bet dynamics: median, most | Monte Carlo error |
|---|---|---|---|---|
| PKO | 98 | 0.82%, 3.44% | 0.52%, 3.67% | about 0.3% |
| KO | 4 | 0.44%, 2.73% | 4.11%, 5.71% (2 spots) | about 0.1% |
| Mystery | 26 | 1.62%, 6.62% | 0.81%, 6.54% | about 0.2% |

At equal stacks the gaps are within the Monte Carlo error. Where a gap is over 1.5% of the pool (46 of the 121 spots
run under both dynamics) the two dynamics agree on its direction (cosine 0.96): a stack that covers the table gets less
than its chips' share. At 6 left with the chip leader on twice the average, proportional gives the leader 4.17 of a
12.5 mystery pool; the all-in dynamics give 3.34, 20% less, and every other seat a little more. That's the dynamics'
assumption showing: a random pair plays, 50/50, so a big stack busts players no more often than any other seat does. The
proportional model assumes the opposite, that whoever busts a player is drawn in proportion to chips. Real tournaments
lie somewhere between (big stacks are in more all-ins, and win more of them when they cover), and nothing here measures
where.

**The spots re-solved** (11 spots: the same tree and flop model, 1,500 iterations, every outcome's bounty money from the
all-in dynamics, 64,000 games a state at 3 left and 16,000 at 5 to 9). "Loss" is what the proportional strategy gives up
in the dynamics' game, mbb/hand a seat (what a best response gains against it, less the dynamics solve's own distance
from equilibrium). "Moved" is the share of the mix that changes, weighted by reach. Noise is the same comparison between
two dynamics solves with different random numbers.

| Spot | Loss, mbb/hand (noise) | Moved (noise) |
|---|---|---|
| 3 left, 15bb, equal, PKO 2.5 | 2.80 (0.03) | 3.8% (1.2%) |
| 3 left, 15bb, chip leader on the button, PKO 2.5 | 0.91 (0.11) | 2.8% (1.6%) |
| 3 left, 15bb, short stack in the big blind, PKO 5 | 0.09 (0.51) | 1.4% (1.2%) |
| Final-table bubble, KO 2.5 | 1.79 (0.28) | 2.7% (1.1%) |
| Final-table bubble, PKO 2.5, heads by stack | 0.55 (0.45) | 1.6% (1.7%) |
| 6 left, 15bb, equal, PKO 2.5 | 6.79 (0.41) | 2.2% (0.8%) |
| 6 left, 15bb, chip leader on the button, PKO 2.5, heads by stack | 2.30 (0.32) | 1.9% (0.8%) |
| 6 left, 15bb, short stack in the big blind, PKO 2.5, its head 3 times the rest | 1.75 (0.18) | 2.3% (1.2%) |
| 9 left, 15bb, chip leader on the button, PKO 2.5, heads by stack | 2.85 (0.39) | 0.8% (0.4%) |
| 6 left, 15bb, equal, mystery 2.5 | 17.18 (0.11) | 4.0% (0.6%) |
| 6 left, 30bb, chip leader on the button, mystery 5 | 55.28 (0.02) | 15.0% (2.7%) |

- **KO and PKO:** 0.1 to 6.8 mbb/hand, the mix 0.8% to 3.8% moved; two of the nine are within noise. For scale, the
  proportional solves' own distance from equilibrium at these spots is 0.08-2.4 mbb/hand (9.3 at the 3-left short
  stack).
- **Mystery:** 17 and 55 mbb/hand, the mix 4% and 15% moved. In a KO or PKO, part of the money (the winner's own head,
  and in a PKO the halves added to it) goes to whoever wins, a chance that is the chip share under both models. A
  mystery pays all of its pool on busts, which is exactly what the two models disagree on. And 5 an envelope against a
  30bb table is a big share of the money. The chip leader's own strategy barely changes (5 mbb); the other seats' does
  (54-92 mbb), as their share of the envelopes is what moved.

**What's shipped, and why.** Proportional stays. It is the convention the engine and upstream use, it is exact under its
own assumption, and the browser can price it per outcome at no cost. The dynamics are not a sounder model, only the
opposite assumption. They take 50-130 s of Monte Carlo a spot natively (over 1,000 states at 16,000 games each), too
slow for an on-demand browser solve. Shipping them would also swap one unmeasured assumption for another. The measured
sizes are the bounty model's uncertainty: small for KO and PKO, large for mystery at 6 left. FEATURE_MATRIX's KO / PKO
and Mystery rows say so. 46 minutes of one mini core (code f2fff2f; `library-build/runs/w18-bounty/start.jsonl`,
`solve3.jsonl`, `solve6.jsonl`). **[M]**

### 44.4 Multiway pots in a tournament: what's solved in prize equity

The ICM row's note said "5+ way pots play chips". In the code (`solver/gto/advisor.py` `_multiway_solve`) every
multiway solve a tournament reaches pays each outcome in prize equity (`icm.MWPayoffs`, `mcfg.icm`). What isn't solved
falls to the betting rules (`_multiway`), which play in chips, with the note "tournament: the betting rules play this
multiway pot in chips". With the browser worker's settings (`solver/gto/static/worker.js`: Fast and Accurate solve
3-way pots on every street, `mw_nway_max` 5 at Fast and 6 at Accurate, `mw4_quick_flop` None):

| Pot | Flop | Turn | River |
|---|---|---|---|
| 3-way | prize-equity solve (quick too: `MW_QUICK_FLOP`) | prize-equity solve | prize-equity solve |
| 4-way | prize-equity solve at Fast and Accurate (`_mw4_applies`); rules at quick | prize-equity solve | prize-equity solve (N-player) |
| 5-way | rules, in chips | rules, in chips | prize-equity solve (N-player) |
| 6-way | rules, in chips | rules, in chips | Accurate: prize-equity solve; Fast: rules |
| 7+ way | rules, in chips | rules, in chips | rules, in chips |

Study refuses where the rules would answer ("Study can't solve this 5-way spot: it solves at most 4-way pots before the
river").

**Checked natively** (6-max 20bb, 50/30/20, CO opens to 2, BTN and BB call, Kh8d3c, with the worker's settings): quick
solved it with the 3-player CFR, 141 iterations, 0.15% of the pot from equilibrium, "the 3-way solve pays every outcome
in prize equity (ICM)"; Fast 219 iterations, 0.10%. The ICM row's older note, that a quick 3-way flop is played by
rules in chips, is out of date. **[M]**

**How often 4+ see a flop** in Practice's tournament sessions, natively, 2,000 hands at each of the 10 stage presets
(every seat's move drawn as Practice draws the opponents': the charts' in a chart-played session, the solve's on the
stored tree with `pf_play`). A flop "with betting after it" has two or more players with chips behind; an all-in before
the flop is run out, so its rules never play.

| Stage | Charts: 4+ way flops with betting after (of 2,000) | Solve: 4+ way flops | 3-way flops with betting after, charts / solve |
|---|---|---|---|
| Final-table bubble | 3 (all 4-way) | 0 | 21 / 115 |
| Three left, Heads-up | 0 | 0 | 55 / 61, 0 / 0 |
| Sit & go bubble, 6 players, Double or nothing | 0 | 0 | 11 / 25, 39 / 135, 24 / 95 |
| Early | 17 (all 4-way) | 0 | 194 / 0 |
| Bubble | 46 (4-way 19, 5-way 11, 6-way 15, 7-way 1) | 0 | 122 / 1 |
| Final table | 16 (4-way 13, 5-way 3) | 0 | 59 / 3 |
| Sit & go, 9 players | 3 (all 4-way) | 0 | 62 / 0 |
| All 20,000 hands | 85 (0.43%); 5+ way 30 (0.15%) | 0 | 587 / 435 |

On the solve's tree at most 3 see a flop (2 from 7-handed: `test_pf_icm.py`
`test_no_showdown_over_three_with_unequal_stacks`), so a session played on a solve, stored or solved on demand (44.5),
never reaches a 4+ way flop. A 5+ way flop or turn, the one place the rules play in chips, came in 0.15% of
chart-played hands (1.35% at the Bubble preset, 8 players at 20bb). **[M]** (script: the scratch `flops2.py` run of
2026-12-14, Practice's own `newHand` and opponents' draws, natively)

**What closing the rest would take.** A 5-way flop or turn solved in prize equity is a solver change (the 4-player
bucketed solve is the biggest that runs before the river, and a 5-way flop is past the browser's time and memory). That
is not feasible in W18 without patching `solver/`. It is left as an edge case. It arises only in chart-played sessions
(a tournament played out, whose stacks move from hand to hand, or a session whose solve box is unticked) and Analyze
imports, and it is labelled as rules on its badge.

### 44.5 A tournament spot's preflop solved on demand in Practice and Analyze

Before W18, Practice's tournament preflop away from the stored spots played and graded by the chart plus a heuristic
risk premium. Now the actual spot is solved in the browser, on W17's on-demand path (section 41: `grading/pfDemand.ts`,
the `lizard-pf` store, the `pf:<key>:solved` stamp). The worker sends a tournament's request to `engine/pf_icm_study.py`,
which answers the same requests as the cash solver ("pf_unsolved", then "preflop_solve" `run` chunks, `export`, `load`)
and solves the spot in prize equity: every outcome paid by Malmuth-Harville ICM, with the field and the bounties.

- **Practice** (`practice.ts`). A tournament session whose hands restart from its stacks, set to a spot no stored solve
  is of, offers the box "Grade preflop by the preflop solve (solved in this browser first)", unticked by default as the
  cash one is. Ticked, the room starts the solve beside the table. Until it finishes, the charts (with the risk premium)
  play and grade the preflop, and the status line says how far it is. Once it's done, your preflop decisions are graded
  by the solve's EVs, your options are the solve's own (`pfOptions`), and the opponents' preflop moves are drawn from it
  (`pf_play`). A chip EV session at stacks the cash grid doesn't store is solved on the tournament tree for chips (one
  prize, winner takes all: `chipTree`), as the stored chip EV set is. Not offered: a tournament played out (its stacks
  move from hand to hand, so every hand would be its own solve), your own postflop sizes, and a spot the solve can't take
  (`tournaments/pfIcmOnDemand.ts` `icmDemandRefusal`: 2 to 9 players, no straddle, every stack 1.5 to 250bb, said before
  anything's asked). A tree past the browser's cap is refused by the worker in its own words.
- **Analyze** (`grading.ts` `pfSolvable`, `chipTreeOf`). A Practice hand that kept its prizes, at a spot no stored
  solve is of, is solved within the run's budget as Practice solves it (the same game key, so a solve Practice kept in
  this browser is handed back, not run again). A chip EV Practice hand now keeps that it was one (`setup.chipEv`), and is
  graded as Practice grades it: a stored chip EV spot or an on-demand solve on the tournament tree for chips, or the cash
  grid at equal stacks it stores. Before, Analyze graded no chip EV hand by a solve: it said the hand's prizes weren't
  kept, though FEATURE_MATRIX's chipEV row said Analyze graded the stored chip EV spots. A site's tournament hand keeps no
  prizes, so it stays with the chart.
- **The grade** (`pfGrade.ts` `readNode`). A finished solve run in this browser grades a tournament decision as a stored
  one does. Before, a tournament's grade took only a stored preset's node. Its badge says "run in this browser" and
  "every outcome paid in prize equity".

Tests: `pfGrade.test.ts` ("solves a tournament's spot no stored solve is of in this browser, played on its tree", the
words and refusals in "is said in words…", and a finished tournament solve grading), `grading.test.ts` ("is solved in
prize equity in this browser where no stored solve is of it, as Practice solves it", and "in chip EV is graded as
Practice grades it"), `pfIcmOnDemand.test.ts`, and the
e2e `qa.e2e.ts` 7m (3 players at 21bb, the button at 13bb, 50/30/20: solved in the browser, decisions graded by it with
"run in this browser" and "prize equity" on the badge, no stored file fetched, the solve kept in `lizard-pf` under its
`icm3_…` key). **[V]**

**How long.** Estimates from `pf_icm_study.estimate_seconds` (browser base 0.21 s per 1,000 node-seats an iteration;
equal stacks, an ante of a big blind's share, ICM prizes):

| Players | 10bb | 15bb | 20bb | 30bb | 50bb |
|---|---|---|---|---|---|
| 2 | under 1 s | under 1 s | under 1 s | under 1 s | under 1 s |
| 3 | 1-2 s | 1-2 s | 1-2 s | 1-2 s | 1-2 s |
| 4 | 4 s | 4 s | 5 s | 5 s | 11 s |
| 5 | 13 s | 13 s | 20 s | 22 s | 21 s |
| 6 | 15 s | 15 s | 25 s | 33 s | 76 s |
| 7 | 30 s | 30 s | 32 s | 32 s | 22 s |
| 8 | 22 s | 22 s | 23 s | 25 s | 39 s |
| 9 | 37 s | 37 s | 39 s | 44 s | 66 s |

At 100bb with no ante: 2 players under 1 s, 3 players 3 s, 4 players 21 s, 5 players 45 s, 6 players 180 s, 9 players
122 s (6 players at 100bb is 11,024 nodes a seat, just under the cap of 11,666). None is over the worker's
`BROWSER_WORK` cap, and none past Practice's 20 minutes (`room.ts` `PRACTICE_PF_MAX_S`). From 7 players the tree is the
7-to-9-handed one (nobody cold 4-bets or cold-calls a 3-bet), which is why 7 can be quicker than 6. The stored builds'
native times run 2-3 times the estimate, since they go to 1,500 iterations. The e2e's 3-player spot solved, played and
graded within its 7 s. **[M]**

`pf_icm_study.play` (the opponents' moves under `pf_play`) now draws from a finished solve run in this browser, as well
as from a stored one. While a solve is still running it plays the chart's move. Test:
`test_pf_icm_stored.py` `test_the_opponents_play_a_solve_run_here_once_it_is_finished`. **[V]**

### 44.6 Rooms' posted payouts and tournament hand histories

**Rooms** (`web/src/features/tournaments/roomPayouts.ts`). Each table comes from the room's public page, with its link
and the date read. Five rooms join the four of 2026-11-17 (WSOP Online, BetMGM Poker, PlayNow), read 2026-12-14:

- Crown Melbourne: the VPC 2026 terms' Annexure C, with 6-handed, 8-handed, 9-handed and Main Event schedules by
  entrants; also the general tournament terms' approximate guide (clause 6.2.1).
- Caesars Windsor: its March 2020 tournament prize structure.
- RunGood Poker Series: the PLO ring event (2023 Kansas City) by entrants.
- PokerStars Spin & Go, 888poker BLAST and partypoker SPINS Overdrive: their posted splits by multiplier.

Where a posted table has a slip, it is kept as posted and the page says what's off:

- Crown's 9-handed bands overlap at 1,240-9,999 entrants.
- In Crown's Main Event table at 920-984 entrants, places 88-89 pay more than place 87.
- Caesars' 351-400 column adds up to 100.10%.
- PokerStars' 12,000x split adds up to 99.99%.

`roomPayouts.test.ts` checks every table adds up to 100% except exactly those slips, that each schedule's bands are
contiguous, and the lookups. Rooms looked for and left out (no standard table, or the page couldn't be read) are listed
in the file's header. **[V]**

**Hand histories** (`web/src/features/tournaments/tournamentFile.ts` `readTableFile`). A tournament hand history pasted
into Solve's Payouts, or imported there, sets the table up from the file's last hand that reads as a tournament hand:

- each seat's stack in big blinds and the ante;
- each seat's bounty, as PokerStars ("(N in chips, $X bounty)") and Winamax ("(N, X€ bounty)") write it;
- PKO when a bounty grows in the file ("bounty increases by");
- the players left, bounded by the busts at the table. "X finished the tournament in Nth place" in an earlier hand
  bounds it from above (at most the best such place, less one). The read hand's own busts bound it from below.

The other tables are set to the most players there can be, and the page says to type fewer if you know. The bounties are set in the file's money, and the page says to type the payouts in the same money (the model weighs one against the other), not as percentages. What no file
holds is said on the page: the exact players left, the other tables' stacks, the payouts (a summary file or the room's
table gives those), and whether it's KO or PKO when no bounty grows in the file. partypoker's "Total number of players :
5/8" is this table's seats, not the tournament's. Tests: `tournamentFile.test.ts` (a PokerStars bounty file, a
2-hand PKO, Winamax bounties, cash and non-hand text refused) and `SolvePage.test.tsx` (the paste sets players, stacks,
PKO, bounties and the other tables). **[V]**

## 45. The rake a flop pot pays, measured, and the preflop models rescored with it (2026-12-14)

Section 43.6 left one candidate inside Lizard's own game for what lz4's flop corrections absorb: the rake charge. The
engine charges a pot that sees a flop rate × min(`RAKE_GROWTH` × pot, pot + 2 × behind), to the cap, with
`advisor.RAKE_GROWTH` = 2.5 in every pot. In a 3bet pot that is 0.125 of the pot, where the exact solve of
`3bp_sb_utg` pays 0.097 (43.5). Here the single-raised pot is measured the same way, and lz4 and lz5 are scored on the
published solves with the rake charged as measured. Research only: the engine's `RAKE_GROWTH`, the stored games and
every grade are unchanged. **[M]**

**Answer: the rake charge is not it.** Charged as measured, lz5 is 3.24 points from the published solves, against
3.19, so it got slightly worse. lz4 goes from 1.96 to 2.07, and lz4 with removal across seats lands at 2.04. Nothing
beats lz4 as shipped, so the library fix and the ship path of the W16c plan were not run, and lz4 stays.

### 45.1 The rake each pot type pays

The reference's flop solves (section 43.1) at the published solves' rake: 5% of the pot, capped at 4bb, taken on folds
and showdowns alike. Each run uses the library's menu, the spot's ranges, and the same flops as its unraked run. The
expected rake is given as a share of the pot, and as the growth the engine's formula would need to charge it (rake /
(rate × pot)). Standard errors are over the flops (a ratio estimator).

| Spot | Pot / stack (SPR) | Flops | Rake, share of the pot | Growth | The engine's growth | Aggressor's fraction of what is left, less unraked |
|---|---|---:|---:|---:|---:|---:|
| `srp_utg_hj` | 6.5 / 97.5 (15) | 8 | 0.125 ± 0.004 | 2.50 ± 0.08 | 2.5 | −0.0007 ± 0.0051 |
| `3bp_sb_utg` | 21 / 90 (4.3) | 8 | 0.097 ± 0.003 | 1.93 ± 0.06 | 2.5 | +0.0041 ± 0.0031 |

`srp_utg_hj`'s solves took 319 iterations on average to 0.138% of the pot (2.80 CPU hours, at most 0.73 GB a process).

- **Single-raised pots: the engine's 2.5 is exactly right.**
- **3bet pots: it charges a quarter too much**, 0.6bb of a 21bb pot. A 3bet pot grows less after the flop, relative
  to its size, because the stacks behind are only about four pots.
- **4bet pots:** at SPR 1-2 the 4bb cap binds under either growth, so they weren't measured.
- **The split:** in neither spot does the rake change it beyond its error. This holds the engine's other assumption,
  that the rake comes off every class's share alike (`pf_game._pot_eff`).

### 45.2 lz4 and lz5 with the rake as measured

`scripts/pf/eval_flopvals.py --rake-growth 4.29=1.93,15=2.50` is an experiment parameter, not a shipped change. It
subclasses `pf_engine.Game` so that each flop pot's growth is read by its stack-to-pot ratio (behind / pot): linear in
log SPR between the two measured knots, and flat past them. So 3bet pots (SPR 3.5-5) get 1.9-2.0, single-raised and
limped pots 2.5, and 4bet pots the cap. A constant 2.5 reproduces the engine's game exactly
(`test_pf_flopvals.py`, class `RakeGrowth`).

The setup is section 40.4's: the 6-max 100bb game at the references' rake on the stored games' tree, 700 iterations,
scored on the 26 certain spots of `solver/tests/preflop_refs.py`. The two baseline runs at the engine's rake reproduce
40.4's numbers exactly. **[M]**

| Model | Rake charge | Mean error (halves 0 / 1) | Spots out / 26 | Facts off / 15 | Out of order vs 3bet | Gap vs 3bet | mbb/hand a seat |
|---|---|---:|---:|---:|---:|---:|---:|
| **lz4** (shipped) | engine (2.5) | **1.96** (2.08 / 1.81) | **5** | 11 | 1 | 0.256 | 0.92 |
| lz5 | engine (2.5) | 3.19 (3.36 / 2.99) | 17 | 10 | 21 | 0.293 | 1.64 |
| lz4 | measured | 2.07 (2.34 / 1.76) | 7 | 12 | 0 | 0.252 | 0.86 |
| lz5 | measured | 3.24 (3.44 / 3.01) | 16 | 12 | 19 | 0.283 | 1.46 |
| lz4, removal across seats | measured | 2.04 (2.27 / 1.78) | 7 | 12 | 4 | 0.258 | 0.92 |
| lz5, removal across seats | measured | 3.32 (3.45 / 3.16) | 15 | 11 | 18 | 0.286 | 1.92 |
| lz5 with lz4's 3bet and 4bet smoothing | measured | 3.36 (3.58 / 3.10) | 15 | 11 | 7 | 0.274 | 1.73 |

The measured charge leaves more of every 3bet pot, so 3betting and calling 3bets both pay a little more.

- **lz5:** the opener facing a 3bet comes slightly closer to the published solves (19 hands out of order against 21;
  gap 0.283 against 0.293), but the mean error is no better (3.24 against 3.19).
- **lz4:** it was fitted with the 2.5 charge, so moving away from it costs lz4 0.12 points and two spots.
- **Removal across seats** gained lz4 0.09 points at the engine's charge (40.8) and gains it 0.03 here.

The bar from W16 was: closer than 1.96 points with no more spots out or hand facts off. Nothing meets it, so the library
fix (re-solving the five 3bet spots' river-blind entries on the dealt tree, about 10 CPU hours) and a rebuild were not
run.

### 45.3 Conclusion

Section 43 ruled out the library's abstraction, its stopping rule, a richer menu and the rake's split. This section
rules out the rake's size: the one piece of Lizard's own game measured so far that leaned the right way doesn't close
any of the gap. What lz4's calibration implies stays unexplained by anything in the postflop that can be checked from
here.

That leaves two possible sources:

- **The published solves' own postflop.** Their card abstraction, their menu, and how they model the flop.
- **The class-level game's other approximations.** 40.7: the pair fit misses by 0.02-0.12 of the pot per class at the
  solve's own ranges.

**lz4 stays shipped.** No engine, stored-game, `web/` or `FEATURE_MATRIX.md` change. The engine's `RAKE_GROWTH`
(upstream's, in `solver/`) stays at 2.5. It is right for single-raised pots and over-charges 3bet pots by about 0.03 of
the pot, but lz4 was fitted with it and scores worse without it.

**The owner's decision.** Which reference should the preflop solver match?

1. **The published preflop solves**, as lz4 does now. These are the closest numbers the app can show against outside
   references: 1.96 points, 5 spots out of 26. But its flop values are fitted corrections that a full solve of the same
   postflop game doesn't reproduce: an exact solve pays a 3bet pot's aggressor 2.5-5.3 points more (43.3).
2. **A full postflop solve**: lz5's path. Flop values from solves, nothing fitted to preflop references, and 3.2 points
   from the published solves as it stands. To be internally right, it would also need values solved at the preflop
   solve's own ranges and iterated to a fixed point (40.9 item 2). That means over 150 CPU hours a round for the 6-max
   100bb 3bet spots alone, and 2-3 GB a process for single-raised spots on the dealt tree.

The test that would settle which postflop the published solves use is an owner step. Get per-hand EVs from a published
source at a node where a hand flats a 3bet, and turn them into flop shares: share = (EV of the call + what the hand has
put in) / the pot after rake. Then compare those with section 43's exact shares. The current references
(`solver/tests/preflop_refs.py`) give frequencies only.

**Runs.** On the mini, `~/projects/poker/lizard/library-build/runs/`:

- `w16c-rake`: the raked single-raised solves (`out/`, `jobs/`, the frozen `code-41f2a06`).
- `w16c-eval`: the rescoring (`runs.jsonl`, `eval.log`, the frozen `code-5035d52`).

The work took 3.1 CPU hours: 2.8 for the raked solves, 0.3 for the seven preflop solves.

## 46. A site hand's own raise sizes: the preflop game solved at them (2026-12-15)

41.5 left a hand with a raise more than 10% off the solve's size to the charts. W19 grades it by EV too: the preflop
game is solved in this browser at the hand's own sizes (`grading/pfLineSizes.ts`, `pfPlan.ts`, `pfDemand.ts`;
`engine/pf_solve.py` `at` and `limpers`). The model is the same class-level one (sections 40 and 41), so the EVs are as
approximate as any stored game's.

### 46.1 Which game a hand asks for

**The line, raise by raise.** The walk follows the hand up to your decision, your own move included, on the solver's
tree. Every raise is at one of nine levels, as the charts' rule tells them apart: an open, the small blind's open, a
raise over limpers (from a blind or not), a 3bet (from a blind or not, and the big blind's over the small blind's
raise), a 4bet, a 5bet. For each level on the line:

| The hand's raise | The game's size at that level |
|---|---|
| within 10% of the charts' | the charts' (so the stored games are read as before) |
| farther off | the nearest point of a grid, where it's within 10% of one |
| all-in | all-in (the stack may be up to 10% off the game's, 46.4) |
| past the sizes the solver takes (below) | none: the charts grade it, and the reason gives the sizes |

A level no raise of the line is at stays the charts'. A size is a multiple of the bet faced plus the other callers' and
limpers' chips, so a squeeze or a raise over limpers is measured as the charts measure it. The solver takes opens and
raises over limpers of 2 to 5 times (a blind's over limpers to 6), 3bets of 2 to 5 (a blind's 2.5 to 6), 4bets and 5bets
of 1.8 to 3.5, the limits Study's own sizes had. A 6bet is all-in in its tree.

**The grid** is 2.1, 2.5, 3, 3.5, 4.1, 5 for opens and 3bets, 2.5, 3, 3.5, 4, 4.8, 5.8 for a blind's 3bet (and 2.1 over
limpers), 1.9, 2.3, 2.75, 3.3 for 4bets and 5bets. Its steps are about a sixth, so any size within the limits is within
10% of a point: the tolerance 41.5 measured is what lets hands share a solve.

**Limps.** The seats that limped may limp in the game and nobody else may (`limpers`): a tree where every seat may is
four to eight times the size. Where you face a limp, your own over-limp is in it too.

**Which hands share a game, and in what order** (`pfPlan.ts`). The run grades every hand with what's stored first. The
decisions left waiting are then grouped by table (stacks, ante, straddle), and from 5 players those whose sizes don't
contradict each other share a game, the longest lines placed first; at 2 to 4 players each line has its own (46.3).
Games this browser kept from before go first, then those that answer the most decisions for a guess at their time. The
engine's own estimate then decides whether a game fits what's left of the budget.

**A last check.** The solve's node is still held to the hand as at a stored game: each raise within 10% of the tree's,
the chips in the pot as far off at most, or by what the walk calls the same size (0.05bb). A hand that fails it stays
with the charts.

**One size a level.** Where your own raise is off the charts' size, your only raise there is that one, so the grade says
whether to raise to it, call or fold, not what another size would have made. The note under the grade says so.

### 46.2 Do the games converge at unusual sizes [M]

`scripts/pf/own_sizes.py --part converge`, on the mini, one process: each game solved as the worker solves it, to 1.5
mbb/hand a seat (the stall rule; at most 2,000 iterations), as the stored games' own check is (40, 41.1). These are the
solver's own count, as the stored files' are; per hand dealt (section 49), which the app shows, heads-up figures are 1.08
times as much, 6-max ones 1.49 and 9-max ones 1.88, and the 1.5 target is 1.6, 2.2 and 2.8.

| Game | Nodes | Iterations | mbb/hand a seat, the solver's count | Native s (estimate) |
|---|---:|---:|---:|---:|
| Heads-up 100bb, charts' sizes | 25 | 2,000 | 0.075 | 0.7 |
| ... open 2.1bb / open 5bb / 3bet all-in | 19-25 | 2,000 | 0.064 / 0.048 / 0.020 | 0.6-0.7 |
| ... open 2.5bb, 3bet 5x, 4bet 1.9x | 28 | 2,000 | 0.140 | 0.8 |
| Heads-up 40bb, open 2.5bb, 3bet 4.1x | 19 | 2,000 | 0.028 | 0.6 |
| 6-max 100bb, charts' sizes | 5,091 | 700 | 1.353 | 39 (48) |
| ... opens 2.1bb | 7,440 | 1,300 | 1.585, stalled | 108 (70) |
| ... opens 3bb, 3bets 3.5x | 4,113 | 800 | 1.343 | 36 (38) |
| ... opens 5bb | 2,524 | 700 | 1.285 | 19 (24) |
| ... 3bets 2.5x, 4bets 1.9x | 14,161 | 700 | 1.285 | 111 (132) |
| ... 3bets 5x (blinds 5.8x), 4bets 3.3x | 14,143 | 700 | 1.455 | 111 (132) |
| ... 3bets all-in | 2,385 | 900 | 1.499 | 22 (22) |
| ... CO and SB may limp, raises over limpers 5x / 5.8x | 5,395 | 700 | 1.423 | 42 (50) |
| ... UTG may limp | 8,784 | 1,000 | 1.426 | 138 (82) |
| 6-max 40bb, opens 3.5bb, blind 3bets 4x | 2,282 | 400 | 1.108 | 9 (21) |
| 6-max 150bb, opens 3bb | 7,810 | 600 | 1.490 | 53 (73) |
| 9-max 100bb, opens 3bb, 3bets 3.5x | 2,639 | 400 | 1.216 | 22 (38) |
| ... opens 3bb, three to a flop | 10,787 | 400 | 1.090 | 90 (156) |

Every game but one gets to the target the stored games are held to. Opens of 2.1bb at 6-max stall a little above it:
1.59 here, 1.53 to 1.66 in the thirteen such games of 46.4's 60 hands (the 33 others there: 1.50 at most), 1.62 to 1.96
in 46.3's three (that worst one is 2.9 per hand dealt). The grade's label gives each game's own number, per hand dealt.
They also take about twice the iterations, so 1.5 times the engine's estimate here and 2 to 5 on the mini when busy;
`pfPlan.ts` orders games by a guess that allows for it.

### 46.3 Does the grid, or sharing a game, change a grade [M]

`scripts/pf/own_sizes.py --part grid`. Seven games, each with every level of raise at a size of its own and none on the
grid (opens of 2.2 to 3.8bb, 3bets of 2.7 to 5.3x, 4bets of 2.0 to 3.0x): heads-up 100bb three times and 50bb, 6-max
100bb three times. Hands are dealt and played on that game's tree as 41.5's were (3,000 a game and way of playing
heads-up, 2,000 at 6-max; the hero by the charts, and every option evenly), and each of the hero's decisions is graded
on the game it was played in (the truth) and on three others: the **grid** game, what this hand alone asks for; a
**shared** one, the same but with a level or two that the line leaves open at another hand's size, the far end of the
grid (a 5x 3bet where the truth's is 2.7x); and the **stored** one at the charts' sizes, all there was before. Both ways
of playing pooled:

| The grade reads | Farthest raise of the line | Decisions (HU / 6-max) | Same verdict | Two grades or more apart | Mistake+ where the played game says OK | Mean \|loss difference\| (% of pot) |
|---|---|---:|---:|---:|---:|---:|
| the grid game | same sizes | 11,087 / 3,910 | 90.4 / 97.8 | 0.52 / 0.15 | 0.08 / 0.15 | 0.88 / 0.21 |
|  | within 10% | 12,985 / 8,041 | 85.8 / 93.3 | 0.89 / 0.24 | 0.22 / 0.10 | 0.73 / 0.94 |
| a shared game | same sizes | 11,050 / 3,910 | 80.6 / 96.8 | 3.85 / 0.51 | 1.67 / 0.18 | 1.66 / 0.53 |
|  | within 10% | 11,795 / 7,031 | 81.2 / 92.2 | 1.64 / 0.48 | 0.70 / 0.16 | 1.08 / 1.21 |
| the stored game | same sizes | 11,078 / 3,910 | 83.2 / 95.6 | 1.72 / 0.61 | 0.69 / 0.28 | 1.47 / 0.52 |
|  | within 10% | 2,664 / none | 83.4 | 2.18 | 0.60 | 0.80 |
|  | past 10% | 10,344 / 8,014 | 76.5 / 84.5 | 4.87 / 2.61 | 1.78 / 0.74 | 1.67 / 2.25 |

- **The grid reads as 41.5's 10% does.** A hand graded off its grid game gets a verdict two grades or more apart on
  0.2-0.9% of decisions and a false Mistake on 0.1-0.2% (41.5's within-10% rows, one size moved at a time: up to 0.68%
  and 0.21%). The stored game read past 10% gives 2.6-4.9% and 0.7-1.8%, five to eleven times as many. That's the
  difference this section buys.
- **Sharing costs little at 6-max and too much heads-up.** With the open levels at sizes as far off as the grid goes,
  6-max verdicts two grades apart go from 0.24% to 0.48%; heads-up from 0.89% to 1.64%, and from 0.52% to 3.85% on lines
  whose own sizes are right. Heads-up games solve in a second, so **2 to 4 players don't share**: each line has its own
  sizes and the charts' at the rest (`pfPlan.ts` `SHARE_FROM`). From 5 players lines do share, and the pair in the table
  is the worst case: a game shared at sizes next to each other moves less.
- **A rare line compounds.** 35 heads-up and 10 six-max decisions had a raise past 10% of the grid's after two or three
  moved sizes; the grade leaves those to the charts, as it does on a stored game.
- **All-in at a stack near the game's.** A site's all-in is the stack, and the stored depths are read within 10%, so a
  93bb jam is read on the 100bb game as its jam (until now the chip check refused it). Measured by `--part allin`: 1,150
  decisions facing a jam at 93bb (835 heads-up, 315 at 6-max, a 3bet or a 4bet all-in), graded on the 93bb game and on
  the 100bb one: the same verdict on 96-100%, none two grades apart, no false Mistake, 0.01-0.52% of the pot between the
  EVs lost.

### 46.4 Coverage [M]

Four sets. **The sample hands** are Analyze's own (41.4's 10 preflop decisions). **The other three are generated**, as
the repo holds no real session: `scripts/qa/site_hands.py` (seeded) deals hands whose folds, calls and raises are the
charts' (plus a weak player's limps) and whose raise sizes are each seat's own habit: small (2-2.3bb opens), the charts'
own, 3bb, or a weak player's 2 to 5bb, with 3bets and 4bets to match. 40% of the other seats' stacks are 100bb, the rest
35 to 230bb. Those shares are assumptions meant to look like a small-stakes site. Graded on the built site in headless
Chromium by `scripts/qa/pf_import_browser.mjs`, the page's own path, with "Solve preflop games" off and at its default
15 minutes (the 9-max set's budget run natively on the mini instead, `--pf-analyze --equal`, its 15 minutes by the
engine's estimates):

| Hands | Preflop decisions | By EV, stored solves alone | By EV now, 15-minute budget | at sizes of the hand's own | Games solved, in all |
|---|---:|---:|---:|---:|---:|
| Analyze's samples (8) | 10 | 4 | 9 | 3 | 5 of 5 |
| Heads-up (80) | 85 | 37 (44%) | **85 (100%)** | 48 | 11 of 11 |
| 6-max (300) | 310 | 80 (26%) | 144 (46%) | 64 | 8 of 168 |
| 9-max (120) | 125 | 22 (18%) | 47 (38%) | 25 | 10 of 85 |

- **The samples** were 6 of 10 after W17, so the three decisions past 10% are the gain. The last is the limped 4-way
  pot, which the tree doesn't hold. All ten verdicts are Best before and after.
- **Heads-up** every decision is by EV, and the 48 gained are all the raise sizes' (a 2.5bb small-blind open against the
  charts' 3bb): the gap as 41.7 named it, closed.
- **6-max and 9-max sessions are held back by stacks now, not by sizes.** Of the 6-max set's 230 decisions no stored
  game answers, 79 are at one stack or near it, off the stored games for a raise size or a limp: the plan puts them in
  18 games, and the 15 minutes solved seven of them, for 65 decisions. The other 150 are for a stack more than 15% from
  any one depth: each is a game of its own, a minute or two for one decision (the run solved one). Of those 66, 64 came
  out graded by EV; the other two are lines the solve rarely plays, which their grades say (50.6). (One more has no trained answer.) At 9-max it's 30
  decisions in 14 games, and 71 in 71. Solved natively with no limit, 12 of the 14 take it to 49 of 125 in 598 s
  (0.80-1.45 mbb/hand a seat by the solver's count); the other two have limpers and need more memory than a browser tab
  can hold (46.6), and are refused so.
- **With no time limit**, the 6-max set's first 60 hands (63 decisions, `--pf-analyze`, natively on the mini) go from 9
  by EV to **62**: 31 is all W17 could reach (9 stored, 22 solved at the charts' sizes), and 31 more are at the hands'
  own sizes. The last is a line the solve rarely plays, whose EVs the grade doesn't take. That's 46 games, 43 of them
  for one decision each, and 2.8 hours on a busy mini: about 220 s a game, 876 s the longest (stacks to 220bb, opens of
  2.1bb). Of the 62 verdicts, 59 are the ones before; 3 went from the charts' Best to Correct.
- **What the plan saves.** The 6-max set's two fullest games (opens of 3bb, and of 2.1bb with a 2.5bb small-blind open)
  answer 48 of the 79 decisions that need a game at one stack.

A longer budget ("1 hour" beside Grade) or the next run carries on where one stopped, and the games kept in this browser
(the last 40) answer at once.

### 46.5 Time in a browser [M]

The same runs, on the real worker (Pyodide, Chromium 159 headless), this Mac with other jobs on it:

| Import | First run, all of it | Games solved | Seconds a game | Asked again, grades forgotten, games kept |
|---|---:|---:|---|---:|
| Samples | 409 s | 5 | 1.5 heads-up, 68-132 at 6-max | 6 s |
| Heads-up, 80 hands | 22 s | 11 | 1.2-1.7 | 6 s |
| 6-max, 300 hands | 897 s (the budget) | 8 | 41-65 at opens of 3bb and up, 240 at 2.1bb, 250 with a 1.9x 4bet | |

The page's estimate was near on most games (within 15% on six of the 6-max run's eight) and short by half for opens of
2.1bb (it said 2 minutes, it took 4), so a run can start a game it has no time to finish; it stops there at the budget
and its decisions wait for the next run. With no games to solve the same imports grade in 5 to 17 s. The 9-max set
wasn't timed in a browser.

### 46.6 What the charts still grade

Each with its reason in words on the grade. The first three are said before any solve is spent (`pfLineSizes.ts`), and
marked so a run doesn't ask again (`pfSolve` "sized"):

- a raise past the sizes the solver takes by more than 10% (a 12bb open, a 1.5x 4bet), or one that leaves so little
  behind that no size short of all-in is near it;
- a fourth player in a limped or single-raised pot, a third in a 3bet one; at 7 to 9 players, a call or a 4bet of a 3bet
  by a seat that hadn't put a chip in; a limp over a straddle; a 6bet that isn't all-in;
- an all-in more than 10% off the game's stack;
- a game the browser has no room for (the engine's own limit, 41.1): a 9-max game with limpers and a 3-way flop is
  estimated at 2.4 to 5.5 GB against the 2 GB a browser tab can hold;
- a game the run's budget doesn't reach: "solved in this browser when its turn comes", and the next run takes it up.

### 46.7 Not established

- **The size itself isn't graded.** Where your raise is off the charts' size, the game has that raise only, so whether
  another size would have made more is unsaid. A second size at a level would make the tree larger; that isn't measured.
- **No real session was used.** The repo holds none; the three sets are generated (46.4), and their players' sizes,
  limps and stacks are assumptions. The share of hands a real import gets by EV will differ.
- **The other players' sizes after yours** are the charts' (or another hand's, where a game is shared): your opponents'
  real habits aren't in the game.
- **Games with limpers** are measured for convergence only. What a limp does to the class-level model's flop values
  isn't checked against any reference (nor is it for Study's limp trees).
- **Unequal stacks, not raise sizes, were what cost coverage** after this (46.4): each such hand was its own game.
  Section 50 is what came of it.
- **The model is the class-level one** at any size: these are its EVs, not a full solve's.

## 47. Heads-up preflop on flop values solved at its own ranges, iterated (W20, 2026-12-15)

Research only: no model, stored game, `web/` or grade changed. **[M]** unless marked.

**Answer.** Solved at its own ranges and iterated, heads-up 100bb settles, and it lands 2.6 points from SolvePoker's
published solve where lz4 is 7.4 off. It took 39 rounds: at 23, the plan, it missed the settling bar. One clause of the bar
is missed as written (47.7, item 2).

**6-max 100bb (47.9, 2026-12-21).** The same method run on the charts' 6-max game settles and is beatable for a 65th of what
lz4 is, but it misses two of the five marks set for it beforehand, both on the published spots. lz4 stays.

### 47.1 Method

`scripts/pf/hu_fixed_point.py` (its header has the commands): take a preflop strategy, solve each of its flop pots on a
subset of flops at the ranges it brings there, read every class's share of the pot off the solved roots (every class is
in every solve, so nothing is extrapolated), solve preflop on those values, step toward the answer, repeat. Steps are
0.5 for 12 rounds, then 4 / (round - 4), fixed beforehand. The test is what either seat could win by changing its preflop
play, on values solved at the strategy's own ranges. "Held out" picks the reply on 7/8 of the flops and pays it on the
other 1/8; at an equilibrium it is zero or a little below.

- **The game is its own code** (`hu_game.py`) and matches the engine's heads-up game in tree, chips, values and strategy,
  raked and not. So the class-level heads-up game itself isn't what is wrong with lz5.
- **Two flop trees.** A quick one on every flop (64 turn buckets, 32 river strength buckets: 1-2 CPU s, under 140 MB) and,
  in the two-level runs, the difference a finer one makes (every river dealt) on 12-24 flops in some rounds. Chosen on
  checks against the solve of 47.2, before any convergence result.
- **Runs**, all from lz4's strategy but the one named: the `preflop` project's game (quick tree; quick tree from that
  project's own strategy; two-level), Lizard's own game (two-level), SolvePoker's game (quick tree), and a published Pio
  game with no limp (two-level). Rounds 0-22 ran on the mini (64 flops, then 32 a round, then 96), rounds 23-38 on Modal
  (96 a round, the last on 96 that no round after 22 had used).
- The finer tree's ranges were capped at 1,150 combos from round 8 on, after one solve took 1,030 MB.

### 47.2 Against an independent full solve: the flop values

The owner's `preflop` project solved heads-up 100bb (5% rake capped at 0.5bb) with another postflop solver and another
iteration (its round 20; read only). At its ranges, its own 50-flop values beside ours on 96 other flops plus 16 on the
finer tree:

| Pot | SB's share, theirs / ours | BB's share | By class (RMS), SB / BB | Flop samples' error, SB / BB |
|---|---:|---:|---:|---:|
| limped | 0.596 / 0.595 | 0.294 / 0.304 | 0.024 / 0.027 | 0.017 / 0.018 |
| limp, raise, call | 0.395 / 0.388 | 0.556 / 0.557 | 0.025 / 0.017 | 0.020 / 0.019 |
| limp, 3bet, call | 0.582 / 0.578 | 0.406 / 0.394 | 0.021 / 0.023 | 0.021 / 0.018 |
| single-raised | 0.563 / 0.558 | 0.367 / 0.370 | 0.018 / 0.027 | 0.015 / 0.017 |
| 3bet | 0.483 / 0.483 | 0.495 / 0.493 | 0.014 / 0.012 | 0.017 / 0.015 |
| 4bet | 0.668 / 0.667 | 0.326 / 0.322 | 0.006 / 0.013 | 0.012 / 0.012 |

The flop values agree, to about the flop samples' error.

### 47.3 Does it settle

What each seat's strategy can be beaten for, held out, mbb/hand (SB + BB); and how much of a seat's play loses more than
two standard errors of the values:

| Run | lz4's strategy | Round 22 | Round 38 | Play past 2 errors, round 22 | Round 38 |
|---|---:|---:|---:|---:|---:|
| `preflop`'s game, quick | 264 + 192 | 19.5 + 10.1 | 1.5 ± 1.0 + 2.3 ± 0.8 | 12.2 / 7.8% | 2.1 / 1.1% |
| the same, from their strategy | (theirs: 289 + 46) | 16.8 + 9.5 | 4.9 ± 1.5 + 2.7 ± 0.7 | 12.6 / 6.0% | 2.3 / 1.8% |
| the same, two-level | 264 + 202 | 13.5 + 10.0 | 2.3 ± 1.0 - 1.0 ± 0.5 | 6.6 / 5.7% | 1.8 / 1.9% |
| Lizard's own game, two-level | 353 + 177 | 14.9 + 9.1 | -1.3 ± 1.1 - 0.3 ± 0.8 | 8.7 / 4.5% | 1.3 / 1.4% |
| SolvePoker's, quick | 374 + 247 | 14.5 + 8.1 | 2.6 ± 1.1 + 2.3 ± 0.6 | 11.4 / 6.2% | 2.1 / 1.6% |
| SolvePoker's, two-level | 359 + 222 | 20.8 + 11.1 | 1.6 ± 1.1 - 1.1 ± 0.6 | - | 1.6 / 1.0% |
| Pio's, two-level (not continued) | 129 + 260 | 6.9 + 1.5 | - | 1.2 / 3.4% | - |

- **The first miss.** The plan was 23 rounds. After them every game where the SB may limp missed the bar: 9-13% of the
  SB's play lost more than two standard errors in four runs and 6.6% in the fifth, and rare spots still moved 2 to 6 points a
  round. Sixteen more rounds at the same rules, and how they would be judged, were written into GAP_PLAN before they ran.
- **Then it settled.** In the last three rounds no spot's total moved more than 0.8 points in any of the six (SolvePoker's
  two-level: 0.8, 0.4 and 0.4).
- The step is 0.12 by then, so small moves are partly by construction. Over the last eight rounds together the totals first
  in moved 0.7 to 2.2 points, and the rarest lines up to 3.0.
- **What the flops leave open.** The last round's 96 flops in two halves: each half's strategy loses 5 to 16 mbb/hand a
  seat on the other's values; the totals first in differ by 1 to 4 points, and by hand by 21 to 35. EV losses differ by
  0.007-0.022bb first in and facing the open, 0.035-0.054bb facing a 3bet; the whole sample's error is about half that.
  So totals and EVs are measured, but which near-indifferent hand takes which play isn't.

### 47.4 Against that project's strategy

Totals, percent (fold / call or limp / raise):

| Decision | `preflop` project, round 20 | Ours, quick | Ours, from their strategy | Ours, two-level | lz4 |
|---|---|---|---|---|---|
| SB first in | 10.8 / 39.0 / 50.2 | 13.5 / 17.3 / 69.2 | 13.3 / 17.4 / 69.3 | 10.5 / 24.6 / 65.0 | 10.8 / 30.3 / 58.9 |
| BB facing the open | 41.8 / 31.3 / 26.9 | 42.1 / 31.4 / 26.5 | 42.1 / 31.5 / 26.4 | 40.2 / 34.0 / 25.8 | 33.2 / 46.1 / 20.7 |
| BB after a limp (check / raise) | 56.7 / 43.3 | 55.1 / 44.9 | 55.4 / 44.6 | 56.3 / 43.7 | 60.9 / 39.1 |
| SB facing the raise of a limp | 39.0 / 56.5 / 4.5 | 43.5 / 54.8 / 1.7 | 43.5 / 54.5 / 2.0 | 43.9 / 53.1 / 3.0 | 54.7 / 44.2 / 1.1 |
| SB facing a 3bet | 50.7 / 39.4 / 9.8 | 57.0 / 32.1 / 10.8 | 57.2 / 32.0 / 10.8 | 56.9 / 32.0 / 11.1 | 62.9 / 24.0 / 13.1 |

- **Why theirs differs: it isn't at a fixed point.** It can be beaten for 368 + 55 mbb/hand on its own files and 302 ± 18 +
  41 ± 3 held out on our flops; the average of its last rounds, which its charts use, for 194 + 40 in sample. Our
  iteration started from it ends where the run from lz4 does, within 0.3 points on every line above and 0.006bb in EV. Its
  preflop solve holds each hand's flop value fixed while the ranges move, and takes the full step.
- **What each gives up** against the other's opponent, in place of that side's own play: theirs gives up 6.9 ± 0.7 (SB) +
  2.6 ± 0.5 (BB) mbb/hand against ours (2.8 ± 1.5 + 2.3 ± 0.6 against the two-level run), more than the samples' error. Ours
  gains 78 ± 3 + 10 ± 1 on theirs.
- **The limp is the soft spot.** The two-level run limps 24.6% where the quick one limps 17.3%, for the same game on the same
  flops. The two give up 1 to 2.4 mbb/hand against each other and their EV losses are 0.013bb apart, so limping and
  raising are nearly equal for many hands, and the flop tree decides which. The two-level figure is the better one.

### 47.5 Against the published solutions

Largest miss at a spot, points, averaged over the solution's spots:

| Solution | Ours | lz4 | One step (47.6) |
|---|---:|---:|---:|
| SolvePoker, 7 spots (5% rake, 2bb cap; round 38, quick) | **2.6** (round 22: 2.9) | 7.4 | 14.3 |
| SolvePoker, 7 spots (round 38, two-level) | **3.0** | 7.4 | 14.2 |
| Pio, 5 spots (no rake, no limp; round 22) | 7.2 | 13.3 | **5.9** |

- SolvePoker first in: 13.8 / 17.1 / 69.2, ours 12.9 / 19.0 / 68.1 (quick) and 11.9 / 21.6 / 66.5 (two-level). Its largest
  miss is the BB facing a 4bet, 6.9 (quick) and 8.0 (two-level; the other five spots 0.7 to 2.3, first in 4.6).
- Pio's first three spots miss by 0.9, 3.9 and 1.7 (lz4: 0.9, 6.7 and 10.8). Facing a 4bet and an all-in it misses by 17 and
  12 (lz4 35 and 13), where few hands arrive.
- **Two-level check on SolvePoker (2026-12-15, Modal `w20-hu`, `an2/solvepoker2-*`).** The first run used the quick tree
  alone; on the two-level tree the limp moved up 2.6 points (19.0 to 21.6%) rather than 47.4's 7, and the mean miss over the
  seven spots moved from 2.6 to 3.0 points (against lz4's 7.4). It settled by item 1's rule (at most 0.8 points a round in the
  last three, 1.6% and 1.0% of play past two errors; on the 96 flops split in two halves, each loses 7.4 to 11.4 mbb/hand on
  the other's values and first in differs by 2.2 points). So item 3 stays met.

### 47.6 What went wrong with lz5, seen heads-up

lz5 took values solved at other ranges, spread them over class pairs and solved preflop once. The same recipe from values at
lz4's ranges never folds first in, on every game with a limp, and gives up 16-28 + 19-34 mbb/hand against the fixed point.
On SolvePoker's game it is 14.3 points off, worse than lz4, as lz5 is at 6-max; iterated, 2.6. So the failure is the single
step at ranges the solve doesn't bring. 40.7 found that values at the solve's own ranges pay the aggressor still more and
took that to mean iterating would move away from the published solves. Heads-up it moves toward them, because the ranges
move in answer. On Pio's game the one step is slightly nearer over the five spots (5.9 against 7.2), by the two rarest;
facing the 3bet it is 8.5 off where the fixed point is 1.7.

### 47.7 The bar (GAP_PLAN, set before the pilot reported)

1. **Settles: met at round 38, missed at round 22.** At most 0.8 points a round (bar 2) and 2.3% of play past two errors
   (bar 5%).
2. **The independent solve: first half met through its named cause, second half missed as written.** Totals differ by up to
   22 points, traced to their solve not being at a fixed point (started from it, ours leaves it). But "what either strategy
   gives up under the other's values is within the flop samples' error" isn't so: theirs gives up 6.9 ± 0.7 + 2.6 ± 0.5. It
   has the same cause, which the clause doesn't provide for. Ours gives up nothing under theirs, and the flop values
   themselves agree (47.2).
3. **Published solutions: met.** Nearer than lz4 on both (SolvePoker two-level 3.0 against lz4's 7.4, settled by item 1's
   rule; 47.5).
4. **A reason to expect better than lz5: met.** 47.6. It is a heads-up result: three-way flops and folded seats' cards have no
   part in it.
5. **Cost: met.** 47.8.

### 47.8 lz4 on Lizard's own heads-up game, and what 6-max would cost

lz4's strategy can be beaten for 353 ± 18 + 177 ± 18 mbb/hand, but gives up only 3.1 + 6.3 against the fixed point's play.
First in it plays 6.8 / 39.2 / 54.0 and the fixed point 6.5 / 42.5 / 51.0; the BB facing the open 34.8 / 48.2 / 17.0 and
43.0 / 36.4 / 20.6. The EV losses the app would show are off by 0.063bb on average over the plays either makes a tenth of the
time (0.030 first in, 0.075 facing the open, 0.30 facing a 3bet), past the app's noise allowance for 9.9%: 7.7% are good plays
it calls worse than the noise allows, 0.8% the reverse.

**6-max 100bb**, 5% rake capped at 3bb, under lz4 (`sixc.py` in the run folder):

| | Charts' raise sizes (what Practice and Analyze grade with) | The tree's own sizes (Study) |
|---|---:|---:|
| Heads-up flop nodes: single-raised / 3bet / 4bet | 15 / 141 / 118 | 15 / 141 / 465 |
| Nodes holding 99% / 99.9% of those hands | 67 / 129 | 72 / 152 |
| Three-way nodes: share of deals, of flops | 20: 1.0%, 3.8% | 20: 1.1%, 4.1% |
| lz4 on the 26 published spots | 2.85 points, 10 out | 2.08 points, 6 out |

Flops by reach (96 for the 99%, 24 for the next 0.9%, 8 for the rest) take 9,080 solves a round against 26,304 at 96 each,
with the same error at every common decision, since a pot's error counts by how often it comes up. A rare pot's own
values are 3.5 times noisier in a round, and the last strategy averages about 14 rounds of different flops.

Modal's processors took 1.0-1.65 CPU s a quick solve here and the mini 1.25-2.0; a finer 6-max solve took 20 CPU s
(single-raised), 9 (3bet) and 3 (4bet) on the mini, at most 645 MB. For 39 rounds of the charts' game that is about 115 CPU
hours, under $10 on Modal at its listed price (an estimate: no 6-max solve has been timed there).

**Runs:** `library-build/runs/w20-hu` on the mini (`ext/` all 39 rounds, `an2/` their analysis, `an2/sides3.txt` for 47.4,
`an/` the 23-round analysis) and Modal `w20-hu` (`solvepoker2/`, `an2/solvepoker2-*` for the two-level SolvePoker check).

### 47.9 The 6-max 100bb solve: it settles, and it isn't nearer the published solves (2026-12-21)

**Answer.** Three of the five marks set before any 6-max number existed are met and two are missed, so lz4 stays, nothing is
refitted and nothing users see changes. The new solve (`lz6`) is 3.64 points from the 26 certain published spots, where the
mark was 3.32. **[M]** throughout.

`scripts/pf/pot_fixed_point.py`: 47.1's iteration on the charts' 6-max 100bb game (their raise sizes, 5% rake capped at 3bb),
from lz4's strategy. Each of the 274 heads-up flop pots is solved at its own ranges, on 32, 12 or 8 flops by how often it
comes up (96, 24 and 8 from round 23), with the finer tree in five rounds and flops no other round used in the last. Three-way
flops keep lz4's values. 39 rounds, as planned.

| Mark (GAP_PLAN, 2026-12-15) | Needed | lz6 | |
|---|---|---|---|
| 1. Settles: largest move of a spot in each of the last three rounds; most of a seat's play past two errors | under 2 points; 5% | 0.8, 0.8, 0.7; 3.6% | met |
| 2. Mean error on the 26 certain spots | 3.317 (lz4's held-out) | **3.64** | **missed** |
| 3. Spots out of tolerance; hand facts off | 10; 11 | **14**; 11 | **missed** |
| 4. Hands out of order facing a 3bet | 3 | 0 | met |
| 5. What it can be beaten for, all six seats, held out | 260 (a tenth of lz4's 2,598 ± 86) | 39.9 ± 1.3 mbb/hand | met |

Mark 4 had no figure in it: lz4 has 3 after the 700 iterations the marks were measured at and 4 in its stored file. It was
fixed at 3 while round 15 was running.

**Where it misses.** Mean error in points, and spots out. lz4 is its stored file here (2.92 points and 11 out in all; 2.85 and
10 at 700 iterations):

| Spots | lz4, fitted to them | lz4, held out | lz6, fitted to nothing |
|---|---:|---:|---:|
| First in (7) | 1.18, 3 out | 2.09 | **1.07**, 0 out |
| Facing an open (12) | 1.67, 3 out | 1.47 | 2.12, 9 out |
| Facing a 3bet (7) | 4.94, 5 out | 5.84 | 6.23, 5 out |
| The three where a blind's 3bet is 12bb there and 10bb here | 6.51, 3 out | 6.83 | 10.65, 3 out |
| The other 23 | 2.17, 8 out | 2.58 | 2.17, 11 out |

- **The mean error is lost on one raise size.** CO against the BB's 3bet, and BTN against the SB's and the BB's, are 15 to 16
  points off: lz6 folds 53 to 59% where the published solves fold 68 to 76%. They 3bet to 12bb and the charts' game to 10bb,
  a cheaper call (18.5 found the same three on lz2). Without them the two models tie at 2.17 points. How much of the 15
  points the size explains isn't measured.
- **The spots out are not.** Without those three 11 are still out, over the mark of 10. Nine face an open. In five of them the
  blinds and the BTN 3bet a CO, BTN or SB open 2.5 to 4.3 points too often. The other four are cold calls of a UTG open: the HJ,
  CO and BTN make them 0.2, 0.6 and 1.6% of the time where the published solves have 2.1, 2.9 and 4.6%. On the
  last eight rounds' values the cheapest such call loses 0.05bb (SB) to 0.15bb (HJ). A cold call is where the kept three-way values
  count most, but they turned out not to be the cause (47.10).
- Both splits were made after the result, so they change no mark.
- **The flop sample doesn't decide it.** The preflop answers to each half of the last round's flops alone are 3.41 points
  (12 out) and 3.84 (16 out), both past the mark, and every round looked at from the 23rd on is 3.56 to 3.68 with 13 to 15 out.
- **The rake probably doesn't either.** 21 of the 26 are at a 4bb cap (5 state none); lz4 is 2.84 at that cap and 2.85 at this
  one. lz6 wasn't run at it.

**Hand by hand it is nearer.** Against PokerData's 6-max 100bb solve (15 spots of the opener facing a 3bet; rake capped at 0.5bb,
the blinds' 3bets 11.5 and 12.5bb; local only) the share of a hand played differently is 20.5 points against lz4's 25.7,
nearer on 13 of the 15, with the totals 7.4 points off against 8.8. This wasn't a mark.

**What the two give up.** In place of lz6's own play at a table of lz6, lz4's loses 0.9 (UTG) to 8.3 (BB) mbb/hand a seat,
22.8 ± 0.9 over the six. lz6's in lz4's place gains 23 to 45 a seat, 177 ± 3. So lz6 is the better strategy of this game as
modelled here, and the published spots don't show it to be nearer the real one.

**What a switch would have changed.** Of plays at common decisions, made half as each model plays, 6.9% would be graded
differently and 0.4% cross between right and an error: first in 4.0 and 0.2%, facing an open 9.5 and 0.6%, facing a 3bet 12.7
and 1.0%.

**Cost.** $11.20 on Modal: 5.5 hours of a 32-core container, $0.6 of it on a first round thrown away. Modal's bill has the same
$2.03 an hour. 47.8's estimate was under $10. At most 1,578 MB a process, on the finer tree.

**Two faults found on the way**, both in new code: a range trimmed to exactly as many combos as the flop solver has buckets came
back unsolved (it is now solved in numpy, and equals the core's to 1e-4), and a hand that blocks the whole other range had an
infinite value (now none). A run stops at a value that isn't finite.

**Runs:** Modal `w20-6max-run` (`run/round*.npz`, `run/cost.json`) and `w20-6max/lz4-b` (the held-out marks). `pot_fixed_point.py
report --dir run --marks marks.json` prints the marks.

### 47.10 Why lz6 calls an open so rarely: the calls are nearly worth it, and none of the suspects is the cause (2026-12-22)

**Answer.** The published solves' calls lose very little in our game: playing them as often as they do would cost lz6's game about
1.6 mbb a hand dealt over the five spots, and 0.2 mbb for the BTN facing a UTG open. A flop share about 1.5% of the pot higher for the
caller would bring them back. That is a small systematic error in our flop values or in theirs, and nothing here says whose.
Three-way flops, the candidate 47.9 named, are not it. They were paid wrongly, and solving them cures the big blind's calls
behind, but the first caller's calls stay where they were. lz4 stays. **[M]** throughout.

**Three-way flops solved** (`scripts/pf/three_way_flops.py`: the ten commonest pots, 87% of lz6's three-way flops, 192 flops each
with the 3-player solver; 16 hand buckets on the turn and river). lz6 kept lz4's formula for them, which takes a hand's equity against each
opponent and a fixed factor for the seat. Shares of the pot, each over its seat's range:

| Pot | At | Opener: solved, formula | Caller | BB behind |
|---|---|---|---|---|
| UTG, BTN, BB | lz6's ranges | 0.327, 0.323 | 0.398, 0.373 | **0.160, 0.190** |
| | the second run's last round | 0.311, 0.308 | 0.355, 0.355 | 0.236, 0.220 |
| BTN, SB, BB | lz6's ranges | 0.349, 0.324 | 0.331, 0.332 | **0.180, 0.213** |
| | the second run's last round | 0.319, 0.315 | 0.338, 0.324 | 0.235, 0.230 |

The formula paid the BB for calls it shouldn't make, so it called behind twice as often as it should. Once it calls less, its range is
stronger, its real share goes up and the formula is within 0.026 of the pot of it, for every seat of the ten pots.

**A second run** went on from lz6 with these pots solved at each round's own ranges as well (21 rounds; the marks are 47.9's, set
in `GAP_PLAN.md` before it). One preflop solve with the first set of three-way values had put the SB's calls of a BTN open right (5.8%).
That didn't last: it paired a BB that had tightened with the shares it left when it was loose.

| Calls, % of hands | Published | lz6 | One re-solve | Second run, 6 rounds in (steps of a half) | **Its last round** |
|---|---:|---:|---:|---:|---:|
| SB, BTN open | 4.7 | 0.4 | 5.8 | 3.0 | **0.6** |
| HJ, UTG open | 2.1 | 0.2 | 0.6 | 2.1 | **0.4** |
| CO, UTG open | 2.9 | 0.6 | 1.0 | 2.4 | **0.9** |
| BTN, UTG open | 4.6 | 1.6 | 2.2 | 3.8 | **1.7** |
| SB, UTG open | 4.1 | 2.5 | 1.9 | 2.9 | **2.3** |
| BB behind a BTN open and SB call (reference uncertain) | 16.1 | 33.4 | 22.5 | 17.2 | **17.4** |
| Mean error on the 26 spots, points; spots out; hand facts off | | 3.64; 14; 11 | 3.76; 13; 12 | 3.65; 11; 10 | **3.70; 13; 12** |

Its marks: 1 missed by a hair (moves of 1.9, 1.4 and 1.2 points; 5.04% of play past two errors where 5% was the most allowed), 2 missed
(3.70 points against 3.317), 3 missed (13 out against 10; 12 facts against 11), 4 met (0), 5 met (54.4 ± 1.1 mbb/hand against 260).

**What the missing calls cost** (the second run's last round, values from its last five rounds' flops; the cheapest hands added until each
spot calls as often as published):

| Spot | Comes up, % of hands | Cost each time, mbb | Cost a hand dealt, mbb | Loss of the calls added, bb |
|---|---:|---:|---:|---|
| SB, BTN open | 20.1 | 4.3 | 0.87 | 0.08 to 0.12 |
| HJ, UTG open | 17.6 | 2.0 | 0.35 | 0.11 to 0.13 |
| CO, UTG open | 16.1 | 1.3 | 0.20 | 0.02 to 0.09 |
| BTN, UTG open | 14.6 | 1.3 | 0.19 | 0.02 to 0.07 |
| SB, UTG open | 13.0 | 0.2 | 0.03 | 0 to 0.05 |

- With everyone else's play and the flop values held. The flop sample's error on one such call is 0.01 to 0.05bb: the cheapest calls of a UTG
  open (the BTN's 99, TT, JJ, 88, AJs and ATs, the CO's AJs and AQs, all but one of the SB's) are within two errors of even. The rest lose, by our
  values, and so do all of the HJ's and of the SB's facing a BTN open.
- Of the hands nearest to a call, 72% of the SB's facing the BTN and 50% of the BTN's facing UTG lose to a 3bet, not to a fold: TT,
  AQo, ATs, 99. So what a 3bet is paid matters as much as what a call is.
- Paying every such caller more, on lz6's values with the three-way flops solved: with 0.10bb a call all four calls of a UTG
  open are inside the published tolerance (1.3, 2.2, 4.0, 3.6%), and 0.15bb is too much (6.0% for the BTN). The mean error doesn't improve (3.85
  and 4.10 points), so this isn't what keeps lz6 from its marks.

**Noise makes calls.** Both runs call more while the step is a half (the BTN 2 to 5% facing UTG) and lose the calls as averaging takes each round's
flop noise out. A published solve on a sample of flops, stopped at some distance from equilibrium, could hold such calls too.
That is a guess: the sources give neither the hands' EVs nor their accuracy.

**Not the cause**
- Rake: the published solves are at a 4bb cap and this game at 3bb, which favours calling here.
- 3bet sizes: the seats in position 3bet to 7.5bb in both. The blinds' is 10bb here and 12bb there. On lz4 that moves the SB's calls 0.3
  to 0.9 points.
- Squeezes: the BB squeezes a BTN open and an SB call 15.2% (lz6 17.1), the one uncertain reference 12.7%. That can cost the SB's
  calls something and not the BTN's of a UTG open, which the BB squeezes 6.6%.
- UTG's answer to the BTN's 3bet: fold, call, raise 55, 23, 22 at lz6 and 51, 28, 21 in the second run against 57, 24, 19 published. The
  second folds less, which makes a 3bet worth less and a call relatively more, and the calls are as rare.
- The small flop tree: the finer one gives the caller 0.7% of the pot less and the 3bettor 0.6% more, which would widen the gap.

**What would settle it:** a published 6-max solve with its EVs, to compare what a call and a 3bet are worth hand by hand. Another run of ours wouldn't.

**A mistake in the second run.** Its first plan went back to steps of a half for most of 13 rounds, and what its strategy could be beaten for grew
from 27 to 464 mbb/hand by round 43. It was changed after round 44 to falling steps, with the published spots of rounds 39 to 43 already read (3.53 to 3.78
points); the marks were not touched.

**Cost.** $11.41 for the second run (5.6 hours of a 32-core container), about $2 for the 192 flops of each pot and $0.5 for the bonus solves.
**Runs:** Modal `w20-tw` (`tw/out`, `run3/round*.npz`, `run3/three*.npz`, `run3/cost.json`).

## 48. Real final tables (W23): what's in, what was left out, and the engine's blinds and antes against the ones posted (2026-12-15)

The Tournaments page lists 17 real tournaments' last tables, each opening in Study or Practice with the preflop of its
first hand stored in prize equity. The record is `web/src/features/tournaments/realTables.json`, in chips and money as the
pages give them. `realTables.ts` and `engine/pf_icm_stored.py` (`REAL_SET`) each turn it into big blinds.

### 48.1 The rule and the tables

**The rule, the same for every table.** A table is in only if all of these hold. Nothing is assumed for one that misses.

1. Its live report gives every seat's chips in seat order, the blinds and ante, and the prizes of the places left.
2. The report's first hands, or a plain statement, put the button in one seat for hand 1, and nothing in them contradicts
   it. The positions used are in the record (`hands`).
3. The chips add up to the entries' starting stacks within 0.5%.

The seats are positions; no player is named. The prizes are the ones posted, whatever a deal paid later (deals were made at
EPT Prague 2026, Barcelona 2025 and 2024, Monte Carlo 2023, SCOOP 74-H and the Stadium Series). Every page is
PokerNews's live report of the day, read 2026-12-15, and the page links it. **[V]**

| Table | Left | Average (shortest to deepest), bb | Blinds, ante | Source | Nodes | mbb/hand a seat |
|---|---|---|---|---|---|---|
| WSOP Main Event 2026 | 9 | 41 (15 to 129) | 1M/1.5M, BB ante | [day 9](https://www.pokernews.com/tours/wsop/2026-wsop/2026-wsop-main-event/day9/?rsort=1) | 2,807 | 0.07 |
| WSOP Main Event 2025 | 9 | 40.6 (14.8 to 67.6) | 800k/1.6M, BB ante | [day 9](https://www.pokernews.com/tours/wsop/2025-wsop/event-81-10000-wsop-main-event/day9/?rsort=1) | 3,525 | 0.04 |
| WSOP Main Event 2024 | 9 | 42.1 (11.4 to 89.8) | 800k/1.6M, BB ante | [day 9](https://www.pokernews.com/tours/wsop/2024-wsop/event-81-10000-wsop-main-event/day9/?rsort=1) | 2,770 | 0.04 |
| WSOP Main Event 2023 | 9 | 55.8 (16.5 to 120) | 600k/1.2M, BB ante | [day 9](https://www.pokernews.com/tours/wsop/2023-wsop/main-event/day9/?rsort=1) | 3,288 | 0.05 |
| WSOP Main Event 2019 | 9 | 57.2 (20.1 to 177) | 500k/1M, BB ante | [day 8](https://www.pokernews.com/tours/wsop/2019-wsop/main-event/day8/?rsort=1) | 2,705 | 0.10 |
| WSOP Europe Main Event 2025 | 8 | 33 (6 to 53.6) | 125k/250k, BB ante | [day 5](https://www.pokernews.com/tours/wsope/2025-wsop-europe/event-14-10350-main-event/day5/?rsort=1) | 1,569 | 0.15 |
| EPT Paris Main Event 2026 | 7 | 42.1 (13 to 150) | 100k/150k, BB ante | [day 6](https://www.pokernews.com/tours/ept/2026-pokerstars-ept-paris/5300-main-event/day6/?rsort=1) | 1,224 | 0.04 |
| EPT Monte Carlo Main Event 2026 | 8 | 30.3 (18.4 to 58) | 50k/125k, BB ante | [day 6](https://www.pokernews.com/tours/ept/2026-pokerstars-ept-monte-carlo/5-300-main-event/day6/?rsort=1) | 1,482 | 0.06 |
| EPT Prague Main Event 2026 | 5 | 79 (17.4 to 203) | 50k/100k, BB ante | [day 6](https://www.pokernews.com/tours/ept/2026-pokerstars-ept-prague/5300-ept-main-event/day6/?rsort=1) | 2,429 | 1.70 |
| EPT Barcelona Main Event 2025 | 6 | 40.9 (30.5 to 58.9) | 125k/250k, BB ante | [day 7](https://www.pokernews.com/tours/ept/2025-pokerstars-ept-barcelona/5-300-main-event/day7/?rsort=1) | 5,869 | 0.82 |
| EPT Monte Carlo Main Event 2024 | 7 | 34.5 (12.7 to 76.7) | 100k/150k, BB ante | [day 6](https://www.pokernews.com/tours/ept/2024-pokerstars-ept-monte-carlo/5-300-ept-main-event/day6/?rsort=1) | 794 | 0.03 |
| EPT Barcelona Main Event 2024 | 6 | 39.5 (21.1 to 60.6) | 125k/250k, BB ante | [day 7](https://www.pokernews.com/tours/ept/2024-pokerstars-ept-barcelona/5-300-ept-main-event/day7/?rsort=1) | 4,186 | 0.79 |
| EPT Monte Carlo Main Event 2023 | 6 | 54.9 (34.2 to 82.7) | 50k/100k, BB ante | [day 6](https://www.pokernews.com/tours/ept/2023-pokerstars-ept-monte-carlo/5-300-ept-main-event/day6/?rsort=1) | 6,236 | 0.89 |
| SCOOP 74-H Main Event 2020 | 9 | 56.4 (15.3 to 128) | 150k/300k, 37,500 each | [day 4](https://www.pokernews.com/tours/scoop/2020-pokerstars-scoop/74-h-main-event/day4/?rsort=1) | 3,487 | 0.04 |
| SCOOP 96-H Main Event 2nd Chance 2020 | 9 | 51.7 (14.8 to 104) | 125k/250k, 32,500 each | [day 3](https://www.pokernews.com/tours/scoop/2020-pokerstars-scoop/scoop-96-h/day3/?rsort=1) | 3,313 | 0.03 |
| SCOOP 44-H Sunday High Roller 2020 | 9 | 52.4 (13 to 121) | 70k/140k, 17,500 each | [day 2](https://www.pokernews.com/tours/scoop/2020-pokerstars-scoop/44-h/day2/?rsort=1&page=4) | 3,188 | 0.03 |
| Stadium Series High Grand Final 2020 | 9 | 53.9 (14.2 to 169) | 250k/500k, 62,500 each | [day 3](https://www.pokernews.com/tours/pokerstars-stadium-series/2020-pokerstars-stadium-series/stadium-series-grand-final-high-5200-nlhe-8-max-5/day3/?rsort=1) | 1,918 | 0.05 |

Nodes and distance from equilibrium are the stored solve's (48.2). A BB ante is one big blind, put in by the big blind. The
9-left tables start at the final table's first hand; the WSOP Europe and EPT ones at the last day's first hand,
with the players left that the table shows.

The chips on each table are within 0.13% of entries times the starting stack. That stack is stated on the pages for nine
of the live events, and is the round number the count gives for WSOP 2026 and 2023, EPT Monte Carlo 2026 and 2024 and the
four online. The button rests on one reported position at EPT Monte Carlo 2024, SCOOP 96-H and the Stadium Series, on both
blinds of one hand at EPT Prague 2026, and is stated at SCOOP 74-H. The others have two or more that agree.
`realTables.test.ts` checks each table against a second copy of its figures typed from the pages, its chips against its
field, its button against every position reported, and its source; `test_pf_icm_stored.py` checks the engine's spot against
the record. **[V]**

**Left out.**

| Why | Tables |
|---|---|
| The report doesn't fix the button of hand 1 | EPT Paris 2024 and 2023, Prague 2025, 2024 and 2023, Barcelona 2022; WSOP Europe 2026, 2024 and 2023; WSOP Paradise 2025 and 2024; WSOP Main Event 2015; SCOOP 2020 17-H, 24-H, 52-H, 57-H, 79-H and 105-H |
| Its reported positions, or two published seat orders, contradict each other | PSPC 2023; SCOOP 2020 74-M |
| The stacks add up to 1.5% more than the chips in play | WSOP Main Event 2021 |
| The last day began with 10 left, over the engine's 9 | WSOP Main Event 2022 |
| No seat-by-seat chip table was found | WSOP Main Event 2018, 2017 and 2014; EPT Barcelona 2023; SCOOP 2020 74-L, 2021, 2022 and 2025; WCOOP 2026; WSOP Online 2020; GGPoker Super MILLION$ 2020 and 2021; WPT Online 2021; partypoker MILLIONS Online 2021 |
| Blinds or button not all published | The WPT tables looked at |
| Not at its final table on the day read | WSOP Paradise 2026's Super Main Event |
| Not looked into | Bounty (PKO) events; Omaha isn't this game |

None of the 17 was refused by the engine: 5 to 9 players, stacks of 6 to 203bb, antes of 0.11 to 0.2bb a seat.

### 48.2 The stored solves

Built on the mini (`library-build/runs/w23-real`, frozen at 683bba43, `build_stored.py all --missing --set real --jobs 2`
under `heavy`, 1,500 iterations each): all 17, none failed, 50,790 nodes, 31 minutes of solving, 324 KB. They sit
0.05 mbb/hand a seat from equilibrium at the median and 1.70 at most (EPT Prague 2026, 5 left; its worst seat 6.0). These
are the solver's own count, as every such figure in this section is: per hand dealt they are more by section 49's factor for
the number of players, 1.37 at 5 (so Prague's is 2.3) to 1.88 at 9. The
stored set is now 3,612 spots and 29.4 MB, all under their games' keys (`pfIcmBuilt.json` `[[0,3611]]`). **[M]**

The model is the stored tournament solves' own (the calibrated class-level model in prize equity, sections 20 and 44), with
its errors: approximate, and labelled so. Prizes are kept in the event's money, as scaling every prize by the same factor
changes nothing (a table's prizes times 12,345.67 gave the same stored bytes). Other spots at these tables are solved on
demand, as any tournament's.

### 48.3 The blinds and antes as posted

The stored game differs from the table in two ways. A big-blind ante is taken as each seat's share of 1bb, as every
tournament spot here is, where the big blind alone put it in. And the small blind is always 0.5bb, where four of the tables
had another: 0.67bb at WSOP 2026, EPT Paris 2026 and EPT Monte Carlo 2024, 0.4bb at EPT Monte Carlo 2026. The page says both,
the second beside the table it's about. `scripts/pf_icm/real_as_posted.py` solves each of the 13 tables with a big-blind
ante as it was posted, 1,500 iterations as the stored ones, and the four also with only the small blind changed.

**The shared ante changes next to nothing.** At the nine tables whose small blind was half the big one:

| Table (small blind 0.5bb) | First-in shares moved, points: mean, most | Stored strategy from equilibrium in its own game, and in the one posted, mbb/hand a seat |
|---|---|---|
| WSOP Main Event 2025 | 0.05, 0.28 | 0.04, 0.06 |
| WSOP Main Event 2024 | 0.14, 0.65 | 0.04, another tree |
| WSOP Main Event 2023 | 0.11, 0.36 | 0.05, 0.07 |
| WSOP Main Event 2019 | 0.18, 0.51 | 0.10, 0.17 |
| WSOP Europe Main Event 2025 | 0.23, 1.12 | 0.15, 0.26 |
| EPT Prague Main Event 2026 | 0.15, 0.26 | 1.70, another tree |
| EPT Barcelona Main Event 2025 | 0.12, 0.24 | 0.82, 0.87 |
| EPT Barcelona Main Event 2024 | 0.32, 0.60 | 0.79, 0.86 |
| EPT Monte Carlo Main Event 2023 | 0.66, 1.64 | 0.89, another tree |

The most any seat's first-in share moves is 1.6 points (EPT Monte Carlo 2023), and the stored strategy gives up at most 0.10
mbb/hand a seat more in the posted game than in its own. An ante is dead money whoever puts it in; what's left is the big
blind having 1bb less behind and the others their share more. At four of the 13 that moves a raise size across the line where it
becomes a jam, so the two trees differ (by 2 to 294 nodes) and only the shares are compared. **[M]**

**Another small blind changes the small blind's own range.** At the four:

| Table | Small blind | Its first-in share: stored, as posted | The other seats moved, points: mean, most | Stored strategy from equilibrium in the game posted, mbb/hand a seat |
|---|---|---|---|---|
| WSOP Main Event 2026 | 0.67bb | 86.7%, 97.7% | 0.58, 2.56 | another tree; 0.76 with only the small blind changed |
| EPT Paris Main Event 2026 | 0.67bb | 84.6%, 100.0% | 0.71, 1.46 | 1.18 |
| EPT Monte Carlo Main Event 2026 | 0.40bb | 89.1%, 80.1% | 0.60, 1.31 | 0.93 |
| EPT Monte Carlo Main Event 2024 | 0.67bb | 74.4%, 96.1% | 0.36, 0.90 | 1.64 |

The small blind plays 11 to 22 points fewer hands first in than it should where it posted 0.67bb, and 9 points more where it
posted 0.4bb. The other seats move by about half a point on average. The page says which way beside each of the four.
Modelling it would take a small blind in the request, the key and the page's setup, for four tables; left undone. **[M]**

The four online tables had an ante from every seat, as the engine plays it; three of them 0.125bb, played as 0.13bb (antes are
kept to 0.01bb), said beside them and not measured.

**Found on the way: an ante paid by the big blind alone was priced wrongly.** `engine/pf_icm.py`'s `outcome` split a pot by each
seat's chips in, ante included. With equal antes that's right. With the whole ante in the big blind's chips it made a side
pot of it, which came back to the big blind at every flop and showdown. At the one table the first run finished (WSOP 2026)
the seats before the blinds opened 2 to 7 points less for it. The ante is now dead money in the main pot where the seats' antes
differ; where they're equal the code is as it was. Nothing shipped was affected: `pf_icm_study.spec_of` gives every seat the
same ante, in every stored spot and every spot solved on demand. `test_pf_icm.py`
(`test_an_ante_is_dead_money_whoever_puts_it_in`) holds the two ways to put the same antes in to the same solve, to 1e-9.

**Runs.** On the mini, `library-build/runs/`: `w23-real` (the stored solves; its as-posted half was stopped, as it priced the ante
wrongly) and `w23-posted` (frozen at b2938a17: 17 games, 18 minutes of one core, 0.58 GB at most).

## 49. The preflop solves' distance from equilibrium, per hand dealt (2026-12-15)

**[M]** `pf_game.py`'s `exploitability()` and `values()` add a seat's gain over every pair of classes with the deals that share
a card worth 0, and don't divide by the share of deals left: 1,225 of 1,326 for each opponent (checked on the engine's own
root reaches: 0.92383 heads-up, 0.67292 at 6-max). So each figure is that share of the gain per hand dealt:

| Players | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| The solver's figure is this share of the true one | 0.924 | 0.853 | 0.788 | 0.728 | 0.673 | 0.622 | 0.574 | 0.531 |
| Multiply by | 1.08 | 1.17 | 1.27 | 1.37 | 1.49 | 1.61 | 1.74 | 1.88 |

- **The app** shows the distance per hand dealt since this date (`provenance.ts` `perHandDealt`: the badge, the solve's
  progress, its target). Before it, 6-max games were shown a third too close to equilibrium.
- **This document's** "mbb/hand a seat" figures for preflop solves (tournaments' too) are the solver's own, as are
  `TARGET_MBB` and the stored files' headers: 1.5 there is 2.23 per hand dealt at 6-max.
- **Unchanged:** every stored strategy, every EV and frequency, and every grade. An EV at a decision is already divided by
  the deals it counts. Comparisons between models at one number of players keep their order.
- An answer saved before this date keeps the figure it was saved with.

## 50. Preflop grades at unequal stacks: the seats still to act, and the seats that folded first (W24, 2026-12-15)

After W19 half of a 6-max import's preflop decisions still each asked for a game of their own, because some seat's stack
was more than 15% from any one depth (46.4). A stack counts for less when its seat hasn't played yet, and for almost
nothing once it has folded. This section measures both and says what's shipped.

### 50.1 What a decision is read at now

In order (`web/src/features/analyze/grading.ts` `pfDepthAt`, `web/src/grading/pfTable.ts`), each stack taken as no deeper
than the deepest other still in:

1. **Every seat still in within 15% of one depth:** the stored game at that depth, as before (18.12).
2. **Else, with no ante and no straddle, at 40bb or more:** the depth nearest what you can play for, which is your stack or,
   if less, the deepest of the seats that put chips in by choice (first in, the deepest of the seats still to act).
   - You, and each of those seats as far as it can play with you, are within 15% of it, and none of them has over twice it.
   - Every seat still to act has 40% of it to 2.5 times it.
3. **Else the hand's own game,** solved in this browser at its own stacks.

With raises off the charts' sizes, 1 and 2 are solved in this browser at that depth and those sizes (section 46).

**The seats that folded first are left out.** At 6 players or fewer, with no ante or straddle, a hand folded to the cutoff
is the 4-max game of the four seats left: same blinds, positions and sizes, and a tree about a tenth of the size. Three
seats are kept at least. A game solved at the hand's own stacks did this only where four seats or fewer were left (50.4);
since section 51.5 it does with five too.

**What the grade says.** A grade read by rule 2 names each seat read at a stack it doesn't have: "read against the stored
100bb game, the nearest your stacks: you have 100bb effective, and the SB (62.4bb, still to act) is read there as if at
100bb". One with seats left out adds "read at the 3-handed game left after the UTG, the HJ and the CO folded first,
without the little their folds say of the cards left". Neither is called a solve of the hand's own stacks. A chart grade
kept from before because "the stacks are too far" is asked again once.

### 50.2 How it was measured [M]

`scripts/pf/own_stacks.py`. Tables are drawn as 46.4's sets draw stacks (40% at 100bb, the rest 35 to 230bb), and some with
one or two seats at 8 to 35bb besides. Each is solved at its own stacks as the browser solves it (1.5 mbb/hand a seat by
the solver's count). 6,000 hands a table are played on that game, the other seats by the charts, the hero in half of them
by the charts and in half every option evenly. Each decision is graded on that game and on the one it would be read at.

| Tables | Site-like 6-max | 6-max with short stacks | Site-like 9-max | Decisions | Used for |
|---|---:|---:|---:|---:|---|
| Choose (seed 20261216) | 16 | 6 | 4 | 156,089 | picking the rule |
| Confirm (seed 20261217) | 36 | 12 | 16 | 384,167 | checking it |

Rules 1 to 3 and their limits were fixed on the first set before the second was opened. On the second, two parts missed
the bar and were taken out (50.4); nothing was loosened or tuned on it. **The bar:** two grades or more apart on at most 1%
of decisions, and a false Mistake (Mistake or worse where the hand's own game says Correct or better) on about 0.25% at
most, on each kind of table.

### 50.3 What's shipped [M]

Choose set / confirm set, as the page reads them:

| Read | Tables | Decisions | Same verdict | Two grades or more apart | False Mistake | Mean \|loss difference\| (% of pot) |
|---|---|---:|---:|---:|---:|---:|
| 1. Every seat near one depth | all | 49,312 / 132,116 | 96.6 / 96.7 | 0.08 / 0.11 | 0.03 / 0.05 | 0.42 / 0.42 |
| | site-like 6-max | 40,118 / 100,491 | 97.0 / 97.2 | 0.05 / 0.07 | 0.02 / 0.03 | 0.40 / 0.38 |
| | 6-max with short stacks | 6,044 / 14,928 | 94.6 / 94.7 | 0.15 / 0.18 | 0.03 / 0.11 | 0.45 / 0.52 |
| | site-like 9-max | 3,150 / 16,697 | 95.6 / 95.4 | 0.35 / 0.26 | 0.25 / 0.12 | 0.69 / 0.51 |
| **2. Seats still to act at other stacks** | all | 60,017 / 170,762 | 97.1 / 96.9 | **0.15 / 0.16** | **0.04 / 0.07** | 0.41 / 0.51 |
| | site-like 6-max | 42,074 / 101,273 | 97.5 / 97.3 | 0.10 / 0.10 | 0.03 / 0.04 | 0.34 / 0.37 |
| | 6-max with short stacks | 4,080 / 9,976 | 96.0 / 97.5 | 0.05 / 0.09 | 0.05 / 0.06 | 0.44 / 0.44 |
| | site-like 9-max | 13,863 / 59,513 | 96.1 / 96.1 | 0.35 / 0.28 | 0.08 / 0.12 | 0.61 / 0.74 |
| | first in | 38,466 / 107,720 | 98.1 / 97.9 | 0.06 / 0.03 | 0.00 / 0.00 | 0.21 / 0.23 |
| | facing a raise or a limp | 21,551 / 63,042 | 95.2 / 95.2 | 0.31 / 0.39 | 0.13 / 0.18 | 0.77 / 0.97 |
| **3. Own stacks, three or four seats left** | all | 12,997 / 20,111 | 98.5 / 98.0 | **0.05 / 0.06** | **0.04 / 0.02** | 0.25 / 0.32 |
| | site-like 6-max | 4,925 / 4,885 | 98.5 / 98.3 | 0.06 / 0.02 | 0.06 / 0.02 | 0.35 / 0.49 |
| | 6-max with short stacks | 8,072 / 15,226 | 98.5 / 97.9 | 0.04 / 0.07 | 0.02 / 0.02 | 0.19 / 0.26 |

- **Rule 2 reads about as closely as rule 1 does,** and within 46.3's grid (0.15 to 0.24% two grades apart at 6-max). Of the
  confirm tables with over 200 decisions of it, the worst has 0.43% two grades apart; the worst four are 9-max.
- **Most of what's left is the solves themselves.** On the confirm set each hand's own game was also run on to 5,000
  iterations. Against that, rule 2 is two grades off on 0.09% and the hand's own game as the browser stops it on 0.10%. So
  a nearer read would gain little. (Both run on from one start, so a fault they share doesn't show.)
- The games read couldn't grade 0.4 to 1.8% of these decisions: under rule 1 mostly a raise or an all-in over 10% off the
  game's, under rule 2 mostly a move the solve never learned. Those get the charts or a game at their own sizes, as before.

### 50.4 What was tried and left out [M]

| Tried | Decisions | Same verdict | Two grades or more apart | False Mistake | Why it's out |
|---|---:|---:|---:|---:|---|
| **You short (under 40bb), others deeper**, 6-max with short stacks | 3,101 / 8,408 | 95.6 / 90.7 | 0.29 / **1.25** | 0.06 / **0.48** | passed on 6 tables, missed on 12 |
| ... facing a raise or a limp | 1,275 / 4,199 | 94.3 / 90.5 | 0.55 / 0.83 | 0.08 / **0.55** | |
| ... first in | 1,826 / 4,209 | 96.5 / 90.9 | 0.11 / **1.66** | 0.05 / **0.40** | |
| **Own stacks, five seats left**, 6-max with short stacks | 9,464 / 19,115 | 96.8 / 96.4 | 0.10 / 0.41 | 0.03 / **0.33** | false Mistakes, below |
| ... site-like 6-max | 25,418 / 57,272 | 97.7 / 97.7 | 0.06 / 0.05 | 0.02 / 0.02 | passes; splitting it off now would be choosing on the confirm set |
| **9-max, the seats that folded first left out**, own stacks, three to eight seats left | 17,867 / 71,779 | 87.6-95.0 / 88.0-94.6 | 0.60-**1.57** / 0.87-**1.72** | 0.16-**0.67** / 0.15-**0.51** | misses on both sets |
| ... at the stored depth, rule 2 | 10,127 / 45,012 | 93.2 / 93.2 | 0.86 / 0.94 | 0.29 / 0.34 | |

- **A short stack facing deeper ones keeps its own game.** This is the line a small local test had at 2.0%. Six tables made
  it look fine and twelve didn't, so it isn't read at a stored depth. Nor is anyone else where the pot can be played for
  under 40bb only, unless every seat is within 15%.
- **Five seats left, short and deep stacks together.** In 3 of the 18 short-stack tables' 5-max games (all on the confirm
  set) one seat never 3bets after an open, not even with aces; on one, aces make 2.9bb by the 3bet and 5.9bb by the call.
  Ace-king's 3bet is a Blunder there and Best in the hand's own 6-max game. Running one of them on from 200 to 2,000
  iterations didn't bring the 3bet back. So with one fold out the whole 6-max game was solved. Section 51 found the cause
  and cured it, and the 5-max game is read since (51.5).
- **Some games at a hand's own stacks have that fault too, and had it before this section.** In 3 of the 18 short-stack
  tables' own 6-max games the seat after a UTG open never 3bets, and gets a Mistake or worse for it with queens, kings,
  aces or ace-king suited. None of the 52 site-like 6-max tables showed it, nor any stored game read here. The check for
  untrained moves (18.9) misses it, since it asks that the strongest hand lose 0.5bb against folding, and aces still win a
  little. It wasn't fixed here: a good 3bet at a table with a stack under 35bb could be graded a Blunder. **Fixed in section
  51** for every game solved in the browser.
- **7 to 9 players** keep every seat, folded or not.
- Tried on the choose set alone, never opened on the other: seats still to act under 40% of the depth (30 to 40%: 0.94% two
  apart facing a raise, 1.25% at 9-max; 20 to 30%: 2.36%), over 2.5 times it (0.52% first in, 0.28% false Mistakes), and
  a seat in the pot at 2 to 2.5 times it (0.75%, 0.34%).

### 50.5 Coverage [M]

46.4's three generated sets, imported on the built site in headless Chromium on the Mac mini
(`scripts/qa/pf_import_browser.mjs`), at the default 15 minutes: main before this change, then with it, one after the other.

| Hands | Preflop decisions | By EV before | By EV now | Decisions that need a game of their own stacks, before → now | Games solved | Read with a seat as if at the depth | Seats that folded first left out | Run time |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 6-max (300 hands) | 310 | 146 (47%) | **247 (80%)** | 150 → 31 | 9 of 168 → 39 of 86 | 101 | 83 | 914 → 939 s |
| 9-max (120) | 125 | 62 (50%) | **111 (89%)** | 71 → 18 | 25 of 85 → 27 of 38 | 51 | 0 | 883 → 871 s |
| Heads-up (80) | 85 | 85 (100%) | **85 (100%)** | 0 → 0 | 11 of 11 → 11 of 11 | 0 | 0 | 20 → 18 s |

- **Most of a 6-max or 9-max import is graded by EV in one default run now.** The decisions that need a game of their own
  are counted with the page's own rule on the same hands.
- The mini was running other jobs, more of them during the 6-max runs, so the counts move with its load. 46.4's 47 of 125
  at 9-max was its 15 minutes by estimated times; the browser here got further in its own.
- **What still waits** is mostly games for one decision each, at the hand's own stacks or sizes. The next run goes on with
  them.
- **Two 9-max games ran out of the browser's memory** after a dozen others, which left Python's own error in the grade's
  reason and kept later runs from trying them again. The reason is in words now and the next run asks again
  (`grading/pfDemand.ts`); whether a fresh tab has room for them wasn't tried.

### 50.6 The two of 46.4's 66 that weren't graded by EV

Asked again natively (`library-build/runs/w24-stacks`): 64 of the 66 by EV again, and the same two not. In one the hijack
calls a 3bb UTG open and then another call comes behind; the other faces the hijack's raise to 14.58bb. Both are lines the
solve rarely plays, whose EVs it calls rough, and a rough EV isn't graded against. The grade already says so in its reason
("This is a line the solve rarely plays, so its EVs here are rough"), so nothing was added.

### 50.7 Not established

- **The stacks are generated**, as 46.4's are: the shares of short and deep seats are assumptions, and a real import's
  error and coverage will differ with them. Only 18 tables had stacks under 35bb.
- **3 to 5 and 7 to 8 players** weren't measured. They're taken to behave as 6-max and 9-max do.
- **Antes and straddles** weren't measured either, so those hands keep rule 1 alone and every seat.
- **The truth is one class-level solve** a table. Where two solves settle on different answers, the one at the
  hand's own stacks is taken as right, the 3 short-stack tables with the 3bet fault (50.4) included. (51.5 measures the
  shared reads again on fresh tables without that fault.)
- **These errors add to the others**: a raise read within 10% of the solve's size (41.5), a shared game's sizes (46.3), the
  class-level model itself.

## 51. A good 3bet graded a Blunder: preflop games solved in the browser try every action a little (W25, 2026-12-15)

50.4 left a fault open: at some tables the hand's own game never 3bets, so a good 3bet was graded a Blunder. This section
finds the cause, cures it for every game solved in the browser, and says what's left in the stored ones.

### 51.1 The cause [M]

**It's a training fault, not a second equilibrium.** The solver weighs what a seat learns at a decision by how often the
others bring the hand there. In some games the seat after the opener stops 3betting in the first few iterations. From then
on nobody comes to the decisions behind his 3bet, so those seats keep the answers of the first iterations, his 3bet is
priced against them, and it never looks worth trying again.

50.4's six faulty games (three 5-max, three 6-max, short and deep stacks together) were solved again:

| Solve | The 3bet | What a seat can still gain (mbb/hand) |
|---|---|---|
| As the browser did it | never, not even aces | 0.85 to 1.80 |
| From a random start | 5 to 9% of the range, aces to queens and ace-king suited always or nearly | 0.96 to 1.73 |
| Every action tried a little throughout | the same | 0.85 to 1.41, less than as it was in five of the six |

So the 3bet comes back from any other start, and costs nothing. Aces' 3bet goes from 2.9bb (the call 6.0) to 12.6bb (the
call 7.0) on one of them. The solver's own count (it stops at 1.5 mbb/hand a seat) doesn't see the fault: the whole range
gives up very little by never 3betting, while the hand you hold is graded against a wrong number.

**It wasn't only short stacks.** Of 76 fresh tables (51.3), 7 of the 40 with short stacks had it, none of the 22 site-like
ones, and 9 of 14 at equal stacks and raise sizes of their own (those at 18 to 51bb). At 8 of those 9 the old check for
untrained moves caught it, so the grade was lost to the chart. At the other 8 tables it wasn't caught, and a good 3bet was
graded on the wrong number.

### 51.2 The change to the solve

`engine/pf_tremble.py`, for games solved in the browser only (cash and tournament). `solver/` is untouched, and no stored
game changes: their builders don't set it.

1. **Every action is tried a little.** Each seat meets the others playing every action of every decision at least 0.1% of
   the time, split over its actions. Their own strategies are left as they are, so a move no one makes still shows as 0%.
2. **A rare decision learns as fast as one that comes up 10% of the time.** Without this the first iterations, when
   everyone still plays everything, outweigh thousands of later ones. At equal 19bb stacks aces' 3bet was worth 2.7bb after
   400 iterations (the call 5.1bb) and right, 7.6bb, only after 2,000; with it, after 200.

Two things follow. A move no one makes now has trained answers behind it, so `engine/pf_offpath.py` reads lines through one
as it reads any other. And a solve kept in the browser carries a mark (`PFT1`), so it answers the same when it's read back;
it takes about twice the room (25 to 90 KB a game). Games kept from before aren't read again: their key has the solver's
version in it. **Old grades:** a Mistake or Blunder from a game the browser solved before this is asked again once, in a run
that may solve.

### 51.3 What it does to the grades [M]

`scripts/pf/live_solve.py`: each table is solved each way, the same decisions are graded on each, and all are held to a
reference: the new solve from a random start, run to 1,500 iterations. A false Mistake is Mistake or worse where the
reference says Correct or better.

**Picked on 63 tables** (seeds 20261216 and 20261217, 401,173 decisions):

| Solve | Left to the chart | Two grades or more apart | False Mistakes |
|---|---:|---:|---:|
| As it was | 6.52% | 0.15% | 290 (0.077%) |
| A random start alone (57 tables) | 6.64% | 0.15% | 250 (0.074%) |
| Every action tried, rare decisions not sped up (57 tables) | 5.36% | 0.11% | 211 (0.061%) |
| ... sped up at every decision | 4.97% | 0.03% | 35 (0.009%) |
| **... sped up under 10% (shipped)** | 4.98% | 0.03% | **32 (0.008%)** |
| ... under 3% | 4.94% | 0.04% | 38 (0.010%) |
| ... under 1% | 4.96% | 0.04% | 55 (0.014%) |

Sped up at every decision, one 9-max game swung for hundreds of iterations (up to 31 mbb/hand), so that's out. Held instead
to a reference made another way (every action tried, nothing sped up, 2,000 iterations; 57 tables), the old solve has 235
false Mistakes (0.069%) and the shipped one 60 (0.017%).

**Confirmed on 76 fresh tables** (seed 20261218; 40 with short stacks, 14 at equal ones, 14 site-like 6-max, 8 site-like
9-max; 483,168 decisions), before and now:

| Tables | Left to the chart | Same grade | Two grades or more apart | False Mistakes |
|---|---:|---:|---:|---:|
| **All** | 6.59 → **4.96%** | 97.3 → 97.9% | 0.14 → **0.03%** | 338 (0.075%) → **51 (0.011%)** |
| 6-max with short stacks | 6.31 → 4.97% | 97.4 → 98.0% | 0.14 → 0.02% | 199 (0.084%) → 22 (0.009%) |
| 6-max, equal stacks of their own | 9.25 → 4.73% | 96.9 → 97.9% | 0.12 → 0.02% | 50 (0.062%) → 10 (0.012%) |
| Site-like 6-max | 5.11 → 4.84% | 97.9 → 98.0% | 0.08 → 0.02% | 40 (0.047%) → 7 (0.008%) |
| Site-like 9-max | 5.91 → 5.53% | 96.4 → 97.2% | 0.30 → 0.07% | 49 (0.103%) → 12 (0.025%) |

- **The fault itself:** a seat facing one open that never raises though it's aces' or kings' best play by 0.5bb or more, by
  the reference. 16 of the 76 tables had it; none do now.
- **Fewer grades are lost, not more.** 0.14% of decisions lose their EV grade and 1.76% gain one.
- **Tables without the fault keep their verdicts.** On the other 60 the old and the new solve are two grades or more apart
  on 0.11% of decisions, against the 1% bar; 97.4% are the same.
- A solve read back from the browser's store grades as it did when it finished (52 false Mistakes against 51).

### 51.4 Time [M]

It takes fewer iterations to reach the same 1.5 mbb/hand at every kind of table. Mean over the 76 tables, one core:

| Tables | Iterations | CPU seconds |
|---|---:|---:|
| 6-max, equal stacks of their own | 579 → 343 | 48 → 29 |
| 6-max with short stacks | 420 → 318 | 96 → 77 |
| Site-like 6-max | 636 → 379 | 208 → 134 |
| Site-like 9-max | 313 → 300 | 57 → 62 |

An iteration itself costs 2% (9-max) to 6% (6-max) more.

In a browser (headless Chromium on the mini, one import at a time at the default 15-minute budget, the mini's load 5 to 10
from other jobs), before and now:

| Import | Games solved in the run | Preflop decisions graded by EV |
|---|---:|---:|
| 6-max, 300 hands | 37 → 38 | 245 → 257 of 310 |
| 9-max, 120 hands | 25 → 24 | 109 → 108 of 125 |

So a run gets as far as it did. It's one run each, and the load alone moves it by a game or two. (The second build had the
check's version before its last narrowing in 51.6, which takes no time.)

### 51.5 Short and unequal stacks again [M]

`scripts/pf/own_stacks.py` on 58 of those fresh tables (40 with short stacks, 12 site-like 6-max, 6 site-like 9-max;
350,448 decisions), each hand's own game now solved the new way. The bar is 50.2's: two grades or more apart on at most
1%, false Mistakes on about 0.25% at most.

| Read | Tables | Decisions | Same verdict | Two grades or more apart | False Mistakes | |
|---|---|---:|---:|---:|---:|---|
| **Own stacks, five seats left** | 6-max with short stacks | 63,950 | 98.5 | 0.01 (was 0.41) | 0.00 (was **0.33**) | **shipped** |
| | site-like 6-max | 18,982 | 98.4 | 0.01 | 0.01 | **shipped** |
| Own stacks, three or four seats left | 6-max with short stacks | 99,482 | 97.7 | 0.04 | 0.02 | shipped in 50.3, holds |
| You short (under 40bb), others deeper, at a stored depth | 6-max with short stacks | 21,627 | 91.2 | **1.48** | **0.61** | still out |
| 9-max, the seats that folded first left out, own stacks | site-like 9-max | 27,053 | 87.7-95.5 | 0.57-**1.79** | 0.16-**0.53** | still out |
| 1. Every seat near one depth | all | 103,116 | 95.6 | 0.25 | 0.11 | holds |
| | 6-max with short stacks | 55,298 | 94.3 | 0.37 | 0.15 | holds |
| 2. Seats still to act at other stacks | all | 70,401 | 96.5 | 0.21 | 0.10 | holds |
| | 6-max with short stacks | 17,615 | 94.5 | 0.47 | 0.19 | holds |

- **Five seats left is in.** A hand of 6-max where only the first seat folded is now solved as the 5-max game of the seats
  left, as with two or three folds. `pfTable.ts` has no limit of its own for a hand's own stacks any more.
- **The short stack facing deeper ones wasn't the fault's doing.** It misses by as much as before and keeps its own game.
- **The shared reads hold overall, but not at 20 to 30bb.** By the stored depth a 6-max hand is read at:

  | Depth read | Decisions | Two grades or more apart | False Mistakes |
  |---|---:|---:|---:|
  | 80 to 200bb | 111,019 | 0.11 | 0.06 |
  | 40 to 60bb | 20,945 | 0.58 | 0.24 |
  | 20 to 30bb | 8,923 | **1.24** | **0.40** |

  These are hands whose effective stacks are within 15% of such a depth, nearly all at tables with short stacks. Section 50
  had too few of them to see it. It isn't the stored games' fault: those games solved again the new way read no better (1.24
  and 0.40; 0.57 and 0.25 at 40 to 60bb). Stacks within 5% of the depth are no safe ground either (0.92 and 0.32). So under
  about 35bb a hand may need its own game, which takes 2 to 15 CPU seconds with three to five seats left. **Not changed
  here:** it would be choosing on the confirm set, and it needs tables of its own.

### 51.6 The check for untrained moves, and the stored games [M]

The stored games can't be cured without solving them again, so the check that leaves a spot to the chart (18.9, `pfGrade.ts`
`untrainedMoves`) was looked at too. It asks that a move under 0.5% of the range lose the strongest hand 0.5bb against
folding. It misses moves whose seats behind did learn a little at the start: at some final tables the small blind never
limps, and the file has aces' limp winning nothing, so most hands' limp was graded a Mistake.

Each stored game was solved again the new way and the two graded hand by hand (`scripts/pf/untrained_scan.py`), each decision
weighed by how often it comes up. "Left" is the false Mistakes among the grades the check keeps. The versions were picked on
347 cash games and 444 presets; these are the checks on every cash game, 300 other presets (final tables) and the 164
presets that aren't ordinary final tables (satellites, bubbles, real events):

| Leaves the decision to the chart where a move under 0.5% of the range... | Cash: grades lost | left | Final tables: lost | left | Satellites and others: lost | left |
|---|---:|---:|---:|---:|---:|---:|
| (no check) | 0% | 0.074% | 0% | 0.168% | 0% | 1.070% |
| loses the strongest hand 0.5bb against folding (as it was) | 0.226% | 0.061% | 0.74% | 0.142% | 18.7% | 0.426% |
| ... or, short of all-in, pays it under 10% of the pot | 0.243% | 0.060% | 1.13% | 0.120% | 27.2% | 0.164% |
| **... and over 10% of the pot less than its best move (shipped)** | 0.240% | 0.060% | 0.96% | 0.120% | 21.4% | 0.152% |
| ... or is 0.5bb under its best move, whatever it pays | 1.99% | 0.055% | 13.0% | 0.022% | 25.2% | 0.247% |

- **Shipped: the fourth line.** A call or a raise short of all-in counts as untrained where the strongest hand wins less than
  10% of the pot by it, and has a move worth over 10% of the pot more. The second half came from the satellites: near the
  bubble only aces call an all-in, which wins them little in prize equity and is still their best move. Those calls are
  right and stay graded. That half was picked when about 105 of those presets were in, and held on the last 56: 24.3% of the
  grades lost against 30.5% without it, and 0.13% left against 0.14%. (With 0.5bb in place of that second 10%, raises there
  that lose 0.49bb slip by: 0.35% left, on the first 157.)
- **The stricter idea, any move the strongest hand loses 0.5bb by against its own best,** costs the most: 13% of the
  decisions at final tables, and almost nine in ten of those grades were right. Near the bubble it doesn't even remove the
  most. A seat that truly never makes a move looks just like that.
- **As before, the whole decision goes to the chart,** whichever move you made. Dropping the bad move alone would lose fewer
  grades, but the other moves are shown with their EVs beside it, the wrong one among them.
- **What changes over everything stored** (read only, no solve): in the cash games 26,393 → 26,682 of 145,983 graded nodes are
  the chart's, 0.226 → 0.240% of decisions; in the 3,612 tournament presets 194,841 → 201,579 of 1,467,535, 1.22 → 1.67%. The
  why: of the presets' 0.46 points, 0.29 are 161 spots folded to a small blind that never limps. Satellites lose the most,
  26.9 → 30.8% of their decisions.
- **What stays.** Aces' trap call facing a squeeze at 6-max 50bb (18.9) is still graded: with the rake and a call by the
  hijack it's 1.3% of UTG's range and wins 9.1bb; after a call by the cutoff, 0.2% and 7.4bb, 45% of the pot.
- In games solved in the browser the wider check sends 6 of 459,195 graded decisions more to the chart.
- The reason says what the solve has: "The solve never plays call here, so its EV for it is untrained: it has even AA winning
  nothing by it."
- `engine/pf_offpath.py`, `scripts/engine/test_pf_offpath.py` and `pfGrade.ts` still share the 0.5%, and the test reads all
  three constants from the page's code.

### 51.7 Not established, and what's left

- **The stored games still have the fault**, and the check hides only the part it can tell: about 0.06% of decisions in the
  cash games, 0.12% at final tables and 0.15% near a bubble are false Mistakes against the same game solved the new way, where a game solved in
  the browser has 0.01%. Solving them again is the cure. It would also give back most of the grades the check drops, as 86 to
  92% of those were right. The re-solves here (600 to 800 iterations) cost about $0.40 of Modal for the 348 cash games and
  300 presets, so all 3,960 at the builders' 1,500 iterations would be about $5. Files that keep the answers behind moves no
  one makes are about twice the size, on the 50 MB they take now.
- **20 to 30bb stored reads miss the bar** (51.5), from the depth and not from the fault.
- **The reference is this solver's too**, run longer from another start. The second reference (51.3) shares the first half of
  the change. What the class-level model itself gets wrong is the same before and after.
- **3 to 5 and 7 to 8 players, antes and straddles** weren't measured on their own. They're solved by the same code.
- **Tournament games solved in the browser** have the change and its tests (`scripts/engine/test_pf_tremble.py`), and the
  presets above were solved with it, but no import of tournament hands was measured.
- The stacks are generated, as 50.7 says.

## 52. Limped pots, 3- to 10-handed: one multiway solve over any number of limpers (2026-12-22)

Until now a pot with limpers was played by hand-written charts (one raising range over one limper, one over two or more,
whatever the seats behind or the stacks), and after the flop, with five or more in, by the betting rules. Both now come
from a solve of the whole hand (`scripts/limped/limped.c`; read by `engine/pf_limped.py` before the flop and
`engine/mw_limped.py` after it). The app names it "Multiway solve" ("Limped-pot solve" until section 53) and always marks it approximate.

### 52.1 What was solved [V]

- **Every limper pattern.** A seat that folded before the decision changes nothing, so a table is k limpers, j seats still
  to act and the blinds. All 36 (k, j) up to ten players are one solve, preflop to river, at 20, 30, 50, 75, 100, 150 and
  200bb, without rake and with 5% capped at 3bb: 14 solves of 240 million traversals each.
- **How.** External-sampling Monte Carlo CFR. Each traversal deals a board and everyone's cards, and updates every hand of
  the player it is solving for. A fifth of them try every action a little.
- **The limpers** hold the pool's limping range (`gto.preflop.LIMP`: 35.5% of hands for the first, 25.1% for a later one,
  which leaves out what the charts raise there). That's an assumption, not a measurement, and the answers lean on it: the
  limpers have few big hands to trap with. From there on they play the equilibrium like everyone else.
- **What is rounded.** Preflop all 169 classes are kept. After the flop a hand is one of 100 kinds a street and board
  texture (64 strengths on the river), and the line is summarised: players in, stack against the pot, who bet, how big, who
  called. Two bet sizes and one raise a street; one raise size preflop, the engine's own. All stacks are equal.
- **Over 40bb nobody shoves straight over limpers.** With the shove allowed at 50bb, the solve took it with AJo and 77 for 0.1
  to 0.5bb more than a raise, only because these limpers never hold a trap.

### 52.2 How close it is

| Check | Result |
|---|---|
| Chips: each game's seats win 0 to minus the rake together | all 14 pass (a run that fails writes nothing) |
| The same solver on the 6-max 100bb game with no limpers, against the published solves' 50 shares | 3.2 to 3.4 points mean gap; first in 2 to 4 points tight, 4 and 5bets loose |
| Two 100bb runs from different random numbers: an action's share of the range | 0.5 points over the limpers, 1.1 facing a raise |
| ... a hand's own mix | 2.1% and 3.5% |
| ... what playing the other run's mix gives up | under 0.002bb, and 0.02bb facing a 4bet |
| ... a losing move's loss, median (90th percentile) | 0.6% (2.2%) of the pot over the limpers, 1.3% (3.8%) facing a raise |

There is no exploitability number: a best response over ten players and all streets wasn't computed. The two runs share every
simplification, so they measure the sampling and not what the grouping costs.

**Grading.** A loss counts past 3% of the pot (`LIMPED_NOISE_PCT`): of the losses past it that one run finds, the other has the
move best 0.2 to 0.4% of the time. Short of a clear blunder the grade stops at Inaccuracy (`LIMPED_PF`). Values are shown
where the typical hand's standard error is under 0.12bb over limpers and 0.2bb facing a raise or 3bet: 98% of decisions over
limpers and 66% facing the raise, by how often they come up. The rest are graded by frequency.

### 52.3 Before the flop: what changed from the charts

By the solve's own values, over every table and seat of 3 to 9 players:

| First decision, 100bb | Raises: solve (charts) | Calls, completes: solve (charts) | The charts gave up |
|---|---:|---:|---:|
| Seat, 1 limper | 18% (23%) | 6% (1%) | 0.006bb, 0.2% of the pot |
| Seat, 2 limpers | 21% (14%) | 5% (8%) | 0.008bb, 0.2% |
| Seat, 4 or more | 21% (17%) | 6% (9%) | 0.028bb, 0.5% |
| Small blind, 1 limper | 15% (19%) | 45% (18%) | 0.021bb, 0.8% |
| Small blind, 4 or more | 16% (11%) | 26% (25%) | 0.041bb, 0.6% |
| Big blind, 1 limper | 17% (15%) | | 0.002bb, 0.1% |
| Big blind, 2 limpers | 18% (9%) | | 0.016bb, 0.4% |
| Big blind, 4 or more | 19% (9%) | | 0.072bb, 1.1% |

The charts were close with one limper. What they missed: the big blind raises about twice as often over two or more limpers
(18 to 20% of hands against 9%), and a small blind completes far wider behind one limper. The seats behind now count too: over
one limper at 9-max the seat with seven players behind raises 5% and the button 27%.

- **Facing a raise of another size** the calls are re-priced from the solved raise, with no values shown.
- **A hand the pool wouldn't have limped** (77 behind limpers, T8o first in) is read from the nearest line that does hold it.
- **Between two depths** the two answers are blended by the log of the stack.
- **Left to the charts:** antes, prizes (ICM), under 20bb, heads-up, the small blind alone first in, your locks (and straddles, until section 53).

### 52.4 After the flop, five or more in

`engine/limped/post.bin` pools the runs' own play after the flop. It answers flops and turns with five or more in and rivers
with six or more, where somebody limped. (Three- and four-way pots and five-way rivers keep their solves.) A decision is read
from up to 16 lines near it, the closest and best-visited weighing most, and a move under 60% of the hand's main one is dropped.

Priced by the solver at 800 decisions of a second 100bb run, which the table was built without, each action played out against that run's
strategies, % of the pot given up against the best action:

| | Betting rules | Multiway solve | That run's own play |
|---|---:|---:|---:|
| All 800 | 4.0 | **3.0** | 3.0 |
| Flop (643) | 4.0 | **2.9** | 2.9 |
| Turn (122) | 4.0 | 3.9 | 3.8 |
| River (35, of which 14 five-way ones keep their own solve) | 3.6 | 3.4 | 3.1 |
| First to bet (540) | 3.8 | **3.0** | 2.9 |
| Facing a bet (260) | 4.4 | **3.2** | 3.4 |
| Seconds an answer | 1.5 | 0.05 | |

- The gain is 0.9 to 1.0% of the pot (standard error 0.2), nearly all on the flop. On turns it isn't shown to be better: 0.1%, well
  inside the error. On 800 decisions of a 50bb run the rules gave up 4.2% and that run's own play 3.1%.
- **The yardstick favours the solve.** The opponents are the solve's, on its own bet sizes. It isn't evidence about how
  either does against real players.
- **About 3% of the pot is what the grouping leaves on the table** in this measure, some of it noise in the prices (a decision's best
  action is picked by the same samples that price it). So these answers are good heuristics from a solve, not solved spots.
- A board's details (blockers, which straight) are lost, and each value is an average over the hands of a kind.
- With a player all-in, a much shorter opponent, prizes or no limper, the betting rules answer as before.

The read's four settings (`NEAR_MAX`, `NEARER`, `ENOUGH`, `LEAST`) were picked on 2,357 decisions of the 50bb, 100bb and raked 100bb
runs, each read from a table without its own run: 3.49% given up with the nearest line alone, 2.98% as shipped. The 800 above
weren't used for that.

### 52.5 Not established, and what's left

- **Real limpers' ranges.** Tighter, or with traps in them, they'd call for fewer thin raises. Nothing here measured that.
- **What the grouping costs** against a finer game, and any distance from equilibrium.
- **Study** can't show a whole range for a five-way or bigger flop, with or without limpers; Practice, Analyze and the
  advice for one hand use these answers.
- **Raised pots with five or more in and no limper** stayed on the betting rules until section 53.
- **Compute:** about $6 of Modal for the 17 runs (14 shipped, the second 100bb one, two 50bb ones done again without the shove), 14 to 33 minutes each on 16 cores. Rebuild: `limped prep`, `limped train` (one a depth), `pack.py`, `packpost.py`; compare two
  runs with `agree.py`, the published solves with `refs.py`, the rules after the flop with `postflop.py`.

## 53. Raised pots with callers, straddles and deep stacks, 3- to 10-handed (2026-12-22)

A loose table rarely folds round to one raiser and one caller. Section 52 covered pots somebody limped into. This adds the rest of
what such a game deals: a raise and its callers, the same pots under a straddle, and 300 and 500bb. Before, a call or a squeeze over a raise and its callers was
the heads-up chart against the raiser with the price put right, a straddled pot over limpers was the two hand-written ranges, and
five or more on the flop of a raised pot was the betting rules. The app names both sections' answers "Multiway solve", approximate.

### 53.1 What was solved [V]

The solver, buckets, bet sizes and effort are section 52's (`scripts/limped/limped.c`, 240 million traversals a solve). 29 new solves:

| Family | Games | Depths, no rake | 5% capped at 3bb |
|---|---|---|---|
| Limpers | the 36 of section 52 | 300, 500bb | |
| A raise to 3bb, called at least once | 28: 2 to 8 in, 0 to 6 seats behind | 50, 100, 200, 300, 500bb | 50, 100, 200, 300bb |
| A raise to 6bb, called at least once | the same 28 | the same | the same |
| Limpers under a straddle | three blinds, the straddler last | 50, 100, 200 straddles | |
| A raise to 3 or to 6 straddles and its callers | the same | 50, 100, 200 straddles | |

- **The raiser and the callers hold assumed hands**: a loose live table's, about 13% of hands raised first in, and 27 to 38% calling a
  raise to 3bb or 20 to 26% one to 6bb (`raised_3x.txt`, `raised_6x.txt`; the raiser's by early or late seat, a caller's by how many called before).
  They come from a player model fitted to one table's hands, so they are that table's and not a pool's measured ranges. From the next
  decision on they play the equilibrium.
- **Between two raises and two depths** the answers are blended by the logs. A raise past 6 (or under 3) is read as 6 (or 3) with the
  blinds and stacks that much smaller (or bigger).
- **A straddled pot is counted in straddles**: 200bb with a 2bb straddle is read at 100.

### 53.2 Is it converged? [M]

| Check | Result |
|---|---|
| Two runs from different random numbers, facing the raise: an action's share of the range | 0.5 points at 3bb and 100bb deep, 0.3 at 6bb and 200bb |
| ... a hand's own mix | 2.1% and 1.4% |
| ... what playing the other run's mix gives up | under 0.0003bb; 0.002bb facing a squeeze, 0.04bb at most facing a 5bet |
| ... a losing move's loss, how far apart, mean (90th percentile) | 0.040bb (0.12) and 0.062bb (0.17); facing a squeeze 0.65bb (1.9) and 1.37bb (4.0) |

As in section 52 there is no exploitability number, and the two runs share every simplification. Values are shown on every first
decision and on 75 to 90% of those facing the next raise, by how often they come up; past that the grade goes by frequency. A squeeze of
another size than the solved one has its calls re-priced from the nearest line that has values.

### 53.3 Before the flop: what changed from the charts

By the solve's own values, on the first decision over a raise and its callers, every table and seat of 4 to 9 players:

| Raise and stack | Seat | Calls: solve (charts) | Raises: solve (charts) | The charts gave up |
|---|---|---:|---:|---:|
| 3bb, 100bb | Behind, 1 caller | 10% (3%) | 6% (5%) | 0.029bb, 0.4% of the pot |
| | Behind, 2 callers | 12% (3%) | 6% (4%) | 0.070bb, 0.7% |
| | Behind, 4 or more | 15% (12%) | 6% (4%) | 0.100bb, 0.6% |
| | Small blind, 2 callers | 12% (4%) | 6% (4%) | 0.110bb, 1.0% |
| | Big blind, 1 caller | 26% (14%) | 6% (4%) | 0.069bb, 0.9% |
| | Big blind, 2 callers | 30% (16%) | 6% (3%) | 0.143bb, 1.4% |
| | Big blind, 4 or more | 33% (28%) | 7% (2%) | 0.203bb, 1.1% |
| 5bb, 200bb | Behind, 2 callers | 11% (6%) | 6% (4%) | 0.077bb, 0.5% |
| | Big blind, 2 callers | 18% (8%) | 6% (3%) | 0.137bb, 0.8% |
| | Big blind, 4 or more | 19% (18%) | 6% (2%) | 0.242bb, 0.8% |

- **More calls with one to three callers in**, where the charts folded hands that play well many ways: with three callers of a raise to 3bb at
  100bb they folded 22 and most 77, which the solve always calls. Part of the difference is the looser table it was solved against.
- **More squeezes from the big blind**: 6 to 7% of hands against 2 to 4%.
- **Over limpers under a straddle** the charts gave up 0.1 to 1.4% of the pot, most in the straddler's seat over four or more limpers: it
  raises 22% of hands where they raised 9%.

### 53.4 After the flop, five or more in

`engine/limped/post_raised.bin` pools the 18 raised runs' own play on the flop. Priced as in section 52.4, on decisions of runs the table was
built without; % of the pot given up against the best action:

| | Decisions | Betting rules | As shipped | That run's own play |
|---|---:|---:|---:|---:|
| Raise to 3bb, 100bb deep | 800 | 3.1 | **2.4** | 2.6 |
| Raise to 6bb, 200bb | 400 | 3.2 | **2.4** | 2.5 |
| Raise to 3bb, 300bb | 400 | 3.6 | **2.5** | 2.5 |
| Raise to 3 straddles, 100 straddles | 400 | 3.3 | **2.7** | 2.7 |
| Limpers under a straddle, 100 straddles (section 52's file) | 400 | 4.2 | **2.3** | 2.8 |
| Limpers, 300bb (section 52's file) | 400 | 5.2 | **3.9** | 4.5 |
| Raised pots' flops, all four | 1,650 | 3.3 | **2.4** | 2.5 |
| Limped pots' flops, both | 639 | 4.9 | **2.9** | 3.5 |

The gain is 0.8% of the pot in raised pots (standard error 0.1) and 1.6% in the limped ones (0.3), in 0.05 s an answer instead of 1.5.

- **Flops only.** On raised pots' turns the betting rules gave up less than the solve's own play, by 0.6% of the pot (standard error 0.3) on 265 decisions, on a
  yardstick that favours the solve. So past the flop they still answer in a raised pot, six-way rivers included; the limped pots' turns and six-way rivers stay as they were (section 52.4), where the two come out level
  (3.9% each on 132 turns).
- **Five-way rivers** keep the solver's own river solve. On 49 of them in these raised pots the solve's own play read from the runs did better by
  2.9% of the pot (standard error 1.4), nearly half of it from one hand, against opponents who play that same game. Too few to change it on.
- **300 and 500bb:** adding the deep limped runs to section 52's `post.bin` made no difference at 300bb (4.0% against 3.9%), so it wasn't
  changed.

### 53.5 Not established, and what's left

- **Left to the charts and rules:** antes and bomb pots, prizes (ICM), a raised or straddled pot under 40bb (or straddles) once the raise is
  scaled, an all-in first raise that was called, your locks, and a raise that only the blinds called (its heads-up and three-way solves are the
  library's).
- **Raked and straddled** together is read unraked. Unlike stacks are read at the hero's effective one before the flop; after it, a
  much shorter opponent sends the hand back to the rules.
- **The assumed ranges.** Against a tight raiser these answers would call too much. What the grouping costs against a finer game wasn't measured.
- **Study** still shows no whole range for a five-way flop.
- **Compute:** about $10 to $15 of Modal for 31 runs (29 shipped and a second seed of two), 8 to 35 minutes each on 16 cores. Rebuild: `limped train` with `open=`,
  `ranges=` and `straddle=`, then `pack.py` and `packpost.py --flops`.
- **Gates.** Every engine test file passed: 42 at once, `test_profile_solve.py` again alone (its solves run to a time limit, and one missed it on the
  loaded machine). `check:changed`: typecheck, lint, 3,544 Vitest tests, 29 script tests. Browser tests on the build
  (headless, desktop width, seven files): 105 of 107 passed, and the two that didn't know the new source's name passed once it was added.
