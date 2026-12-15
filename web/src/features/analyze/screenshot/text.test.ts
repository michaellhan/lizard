import { describe, expect, it } from "vitest";
import type { Img } from "./image";
import { segment } from "./image";
import { inkOf, textLines, type InkLine, type Mark } from "./ink";
import type { OcrWord } from "./numbers";
import type { TBlock } from "./ocrPrep";
import { readLines, withPoints, withSign, withUnit, type Ocr } from "./text";

const mark = (x: number, y: number, w: number, h: number): Mark => ({ x, y, w, h, strength: 255 });
/** Letters 8 wide and 12 tall every 10 px, with a low mark after each place in `points`. */
const inkLine = (letters: number, points: number[] = []): Pick<InkLine, "letters" | "low"> => {
  let x = 0;
  const ls: Mark[] = [], low: Mark[] = [];
  for (let i = 1; i <= letters; i++) {
    ls.push(mark(x, 0, 8, 12));
    x += 10;
    if (points.includes(i)) {
      low.push(mark(x - 1, 10, 2, 2));
      x += 3;
    }
  }
  return { letters: ls, low };
};
const word = (text: string, conf = 90, w = 200): OcrWord => ({ text, conf, box: { x: 0, y: 0, w, h: 12 } });

describe("a point the OCR dropped", () => {
  it("goes back where the ink has one, and the number is less sure", () => {
    expect(withPoints(word("1250"), inkLine(4, [2]))).toMatchObject({ text: "12.50", conf: 75 });
  });
  it("is left alone where it was read, where the ink has none, and in a word with no figures", () => {
    for (const [w, l] of [["12.50", inkLine(4, [2])], ["1250", inkLine(4)], ["Fold", inkLine(4, [2])]] as const) expect(withPoints(word(w), l).text).toBe(w);
  });
  it("can't be placed where the letters don't match the figures: the word is marked unsure", () => {
    const l = inkLine(3, [2]);
    // (two figures that touch are one wide mark)
    l.letters[0]!.w = 18;
    expect(withPoints(word("1250"), l)).toMatchObject({ text: "1250", conf: 40 });
  });
});

describe("a currency sign read as a figure", () => {
  it("is put right where the ink has as many letters as the figures and the sign", () => {
    expect(withSign(word("54.50"), inkLine(4, [2]).letters, "$")).toMatchObject({ text: "$4.50", conf: 75 });
    expect(withSign(word("s12"), inkLine(3).letters, "$").text).toBe("$12");
  });
  it("is left where the sign was read, or the number starts with another figure", () => {
    for (const w of ["$54.50", "14.50", "Fold"]) expect(withSign(word(w), inkLine(4).letters, "$").text).toBe(w);
  });
  it("is left, and unsure, where the ink can't be counted", () => {
    expect(withSign(word("54.50"), inkLine(2).letters, "$")).toMatchObject({ text: "54.50", conf: 45 });
  });
});

describe("big blinds misread", () => {
  it("are put right after a figure, less surely, and nowhere else", () => {
    expect(withUnit([word("66"), word("EB")])).toMatchObject([{ text: "66" }, { text: "BB", conf: 75 }]);
    expect(withUnit([word("66"), word("BB", 96)])[1]).toMatchObject({ text: "BB", conf: 96 });
    for (const ws of [["Orca", "EB"], ["EB"], ["66", "Orca"]]) expect(withUnit(ws.map((w) => word(w))).map((w) => w.text)).toEqual(ws);
  });
});

/** A dark felt with two lines of block letters on it: white at the top, near black on a light plate at the bottom. */
function picture(): Img {
  const width = 400, height = 200;
  const data = new Uint8ClampedArray(width * height * 4);
  const fill = (x0: number, y0: number, w: number, h: number, c: readonly [number, number, number]) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([...c, 255], (y * width + x) * 4);
  };
  fill(0, 0, width, height, [20, 90, 60]);
  fill(200, 120, 160, 50, [225, 225, 220]);
  for (let i = 0; i < 5; i++) fill(40 + i * 11, 30, 4, 13, [250, 250, 250]);
  for (let i = 0; i < 4; i++) fill(230 + i * 11, 138, 4, 13, [30, 30, 35]);
  return { width, height, data };
}

describe("lines of ink", () => {
  const img = picture();
  const cut = segment(img);
  const ink = inkOf(img, cut.labels, cut.regions, []);
  it("finds each line of letters, light on dark or dark on light", () => {
    const ls = textLines(ink, 1);
    expect(ls.map((l) => [l.box.x, l.box.y, l.letters.length])).toEqual([
      [40, 30, 5],
      [230, 138, 4],
    ]);
  });
  it("says what each stands on, and how strongly it shows", () => {
    const [a, b] = textLines(ink, 1);
    expect(ink.ground(a!.box)).toMatchObject({ r: 20, g: 90, b: 60 });
    expect(ink.ground(b!.box)).toMatchObject({ r: 225, g: 225, b: 220 });
    expect(ink.contrast(a!.box)).toBeGreaterThan(100);
  });

  /** An OCR that says these, for the whole picture and for each line by turns. */
  const says = (whole: [string, number, number, number, number][], ...lines: [string, number][]): { ocr: Ocr; asked: string[] } => {
    const asked: string[] = [];
    const block = (ws: { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }[]): TBlock[] => [{ paragraphs: [{ lines: ws.map((w) => ({ text: w.text, confidence: w.confidence, bbox: w.bbox, words: [w] })) }] }];
    let i = 0;
    return {
      asked,
      ocr: async (pic, mode) => {
        asked.push(mode);
        if (mode === "sparse") return block(whole.map(([text, x, y, w, confidence]) => ({ text, confidence, bbox: { x0: 2 * x, y0: 2 * y, x1: 2 * (x + w), y1: 2 * (y + 13) } })));
        const [text, confidence] = lines[i++] ?? ["", 0];
        return text ? block([{ text, confidence, bbox: { x0: 12, y0: 12, x1: pic.width - 12, y1: pic.height - 12 } }]) : [];
      },
    };
  };
  it("is surer of a number two readings agree on, and doesn't ask a third time", async () => {
    const { ocr, asked } = says([["12345", 40, 30, 48, 70], ["6789", 230, 138, 37, 70]], ["12345", 60], ["6789", 60]);
    const out = await readLines(ink, ocr);
    expect(out.map((l) => [l.text, l.conf])).toEqual([["12345", 70], ["6789", 70]]);
    expect(asked).toEqual(["sparse", "line", "line"]);
  });
  it("asks again where they disagree: two of three win, and three ways is unsure", async () => {
    const won = await readLines(ink, says([["12845", 40, 30, 48, 80]], ["12345", 90], ["12345", 70], ["Fold", 95]).ocr);
    expect(won[0]).toMatchObject({ text: "12345", conf: 90 });
    const split = await readLines(ink, says([["12845", 40, 30, 48, 80]], ["12345", 90], ["12945", 70], ["Fold", 95]).ocr);
    expect(split[0]!.conf).toBeLessThanOrEqual(45);
  });
  it("keeps what only the whole picture's reading found", async () => {
    const out = await readLines(ink, says([["Pot", 300, 60, 30, 80]], ["12345", 95], ["Fold", 95]).ocr);
    expect(out.map((l) => l.text)).toContain("Pot");
  });
});
