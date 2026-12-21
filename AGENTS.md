# Lizard — notes for agents

- `solver/` is an imported snapshot of michaellhan/gto-solver (see `solver/UPSTREAM.json`). Keep it byte-identical to
  upstream except the patches declared there; put Lizard code outside it.
- Never run `solver/scripts/deploy.sh` or `solver/scripts/deploy_library.sh` (they publish the legacy site). Never
  push to `michaellhan/gto-solver-library` or `michaellhan/michaellhan.github.io`.
- Since about 2026-12-11 the long-build data lives on the Mac mini (`ssh mini`, user `michaelhan`), not on this Mac:
  Lizard's `library-build/` is `~/projects/poker/lizard/library-build` there, and gtosolver's `.work/` is
  `~/projects/poker/gtosolver/.work` there. gtosolver is another project: read its `.work/hu-lib`, `.work/hu-lp-lib` and
  (owner, 2026-11-24) the 3-way `.work/oneshot/mw-all/lib` only (via `scripts/library/assemble.py`); never write, move or
  delete anything there, and never run git commands in that checkout or its `gto-wt/*` worktrees.
- Long CPU or memory jobs (builds, solves, sweeps, rebuilding stored games) run on Modal (owner, 2026-12-15), not on this
  Mac or the mini: `scripts/cloud/lizard-cloud` (its header says how), one container a job, as many at once as the work
  splits into, from a frozen copy of the code. Modal's monthly limit ($500 in December 2026) is shared with byegram, whose
  site stops when it's reached: check what's used first (`ssh -o HostKeyAlias=cloud byegram@aws-server 'journalctl --user -u byegram-guard -n 3 -o cat'`)
  and keep a single submission under about $25 unless the owner has agreed to more. Never put such jobs on the AWS server
  (`aws-server` on the tailnet, `cloud` before 2026-12-15: two cores, and the live trading bots run there). The mini, under `heavy` and from
  `~/projects/poker/lizard/library-build/runs/<name>/`, is for what needs its data or Apple hardware. Never edit, commit or
  switch branches in the mini's clone itself (its `local.repo-sync` fast-forwards it to `origin/main`). On this Mac, route
  anything over about a minute of CPU (the solver test suites, the full Vitest) through `heavy` (or `calm` for timing
  tests). Never use `quiet.sh`. Keep processes under about 1 GB of RAM on the Macs.
- Before every push to `main`, run `npm run check:changed` (typecheck, lint, and the unit tests that import what changed) and,
  when a page or its flow changed, `npm run check:changed -- --e2e`. A push is live in about 90 seconds and CI only
  reports 20 minutes later, so a red run there means people already have the bug.
- Every number shown to users must carry its provenance (`web/src/solver/provenance.ts`); never present the preflop
  charts or rule fallbacks as solved.
- Before claiming a feature works, check it in `docs/FEATURE_MATRIX.md` terms (WORKING / PARTIAL / APPROXIMATE /
  NOT IMPLEMENTED) and update that file.
