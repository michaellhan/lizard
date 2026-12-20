// A playing card: rank and suit symbol on a light face, black spades and clubs, red hearts and diamonds (--color-suit-*,
// --color-card-face); face down where `card` is null.
// `xs` lays the two side by side, to sit in a line of text. `raised` gives the face a stronger edge (your own cards in
// your seat).
const SUIT: Record<string, { sym: string; name: string; tone: string }> = {
  s: { sym: "♠", name: "spades", tone: "text-suit-s" },
  h: { sym: "♥", name: "hearts", tone: "text-suit-h" },
  d: { sym: "♦", name: "diamonds", tone: "text-suit-d" },
  c: { sym: "♣", name: "clubs", tone: "text-suit-c" },
};
const RANK_NAME: Record<string, string> = { A: "ace", K: "king", Q: "queen", J: "jack", T: "ten" };

export function PlayingCard({ card, size = "md", raised = false }: { card: string | null; size?: "xs" | "sm" | "md" | "lg"; raised?: boolean }) {
  const box =
    size === "xs"
      ? "h-4 min-w-[1.5rem] px-1 text-[10px] rounded-[3px]"
      : size === "sm"
        ? "h-8 w-6 text-xs rounded-[5px]"
        : size === "lg"
          ? "h-[3.75rem] w-[2.75rem] text-base rounded-lg"
          : "h-12 w-[2.125rem] text-sm rounded-md";
  if (!card)
    return (
      <span
        role="img"
        aria-label="face-down card"
        className={`inline-block ${box} border border-border/90 bg-surface-2 shadow-xs shadow-black/40 bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--color-surface-3)_85%,transparent)_0_2px,transparent_2px_6px)]`}
      />
    );
  const s = SUIT[card[1]!]!;
  const r = card[0]!;
  return (
    <span
      role="img"
      aria-label={`${RANK_NAME[r] ?? r} of ${s.name}`}
      className={`inline-flex ${box} ${size === "xs" ? "gap-0.5" : "flex-col gap-0.5"} select-none items-center justify-center border bg-card-face font-bold leading-none tracking-tight ${s.tone} ${
        raised
          ? "border-control shadow-[0_6px_16px_-4px_rgb(0_0_0/0.75),inset_0_1px_0_rgb(255_255_255/0.8)]"
          : "border-black/15 shadow-[0_2px_6px_-2px_rgb(0_0_0/0.6),inset_0_1px_0_rgb(255_255_255/0.7)]"
      }`}
    >
      <span>{r === "T" ? "10" : r}</span>
      <span aria-hidden className={size === "lg" ? "text-[1.1em]" : size === "xs" ? "text-[0.95em]" : "text-[0.95em]"}>
        {s.sym}
      </span>
    </span>
  );
}
