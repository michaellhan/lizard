// The setup's fields for how a session puts its decisions to you (ways.ts): each off until you set it, and what it does
// said under them once you have, as a phone has no tooltip.
import { rollRule, type PlayWays, type RollEnd } from "./ways";

const SELECT = "rounded border border-border bg-surface-2 px-1.5 py-1";
/** `ways` with one of them set, or gone from it: a way that's off is left out, so the setup is the one it was before. */
const put = <K extends keyof PlayWays>(ways: PlayWays, k: K, v: PlayWays[K] | undefined): PlayWays => {
  const { [k]: _, ...rest } = ways;
  void _;
  return v === undefined ? rest : { ...rest, [k]: v };
};

export function WaysFields({ ways, onWays }: { ways: PlayWays; onWays: (w: PlayWays) => void }) {
  const notes = [ways.rng && { k: "rng", says: `${rollRule(ways.rng)} Your move is graded as always, never by the number; the review says where it pointed.` }].filter((x): x is { k: string; says: string } => !!x);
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
      {notes.map((x) => (
        <p key={x.k} id={`ways-${x.k}`} className="basis-full text-xs text-muted">
          {x.says}
        </p>
      ))}
    </fieldset>
  );
}
