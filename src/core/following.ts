// How a passage follows edits to the note.
import type { ChangeDesc } from '@codemirror/state';

import { makeAnchor, original, samePlace } from './anchor.ts';
import type { Anchor } from './anchor.ts';

/** A passage's position in an open editor. Empty after deletion. */
export interface Span {
  from: number;
  to: number;
  /** A replacement is in progress, so further typing belongs to the passage. */
  isOpen?: boolean;
}

export const isEmpty = ({ from, to }: Span): boolean => from >= to;

/** After an edit, text added at either edge stays outside the passage. */
export function carried(span: Span, changes: ChangeDesc): Span {
  let isReplaced = span.isOpen === true;
  if (!isReplaced && !isEmpty(span))
    changes.iterChangedRanges((from, to) => {
      // Exactly this passage. With more, nothing says which part is it now.
      if (from === span.from && to === span.to) isReplaced = true;
    });
  if (isReplaced)
    return {
      from: changes.mapPos(span.from, -1),
      to: changes.mapPos(span.to, 1),
      isOpen: true,
    };
  const from = changes.mapPos(span.from, 1);
  return { from, to: Math.max(from, changes.mapPos(span.to, -1)) };
}

const isWithin = (inner: Span, outer: Span): boolean =>
  inner.from >= outer.from && inner.to <= outer.to;

const isSame = (one: Anchor, other: Anchor): boolean =>
  one.quote === other.quote &&
  one.prefix === other.prefix &&
  one.suffix === other.suffix &&
  one.repeated === other.repeated;

/**
 * When typing pauses, record the passage's position and how to find it again.
 * The span is the one given, unless the passage is back where it was.
 */
export function settled(
  thread: { anchor: Anchor; moved?: Anchor },
  text: string,
  span: Span,
): { span: Span; moved?: Anchor } {
  const { anchor, moved } = thread;
  // The edit may have been undone or the passage moved intact.
  const back = isEmpty(span) ? original(thread, text) : samePlace(anchor, text);
  const isBack =
    back !== null &&
    (isEmpty(span) ||
      (back.from <= span.from && back.to > span.from) ||
      (back.from < span.to && back.to >= span.to)) &&
    // The original text may be just part of the replacement.
    !isWithin(back, span);
  const there = isBack ? { from: back.from, to: back.to } : span;
  if (text.slice(there.from, there.to).trim() === '')
    return { span, ...(moved && { moved }) };
  // The same words may stand elsewhere now too, and what is around it changes.
  const now = makeAnchor(text, there.from, there.to);
  if (isSame(now, anchor)) return { span: there };
  // There is a copy, or was one: it must not take the place of this one later.
  const isCopied = back !== null && !isBack && !isWithin(back, span);
  now.repeated ||= isCopied || moved?.repeated === true;
  return { span: there, moved: moved && isSame(now, moved) ? moved : now };
}
