// The setup's fields for how a session puts its decisions to you (ways.ts): each off until you set it, and what it does
// said under them once you have, as a phone has no tooltip.
import { CLOCK_RULE, CLOCKS, CLOSES, closeRule, MIX_EV_RULE, MIX_RULE, rollRule, type ClockSeconds, type ClosePct, type PlayWays, type RollEnd } from "./ways";

const SELECT = "rounded border border-border bg-surface-2 px-1.5 py-1";
/** `ways` with one of them set, or gone from it: a way that's off is left out, so the setup is the one it was before. */
const put = <K extends keyof PlayWays>(ways: PlayWays, k: K, v: PlayWays[K] | undefined): PlayWays => {
  const { [k]: _, ...rest } = ways;
  void _;
  return v === undefined ? rest : { ...rest, [k]: v };
};

export function WaysFields({ ways, onWays }: { ways: PlayWays; onWays: (w: PlayWays) => void }) {
  const notes = [
    ways.rng && {
      k: "rng",
      says: `${rollRule(ways.rng)} Your move is graded as always, never by the number; the review says where it pointed.${ways.answer ? " Answering by frequency, it isn't shown: it draws your move." : ""}`,
    },
    ways.answer && { k: "answer", says: `You give each action a share of 100%. ${MIX_RULE} ${MIX_EV_RULE} The hand goes on with a move drawn from your mix, which gets no grade. At one table; at several you pick a move as usual.` },
    ways.clock && { k: "clock", says: CLOCK_RULE },
    ways.close && { k: "close", says: closeRule(ways.close) },
  ].filter((x): x is { k: string; says: string } => !!x);
  return (
    <fieldset className="flex basis-full flex-wrap items-center gap-2">
      <legend className="sr-only">How you decide</legend>
      <label className="flex items-center gap-1">
        <span className="text-muted">Random number</span>
        <select
          aria-label="Random number"
          aria-describedby={ways.rng ? "ways-rng" : undefined}
          title="A number from 1 to 100 at each of your decisions, to play a mix by"
          value={ways.rng ?? ""}
          onChange={(e) => onWays(put(ways, "rng", (e.target.value || undefined) as RollEnd | undefined))}
          className={SELECT}
        >
          <option value="">Off</option>
          <option value="high">On: high is aggressive</option>
          <option value="low">On: low is aggressive</option>
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="text-muted">Answer by</span>
        <select
          aria-label="Answer by"
          aria-describedby={ways.answer ? "ways-answer" : undefined}
          title="Pick a move, or say how often you'd make each"
          value={ways.answer ?? ""}
          onChange={(e) => onWays(put(ways, "answer", e.target.value === "freq" ? "freq" : undefined))}
          className={SELECT}
        >
          <option value="">Picking a move</option>
          <option value="freq">Giving frequencies</option>
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="text-muted">Time limit</span>
        <select
          aria-label="Time limit"
          aria-describedby={ways.clock ? "ways-clock" : undefined}
          title="Seconds for each decision"
          value={ways.clock ?? ""}
          onChange={(e) => onWays(put(ways, "clock", (Number(e.target.value) || undefined) as ClockSeconds | undefined))}
          className={SELECT}
        >
          <option value="">Off</option>
          {CLOCKS.map((s) => (
            <option key={s} value={s}>
              {s} seconds
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="text-muted">Decisions</span>
        <select
          aria-label="Decisions"
          aria-describedby={ways.close ? "ways-close" : undefined}
          title="Every decision, or only those where the two best actions are close"
          value={ways.close ?? ""}
          onChange={(e) => onWays(put(ways, "close", (Number(e.target.value) || undefined) as ClosePct | undefined))}
          className={SELECT}
        >
          <option value="">All</option>
          {CLOSES.map((x) => (
            <option key={x} value={x}>
              Only close: within {x}% of the pot
            </option>
          ))}
        </select>
      </label>
      {notes.map((x) => (
        <p key={x.k} id={`ways-${x.k}`} className="basis-full text-xs text-muted">
          {x.says}
        </p>
      ))}
    </fieldset>
  );
}
