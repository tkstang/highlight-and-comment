// Records a selected passage and finds it again as the note changes.

/** A passage as it was first selected. It is never changed afterwards. */
export interface Anchor {
  /** The visible words without Markdown, for display only. */
  shown: string;
  /** The same passage in the note's source. */
  quote: string;
  prefix: string;
  suffix: string;
  /** The same words stood elsewhere in the note too. */
  repeated: boolean;
  /** The heading above it, for people and in messages. */
  heading?: string;
}

export interface Place {
  from: number;
  to: number;
  /** The words are not the ones that were selected. */
  changed: boolean;
}

const CONTEXT = 40;
/** Neighbours shorter than this could stand anywhere. */
const MEANT = 12;

export function makeAnchor(
  text: string,
  from: number,
  to: number,
  shown = text.slice(from, to),
): Anchor {
  const quote = text.slice(from, to);
  const hits = occurrences(text, quote);
  let size = CONTEXT;
  let prefix = '';
  let suffix = '';
  // Equal passages may have equal neighbours too, as in a list made from a
  // template. Take as much as it needs to tell this one from the others.
  do {
    prefix = text.slice(Math.max(0, from - size), from);
    suffix = text.slice(to, to + size);
    size *= 2;
  } while (
    hits.some((at) => at !== from && isAround(text, at, quote, prefix, suffix))
  );
  return {
    shown: shown.replaceAll(/[^\S\n]+/g, ' ').trim(),
    quote,
    prefix,
    suffix,
    repeated: hits.length > 1,
    ...headingAbove(text, from),
  };
}

/** The last heading above `at`, leaving out code and properties. */
function headingAbove(text: string, at: number): { heading?: string } {
  const above = text
    .slice(0, text.lastIndexOf('\n', at - 1) + 1)
    .replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '');
  let fence = '';
  let heading = '';
  for (const line of above.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? '';
    if (fence !== '') {
      if (mark.startsWith(fence)) fence = '';
    } else if (mark !== '') fence = mark;
    else heading = /^ {0,3}#{1,6}\s+(.+?)\s*#*$/.exec(line)?.[1] ?? heading;
  }
  return heading === '' ? {} : { heading };
}

/** The one rule for whether these neighbours stand around a passage. */
function isAround(
  text: string,
  at: number,
  quote: string,
  prefix: string,
  suffix: string,
): boolean {
  return (
    text.endsWith(prefix, at) && text.startsWith(suffix, at + quote.length)
  );
}

function occurrences(text: string, part: string): number[] {
  const starts: number[] = [];
  if (part === '') return starts;
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1))
    starts.push(at);
  return starts;
}

/**
 * The lines it stands on, counted from 1. Null when that is not certain: the
 * words must match the selection and stand where they stood. The same
 * words may be left in another place only.
 */
export function linesAt(
  anchor: Anchor,
  text: string,
): readonly [number, number] | null {
  const place = findPlace(anchor, text);
  if (!place || place.changed) return null;
  const { quote, prefix, suffix } = anchor;
  const isThere = (before: string, after: string) =>
    isAround(text, place.from, quote, before, after);
  // One unique side is enough if the other side changed.
  const isSure = (side: string) =>
    side.trim().length >= MEANT && occurrences(text, side).length === 1;
  const isSame =
    isThere(prefix, suffix) ||
    (isThere(prefix, '') && isSure(prefix)) ||
    (isThere('', suffix) && isSure(suffix));
  if (!isSame) return null;
  const line = (at: number) => text.slice(0, at).split('\n').length;
  // A break at the end is no line of the passage.
  const end = place.from + text.slice(place.from, place.to).trimEnd().length;
  return [line(place.from), line(end)];
}

/** The same words with the same text on both sides, and only there. */
export function samePlace(
  { quote, prefix, suffix }: Anchor,
  text: string,
): Place | null {
  const matches = occurrences(text, quote).filter((at) =>
    isAround(text, at, quote, prefix, suffix),
  );
  const [from] = matches;
  if (from === undefined || matches.length > 1) return null;
  return { from, to: from + quote.length, changed: false };
}

/** The original selection with its surroundings unchanged. */
export function original(
  { anchor, moved }: { anchor: Anchor; moved?: Anchor },
  text: string,
): Place | null {
  // After duplication, the remaining passage might be the copy.
  return moved?.repeated ? null : samePlace(anchor, text);
}

/**
 * Where a thread's passage is in `text` now. `moved` records the passage
 * after the last edit to the note.
 */
export function placeOf(
  thread: { anchor: Anchor; moved?: Anchor },
  text: string,
): Place | null {
  const { anchor, moved } = thread;
  if (!moved) return findPlace(anchor, text);
  const back = original(thread, text);
  const now = samePlace(moved, text);
  // The shorter match is part of the restored original.
  const isPart = back && now && back.from <= now.from && back.to >= now.to;
  const place = isPart ? back : (now ?? back ?? findPlace(moved, text));
  if (!place || place === back) return place;
  // Even with the same neighbours, this could be a copy.
  if (place.changed && moved.repeated && samePlace(anchor, text)) return null;
  return { ...place, changed: place.changed || moved.quote !== anchor.quote };
}

/** Where the passage is in `text` now, or null when that is not certain. */
export function findPlace(anchor: Anchor, text: string): Place | null {
  const { quote, prefix, suffix } = anchor;
  const place = (from: number): Place => ({
    from,
    to: from + quote.length,
    changed: false,
  });
  const hits = occurrences(text, quote);
  const [first] = hits;
  if (first !== undefined)
    return !anchor.repeated && hits.length === 1
      ? place(first)
      : samePlace(anchor, text);

  // The words changed: take what now stands between the same neighbours. Both
  // must be long enough to mean something, and there only once.
  if (prefix.trim().length < MEANT || suffix.trim().length < MEANT) return null;
  const before = occurrences(text, prefix);
  const after = occurrences(text, suffix);
  if (before.length !== 1 || after.length !== 1) return null;
  const from = (before[0] ?? 0) + prefix.length;
  const to = after[0] ?? 0;
  const near = to - from <= quote.length * 2 + 80;
  return near && text.slice(from, to).trim() !== ''
    ? { from, to, changed: true }
    : null;
}
