// The time left for the decision in front (ways.ts, room.ts `clockLeft`): the seconds and a bar, counted here and not in
// the Room's snapshot, so the page isn't drawn again for each. It's said aloud once, near the end, not at every second.
import { useEffect, useState } from "react";
import type { Room, RoomClock } from "./room";
import { CLOCK_HALTED, clockWarns } from "./ways";

const EVERY = 200;

export function ClockLine({ room, clock }: { room: Pick<Room, "clockLeft">; clock: RoomClock }) {
  const [left, setLeft] = useState(() => room.clockLeft());
  useEffect(() => {
    const id = setInterval(() => setLeft(room.clockLeft()), EVERY);
    return () => clearInterval(id);
  }, [room]);
  if (clock.halted)
    return (
      <p role="status" className="text-xs text-warn">
        {CLOCK_HALTED}
      </p>
    );
  if (left === null) return null;
  const s = Math.ceil(left / 1000);
  const late = s <= clockWarns(clock.limit);
  return (
    <div className="flex items-center gap-2 text-xs text-muted">
      <span role="timer" aria-label="Time left" aria-live="off" className={`w-10 shrink-0 font-mono text-base font-semibold ${late ? "text-warn" : "text-text"}`}>
        {s} s
      </span>
      <span aria-hidden className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-3 sm:max-w-xs">
        <span className={`block h-full rounded-full ${late ? "bg-warn" : "bg-accent"}`} style={{ width: `${Math.min(100, left / (clock.limit * 10))}%` }} />
      </span>
      {!clock.running && <span>Clock stopped</span>}
      <span role="status" className="sr-only">
        {late && s > 0 ? `${clockWarns(clock.limit)} seconds left` : ""}
      </span>
    </div>
  );
}
