import { describe, expect, it } from "vitest";
import type { DecisionRecord, HandRecord } from "./db";
import { addHands, decisionsOf, deleteImport, getHand, importsOf, listHands, putDecisions, putHandNotes } from "./hands";
import { addPloHands, deletePloImport, listPloHands, type PloHandRecord } from "./ploHands";

const hand = (id: string, importId: string, playedAt: number): HandRecord => ({
  id, site: "PokerStars", number: id, played: "", playedAt, hero: "BTN", players: 6, hole: "AhQd", board: "", bb: "$1", potType: "SRP",
  pot: 3.5, end: "won, all folded", decisions: 1, text: `hand ${id}`, importId, importName: `import ${importId}`, importedAt: importId === "a" ? 1 : 2,
});
const decision = (handId: string, i: number): DecisionRecord => ({
  id: `${handId}|preflop|${i}`, handId, street: "preflop", pos: "BTN", action: "raise 2.5", verdict: "Best", evLossBb: null, source: "chart", label: "", gradedAt: 1,
});

describe("hands", () => {
  it("keeps each hand once, lists the latest played first, and deletes an import with its decisions", async () => {
    expect(await addHands([hand("1", "a", 10), hand("2", "a", 30)])).toEqual({ added: 2, existing: 0 });
    expect(await addHands([hand("2", "b", 30), hand("3", "b", 20)])).toEqual({ added: 1, existing: 1 });
    expect((await getHand("2"))?.importId).toBe("a"); // (the first import keeps it)
    const all = await listHands();
    expect(all.map((h) => h.id)).toEqual(["2", "3", "1"]);
    expect(importsOf(all).map((i) => [i.id, i.hands, i.chars])).toEqual([["b", 1, 6], ["a", 2, 12]]);
    await putDecisions([decision("1", 0), decision("2", 0), decision("3", 0)]);
    expect(await deleteImport("a")).toBe(2);
    expect((await listHands()).map((h) => h.id)).toEqual(["3"]);
    expect([await decisionsOf("1"), await decisionsOf("2")]).toEqual([[], []]);
    expect(await decisionsOf("3")).toHaveLength(1);
  });

  it("keeps your tags and note on a hand, an import again leaves them, and the import says how many it has", async () => {
    expect(await putHandNotes("3", ["bluff", "review"], "  river spot  ", 50)).toMatchObject({ tags: ["bluff", "review"], note: "river spot", updatedAt: 50 });
    expect(await addHands([hand("3", "c", 20)])).toEqual({ added: 0, existing: 1 });
    expect(await getHand("3")).toMatchObject({ tags: ["bluff", "review"], note: "river spot" });
    expect(importsOf(await listHands()).map((i) => [i.id, i.annotated])).toEqual([["b", 1]]);
    // emptied: the fields go
    const cleared = (await putHandNotes("3", [], " ", 60))!;
    expect(["tags" in cleared, "note" in cleared, cleared.updatedAt]).toEqual([false, false, 60]);
    expect(await putHandNotes("gone", ["x"], "")).toBeUndefined();
  });

  it("counts an import's PLO hands with its Hold'em ones, lists one of PLO alone, and deletes one import's", async () => {
    const plo = (id: string, importName: string, importedAt: number) => ({ id, number: id, site: "PokerNow", playedAt: 1, text: "plo!", importName, importedAt }) as PloHandRecord;
    await addPloHands([plo("p1", "import a", 1), plo("p2", "import a", 1), plo("p3", "night.json", 9)]);
    const list = importsOf([hand("1", "a", 10)], await listPloHands());
    expect(list.map((i) => [i.name, i.hands, i.plo, i.chars])).toEqual([["night.json", 0, 1, 4], ["import a", 1, 2, 14]]);
    expect(await deletePloImport(list[1]!)).toBe(2);
    expect((await listPloHands()).map((h) => h.id)).toEqual(["p3"]);
    expect(await deletePloImport(list[1]!)).toBe(0);
  });
});
