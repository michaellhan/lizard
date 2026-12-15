// @vitest-environment node
// The reader's accuracy on synthetic tables (scripts/screenshot/make-fixtures.mjs): drawn by Lizard in Chromium, not
// taken from any poker room, so these numbers say how the reader does on that drawing alone. The cards are read on
// every run, over the committed fixtures; the OCR (Tesseract in Node, a second or more a table) only with
// LIZARD_SHOT_OCR=1, and a bigger set with LIZARD_SHOT_DIR=<a sweep's folder> (under `heavy`: it takes minutes). The
// betting is measured by `npm run screenshots:read -- DIR --score`, over tables drawn with it, in Chromium.
import { join } from "node:path";
import { createRequire } from "node:module";
import { afterAll, describe, expect, it } from "vitest";
import { scanCards } from "./cards";
import { OCR_LAYOUT, OCR_PARAMS } from "./ocr";
import type { TBlock } from "./ocrPrep";
import { readPicture, readTable } from "./read";
import { draftOf } from "./spot";
import type { Ocr } from "./text";
import { encodePng, FIXTURES, readPng, truthOf, type Truth } from "./testPng";

const DIR = process.env.LIZARD_SHOT_DIR ?? FIXTURES;
const OCR = process.env.LIZARD_SHOT_OCR === "1";
const tables = truthOf(DIR);

type Tally = Record<string, [number, number]>;
const tally: Tally = {};
const count = (k: string, ok: boolean) => {
  const t = (tally[k] ??= [0, 0]);
  t[0] += ok ? 1 : 0;
  t[1] += 1;
};

afterAll(() => {
  const rows = Object.entries(tally).map(([k, [a, n]]) => `${k.padEnd(34)} ${String(a).padStart(4)} / ${String(n).padEnd(4)} ${((100 * a) / n).toFixed(1)}%`);
  console.log(`\nScreenshot reader on ${tables.length} synthetic tables (${DIR === FIXTURES ? "committed fixtures" : DIR})\n${rows.join("\n")}`);
});

const cardsOf = (s: string) => s.match(/../g) ?? [];

describe("cards (synthetic tables)", () => {
  it.each(tables.map((t) => [t.file, t] as const))("%s", (_f, t: Truth) => {
    const img = readPng(join(DIR, t.file));
    const scan = scanCards(img);
    const r = readTable(img, scan, []);
    const group = t.heldOut ? "held-out font" : "template font";
    const hero = r.hero?.cards.map((c) => c.code).join("") ?? "";
    const board = r.groups.board.map((c) => c.code).join("");
    for (const c of cardsOf(t.hero)) count(`hero card, ${group}`, hero.includes(c));
    for (const c of cardsOf(t.board)) count(`board card, ${group}`, board.includes(c));
    count("hero hand exactly", hero === t.hero);
    count("board exactly", board === t.board);
    count("dealer button found", !!scan.dealer);
    // a wrong card read with high confidence is the reader's worst mistake: count those apart
    for (const c of [...(r.hero?.cards ?? []), ...r.groups.board]) if (!(t.hero + t.board).includes(c.code)) count("wrong card marked to check (conf < 0.6)", c.conf < 0.6);
  });
});

describe.runIf(OCR)("numbers by OCR (synthetic tables)", () => {
  const require = createRequire(import.meta.url);
  interface Worker {
    recognize: (img: Buffer, o: object, out: object) => Promise<{ data: { blocks: TBlock[] | null } }>;
    setParameters: (p: object) => Promise<unknown>;
    terminate: () => Promise<unknown>;
  }
  let worker: Worker | null = null;
  afterAll(async () => {
    await worker?.terminate();
  });
  const start = async (): Promise<Worker> => {
    const { createWorker } = (await import("tesseract.js")) as unknown as { createWorker: (l: string, oem: number, o: object) => Promise<Worker> };
    const langPath = join(require.resolve("@tesseract.js-data/eng/package.json"), "..", "4.0.0_best_int");
    const w = await createWorker("eng", 1, { langPath, cacheMethod: "none", gzip: true });
    await w.setParameters(OCR_PARAMS);
    return w;
  };
  const ocr: Ocr = async (img, mode) => {
    worker ??= await start();
    await worker.setParameters({ tessedit_pageseg_mode: OCR_LAYOUT[mode] });
    return (await worker.recognize(encodePng(img), {}, { blocks: true })).data.blocks;
  };
  it.each(tables.map((t) => [t.file, t] as const))("%s", async (_f, t: Truth) => {
    const r = await readPicture(readPng(join(DIR, t.file)), ocr);
    const d = draftOf(r);
    const near = (a: number | null | undefined, b: number) => a != null && Math.abs(a - b) <= Math.max(0.011, 0.005 * b);
    count("big blind", near(r.blinds?.value.bb, t.bb));
    count("pot", near(r.pot?.value.value, t.pot));
    count("players (seats read)", (r.layout?.seats.length ?? 0) === t.players);
    const seats = r.layout?.seats ?? [];
    for (const [pos, v] of Object.entries(t.stacks)) count("stack, by position", seats.some((s) => s.pos === pos && near(s.stack.amount.value, v)));
    count("your position", d.heroPos.value === t.heroPos);
    // (these tables have no bets and no labels drawn: any read is one too many)
    count("no bet read", seats.every((s) => !s.bet));
    count("no action read", seats.every((s) => !s.label));
  }, 60_000);
});

it("measures something", () => expect(tables.length).toBeGreaterThan(0));
