// Shows passages in reading view and turns a selection there into a place in
// the note's source.
import type { MarkdownPostProcessorContext } from 'obsidian';

import type { Place } from './anchor.ts';
import type { SourceSpan } from './project.ts';
import { spanOfLines, locateCharacters, selectionInNote } from './project.ts';
import { counted } from './words.ts';

export interface Section {
  root: HTMLElement;
  note: string;
  context: MarkdownPostProcessorContext;
}

export interface Mark {
  id: string;
  place: Place;
  cls: string;
  /** Shown after the passage: how many comments, and what became of them. */
  badge?: { count: number; failed: boolean; isNew: boolean };
}

/** How many comments there are on a passage. A click opens them. */
export const drawCount = ({
  count,
  failed,
  isNew,
}: NonNullable<Mark['badge']>): HTMLButtonElement =>
  createEl('button', {
    cls: `mc-count${failed ? ' is-failed' : ''}${isNew ? ' is-new' : ''}`,
    text: String(count),
    attr: {
      type: 'button',
      'aria-label': `${counted(count, 'comment')}${failed ? ', not sent' : ''}${isNew ? ', new answer' : ''}`,
    },
  });

export function clearMarks(root: HTMLElement): void {
  for (const element of root.querySelectorAll('.mc-count, .mc-mark')) {
    if (element.classList.contains('mc-count')) element.remove();
    else element.replaceWith(...element.childNodes);
  }
  root.normalize();
}

function wrap(
  root: HTMLElement,
  text: string,
  here: SourceSpan,
  mark: Mark,
): HTMLElement[] {
  // Map again after each mark, since wrapping can split a text node.
  const ranges = new Map<Text, Range>();
  for (const { node, offset, source } of locateCharacters(root, text, here)) {
    if (source.from >= mark.place.to || source.to <= mark.place.from) continue;
    let range = ranges.get(node);
    if (!range) {
      range = root.ownerDocument.createRange();
      range.setStart(node, offset);
      ranges.set(node, range);
    }
    range.setEnd(node, offset + 1);
  }
  return Array.from(ranges.values(), (range) => {
    const span = createSpan({ cls: `mc-mark ${mark.cls}` });
    span.dataset.mcThread = mark.id;
    range.surroundContents(span);
    return span;
  });
}

/**
 * Where a count goes: a word, with what is behind it, is not torn apart. The
 * rest of the word may be in other marks.
 */
function afterWord(mark: HTMLElement): ChildNode {
  const block = mark.closest('p, li, td, th, h1, h2, h3, h4, h5, h6') ?? mark;
  const texts = mark.ownerDocument.createTreeWalker(
    block,
    NodeFilter.SHOW_TEXT,
    (text) =>
      text.parentElement?.hasClass('mc-count')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  );
  let last: Node = mark;
  while (last.lastChild) last = last.lastChild;
  texts.currentNode = last;
  let end: ChildNode = mark;
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    if (text.length === 0) continue; // Wrapping a passage leaves these.
    const word = /^[\p{L}\p{N}'’-]*[.,;:!?)\]]*/u.exec(text.data)?.[0] ?? '';
    if (word === '') break;
    end = text;
    if (word.length === text.length) continue;
    text.splitText(word.length);
    break;
  }
  return end;
}

export function drawSection(
  section: Section,
  marksFor: (source: string) => Mark[],
  open: (id: string, element: HTMLElement) => void,
): void {
  const { root, context } = section;
  const info = context.getSectionInfo(root);
  if (!info) return;
  clearMarks(root);
  const { text, lineStart, lineEnd } = info;
  const here = spanOfLines(text, lineStart, lineEnd);
  for (const mark of marksFor(text)) {
    if (mark.place.to <= here.from || mark.place.from >= here.to) continue;
    const parts = wrap(root, text, here, mark);
    for (const part of parts)
      part.addEventListener('click', (event) => {
        // A link inside a passage still works, and so does selecting text.
        const target = event.targetNode;
        const isLink = target?.instanceOf(Element) && target.closest('a');
        if (isLink || !part.ownerDocument.getSelection()?.isCollapsed) return;
        event.stopPropagation();
        open(mark.id, part);
      });
    const last = parts.at(-1);
    if (!last || !mark.badge || mark.place.to > here.to) continue;
    const badge = drawCount(mark.badge);
    badge.addEventListener('click', (event) => {
      event.stopPropagation();
      open(mark.id, badge);
    });
    afterWord(last).after(badge);
  }
}

/**
 * Where the selected text stands in the note's source, over one or more
 * sections. Null unless all of it belongs to this note and both ends were
 * found. Otherwise a partial selection could pass for the whole one.
 */
export function selectedPlace(
  sections: Iterable<Section>,
  note: string,
  container: HTMLElement,
  range: Range,
): { text: string; from: number; to: number } | null {
  let result: { text: string; from: number; to: number } | null = null;
  for (const section of sections) {
    const { root, context } = section;
    if (!container.contains(root) || !range.intersectsNode(root)) continue;
    const info = context.getSectionInfo(root);
    if (section.note !== note || !info) return null;
    const { text } = info;
    const here = spanOfLines(text, info.lineStart, info.lineEnd);
    const place = selectionInNote(root, text, here, range);
    if (place === 'nothing') continue;
    if (place === 'unclear') return null;
    result = {
      text,
      from: result ? Math.min(result.from, place.from) : place.from,
      to: result ? Math.max(result.to, place.to) : place.to,
    };
  }
  return result;
}
