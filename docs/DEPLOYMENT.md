# Deploying Lizard

Lizard is two GitHub Pages project sites under the account's custom domain, behind Cloudflare:

| URL | Repo | Published by | Pages source |
|---|---|---|---|
| https://www.michael-han.com/lizard/ | [michaellhan/lizard](https://github.com/michaellhan/lizard) (private) | `.github/workflows/deploy.yml` on every push to `main`, except one that touches only `docs/` or a top-level `.md` file (those change nothing served) | GitHub Actions |
| https://www.michael-han.com/lizard-library/ | [michaellhan/lizard-library](https://github.com/michaellhan/lizard-library) (private) | `scripts/library/publish.sh`, run on this Mac | `main` branch, root |

Neither repo has a CNAME file. GitHub serves a project site without a CNAME under the user site's custom domain
(`www.michael-han.com`, set in `michaellhan/michaellhan.github.io`). So no DNS, Cloudflare or user-site change was
made, and none is needed. **Never add a CNAME file to either repo**: that would claim the whole domain for it.

Other paths on the domain belong to other repos and are not touched by any Lizard script: `/` (the homepage),
`/gto-solver/` (the classic app), `/gto-solver-classic/` (a frozen full copy of it) and `/gto-solver-library/` (its library).

Both repos are private, by the owner's decision of 2026-11-05, and Pages sites from private repos are public on this
account. The private repo keeps the tests, build scripts, research and history private. It doesn't keep the engine
private: `/lizard/solver/solver.zip` (695 KB) holds the readable Python, as it must to run in a visitor's browser, and the
classic site serves the same bundle. The owner accepted that on 2026-11-05.

## 1. The app

### How a deploy works

1. Push to `main` (or run the workflow by hand: `gh workflow run deploy -R michaellhan/lizard`).
2. Four jobs start side by side on Ubuntu 24.04 (pinned because Playwright 1.56.1 has no Chromium for 26.04; Node 24,
   Python 3.12 with `numpy==2.0.2 treys==0.1.8`):
   - `build`, about a minute: `npm run build`, which typechecks (`tsc -b`) and then:
     - `scripts/build-solver-assets.mjs` builds `web/public/solver/` from `solver/`: `worker.js` with the cache
       renamed, `solver.zip` from `solver/scripts/build_bundle.py`, `pf/*.bin`, and `manifest.json` whose version
       is `sha1(worker.js + solver.zip)[:10]`;
     - `vite build` with base `/lizard/` and the CSP meta tag;
     - `scripts/postbuild.mjs` writes `<route>/index.html` for every route, plus `404.html` and `.nojekyll`;
   - `unit`: typecheck, lint, Vitest, the Pyodide staging tests and the sync Worker's tests;
   - `python`: the library assembler's, engine contract, benchmark reference and the solver's quick tests;
   - `e2e`, after `build`: the browser tests on the built site, split over four machines.
3. `deploy` uploads `web/dist` with `actions/deploy-pages` as soon as `build` passes, so the site has a push about two
   minutes after it lands. It doesn't wait on `unit`, `python` or `e2e` (owner's choice, 2026-11-15: a small change
   shouldn't wait about 8 minutes on them). They keep running, and a failure turns the run red after the site may already
   be serving the change: fix forward, or roll back as below. Code that doesn't typecheck never deploys, as the build
   stops.

Pull requests run the same checks and the build but do not deploy, and only `refs/heads/main` can reach the upload or the deploy.
Every action is pinned by commit, and `npm ci` runs with `--ignore-scripts`.

Source maps are off (`web/vite.config.ts`). The repository is private, so the build doesn't publish the app's source. Deploys
before `af72d22` did publish maps, and those were public while they were live.

### Pyodide is served from this site

The worker loads Pyodide 0.26.4 and NumPy from `/lizard/solver/pyodide/`, six files listed with their sizes and hashes in
`scripts/pyodide/files.json`. `scripts/pyodide/stage.mjs` downloads them from jsDelivr at build time, refuses any hash that differs,
and leaves them in the build only (they're gitignored). `scripts/postbuild.mjs` fails the build if the built worker names a
third-party host. The build edits the worker's Pyodide address, which `solver/UPSTREAM.json` declares under `build_time_edits`.

The cost is bandwidth: a first visit fetches about 25.7 MB from Pages, where it used to come from jsDelivr, and `web/dist` is
27.7 MB. The largest file is the 11.96 MB NumPy wheel, under Pages' file limit. To change the version, edit `files.json` with the
new hashes and re-run the tests in `scripts/pyodide/`.

Cloudflare injects its own analytics beacon (`static.cloudflareinsights.com`) into pages at the edge, a domain-wide setting of the
owner's that this repository doesn't control. It's there on the live site and absent from the local preview, so the browser test
"asks no host but this one" can't see it. Everything the app and its workers request themselves comes from this site.

The bundle is deterministic. The CI build and a local build of the same commit produce the same manifest version,
`3a94eea354` for the first deploy.

### Verify a deploy

GitHub Actions turning green is not the check. Fetch the site:

```bash
for p in "" study/ engine/ library/ solver/manifest.json solver/worker.js solver/pyodide/pyodide.asm.wasm sw.js no/such/page; do curl -s -o /dev/null -w "%{http_code} /lizard/$p\n" "https://www.michael-han.com/lizard/$p"; done
```

Expect 200 for everything except `no/such/page`, which is 404 but still serves the app (it renders Not Found).
The `.wasm` must come back as `application/wasm`, and the `.map` of the page's `assets/index-*.js` must be 404.

Pages serves HTML with `Cache-Control: max-age=600`, so a browser that visited before the deploy can run the previous
bundle for up to 10 minutes. The service worker caches nothing. To check a deploy at once, add any query string
(`/lizard/library/?fresh=<commit>`), and compare the page's `assets/index-*.js` with `web/dist/assets/` from a local
build of the same commit.
`/lizard/study` without the slash is a 301 to `/lizard/study/`; that is Pages' folder redirect, and the router
matches both.

```bash
for u in https://www.michael-han.com/ https://www.michael-han.com/gto-solver/ https://www.michael-han.com/gto-solver-classic/ https://www.michael-han.com/gto-solver-library/index.json; do curl -s -o /dev/null -w "%{http_code} $u\n" "$u"; done
```

These are the neighbours; all should be 200.

Then in a browser:
1. Open `https://www.michael-han.com/lizard/study/?p=6&s=100&pre=UTG%3Af%2CHJ%3Af%2CCO%3Af%2CBTN%3Ar2.5%2CSB%3Af%2CBB%3Ac&b=Ks7d2c`.
   The first visit reloads once while the service worker installs.
2. Check that `self.crossOriginIsolated` is `true`, the header pill reads "Engine ready · 8t" (or your core count),
   and the answer is badged "Precomputed solution · srp_btn_bb".
3. On `/lizard/engine/`, Run self-test should report "UTG's opening range answered".

The first deploy (commit `758e003`, 2026-11-03) passed all of this.

### Roll back

Revert on `main` and push. The workflow redeploys the previous state:

```bash
git revert <bad-commit> && git push
```

To redeploy an older commit without changing `main`, re-run that commit's workflow run, which rebuilds it:
`gh run rerun <run-id> -R michaellhan/lizard`.

## 2. The library

### What is published

One merged format-2 library, because the solver worker reads a single base URL:

- the 6-max library from `solver/gto/static/flop_library/` (gitignored here; a verified copy of
  `/gto-solver-library/`): 18 spots and 4 three-way spots;
- the heads-up spots from the offline builds in `/Users/mhan/projects/poker/gtosolver/.work/hu-lib` and
  `.work/hu-lp-lib`, as far as they have got. Whether or not a build is running, its output is only ever read;
- the 3-way spots' flops beyond their 185 from Lizard's own build in `library-build/sources/mw-every-flop` (below),
  added to the published 3-way spots in `mw_index.json` as they finish. Each 3-way spot also gets `heads.json`, its
  entries' stored mixes in one file, which the Reports page reads instead of one entry per flop.
- new spots from Lizard's breadth build in `library-build/sources/breadth` (`scripts/library/breadth.sh`,
  `build_breadth.py`: 6-max flats, 3bet and 4bet pots the base lacks, and 8-max spots, which also answer 9-max).
  They go in last, in the build's value order, each only while the stage stays 200 files under the file cap, so the
  build can't make a publish fail. Their targets come from the source's `plan.json`.

`lizard-library.json` at the site root records what each publish contained: per-spot flop counts, file count, and any
flops left out by validation. Each spot also has a `target`, the flop count it is being built to, which the app's
Library page reads for its progress bars. It comes from the solver's `SPOT_FLOPS` (`solver/gto/flop_library.py`),
overridden by `BUILD_PLANS` in `assemble.py`. That override is where the heads-up SRP's extension to all 1,755 flops
is recorded. A spot with no plan gets `null`, and the page then shows only its count. The 3-way spots' targets are
`multiwayTargets` (from `MW_BUILD_PLANS` in `assemble.py`: 1,755 each).

### The 3-way build to every flop

`scripts/library/build_mw_every_flop.py` solves the four 3-way spots on the 1,570 flops each that the published 185
lack (6,280 entries), with the solver snapshot's own `build_mw_library.solve_entry` and settings (same ranges, tree and
stopping rule: at least 200 iterations, then until under 0.1% of the pot, at most 800), nothing in `solver/` changed.
It goes flop by flop over all four spots, the rest of `representative_flops(552)` first, then the other flops. It
runs detached through `heavy -x` (2 worker processes, about 0.5 GB each) and writes into the main checkout's ignored
`library-build/sources/mw-every-flop`, with a copy of the driver in its `bin/`:

```bash
scripts/library/mw_every_flop.sh status   # running or not, progress.json (done, left, mean s/entry, ETA), the log
scripts/library/mw_every_flop.sh stop     # finished entries stay
scripts/library/mw_every_flop.sh start    # resumes: every finished, current entry is kept
```

Measured 2026-11-11 at normal priority: 15 s and 0.52 GB for a 300-iteration entry (BTN open, SB and BB call, 4♣3♦2♥),
55–80 ms an iteration, so about 20–30 s an entry at the stored 300–600 iterations: about 45 CPU hours in all, about a
day with 2 workers on the performance cores. Under `heavy` it gets the efficiency cores at background priority beside
another heavy job, so expect a few days once it holds a slot; `progress.json` has the measured rate.

### Rebuilding the 3-way spots after a chart change

A 3-way spot is found by the fingerprints of the ranges its preflop line gives entering the flop, so when the charts
move under it the spot is never found again. b10afc8 (2026-11-17) moved the big blind's range in all four. Until a
spot is rebuilt, `engine/mw_near.py` serves its stored entries as built, labelled approximate with how far each range
moved (`precomputed.borrowed.built`), while today's ranges are within `NEAR_DIST` of the built ones
(`engine/mw_built.py` holds those). CI's `scripts/library/test_published_fps.py` fails on any further move.

The rebuild solves every flop of each moved spot on today's ranges: 4 x 1,755 = 7,020 entries, into the main
checkout's ignored `library-build/sources/mw-rebuild`, with the same settings as the build above:

```bash
cd /Users/mhan/projects/poker/lizard            # the main checkout
git status --short solver/                         # must be empty: the build solves on $MAIN/solver's charts
MW_REBUILD=1 scripts/library/mw_every_flop.sh start    # status and stop the same way; start resumes
```

The log's first lines give each spot's new fingerprints. They must equal its `now` in
`scripts/library/published_fps.json`; if they don't, the charts moved again since the fixture was written.

Cost: the build above averaged 19.5 s an entry (its `progress.json`, 2026-11-16), and a worker uses about 0.52 GB. One
rebuild entry (`--limit 1`, through slot.sh, 2026-11-18) took 16 s and 0.52 GB: CO open, BTN and BB call, 4c3d2h,
300 iterations, 0.086% of the pot. That makes 7,020 entries about 38 CPU hours. The last build did 5,374 entries in
29 hours on 2 heavy jobs, so expect about 38 hours of wall time, more beside another heavy job.

Publish: `assemble.py` reads `mw-rebuild` after `mw-every-flop`. It swaps a rebuilt spot in whole (`replace_mw`: the
new fingerprints, pot and every flop) only once the rebuild holds every flop the published spot does. Until then it
logs how many flops are still to go and keeps the published spot. Then run `scripts/library/publish.sh` as below.
Once it is live:

1. Run `.venv/bin/python scripts/library/published_fps.py` (no spot is stale now, so no `--reason`) and commit the
   fixture.
2. Delete the rebuilt spots from `SPOTS` in `engine/mw_built.py`. `test_published_fps.py` fails until both are done.
3. Note it in `docs/FEATURE_MATRIX.md` and `docs/ACCURACY.md` section 28.

### Publish

```bash
scripts/library/publish.sh
```

It assembles `library-build/stage`, syncs it into the persistent clone `library-build/lizard-library`, commits only
what changed, pushes, and waits until the live `index.json` matches. `DRY_RUN=1` stops before the push. The clone keeps
`.github` as GitHub has it (Pages deploys through its `pages.yml`), and before each push the script fetches and puts its
commits on top of any GitHub commit that touches only `.github`; one that touches library files stops the publish for
you to reconcile by hand (never force-push: that would drop the other side). While the
builds run, launch it through the CPU slot helper:

```bash
/Users/mhan/projects/poker/gtosolver/.work/bin/slot.sh scripts/library/publish.sh
```

launchd now does this every 6 hours (§4), so by hand it's only for flops wanted sooner.

Cost: about 20 s of CPU to assemble (niced). The first push sent about 255 MB; later pushes send only new heads-up
files and the index (a few MB). Pages rebuilds the library site in a few minutes.

Guarantees, enforced by `assemble.py`:

- sources are opened read-only, and the output may not be inside `gtosolver/`;
- only indexed entries are copied, and each is validated after copying (sha1 for entries, the entry hash for turn
  files, the report hash);
- no spot ever has fewer flops than in the previous release;
- a source on a different tree or format is skipped;
- a 3-way build's flops join only a published 3-way spot of the same ranges, pot and stack, and the base's entry
  wins a flop both hold;
- the stage stays under 50 MB per file, 900 MB in total and 126,000 files (raised from 60,000 to 90,000 on 2026-11-17, then to 120,000 for the single-size library's about 35,000, then to 126,000 on 2026-11-24 for the 3-way single-size set's about 3,320 beside the ante and straddle games: GitHub Pages limits a site to 1 GB, not a file count, and deployed 49,298 files in 80 s);
- the single-size library (`library-build/sources/single-size`, `docs/single-size-library.md`) goes in last, as its own `ss_index.json`: a flop once 90% of its spots hold it, within its own 250 MB.

The tests are in `scripts/library/test_assemble.py`.

### gtosolver's 3-way spots (2026-11-24)

`assemble.py` also reads gtosolver's 3-way library at `.work/oneshot/mw-all/lib` (`MW_GAME_SOURCES`). The owner
decided on 2026-11-24 that it is read only, and only through `assemble.py`. That build covers all eight 3-way spots on
gto-solver 5e7dbc8's game: Lizard's own bet tree and 16 later-street buckets, but the buckets split by weight times
equity (`bucket_power` 1.0, the only difference in the tree).

What goes in:
- Only the spots Lizard doesn't publish: `mw_utg_ip_bb`, `mw_co_sb_bb`, `mw_hj_sb_bb` and `mw_utg_sb_bb`.
- Each on its own tree (`tree` on the spot in `mw_index.json`).
- Each with a `source` (the build's name, and its entries' median iterations and mean best-response gain).
- Only entries that pass the checks: every entry is checked by its sha1 and by its header (fingerprints, tree, board),
  and one that fails is left out.
- A later publish keeps each spot's flops (`keep_previous_mw`).

How they're served:
- `engine/mw_built.py` holds their built ranges: run `mw_built_ranges.py --commit ee80ff5 --spots ... --merge --source
  "..."`. It reproduced every fingerprint.
- The engine serves a spot as built only within `NEAR_DIST`, or within a spot's own `NEAR_DIST_SPOT` (empty: see
  ACCURACY section 35). A spot past it (`mw_hj_sb_bb`, `mw_utg_sb_bb`) is withheld everywhere (`mw_near.withheld`):
  never served as built, borrowed by another table's pot or read as an instant stand-in. Where a served one is
  borrowed or stands in, the answer's text names the build too.
- The Reports page marks these spots' reports approximate and names the build.

Once the spots are live, run `.venv/bin/python scripts/library/published_fps.py --reason "gtosolver's 3-way build on
5e7dbc8's game, on charts that have moved since: served as built within NEAR_DIST, withheld past it
(engine/mw_near.py)"`. Today's charts give them other ranges, so they're listed stale. The script also marks the two
spots `mw_near.withheld` holds back as `withheld`, and `test_published_fps.py` then checks that they stay withheld
instead of served. Spots already listed stale keep their own reasons. Then commit the fixture. (Checked against the
stage, 2026-11-24: 12 stale, 2 withheld, the test passes.)

The `claude/hopeful-carson-c97373` re-pin (gto-solver 5e7dbc8) was not merged. The library doesn't need it: the spots'
entries are read by the tree each spot carries.

### The library on R2 (past Pages' budget)

GitHub Pages serves at most about 1 GB a site, and `assemble.py` keeps the Pages part under 900 MiB and 126,000 files.
Past that, whole spot directories ("sets") go to a Cloudflare R2 bucket:

1. `assemble.py` takes `--r2-base`, or the `LIZARD_R2_BASE` environment variable: the bucket's public https base,
   ending in `/`. It moves sets in `host_tier` order (single-size first, then breadth, other games' 3-way spots, other
   formats, heads-up 6-max, and the published 3-way spots last) until the rest fits.
2. It writes `hosts.json` beside `index.json`: `{"format":1,"hosts":{"r2":base},"sets":{spot:"r2"}}`. It also marks each
   moved spot's index entry `"host":"r2"`, and puts an `r2` block (base, sets, files, bytes) in `lizard-library.json`.
   With an R2 base the caps rise by `R2_EXTRA_FILES` (300,000) and `R2_SS_BYTES` (2 GiB), and R2 holds at most
   `R2_MAX_BYTES` (8 GiB).
3. The stage keeps every file. `publish.sh` runs `scripts/library/r2_upload.py`, which sends only new or changed files
   (a manifest in `library-build/r2-manifest.json`, resumable) before it pushes Pages. It leaves the R2 sets out of the
   Pages clone, and keeps the whole release in `library-build/release-full` for the next run's `--previous`.
4. Readers:
   - The web reads hosts.json only for a spot marked `host` (`web/src/library/hosts.ts`, `LibraryFiles.url`).
   - The solver worker reads it the first time a spot's file is asked for (`scripts/pyodide/worker-edits.mjs`, declared
     in `solver/UPSTREAM.json`).
   - Both take only an https base ending in `/`. The web also needs the base's origin in the build's
     `VITE_LIBRARY_HOSTS`, the same list the page's CSP `connect-src` gets.
   - Without an R2 base nothing moves and nothing changes.

Headers:
- Entries (`.bin`) are sent with `Cache-Control: public, max-age=14400`. The worker and the web ask for each with
  `?v=<its hash in the index>`, so a rebuilt entry is a new URL and is read at once. The 4 hours bound only a cache
  that ignores the query string; even then the engine refuses an entry whose header isn't its index's and solves
  live.
- JSON files are sent with `public, max-age=300`.
- The page is cross-origin isolated (COEP require-corp), so it and the worker read R2 by CORS. The bucket needs the
  policy in `scripts/library/r2-cors.json`: GET and HEAD from `https://www.michael-han.com` and the local dev and
  preview ports.

Owner steps (once; R2 wasn't enabled on the account on 2026-11-24, so none of this is done):

1. In the Cloudflare dashboard, open R2 and enable it (it asks to accept R2's terms; the free tier covers 10 GB-month).
2. Create the bucket: `wrangler r2 bucket create lizard-library` (wrangler is logged in on this Mac as the owner).
3. Give it a public custom domain, for example `lib.michael-han.com`: the bucket's Settings, then Custom Domains.
   Avoid the `r2.dev` URL, which is rate-limited.
4. Set its CORS policy: `wrangler r2 bucket cors set lizard-library --file scripts/library/r2-cors.json`.
5. Create an R2 API token with Object Read & Write on that bucket (R2, then Manage API tokens). Its S3 credentials go
   in `~/.config/lizard/r2.env`, mode 600, which `publish.sh` reads:

   ```bash
   LIZARD_R2_BASE=https://lib.michael-han.com/lizard-library/
   R2_ACCOUNT_ID=<32 hex digits>
   R2_ACCESS_KEY_ID=...
   R2_SECRET_ACCESS_KEY=...
   R2_BUCKET=lizard-library
   ```

6. In the GitHub repository's Actions variables, set `LIZARD_LIBRARY_HOSTS=https://lib.michael-han.com`, then let the
   next app deploy run. The page's CSP then allows that origin and the web reads hosts.json for it. CI needs no
   Cloudflare token: only `publish.sh`, on this Mac, writes to R2.

Check before relying on it:
- `DRY_RUN=1 scripts/library/publish.sh` prints what `r2_upload.py` would send.
- `r2_upload.py --stage library-build/stage --verify` HEADs every key the manifest lists.
- `r2_upload.py --prune`, run after a publish, deletes keys of sets that went back to Pages.
- `curl -sI -H 'Origin: https://www.michael-han.com' <base><spot>/<flop>.bin` should show
  `access-control-allow-origin` and the cache header.

Roll back: revert the clone as below (the old `index.json` and `hosts.json` come back). The R2 objects stay, because
an upload only adds or replaces files.

### When new heads-up flops appear

Run `publish.sh` again. The app needs no redeploy:

- the worker fetches `index.json` when it boots (GitHub Pages lets browsers cache it for up to 10 minutes);
- the Library page reads it with `no-cache`;
- a flop that is not published yet is solved live in the meantime.

A launchd job does this every 6 hours (§4).

### Roll back the library

The clone keeps history:

```bash
git -C library-build/lizard-library revert --no-edit HEAD && git -C library-build/lizard-library push
```

Never run `solver/scripts/deploy_library.sh`: it publishes to `michaellhan/gto-solver-library`, which belongs to the
classic app. It is guarded to refuse from this snapshot.

## 3. Known hosting issues (pre-existing, domain-wide, not changed by Lizard)

1. **The GitHub Pages certificate for `www.michael-han.com` expired on 2026-11-02**, and its ACME authorization is
   stuck (`gh api repos/michaellhan/michaellhan.github.io/pages` reports state `bad_authz`). The site still works over
   https because Cloudflare terminates TLS. If Cloudflare's SSL mode were set to "Full (strict)", every path on the
   domain would fail. Fixing it means re-requesting the certificate on the user site's Pages settings, possibly with
   Cloudflare's proxy briefly off; that is the owner's call.
2. **Done (checked 2026-11-15): `http://` redirects to https.** Cloudflare's "Always Use HTTPS" is on:
   `curl -sI http://www.michael-han.com/lizard/` answers 301 with `Location: https://www.michael-han.com/lizard/`, and
   the site root does the same. Lizard's own redirect in `main.tsx` stays as a fallback. The certificate in 1 stays as
   it is, by the owner's decision of 2026-11-05.

## 4. Scheduled library publishing (installed 2026-11-05)

The owner approved this on 2026-11-05. launchd runs `publish.sh` on this Mac every 6 hours, through `slot.sh`, so it waits
for a CPU slot and for any heavy work of this repo's that holds one. A run with nothing new ends at "nothing changed since
the last publish"; a run that pushes holds its slot, idle, until the live index matches, at most 10 minutes. launchd
catches up once after the Mac has slept, and never starts a second run while one is going.

- The job: `scripts/library/com.michaelhan.lizard-library.plist`, installed as
  `~/Library/LaunchAgents/com.michaelhan.lizard-library.plist`.
- The log: `~/Library/Logs/lizard-library.log`.
- Run it now: `launchctl kickstart gui/$(id -u)/com.michaelhan.lizard-library`.
- See how the last run ended: `launchctl print gui/$(id -u)/com.michaelhan.lizard-library | grep "last exit"`.

Reinstall it after changing the file:

```bash
launchctl bootout gui/$(id -u)/com.michaelhan.lizard-library
cp scripts/library/com.michaelhan.lizard-library.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.michaelhan.lizard-library.plist
```

Remove it, when the builds are finished and published:

```bash
launchctl bootout gui/$(id -u)/com.michaelhan.lizard-library
rm ~/Library/LaunchAgents/com.michaelhan.lizard-library.plist
```

Each run also takes the next step on the nut shares (`scripts/library/nuts.py`). It prints "nuts: not yet" while a heads-up
build runs or a spot is short of its target, as the owner chose. After that one run computes every flop's share, in one slot on
one core, for about one to two hours, saving as it goes to `library-build/nuts/`, and the same run publishes them. A flop new
to the stage gets its share on the run after. Don't remove the job until the log shows that done.

What the first runs found about this Mac, each as an error in the job's log or exit code:

| Setting | Why |
| --- | --- |
| launchd starts `/bin/bash`, which starts `zsh slot.sh` | Started directly, zsh can't read `~/Desktop` under launchd: "can't open input file". |
| `/usr/bin` before `/opt/homebrew/bin` on `PATH` | Homebrew's git fails under launchd: "Unable to read current working directory: Operation not permitted". Apple's git works, and has the keychain helper itself. |
| The log is in `~/Library/Logs` | `app.hclubs.refresh`, which logs under `~/Desktop`, exits 78 without starting. Lizard's was never tried there. |

## 5. Local preview

```bash
npm run build && npm run preview
```

Serves `web/dist` at http://localhost:4173/lizard/ with the COOP/COEP headers. The library paths are proxied to the
live site.

## 6. Account sync (service up, sign-in waiting on the Google client)

Done: the database, its schema, the Worker on its route, and the panel in the site (`LIZARD_SYNC=on`, a repo variable). The
design and what it costs in privacy are in `docs/SYNC_DESIGN.md`. The service is a Cloudflare Worker with a D1 database at
`www.michael-han.com/lizard/api/*`, which goes in front of Pages for that path only.

Wrangler is logged in on this Mac by `npx wrangler@4 login` (`workers_scripts`, `workers_routes`, `d1` write). No token is
needed, as nothing in CI deploys the Worker, so a change to `worker/` is deployed by hand from `worker/`, alongside the site
change that goes with it:

```bash
npx wrangler@4 deploy
```

Moving from magic link to Google, on the live database, once (the old sign-in's table and column go; an account made by email
can no longer be reached, as what found it was a hash of the address):

```bash
npx wrangler@4 d1 execute lizard-sync --remote --command "ALTER TABLE users RENAME COLUMN email_hash TO account_hash; DROP TABLE login_tokens;"
```

```bash
openssl rand -base64 32 | npx wrangler@4 secret put ACCOUNT_HMAC_KEY
```

```bash
npx wrangler@4 secret delete EMAIL_HMAC_KEY
```

```bash
npx wrangler@4 secret delete RESEND_API_KEY
```

What needs the owner's Google account:

1. [Google Cloud console](https://console.cloud.google.com/): a new project, say `Lizard`.
2. Google Auth Platform, Get started: app name `Lizard`, a support address, Audience **External**, a contact address.
3. Audience: **Publish app**. Without this only listed test users can sign in. It asks only for `openid`, which needs no review
   by Google; a logo would need one, so leave that out.
4. Clients, Create client: type **Web application**, with this exact Authorized redirect URI:

   `https://www.michael-han.com/lizard/api/auth/google/callback`

5. The client ID goes in `worker/wrangler.toml` as `GOOGLE_CLIENT_ID`. It isn't a secret. The client secret is, and goes in only
   at this hidden prompt, from `worker/`:

```bash
npx wrangler@4 secret put GOOGLE_CLIENT_SECRET
```

6. Check it for real: sign in with Google, see it sync with nothing to type, sign in in a second browser, delete something in
   one and see it go in the other, delete the account, and read the D1 rows to see that nothing of it is left.
7. The live `users` table still has the unused `salt` and `check_value` columns of the encrypted version, holding the old test
   account's values. `worker/schema.sql` no longer has them and nothing reads them. Once that account is deleted they're empty,
   and these drop them:

```bash
npx wrangler@4 d1 execute lizard-sync --remote --command "ALTER TABLE users DROP COLUMN salt; ALTER TABLE users DROP COLUMN check_value;"
```

To take it down, set `LIZARD_SYNC` off and redeploy, then remove the route (`npx wrangler@4 delete` from `worker/` removes the Worker and its route, and leaves the database). Local data is untouched by either.

## 7. AI explanations (service up, waiting on the owner's Anthropic key)

Done (2026-11-22): the Worker `lizard-explain` (`explain-worker/`) on the route `www.michael-han.com/lizard/api/explain*`,
which is more specific than the sync Worker's `/lizard/api/*`, so Cloudflare sends these paths to it and everything else
under `/lizard/api/` to sync as before; its D1 database `lizard-explain` (`fd1d8c2d-1ada-4166-9755-23c3d103660e`) with
`explain-worker/schema.sql` applied; the Explain buttons in the site, off until a build variable turns them on. The model
(Claude Haiku 5.5), the system prompt and the $20/month hard cap are fixed in the Worker's code (`prompt.ts`,
`budget.ts`); the design is in the AI explanations row of `docs/FEATURE_MATRIX.md`.

Until the key exists the Worker answers every request, and its health check, with `{"error":"not_configured"}` (503).
Checked live on 2026-11-22:

```bash
curl -s -H 'origin: https://www.michael-han.com' https://www.michael-han.com/lizard/api/explain/health
```

What the owner does, once:

1. Create an Anthropic API key for Lizard in the Anthropic Console (a key of its own, so it can be revoked alone; a
   spend limit of about $20 there, where the Console offers one, is a second guard beside the Worker's cap).
2. Put it in as the Worker's secret, at this hidden prompt, from `explain-worker/`:

```bash
npx wrangler@4 secret put ANTHROPIC_API_KEY
```

3. Check that the health check now answers `{"ok":true,"model":"claude-haiku-5-5"}` (the `curl` above).
4. Turn the buttons on in the site: set the repo variable and run the deploy (any push to `main`, or the workflow by hand):

```bash
gh variable set LIZARD_EXPLAIN --body on
```

```bash
gh workflow run deploy.yml --ref main
```

5. Click Explain once on a Practice verdict, an Analyze decision and a Study node, and read each answer against the numbers
   above it. Then the matrix row can move past PARTIAL.

A change to `explain-worker/` is deployed by hand from `explain-worker/` (nothing in CI deploys it; CI runs its tests):

```bash
npm ci --ignore-scripts && npx wrangler@4 deploy
```

The month's spend, in nanodollars (1e-9 USD; the cap is 20,000,000,000), and the request count:

```bash
npx wrangler@4 d1 execute lizard-explain --remote --command "SELECT * FROM budget"
```

To switch it off: unset `LIZARD_EXPLAIN` and redeploy the site (the buttons go), and `npx wrangler@4 secret delete
ANTHROPIC_API_KEY` from `explain-worker/` (the Worker answers `not_configured` again). `npx wrangler@4 delete` there
removes the Worker and its route, and leaves the database.

## 8. Private heads-up tables, "Play a friend" (service up, page off until a build variable)

Done (2026-11-22): the Worker `lizard-arena` (`arena-worker/`) on the route `www.michael-han.com/lizard/api/arena*`,
more specific than the sync Worker's `/lizard/api/*` as explain's is, with two SQLite-backed Durable Object classes
(migration `v1`): `ArenaTable`, one per table (the dealer: the deck, both hands, the clocks, its sockets), and
`ArenaLimits` (the per-IP and site-wide counts for making tables and opening sockets, each IP's kept as a salted hash,
its counts deleted two days after its last use). No database, no secret, nothing stored about a player beyond the name
typed at the table; a table deletes itself 30 minutes after its last move. The page (`web/src/features/arena/`, route
`/lizard/arena`) is off until a build variable turns it on. The design is in the Multiplayer / HU arena row of
`docs/FEATURE_MATRIX.md`.

Checked live on 2026-11-22 (Version `b6cd5c89`): the health check answered `{"ok":true}`, a POST from another origin
was refused (403), and the live check below passed, two WebSocket clients playing a hand to a showdown with neither sent
the other's cards or a board card early:

```bash
curl -s https://www.michael-han.com/lizard/api/arena/health
```

```bash
node arena-worker/scripts/live-check.mjs
```

To turn the page on (the owner's or coordinator's call): set the repo variable and run the deploy (any push to `main`,
or the workflow by hand), then play a hand from two browsers on the live site. Then the matrix row can say it was clicked
through live.

```bash
gh variable set LIZARD_ARENA --body on
```

```bash
gh workflow run deploy.yml --ref main
```

A change to `arena-worker/` is deployed by hand from `arena-worker/` (nothing in CI deploys it; CI runs its tests). It
has no dependencies of its own, so no `npm ci`; it shares `web/src/features/arena/protocol.ts` and `web/src/poker/`
with the site, so a change there that touches the table's rules wants a Worker deploy too:

```bash
npx wrangler@4 deploy
```

Limits, in `arena-worker/src/limits.ts` and `web/src/features/arena/protocol.ts`: 10 tables an hour and 40 a day per IP
(an IPv6 /64 counts as one), 2,000 a day across the site, 30 sockets a minute per IP; a message of at most 512 bytes and
30 in 10 seconds (twice that closes the socket); two seats, no spectators, at most 4 sockets on a table at once (two
seats and a reconnect each); names of 1-16 letters, digits, spaces and `._-`. On Cloudflare's free plan a hand costs
about 20-40 socket messages and a few Durable Object writes, far inside the daily allowance.

To switch it off: unset `LIZARD_ARENA` and redeploy the site (the page goes). `npx wrangler@4 delete` from
`arena-worker/` removes the Worker, its route and its Durable Objects (open tables close).
