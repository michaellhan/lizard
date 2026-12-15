// The numbers and words on a table, from the OCR's lines of text: the blinds (a "0.5/1" in the title or a corner) with an
// ante or a straddle beside them, the pot (the line that says pot), each seat's stack (a line that is an amount alone, or
// ends in one, or says all-in), and what a player did where the table prints it ("Fold", "raises to 12").
// Pure: the OCR itself is ocr.ts, so these are tested on lines written by hand.
import type { Box } from "./glyph";

export interface OcrWord {
  text: string;
  /** 0..100, as Tesseract gives it */
  conf: number;
  box: Box;
}

export interface OcrLine {
  text: string;
  conf: number;
  box: Box;
  words: OcrWord[];
  /** the colour the line stands on and how far that reaches (ink.ts): what tells a seat's plate from the felt */
  ground?: { r: number; g: number; b: number; x0?: number; x1?: number } | null;
  /** how far the text stands out from it, 0 to 255: a folded seat's is dimmed */
  contrast?: number;
}

export type Unit = "money" | "bb";

export interface Amount {
  value: number;
  unit: Unit;
  currency?: string;
}

/** The digits of a number as the OCR misreads them in a line of figures: O for 0, l or I for 1, S for 5. */
const fixDigits = (s: string) => s.replace(/[Oo]/g, "0").replace(/[lI|]/g, "1").replace(/S/g, "5");

/** "€1,234.50" -> 1234.5 money; "12.5 BB" -> 12.5 bb; "1.2K" -> 1200; "1.234,50" -> 1234.5 (a comma decimal);
 * null where it isn't one amount. */
export function parseAmount(text: string): Amount | null {
  // (a plate's edge or an avatar's beside the figures reads as a bracket, a quote or a bar: never part of an amount)
  const t = text.trim().replace(/\s+/g, " ").replace(/^[^\w$€£¥₹#]+/, "").replace(/[^\w]+$/, "");
  const m = /^([$€£¥₹])?\s?([0-9OoSlI|][0-9OoSlI|.,' ]*?)\s?([kKmM])?\s?(bb|BB|Bb)?$/.exec(t);
  if (!m) return null;
  const currency = m[1];
  // ("1 773,500": a comma the OCR dropped, beside one it kept)
  let core = fixDigits(m[2]!.replace(/(\d) (?=\d{3}(,\d{3})+$)/, "$1,").replace(/[' ]/g, ""));
  if (!/\d/.test(core) || /[^\d.,]/.test(core)) return null;
  const dot = core.lastIndexOf("."), comma = core.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) {
    // both: the last is the decimal mark
    core = dot > comma ? core.replace(/,/g, "") : core.replace(/\./g, "").replace(",", ".");
  } else if (comma >= 0) {
    // "1,234" or "12,345,678": thousands; "12,5": a decimal comma
    core = /^\d{1,3}(,\d{3})+$/.test(core) ? core.replace(/,/g, "") : core.replace(",", ".");
  } else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(core)) core = core.replace(/\./g, ""); // ("1.234": no table shows tenths of a cent)
  // (nobody prints a nought before a whole number: "05" is 0.5 with its point lost)
  core = core.replace(/^0(?=\d+$)/, "0.");
  if (!/^\d+(\.\d+)?$/.test(core)) return null;
  let value = Number(core);
  if (m[3]) value *= /k/i.test(m[3]) ? 1e3 : 1e6;
  if (!Number.isFinite(value)) return null;
  return { value, unit: m[4] ? "bb" : "money", ...(currency ? { currency } : {}) };
}

/** The amounts in a line, left to right (each a run of words that reads as one). */
export function amountsIn(line: OcrLine): { amount: Amount; box: Box; conf: number }[] {
  const out: { amount: Amount; box: Box; conf: number }[] = [];
  const ws = line.words;
  for (let i = 0; i < ws.length; i++) {
    // up to three words: "$", "1,234", "BB"
    for (let k = Math.min(3, ws.length - i); k >= 1; k--) {
      const part = ws.slice(i, i + k);
      const a = parseAmount(part.map((w) => w.text).join(" ").replace(/[:;]$/, ""));
      if (!a) continue;
      // (a lone word with no digit at all isn't a number: "SOS", "I")
      if (!/\d/.test(part.map((w) => w.text).join(""))) continue;
      out.push({ amount: a, box: unionBox(part.map((w) => w.box)), conf: Math.min(...part.map((w) => w.conf)) });
      i += k - 1;
      break;
    }
  }
  return out;
}

export function unionBox(bs: readonly Box[]): Box {
  const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y));
  return { x: x0, y: y0, w: Math.max(...bs.map((b) => b.x + b.w)) - x0, h: Math.max(...bs.map((b) => b.y + b.h)) - y0 };
}

export interface Read<T> {
  value: T;
  /** 0..1 */
  conf: number;
  /** what the reading came from, in words: the line of text */
  from: string;
  box?: Box;
}

export interface Stakes {
  sb: number;
  bb: number;
  /** each seat's ante */
  ante?: number;
  /** one ante, the big blind's, for the table */
  bbAnte?: number;
  /** The big blind's ante was named, its amount not read: one big blind was taken. */
  anteGuessed?: true;
  /** the straddle posted */
  straddle?: number;
}

const BLINDS = /([$€£¥₹]?\s?\d[\d.,]*\s?[kKmM]?)\s?\/\s?([$€£¥₹]?\s?\d[\d.,]*\s?[kKmM]?)/;
const STAKES_WORDS = /blind|stake|hold|\bNL|\bPL|limit|\bante|cash|table/i;

/** The blinds, from a line like "NL Hold'em $0.50/$1" or "Blinds 50/100" (the big blind at most 4 small blinds). */
export function readBlinds(lines: readonly OcrLine[]): Read<Stakes> | null {
  let best: Read<Stakes> | null = null;
  let line: OcrLine | null = null;
  for (const l of lines) {
    // the currency sign after the slash is where the OCR slips most: read as "%", "§" or "&", or doubled ("$1/$%$2"),
    // or read as a digit, 5 or 8 ("$0.5/81" for $0.5/$1), which the big blind's limit catches
    const text = l.text
      .replace(/%(?=\s?[$€£¥₹])/g, "")
      .replace(/(\/\s?)[$%§&]*([$€£¥₹])/g, "$1$2")
      .replace(/(\/\s?)[%§&](?=\d)/g, "$1");
    const m = BLINDS.exec(text);
    if (!m) continue;
    const a = parseAmount(m[1]!);
    let b = parseAmount(m[2]!);
    const fits = (x: Amount | null): x is Amount => !!a && !!x && a.value > 0 && x.value >= a.value && x.value <= 4 * a.value;
    let slip = false;
    if (!fits(b) && a?.currency && /^[58]\d/.test(m[2]!.trim())) {
      b = parseAmount(m[2]!.trim().slice(1));
      slip = true;
    }
    if (!a || !fits(b)) continue;
    const conf = (STAKES_WORDS.test(l.text) ? 1 : 0.6) * (slip ? 0.8 : 1) * Math.min(1, l.conf / 80);
    if (!best || conf > best.conf) {
      best = { value: { sb: a.value, bb: b.value }, conf, from: l.text, box: l.box };
      line = l;
    }
  }
  if (!best || !line) return best;
  // the ante and the straddle: after the blinds on their line, or on what is level with it
  const { box } = line;
  const level = lines.filter((l) => l !== line && Math.abs(l.box.y + l.box.h / 2 - (box.y + box.h / 2)) <= 0.8 * Math.max(box.h, l.box.h) && l.box.x > box.x && !/p[o0]t\b/i.test(l.text));
  const rest = [line.text.slice(BLINDS.exec(line.text)?.index ?? 0), ...level.sort((a, b) => a.box.x - b.box.x).map((l) => l.text)].join(" ");
  const forced = forcedOf(rest, best.value);
  return { ...best, conf: forced.anteGuessed ? Math.min(best.conf, 0.5) : best.conf, value: { ...best.value, ...forced } };
}

/** The ante or the straddle in the text from the blinds on: "400/800 ante 100", "400/800/100", "400/800 (100)", "BB ante
 * 800", "$1/$2/$4", "straddle $4". A number on its own goes by its size: at most half a big blind is an ante a seat, one
 * big blind the big blind's ante, two a straddle. */
export function forcedOf(text: string, b: { sb: number; bb: number }): Pick<Stakes, "ante" | "bbAnte" | "anteGuessed" | "straddle"> {
  const N = "([$€£¥₹]?\\s?\\d[\\d.,]*\\s?[kKmM]?)";
  const num = (m: RegExpExecArray | null) => (m ? (parseAmount(m[1]!.replace(/[.,]+$/, ""))?.value ?? 0) : 0);
  const after = text.replace(BLINDS, " | ");
  const eq = (x: number, y: number) => Math.abs(x - y) <= 0.011 * y;
  const straddle = num(new RegExp(`straddle:?\\s*${N}`, "i").exec(after)) || num(new RegExp(`${N}\\s*straddle`, "i").exec(after));
  if (straddle && straddle > b.bb && straddle <= 4 * b.bb) return { straddle };
  const bbAnte = num(new RegExp(`(?:bb|big\\s*blind)\\s*ante:?\\s*${N}`, "i").exec(after)) || num(new RegExp(`bba:?\\s*${N}`, "i").exec(after)) || num(new RegExp(`${N}\\s*(?:bba|bb\\s*ante)`, "i").exec(after));
  if (bbAnte && bbAnte >= 0.5 * b.bb && bbAnte <= 2 * b.bb) return { bbAnte };
  // (a big blind's ante named, its amount cut off or misread: it is one big blind at nearly every table)
  if (/\b(?:bb|big\s*blind)\s*ante|\bbba\b/i.test(after)) return { bbAnte: b.bb, anteGuessed: true };
  const ante = num(new RegExp(`ante:?\\s*${N}`, "i").exec(after)) || num(new RegExp(`${N}\\s*ante`, "i").exec(after));
  // (less than a fiftieth of a big blind is an amount cut short)
  if (ante) return eq(ante, b.bb) ? { bbAnte: ante } : ante < b.bb && ante >= 0.02 * b.bb ? { ante } : {};
  const third = num(new RegExp(`^\\s*\\|\\s*/\\s*${N}`).exec(after)) || num(new RegExp(`^\\s*\\|\\s*[(\\[{]\\s*${N}\\s*[)\\]}]`).exec(after));
  if (!third) return {};
  if (eq(third, 2 * b.bb)) return { straddle: third };
  if (eq(third, b.bb)) return { bbAnte: third };
  return third <= 0.5 * b.bb ? { ante: third } : {};
}

/** A pot as a line says it: a "total" pot has the street's bets in it, a "main" one doesn't, and a plain "pot" doesn't
 * say. */
export type PotKind = "total" | "main" | "pot";
export interface PotRead extends Read<Amount> {
  kind: PotKind;
  box: Box;
}

/** Every pot named: the amount after "pot" on its line, or on the line right beside it; "Main 12" under a pot too. */
export function readPots(lines: readonly OcrLine[]): PotRead[] {
  const out: PotRead[] = [];
  for (const l of lines) {
    const m = /\b(total\s+|main\s+|side\s+)?p[o0]t\b(\s+total\b)?/i.exec(l.text) ?? /^\W*(main)\b(?=\W*[$€£¥₹\d])/i.exec(l.text);
    if (!m || /side/i.test(m[1] ?? "")) continue;
    const kind: PotKind = /total/i.test(m[0]) ? "total" : /main/i.test(m[0]) ? "main" : "pot";
    const at = l.words.findIndex((w) => /p[o0]t|^\W*main/i.test(w.text));
    const clean = (ws: readonly OcrWord[]) => ws.map((w) => ({ ...w, text: w.text.replace(/^(total)?[:=\s]+/i, "") })).filter((w) => w.text && !/^total$/i.test(w.text));
    // (the word and its amount cut apart, or the amount cut at its point: "Total pot: $5" ".26")
    const beside = lines.filter((o) => o !== l && Math.abs(o.box.y + o.box.h / 2 - (l.box.y + l.box.h / 2)) <= 0.5 * l.box.h && o.box.x >= l.box.x + l.box.w - 2 && o.box.x - (l.box.x + l.box.w) <= 1.5 * l.box.h);
    const a = amountsIn({ ...l, words: clean(l.words.slice(at + 1)) })[0] ?? beside.flatMap((o) => amountsIn({ ...o, words: clean(o.words) }))[0];
    if (!a) continue;
    out.push({ value: a.amount, conf: Math.min(1, a.conf / 85), from: l.text, box: a.box, kind });
  }
  return out;
}

/** The pot: "Total pot" first, then a plain pot, then a main pot (a side pot isn't the pot). */
export function readPot(lines: readonly OcrLine[]): PotRead | null {
  const rank = { total: 2, pot: 1, main: 0 } as const;
  return [...readPots(lines)].sort((a, b) => rank[b.kind] - rank[a.kind] || b.conf - a.conf)[0] ?? null;
}

/** What a player did, where the table prints it. */
export type ActionKind = "fold" | "check" | "call" | "bet" | "raise" | "all-in" | "straddle";
export interface ActionRead {
  kind: ActionKind;
  amount: Amount | null;
  conf: number;
  box: Box;
  from: string;
}

const ACTIONS: readonly [ActionKind, readonly string[]][] = [
  ["fold", ["fold", "folds", "folded"]],
  ["check", ["check", "checks", "checked"]],
  ["call", ["call", "calls", "called"]],
  ["bet", ["bet", "bets"]],
  ["raise", ["raise", "raises", "raised", "raiseto", "raisesto", "raisedto", "reraise", "reraises"]],
  ["all-in", ["allin"]],
  ["straddle", ["straddle", "straddles"]],
];
/** Letters the OCR takes for each other, as one. */
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9|]/g, "").replace(/[i1|]/g, "l").replace(/0/g, "o").replace(/5/g, "s");
const WORDS = new Map(ACTIONS.flatMap(([k, ws]) => ws.map((w) => [plain(w), k] as const)));

/** The action a word names, and how sure: a word one letter off (same first letter, same length) is taken, less surely. */
function kindOf(word: string): [ActionKind, number] | null {
  const w = plain(word);
  const exact = WORDS.get(w);
  if (exact) return [exact, 1];
  // (a "Caller", a "Raiser" or a "Folder" is a player's name)
  if (w.length < 4 || w.endsWith("er")) return null;
  for (const [k, kind] of WORDS) if (k.length === w.length && k[0] === w[0] && [...k].filter((c, i) => c !== w[i]).length === 1) return [kind, 0.75];
  return null;
}

/** "Fold", "CALL 2.5 BB", "raises to $12", "All-in": the whole line, junk at its ends aside. */
export function readAction(l: OcrLine): ActionRead | null {
  const ws = l.words.filter((w) => /[a-z0-9]/i.test(w.text));
  // (two words may be one action, "All in", "Raise to"; an amount is never part of it: "Call 6" isn't "Calls")
  for (let k = ws.length > 1 && !parseAmount(ws[1]!.text) ? 2 : Math.min(1, ws.length); k >= 1; k--) {
    const is = kindOf(ws.slice(0, k).map((w) => w.text).join(""));
    if (!is) continue;
    const [kind, sure] = is;
    const rest = ws.slice(k).filter((w) => !/^to$/i.test(w.text));
    const a = rest.length ? amountsIn({ ...l, words: rest })[0] : undefined;
    // (a word after it that isn't an amount: a name, "Call me 7", or a sentence)
    if (rest.length && !a && rest.some((w) => /[a-z]{2}/i.test(w.text))) return null;
    return { kind, amount: a?.amount ?? null, conf: sure * Math.min(1, Math.min(...ws.slice(0, k).map((w) => w.conf)) / 85), box: l.box, from: l.text };
  }
  return null;
}

/** What a seat whose stack couldn't be read is taken to have left, bb. */
export const UNREAD_STACK = 100;

/** A seat's stack as a line shows it: an amount on its own (or after a name), or all-in (no chips left). */
export interface StackRead {
  amount: Amount;
  allIn: boolean;
  /** a seat was found and its stack couldn't be read: the amount is nothing */
  unread?: true;
  conf: number;
  box: Box;
  from: string;
}

/** Every line that reads as a seat's stack, but the blinds' and the pot's own lines. */
export function readStacks(lines: readonly OcrLine[], skip: readonly OcrLine[] = []): StackRead[] {
  const out: StackRead[] = [];
  for (const l of lines) {
    if (skip.includes(l) || /p[o0]t\b/i.test(l.text) || BLINDS.test(l.text)) continue;
    const act = readAction(l);
    if (act) {
      if (act.kind === "all-in" && !act.amount) out.push({ amount: { value: 0, unit: "money" }, allIn: true, conf: Math.min(1, l.conf / 85), box: l.box, from: l.text });
      continue;
    }
    const as = amountsIn(l);
    const last = as.at(-1);
    if (!last) continue;
    // the amount must end the line (a name before it is fine; words after it aren't a stack)
    const lastWord = l.words.at(-1)!;
    if (last.box.x + last.box.w < lastWord.box.x + lastWord.box.w - 1) continue;
    // a bare small integer with no currency next to letters is likelier a name's digits ("tilt42") than a stack
    if (as.length === 1 && l.words.length > 1 && !last.amount.currency && last.amount.unit === "money" && /[a-z]\d+$/i.test(l.text.replace(/\s+/g, ""))) continue;
    out.push({ amount: last.amount, allIn: false, conf: Math.min(1, last.conf / 85), box: last.box, from: l.text });
  }
  return out;
}

/** Whether a stack is in the screenshot's money or in big blinds, by what most of the amounts say. */
export function unitOf(reads: readonly { amount: Amount }[]): Unit {
  const bb = reads.filter((r) => r.amount.unit === "bb").length;
  return bb * 2 > reads.length ? "bb" : "money";
}

/** Text a person reads: "€1,234.5", "12.5bb". */
export function formatAmount(v: number, unit: Unit, currency = ""): string {
  const n = Math.round(v * 100) / 100;
  return unit === "bb" ? `${n}bb` : `${currency}${n.toLocaleString("en-US")}`;
}
