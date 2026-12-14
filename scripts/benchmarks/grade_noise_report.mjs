// The grading scale's live noise and clear-blunder line (docs/ACCURACY.md section 42), from
// scripts/benchmarks/grade_noise.py's records (W17), every combo and action graded through web/src/grading/grade.ts
// gradeAnswer, each answer's basis built as Practice builds it (provenance.ts provenanceOf, grading/basis.ts basisOf).
//
// Run from the repository root (seconds to a few minutes; one process, under 1 GB):
//     node scripts/benchmarks/grade_noise_report.mjs grade_noise.jsonl [--json summary.json] [--rules all|current]
//
// Part 1, the live noise: Fast's EV gap from each action to the best, per combo, against the 1,000-iteration reference's
// on the same game (|gap - gap_ref|, % of the pot), at the median, 90th and 95th percentiles, and as a multiple of
// Fast's distance from equilibrium; the same for the game read at 10-500 iterations (answers further out); then each
// answer graded against the reference under candidate noise rules (a floor, % of the pot, and a factor on the distance),
// each at its own noise, as docs/ACCURACY.md section 27 tabled it.
// Part 2, the clear-blunder line: answers whose error can't be measured (capGist: cut short, approximate, ranges that
// lean on the betting rules, the rules' own answer), each action they'd grade Mistake or Blunder uncapped binned by the
// loss past their noise, against the reference's verdict on the same combo and action.
import { createRequire } from "node:module";
import { createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : dflt;
};
const files = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
if (!files.length) {
  console.error("usage: node scripts/benchmarks/grade_noise_report.mjs grade_noise.jsonl [more.jsonl] [--json out.json]");
  process.exit(2);
}
const req = createRequire(resolve(ROOT, "package.json"));
const { createJiti } = await import(pathToFileURL(req.resolve("jiti")).href);
const jiti = createJiti(import.meta.url, { alias: { "@": resolve(ROOT, "web/src") }, interopDefault: true });
const G = await jiti.import(resolve(ROOT, "web/src/grading/grade.ts"));
const B = await jiti.import(resolve(ROOT, "web/src/grading/basis.ts"));
const P = await jiti.import(resolve(ROOT, "web/src/solver/provenance.ts"));

const OK = new Set(["Best", "Correct"]);
const RANK = { Best: 0, Correct: 0, Inaccuracy: 1, Mistake: 2, Blunder: 3 };
const PLAYED = 0.005;

// ---- statistics
const quant = (xs, p) => {
  if (!xs.length) return NaN;
  const s = Float64Array.from(xs).sort();
  const pos = p * (s.length - 1);
  const lo = Math.floor(pos);
  return lo + 1 < s.length ? s[lo] + (s[lo + 1] - s[lo]) * (pos - lo) : s[lo];
};
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : "–");
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const pc = (k, n) => (n ? `${((100 * k) / n).toFixed(1)}%` : "–");
const med = (xs) => quant(xs, 0.5);
const range = (xs) => (xs.length ? `${f2(Math.min(...xs))}-${f2(Math.max(...xs))}` : "–");

// ---- reading an answer set (grade_noise.py `pack`)
const evsOf = (S, i) => S.evs.map((row) => row[i]);
const freqsOf = (S, i) => S.strat.map((row) => row[i]);
const gaps = (evs) => {
  const top = Math.max(...evs);
  return evs.map((e) => top - e);
};

function spotKeys(rec) {
  const [pre, board, street, closed, kind] = rec.spot.split("/");
  const players = rec.players ?? 2;
  const hp = rec.fast?.hero_p;
  return {
    id: rec.spot,
    pre,
    board,
    street,
    closed,
    kind,
    players,
    pot: pre.startsWith("3bp") ? "3bet" : players > 2 ? `${players}-way` : "single-raised",
    seat: players > 2 ? `${players}-way` : hp === 0 ? "OOP" : "IP",
    decision: players > 2 ? (kind === "btnb" ? "facing a bet" : "first or after checks") : kind === "o" ? "first to act" : kind === "i" ? "after a check" : "facing a bet",
  };
}

// ---- Part 1: an answer's EV gaps against the reference's, on the same game (same combos and actions)
const errGroups = new Map(); // group -> {errs, ratios, played errs, spots: [{expl, p50, p90, p95}], iters}
function errGroup(name) {
  if (!errGroups.has(name)) errGroups.set(name, { errs: [], ratios: [], playedErrs: [], spots: [], iters: [], expls: [] });
  return errGroups.get(name);
}

/** Per-pair EV-gap error of answer A off reference R, % of the pot. */
function gapErrors(A, R) {
  const ri = new Map(R.combos.map((c, j) => [c, j]));
  const pot = R.pot;
  const out = [];
  if (A.actions.join("|") !== R.actions.join("|")) return out;
  for (let i = 0; i < A.combos.length; i++) {
    const j = ri.get(A.combos[i]);
    if (j === undefined) continue;
    const ga = gaps(evsOf(A, i));
    const gr = gaps(evsOf(R, j));
    const fa = freqsOf(A, i);
    const fr = freqsOf(R, j);
    for (let a = 0; a < ga.length; a++) out.push({ err: (Math.abs(ga[a] - gr[a]) / pot) * 100, played: fa[a] >= PLAYED || fr[a] >= PLAYED, rough: !!A.rough?.[a] });
  }
  return out;
}

/** The pairs' errors into each group (`groupNames`), and the actions not marked rough into "<group>, not rough" as well
 * (`splitRough`: a rough action's EV has its own measured allowance, grade.ts roughErrPct). */
function addErrs(groupNames, A, R, splitRough = false) {
  const es = gapErrors(A, R);
  if (!es.length) return;
  const sets = [[groupNames, es]];
  if (splitRough) sets.push([groupNames.map((g) => `${g}, not rough`), es.filter((x) => !x.rough)]);
  for (const [names, xs] of sets) {
    if (!xs.length) continue;
    const errs = xs.map((x) => x.err);
    const spot = { expl: A.expl, iters: A.iters, p50: quant(errs, 0.5), p90: quant(errs, 0.9), p95: quant(errs, 0.95) };
    for (const g of names) {
      const G_ = errGroup(g);
      for (const x of xs) {
        G_.errs.push(x.err);
        if (A.expl > 0) G_.ratios.push(x.err / A.expl);
        if (x.played) G_.playedErrs.push(x.err);
      }
      G_.spots.push(spot);
      G_.iters.push(A.iters);
      G_.expls.push(A.expl);
    }
  }
}

// ---- grading under candidate noise rules
const RULES_ALL = [
  { name: "Before (0.011bb)", abs: 0.011 },
  { name: "2×, floor 0.25%", floor: 0.25, k: 2 },
  { name: "1×, floor 0.5%", floor: 0.5, k: 1 },
  { name: "**2×, floor 0.5% (now)**", floor: 0.5, k: 2, now: true },
  { name: "3×, floor 0.5%", floor: 0.5, k: 3 },
  { name: "4×, floor 0.5%", floor: 0.5, k: 4 },
  { name: "2×, floor 0.75%", floor: 0.75, k: 2 },
  { name: "2×, floor 1%", floor: 1, k: 2 },
  { name: "3×, floor 1%", floor: 1, k: 3 },
];
const RULES = opt("--rules", "all") === "current" ? RULES_ALL.filter((r) => r.now) : RULES_ALL;
const noiseBy = (rule, expl, pot) => (rule.abs !== undefined ? rule.abs : Math.max((rule.floor / 100) * pot, ((rule.k * Math.max(expl, 0)) / 100) * pot));

const tables = new Map(); // table -> rule -> counts
function tally(table, rule) {
  if (!tables.has(table)) tables.set(table, new Map());
  const t = tables.get(table);
  if (!t.has(rule.name)) t.set(rule.name, { n: 0, below: 0, belowRefOk: 0, okRefBelow: 0, okRefMistake: 0, differ: 0, played: 0, playedBelow: 0, low: 0, lowBelow: 0, lowBelowTruthOk: 0, refMistake: 0, refMistakeBelowMistake: 0, belowTruthOk: 0, truthBelow: 0, okTruthBelow: 0, truthMistake: 0, okTruthMistake: 0 });
  return t.get(rule.name);
}

/** Every combo and action of answer A graded under each rule at A's own noise, and the reference's at its own. Heads-up
 * (`roughToo`), an action marked rough has its allowance on top and is tallied in "<table>: rough actions", the rest in
 * "<table>: not rough". */
function gradeTable(tableBase, A, R, roughToo) {
  if (A.actions.join("|") !== R.actions.join("|")) return;
  const ri = new Map(R.combos.map((c, j) => [c, j]));
  const pot = R.pot;
  for (let i = 0; i < A.combos.length; i++) {
    const j = ri.get(A.combos[i]);
    if (j === undefined) continue;
    const ea = evsOf(A, i);
    const er = evsOf(R, j);
    const fa = freqsOf(A, i);
    const fr = freqsOf(R, j);
    // (the truth, fixed whatever rule the answer is graded under: the reference at the current rule)
    const bT = { source: "live", exploitabilityPct: R.expl, ...(roughToo ? { rough: R.rough, iterations: R.iters } : {}) };
    const gT = ea.map((_, a) => G.gradeAnswer({ freqs: fr, evs: er, pot }, a, bT));
    for (const rule of RULES) {
      const nA = noiseBy(rule, A.expl, pot);
      const nR = noiseBy(rule, R.expl, pot);
      const bA = { source: "live", noise: nA, ...(roughToo ? { rough: A.rough, iterations: A.iters } : {}) };
      const bR = { source: "live", noise: nR, ...(roughToo ? { rough: R.rough, iterations: R.iters } : {}) };
      for (let a = 0; a < ea.length; a++) {
        const gA = G.gradeAnswer({ freqs: fa, evs: ea, pot }, a, bA);
        const gR = G.gradeAnswer({ freqs: fr, evs: er, pot }, a, bR);
        const tableNames = roughToo ? tableBase.map((t) => `${t}: ${A.rough[a] ? "rough actions (with their allowance)" : "not rough"}`) : tableBase;
        for (const tn of tableNames) {
          const c = tally(tn, rule);
          c.n++;
          const belowA = !OK.has(gA.verdict);
          const belowR = !OK.has(gR.verdict);
          if (belowA) c.below++;
          if (belowA && !belowR) c.belowRefOk++;
          if (!belowA && belowR) c.okRefBelow++;
          if (!belowA && RANK[gR.verdict] >= 2) c.okRefMistake++;
          if (gA.verdict !== gR.verdict && !(OK.has(gA.verdict) && OK.has(gR.verdict))) c.differ++;
          if (RANK[gR.verdict] >= 2) {
            c.refMistake++;
            if (RANK[gA.verdict] < 2) c.refMistakeBelowMistake++;
          }
          if (belowA && OK.has(gT[a].verdict)) c.belowTruthOk++;
          if (!OK.has(gT[a].verdict)) {
            c.truthBelow++;
            if (!belowA) c.okTruthBelow++;
          }
          if (RANK[gT[a].verdict] >= 2) {
            c.truthMistake++;
            if (!belowA) c.okTruthMistake++;
          }
          if (fa[a] >= PLAYED) {
            c.played++;
            if (belowA) c.playedBelow++;
            if (fa[a] < 0.1) {
              c.low++;
              if (belowA) c.lowBelow++;
              if (belowA && OK.has(gT[a].verdict)) c.lowBelowTruthOk++;
            }
          }
        }
      }
    }
  }
}

// ---- Part 2: answers that can't condemn a line, against the reference
const CTX = (mode, partial = false) => ({ mode, transport: "worker", solverVersion: "w17", partial, now: 0 });
const capped = []; // {kind, sub, pastPct, uncapped verdict, capped verdict, ref verdict, ref pastPct, street, players}

/** Picks of a capped answer (spot per combo: freqs, evs, pot; basis) against the reference's grade of the same combo and
 * action (by name). Only picks the capped answer grades Mistake or Blunder uncapped are kept (the rest it grades as it
 * would anyway). */
function addCapped(kind, sub, keys, A, basisA, R, basisR, roughA, roughR) {
  const ri = new Map(R.combos.map((c, j) => [c, j]));
  const amap = A.actions.map((n) => refActions(n, R.actions));
  for (let i = 0; i < A.combos.length; i++) {
    const j = ri.get(A.combos[i]);
    if (j === undefined) continue;
    const ea = evsOf(A, i);
    const er = evsOf(R, j);
    if (!ea.every(Number.isFinite) || !er.every(Number.isFinite)) continue;
    const fa = freqsOf(A, i);
    const fr = freqsOf(R, j);
    for (let a = 0; a < ea.length; a++) {
      if (!amap[a].length) continue;
      pickCapped(kind, sub, keys, { freqs: fa, evs: ea, pot: A.pot, names: A.actions }, a, roughA ? { ...basisA, rough: A.rough, iterations: A.iters } : basisA,
        { freqs: fr, evs: er, pot: R.pot }, amap[a], roughR ? { ...basisR, rough: R.rough, iterations: R.iters } : basisR);
    }
  }
}

/** The reference's actions that stand for answer action `name`: the same name, or for a bet size the reference doesn't
 * have (a Quick 3-way flop's small game bets half the pot; Fast's game 33 and 75%) its sizes either side of it, with the
 * size (`sizeAt`) and theirs (`sizes`) to read the reference between them. */
function refActions(name, refNames) {
  const i = refNames.indexOf(name);
  if (i >= 0) return [i];
  const size = (n) => {
    const m = /^bet (\d+)%$/.exec(n);
    return m ? Number(m[1]) : null;
  };
  const x = size(name);
  if (x === null) return [];
  const bets = refNames.map((n, j) => [size(n), j]).filter(([v]) => v !== null);
  const below = bets.filter(([v]) => v < x).sort((p, q) => q[0] - p[0])[0];
  const above = bets.filter(([v]) => v > x).sort((p, q) => p[0] - q[0])[0];
  // (a size past the reference's largest or under its smallest has nothing to read it by: left out)
  if (!below || !above) return [];
  return Object.assign([below[1], above[1]], { sizeAt: x, sizes: [below[0], above[0]] });
}

/** The reference's verdict on answer action `a` (refActions `aRs`): its own where it has the action; for a size it lacks,
 * the size read between its neighbours (EV and frequency by the size, a virtual action beside its own), and the kinder
 * of the two neighbours' verdicts (`kind`: a confirmation that needs both). */
function refVerdicts(spotR, aRs, basisR) {
  if (aRs.sizeAt === undefined) {
    const g = G.gradeAnswer(spotR, aRs[0], basisR);
    return { mid: g, kind: g };
  }
  const kind = aRs.map((aR) => G.gradeAnswer(spotR, aR, basisR)).sort((p, q) => RANK[p.verdict] - RANK[q.verdict])[0];
  const [lo, hi] = aRs;
  const t = (aRs.sizeAt - aRs.sizes[0]) / (aRs.sizes[1] - aRs.sizes[0]);
  const ev = spotR.evs[lo] + t * (spotR.evs[hi] - spotR.evs[lo]);
  const f = spotR.freqs[lo] + t * (spotR.freqs[hi] - spotR.freqs[lo]);
  const spot = { freqs: [...spotR.freqs, f], evs: [...spotR.evs, ev], pot: spotR.pot };
  const rough = basisR.rough ? [...basisR.rough, !!(basisR.rough[lo] && basisR.rough[hi])] : undefined;
  return { mid: G.gradeAnswer(spot, spotR.freqs.length, { ...basisR, ...(rough ? { rough } : {}) }), kind };
}

function pickCapped(kind, sub, keys, spotA, a, basisA, spotR, aRs, basisR) {
  const g = G.gradeAnswer(spotA, a, basisA);
  const { noise, extra } = G.actionNoise(basisA, spotA.pot, a);
  const u = G.grade({ ...spotA, source: basisA.source, noise, extra }, a);
  const { mid: gr, kind: gk } = refVerdicts(spotR, aRs, basisR);
  capStats.picks++;
  if (g.capped || g.clearWhy) capStats.cappedOrClear++;
  if (RANK[u.verdict] < 2) return;
  if (!(g.capped || g.clearWhy)) {
    capStats.notCappedMistake++;
    return;
  }
  capped.push({ kind, sub, spot: keys.id, act: spotA.names?.[a], pastPct: u.pastPct ?? 0, u: u.verdict, g: g.verdict, ref: gr.verdict, refPast: gr.pastPct ?? 0, refKind: gk.verdict, between: aRs.sizeAt !== undefined, street: keys.street, players: keys.players });
}
const capStats = { picks: 0, cappedOrClear: 0, notCappedMistake: 0 };

const liveBasis = (S, street, mode = "fast") => {
  const approx = S.expl > 10 * (mode === "accurate" ? 0.1 : 0.2);
  const res = { street, solver: { iterations: S.iters, exploitability_pct: S.expl, ...(approx ? { approximate: true, target_pct: 0.2 } : {}) } };
  return B.basisOf(P.provenanceOf(res, CTX(mode)), { res });
};
const refBasis = (R) => ({ source: "live", exploitabilityPct: R.expl, band: P.bandOf(R.expl), iterations: R.iters });

// ---- the records
const counts = { spots: 0, offLine: 0, errors: 0, hu: 0, mw3: 0, mw4: 0, fastLeans: 0, quickLeans: 0, quickNotLeans: 0, quickMissing: 0, rules: 0, rulesSkipped: 0 };
const notes = [];
const fastIters = { hu: [], mw3: [], mw4: [] };
const fastExpl = { hu: [], mw3: [], mw4: [] };
const refExpl = [];
const quickLeanWhy = new Map();

for (const file of files) {
  const rl = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const rec = JSON.parse(line);
    counts.spots++;
    if (rec.off_line) {
      counts.offLine++;
      continue;
    }
    if (rec.error || !rec.fast || !rec.ref) {
      counts.errors++;
      notes.push(`${rec.spot}: ${String(rec.error ?? "no fast/ref").slice(0, 160)}`);
      continue;
    }
    const k = spotKeys(rec);
    const F = rec.fast;
    const R = rec.ref;
    refExpl.push(R.expl);
    const hu = k.players === 2;
    const tag = hu ? "hu" : k.players === 3 ? "mw3" : "mw4";
    counts[tag]++;
    fastIters[tag].push(F.iters);
    fastExpl[tag].push(F.expl);
    // Part 1: Fast against the reference
    const groups = hu
      ? ["all heads-up", `street: ${k.street}`, `pot: ${k.pot}`, `seat: ${k.seat}`, `decision: ${k.decision}`, `board: ${k.board}`]
      : [`${k.players}-way flops`];
    addErrs(groups.map((g) => `fast | ${g}`), F, R, hu);
    gradeTable(hu ? ["Fast, heads-up", `Fast, heads-up ${k.street}s`] : [`Fast, ${k.players}-way flops`], F, R, hu);
    const fastLeans = F.practice ? P.leansOnRules(F.practice) : false;
    if (fastLeans) counts.fastLeans++;
    // checkpoints: the same game read further out
    for (const key of Object.keys(rec)) {
      const m = /^c(\d+)$/.exec(key);
      if (!m || !hu) continue;
      const C = rec[key];
      const bin = C.expl < 0.25 ? "<0.25%" : C.expl < 0.5 ? "0.25-0.5%" : C.expl < 1 ? "0.5-1%" : C.expl < 2 ? "1-2%" : C.expl < 3 ? "2-3%" : C.expl < 10 ? "3-10%" : "10%+";
      addErrs([`checkpoint | expl ${bin}`], C, R, true);
      if (C.expl <= 2 && C.expl >= 0.25) gradeTable(["Further out: heads-up answers 0.25-2% from equilibrium (uncapped)", `Further out: ${bin}`], C, R, true);
      // Part 2: the same snapshots as capped answers. Over 2% (10x Fast's target) the advisor calls them approximate
      // (band approximate); read before the solve measured itself (a progress read), cut short at the floor's noise.
      if (C.expl > 2) addCapped("approximate (slow solve)", `expl ${bin}`, k, C, liveBasis(C, k.street), R, refBasis(R), true, true);
      if (Number(m[1]) <= 100) {
        const cut = { source: "live", partial: true, approximate: true };
        addCapped("cut short (unmeasured)", `${m[1]} iterations`, k, C, cut, R, refBasis(R), true, true);
      }
    }
    // Quick: its own tree and ranges (the earlier streets narrowed by the rules), against the reference
    const Q = rec.quick;
    if (Q && !Q.error && Q.combos) {
      const qres = { ...(Q.practice ?? {}), solver: Q.practice?.solver ?? Q.answer?.solver, notes: Q.practice?.notes ?? Q.answer?.notes, street: k.street };
      // (a 3-way Quick flop: Practice's answer carries the small game's approximate flag, the Study capture doesn't)
      if (!hu && !qres.solver) qres.solver = Q.answer?.solver;
      if (!hu && Q.answer?.multiway) qres.multiway = true;
      const prov = P.provenanceOf(qres, CTX("quick"));
      const bq = B.basisOf(prov, { res: qres });
      const leans = bq.leans === true;
      const capGist = G.capReason(bq, 0, true);
      if (capGist && !fastLeans) {
        const kind = hu ? "ranges lean on the rules (Quick heads-up)" : `${k.players}-way Quick (${bq.approximateReason ? "small game" : leans ? "leans" : bq.band})`;
        addCapped(kind, k.street, k, Q, bq, R, refBasis(R), hu, hu);
        if (hu && leans) counts.quickLeans++;
        const why = capGist.split(",")[0];
        quickLeanWhy.set(why, (quickLeanWhy.get(why) ?? 0) + 1);
      } else if (!capGist) {
        counts.quickNotLeans++;
        // an uncapped Quick answer (a heads-up flop: the same solve as Fast's) is a live answer: Part 1
        addErrs([`quick (uncapped) | ${k.street}`], Q, R, hu);
      }
    } else if (Q) counts.quickMissing++;
    // 4-way: the betting rules' answer one hand at a time
    for (const x of rec.rules ?? []) {
      const res = { ...x.answer, actions: x.actions.map((n, i) => ({ action: n, freq: x.freqs[i], ev_bb: x.evs[i] })) };
      if (!x.evs.every((e) => typeof e === "number")) {
        counts.rulesSkipped++;
        continue;
      }
      counts.rules++;
      const prov = P.provenanceOf(res, CTX("quick"));
      const b = B.basisOf(prov, { res });
      const A = { combos: [x.combo], actions: x.actions, evs: x.evs.map((e) => [e]), strat: x.freqs.map((f) => [f]), pot: x.pot ?? R.pot, iters: 0, rough: x.actions.map(() => false) };
      addCapped(`${k.players}-way rules (${prov.source})`, k.kind, k, A, b, R, refBasis(R), false, false);
    }
  }
}

// ---- output
const out = [];
const say = (s = "") => out.push(s);
say(`# Grading noise and the clear-blunder line (scripts/benchmarks/grade_noise_report.mjs)`);
say();
say(`Records: ${counts.spots} spots; ${counts.offLine} left out as off the solve's lines; ${counts.errors} errors; measured: ${counts.hu} heads-up, ${counts.mw3} 3-way, ${counts.mw4} 4-way.`);
for (const t of ["hu", "mw3", "mw4"])
  if (fastIters[t].length) say(`Fast ${t}: ${range(fastIters[t])} iterations, ${range(fastExpl[t])}% from equilibrium (median ${f2(med(fastExpl[t]))}%).`);
say(`References: ${range(refExpl)}% from equilibrium (median ${f2(med(refExpl))}%). Fast's own Practice answer leans on the rules at ${counts.fastLeans} spots (left out of the Quick comparison).`);
if (notes.length) say(`Errors: ${notes.slice(0, 8).join("; ")}${notes.length > 8 ? " …" : ""}`);
say();
say(`## Part 1: EV-gap error off the reference, % of the pot`);
say();
say(`| Answers | Spots | Pairs | Distance from eq. (median, range) | p50 | p90 | p95 | p50/dist | p90/dist | p95/dist | Per spot p90/dist (median, max) | Played p90 | Played p95 |`);
say(`|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---|---:|---:|`);
const order = [...errGroups.keys()].sort((a, b) => (a.startsWith("checkpoint") === b.startsWith("checkpoint") ? 0 : a.startsWith("checkpoint") ? 1 : -1));
for (const name of order) {
  const g = errGroups.get(name);
  const per90 = g.spots.filter((s) => s.expl > 0).map((s) => s.p90 / s.expl);
  say(`| ${name} | ${g.spots.length} | ${g.errs.length} | ${f2(med(g.expls))}% (${range(g.expls)}) | ${f2(quant(g.errs, 0.5))} | ${f2(quant(g.errs, 0.9))} | ${f2(quant(g.errs, 0.95))} | ${f1(quant(g.ratios, 0.5))} | ${f1(quant(g.ratios, 0.9))} | ${f1(quant(g.ratios, 0.95))} | ${f1(med(per90))}, ${f1(Math.max(...per90))} | ${f2(quant(g.playedErrs, 0.9))} | ${f2(quant(g.playedErrs, 0.95))} |`);
}
say();
say(`## Part 1: grades against the reference's, each at its own noise`);
say();
for (const [tn, t] of tables) {
  say(`### ${tn}`);
  say();
  say(`| Rule | Pairs | Below Correct | of them, the reference OK | OK, the reference below | OK where the reference says Mistake+ | Reference Mistake+ graded under Mistake | Verdict differs | Played picks below Correct | Picks played 0.5-10% below Correct | of them, truth OK | Below Correct, truth OK | OK, truth below Correct | OK, truth Mistake+ |`);
  say(`|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|`);
  for (const rule of RULES) {
    const c = t.get(rule.name);
    if (!c) continue;
    say(`| ${rule.name} | ${c.n} | ${pc(c.below, c.n)} | ${pc(c.belowRefOk, c.below)} | ${pc(c.okRefBelow, c.n)} | ${c.okRefMistake} | ${pc(c.refMistakeBelowMistake, c.refMistake)} of ${c.refMistake} | ${pc(c.differ, c.n)} | ${pc(c.playedBelow, c.played)} of ${c.played} | ${pc(c.lowBelow, c.low)} of ${c.low} | ${pc(c.lowBelowTruthOk, c.lowBelow)} | ${pc(c.belowTruthOk, c.below)} | ${pc(c.okTruthBelow, c.truthBelow)} of ${c.truthBelow} | ${pc(c.okTruthMistake, c.truthMistake)} of ${c.truthMistake} |`);
  }
  say();
}

say(`## Part 2: answers that can't condemn a line, against the reference`);
say();
say(`Capped answers' picks: ${capStats.picks} graded; ${capped.length} the answer grades Mistake or Blunder uncapped (so capped at Inaccuracy, or a clear blunder); ${capStats.notCappedMistake} Mistake+ picks weren't capped (the answer could condemn).`);
if (quickLeanWhy.size) say(`Quick answers capped, by reason: ${[...quickLeanWhy].map(([w, n]) => `${w} (${n})`).join("; ")}. Quick answers not capped: ${counts.quickNotLeans}; missing: ${counts.quickMissing}. Rules answers: ${counts.rules} (${counts.rulesSkipped} without EVs).`);
say();
const BINS = [2, 4, 8, 12, 16, 20, 25, 30, 40, 60, Infinity];
const binOf = (x) => BINS.findIndex((b, i) => x >= b && x < BINS[i + 1]);
/** A rate's 95% interval, % (2.5th and 97.5th percentiles of 1,000 resamples of the spots, with replacement: picks of
 * one spot aren't independent). */
function byspot(rows, hit) {
  const per = new Map();
  for (const y of rows) {
    const c = per.get(y.spot) ?? [0, 0];
    c[0]++;
    if (hit(y)) c[1]++;
    per.set(y.spot, c);
  }
  const cs = [...per.values()];
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const rates = [];
  for (let b = 0; b < 1000; b++) {
    let n = 0;
    let k = 0;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[Math.floor(rnd() * cs.length)];
      n += c[0];
      k += c[1];
    }
    rates.push(n ? (100 * k) / n : NaN);
  }
  return [quant(rates, 0.025), quant(rates, 0.975)];
}

function binTable(title, rows) {
  say(`### ${title}`);
  say();
  say(`| Loss past the noise (% of pot) | Picks | Reference: Blunder | Mistake or worse | Inaccuracy | OK (Best/Correct) |`);
  say(`|---|---:|---:|---:|---:|---:|`);
  for (let i = 0; i + 1 < BINS.length; i++) {
    const r = rows.filter((x) => binOf(x.pastPct) === i);
    if (!r.length) continue;
    const n = r.length;
    const bl = r.filter((x) => x.ref === "Blunder").length;
    const mi = r.filter((x) => RANK[x.ref] >= 2).length;
    const ina = r.filter((x) => x.ref === "Inaccuracy").length;
    const ok = r.filter((x) => OK.has(x.ref)).length;
    say(`| ${BINS[i]}-${BINS[i + 1] === Infinity ? "" : BINS[i + 1]} | ${n} | ${pc(bl, n)} | ${pc(mi, n)} | ${pc(ina, n)} | ${pc(ok, n)} |`);
  }
  say();
  say(`| Line x: picks past x | Picks (spots) | Reference: Blunder (95% interval by spot) | Mistake or worse | OK |`);
  say(`|---|---:|---:|---:|---:|`);
  for (const x of [8, 10, 12, 15, 20, 25, 30, 40, 60]) {
    const r = rows.filter((y) => y.pastPct >= x);
    if (!r.length) continue;
    const n = r.length;
    const [lo, hi] = byspot(r, (y) => y.ref === "Blunder");
    say(`| ${x}% | ${n} (${new Set(r.map((y) => y.spot)).size}) | ${pc(r.filter((y) => y.ref === "Blunder").length, n)} (${f1(lo)}-${f1(hi)}) | ${pc(r.filter((y) => RANK[y.ref] >= 2).length, n)} | ${pc(r.filter((y) => OK.has(y.ref)).length, n)} |`);
  }
  say();
  say(`| Band: picks past x and short of ${G.CLEAR_PCT}% (graded Inaccuracy now) | Picks (spots) | Reference: Mistake or worse (95% interval by spot) | Blunder | OK |`);
  say(`|---|---:|---:|---:|---:|`);
  for (const x of [2, 4, 6, 8, 10, 12, 15]) {
    const r = rows.filter((y) => y.pastPct >= x && y.pastPct < G.CLEAR_PCT);
    if (!r.length) continue;
    const n = r.length;
    const [lo, hi] = byspot(r, (y) => RANK[y.ref] >= 2);
    say(`| ${x}-${G.CLEAR_PCT}% | ${n} (${new Set(r.map((y) => y.spot)).size}) | ${pc(r.filter((y) => RANK[y.ref] >= 2).length, n)} (${f1(lo)}-${f1(hi)}) | ${pc(r.filter((y) => y.ref === "Blunder").length, n)} | ${pc(r.filter((y) => OK.has(y.ref)).length, n)} |`);
  }
  say();
}
binTable("All capped answers", capped);
const kinds = [...new Set(capped.map((x) => x.kind))];
for (const kd of kinds) {
  binTable(kd, capped.filter((x) => x.kind === kd));
  const between = capped.filter((x) => x.kind === kd && x.between);
  if (between.length)
    binTable(`${kd}: its ${between.length} picks of a size the reference lacks, graded by the kinder of the sizes either side (the tables above read the reference between them)`, between.map((x) => ({ ...x, ref: x.refKind })));
}
/** The action's kind, by its name (advisor.py: "fold", "check", "call", "bet 33%", "raise to 3x", "all-in"). */
const actKind = (n) => (/^all-?in/i.test(n ?? "") ? "all-in" : String(n ?? "?").split(" ")[0]);
const BREAKDOWNS = [
  ["part", (x) => x.sub],
  ["street", (x) => x.street],
  ["action", (x) => actKind(x.act)],
];
for (const kd of kinds) {
  for (const [label, keyOf] of BREAKDOWNS) {
    const rows = capped.filter((x) => x.kind === kd);
    const subs = [...new Set(rows.map(keyOf))];
    if (subs.length < 2 || (label === "street" && rows.every((x) => x.sub === x.street))) continue;
    say(`### ${kd}, by ${label}`);
    say();
    say(`| ${label} | Picks | 8-${G.CLEAR_PCT}%: n | ref Mistake+ | ref OK | ${G.CLEAR_PCT}%+: n | ref Blunder | ref Mistake+ | ref OK |`);
    say(`|---|---:|---:|---:|---:|---:|---:|---:|---:|`);
    for (const s of subs.sort()) {
      const r = rows.filter((x) => keyOf(x) === s);
      const mid = r.filter((x) => x.pastPct >= 8 && x.pastPct < G.CLEAR_PCT);
      const hi = r.filter((x) => x.pastPct >= G.CLEAR_PCT);
      say(`| ${s} | ${r.length} | ${mid.length} | ${pc(mid.filter((x) => RANK[x.ref] >= 2).length, mid.length)} | ${pc(mid.filter((x) => OK.has(x.ref)).length, mid.length)} | ${hi.length} | ${pc(hi.filter((x) => x.ref === "Blunder").length, hi.length)} | ${pc(hi.filter((x) => RANK[x.ref] >= 2).length, hi.length)} | ${pc(hi.filter((x) => OK.has(x.ref)).length, hi.length)} |`);
    }
    say();
  }
}
console.log(out.join("\n"));
const js = opt("--json", null);
if (js) {
  const tablesOut = Object.fromEntries([...tables].map(([k, v]) => [k, Object.fromEntries(v)]));
  const errOut = Object.fromEntries([...errGroups].map(([k, g]) => [k, { spots: g.spots.length, pairs: g.errs.length, p50: quant(g.errs, 0.5), p90: quant(g.errs, 0.9), p95: quant(g.errs, 0.95), r50: quant(g.ratios, 0.5), r90: quant(g.ratios, 0.9), r95: quant(g.ratios, 0.95) }]));
  writeFileSync(js, JSON.stringify({ counts, errOut, tables: tablesOut, capped }, null, 0));
}
