/** A card that wants to stand at `at`, and is `height` tall. */
export interface Standing {
  id: string;
  at: number;
  height: number;
}

/**
 * Where each card stands so that none covers another. They come in the order
 * of their passages. A card moves down when the one above needs the room. The
 * `open` one stands exactly at its passage: those above it move up instead,
 * as far as the page goes.
 */
export function stack(
  cards: readonly Standing[],
  open: string | null,
  gap: number,
): Map<string, number> {
  const tops: number[] = [];
  const at = (index: number) => tops[index] ?? 0;
  const pinned = cards.findIndex(({ id }) => id === open);
  let free = 0;
  /** What those above take up at least. */
  let needed = 0;
  cards.forEach((card, index) => {
    const top = Math.max(card.at, index === pinned ? needed : free);
    tops.push(top);
    free = top + card.height + gap;
    needed += card.height + gap;
  });
  for (let index = pinned - 1; index >= 0; index--) {
    const below = at(index + 1) - gap - (cards[index]?.height ?? 0);
    tops[index] = Math.min(at(index), below);
  }
  return new Map(cards.map(({ id }, index) => [id, at(index)]));
}

/**
 * Of several cards on one passage only the first `most` show, and one that is
 * open. The rest are counted.
 */
export function crowd<T extends { id: string; passage: string }>(
  cards: readonly T[],
  most: number,
  open: string | null,
  unfolded: ReadonlySet<string>,
): { shown: T[]; more: Map<string, number> } {
  const passages = new Map<string, T[]>();
  for (const card of cards)
    passages.set(card.passage, [...(passages.get(card.passage) ?? []), card]);
  const shown = new Set<T>();
  const more = new Map<string, number>();
  for (const [passage, all] of passages) {
    const first = all.filter(({ id }, index) => index < most || id === open);
    const hidden = all.length - first.length;
    // A line for one card would take the room of the card.
    const isWhole = hidden < 2 || unfolded.has(passage);
    for (const card of isWhole ? all : first) shown.add(card);
    if (!isWhole) more.set(passage, hidden);
  }
  return { shown: cards.filter((card) => shown.has(card)), more };
}
