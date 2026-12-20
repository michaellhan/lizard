import { useEffect, useState } from "react";
import type { HandRecord } from "@/data/db";
import { readWins, type HandWin } from "./winnings";

/** Each of these hands' results, read from the histories a chunk at a time; null until they're all read. (The same array
 * while the hands stand: a new one is read again, though what each hand won is kept.) */
export function useWins(hands: readonly HandRecord[]): ReadonlyMap<string, HandWin> | null {
  const [wins, setWins] = useState<{ of: readonly HandRecord[]; by: Map<string, HandWin> } | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    void readWins(hands, { signal: ac.signal }).then((list) => list && setWins({ of: hands, by: new Map(list.map((x) => [x.h.id, x.w])) }));
    return () => ac.abort();
  }, [hands]);
  return wins?.of === hands ? wins.by : null;
}
