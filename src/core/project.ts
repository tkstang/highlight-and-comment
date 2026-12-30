// Maps text in reading view to the Markdown source of the note.
import { GFM, parser } from '@lezer/markdown';
import { decodeHTMLStrict } from 'entities';

import { formulas } from './math.ts';

const markdown = parser.configure([GFM]);
const omitted = new Set([
  'HTMLTag',
  'HorizontalRule',
  'TaskMarker',
  'Image',
  'CodeInfo',
  'CodeMark',
  'EmphasisMark',
  'StrikethroughMark',
  'HeaderMark',
  'ListMark',
  'QuoteMark',
  'LinkMark',
  'LinkReference',
  'TableDelimiter',
]);
const wiki = /!?\[\[[^\]\n]+\]\]/g;

export interface SourceSpan {
  from: number;
  to: number;
}

interface TextPosition {
  node: Text;
  offset: number;
}

interface LocatedText<T> {
  text: string;
  points: T[];
}

/** Append one unit at a time, keeping the start of each run of spaces. */
function collectText<T>() {
  const points: T[] = [];
  let text = '';
  let space = false;
  return {
    append(unit: string, point: T) {
      const white = /\s/.test(unit);
      if (white && (!text || space)) return;
      space = white;
      text += white ? ' ' : unit;
      points.push(point);
    },
    takeText(): LocatedText<T> {
      if (space) points.pop();
      return { text: text.trimEnd(), points };
    },
  };
}

export function readMarkdown(source: string): LocatedText<SourceSpan> {
  const hidden = new Uint8Array(source.length);
  const entities = new Map<number, number>();
  for (const { from, to } of formulas(source)) hidden.fill(1, from, to);
  for (const { index, 0: ref } of source.matchAll(wiki)) {
    const end = index + ref.length;
    if (ref.startsWith('!')) hidden.fill(1, index, end);
    else {
      const label = Math.max(2, ref.lastIndexOf('|') + 1);
      hidden.fill(1, index, index + label);
      hidden.fill(1, end - 2, end);
    }
  }

  markdown.parse(source).iterate({
    enter(node): boolean | void {
      const { from, to } = node;
      // `[words]` alone is shown as it is written: no link is defined for it.
      if (
        node.name === 'LinkMark' &&
        node.node.parent?.name === 'Link' &&
        !node.node.parent.getChild('URL')
      )
        return false;
      if (
        omitted.has(node.name) ||
        ((node.name === 'LinkLabel' ||
          node.name === 'LinkTitle' ||
          node.name === 'URL') &&
          node.node.parent?.name === 'Link')
      ) {
        hidden.fill(1, from, to);
        return false;
      }
      if (node.name === 'Escape') hidden[from] = 1;
      if (node.name === 'Entity') entities.set(from, to);
    },
  });

  const result = collectText<SourceSpan>();
  for (let from = 0; from < source.length; from++) {
    if (hidden[from]) continue;
    const to = entities.get(from);
    if (to === undefined) {
      result.append(source.charAt(from), { from, to: from + 1 });
      continue;
    }
    const value = decodeHTMLStrict(source.slice(from, to));
    for (let i = 0; i < value.length; i++)
      result.append(value.charAt(i), { from, to });
    from = to - 1;
  }
  return result.takeText();
}

const INLINE = new Set([
  'Autolink',
  'Emphasis',
  'Image',
  'InlineCode',
  'Link',
  'StrongEmphasis',
  'Strikethrough',
]);

/**
 * A passage that ends within bold text or a link has only half of its marks.
 * To be replaced it takes in all of that. One that is within it stays as it is.
 */
export function includeCutMarkup(
  source: string,
  { from, to }: SourceSpan,
): SourceSpan {
  const marked = Array.from(source.matchAll(wiki), ({ index, 0: ref }) => ({
    from: index,
    to: index + ref.length,
  }));
  markdown.parse(source).iterate({
    enter: ({ name, node, from: start, to: end }) => {
      // `[words]` alone is no link, and shown as it is written.
      const isPlain =
        name === 'Link' && !node.getChild('URL') && !node.getChild('LinkLabel');
      if (INLINE.has(name) && !isPlain) marked.push({ from: start, to: end });
    },
  });
  const span = { from, to };
  // One that it takes in may be cut by another one, so until none is.
  for (let isWider = true; isWider;) {
    isWider = false;
    for (const one of marked) {
      const isCutBefore =
        one.from < span.from && one.to > span.from && one.to <= span.to;
      const isCutAfter =
        one.to > span.to && one.from < span.to && one.from >= span.from;
      if (isCutBefore) span.from = one.from;
      if (isCutAfter) span.to = one.to;
      isWider ||= isCutBefore || isCutAfter;
    }
  }
  return span;
}

/** The visible text, line by line without Markdown marks. */
export function passageText(source: string): string {
  const lines = source.split('\n').map((line) => readMarkdown(line).text);
  // Such as a formula or an image, which has no text.
  return lines.some((line) => line !== '') ? lines.join('\n') : source;
}

const separatedTags = new Set([
  // Prose and preformatted text
  'P',
  'BLOCKQUOTE',
  'PRE',
  // Headings
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  // Containers and list items
  'DIV',
  'LI',
  // Cells and rows
  'TH',
  'TD',
  'TR',
]);

const outsidePassage = [
  'script, style',
  'button, .copy-code-button, .mc-count',
  '.callout-title, .markdown-embed',
  '.math, .math-block',
].join(', ');

export function readSection(
  root: HTMLElement,
): LocatedText<TextPosition | null> {
  const result = collectText<TextPosition | null>();
  function readNode(node: Node): void {
    if (node.instanceOf(Text)) {
      for (let offset = 0; offset < node.length; offset++)
        result.append(node.data.charAt(offset), { node, offset });
      return;
    }
    if (!node.instanceOf(HTMLElement) || node.matches(outsidePassage)) return;
    const block = separatedTags.has(node.tagName);
    if (block || node.tagName === 'BR') result.append(' ', null);
    for (const child of node.childNodes) readNode(child);
    if (block) result.append(' ', null);
  }
  readNode(root);
  return result.takeText();
}

export function spanOfLines(
  text: string,
  first: number,
  last: number,
): SourceSpan {
  let from = text.length;
  let to = 0;
  for (let line = 0; line <= last; line++) {
    if (line === first) from = to;
    const lf = text.indexOf('\n', to);
    if (lf < 0) return { from, to: text.length };
    to = lf + 1;
  }
  return { from, to };
}

/** How much must agree again after a difference, and how large it may be. */
const AGREE = 12;
const LARGEST = 12;

/**
 * For each shown character, its index in the projected source. Obsidian and
 * the parser read a few characters differently, such as a lone `*`. Such a
 * difference is stepped over, and its characters have no place (-1).
 */
export function matchAcrossGaps(
  shown: string,
  source: string,
): number[] | null {
  const places: number[] = [];
  let at = 0;
  let from = 0;
  while (at < shown.length) {
    if (shown[at] === source[from]) {
      places.push(from++);
      at++;
      continue;
    }
    let step: [number, number] | null = null;
    for (let size = 1; size <= LARGEST && !step; size++)
      for (let skipShown = 0; skipShown <= size && !step; skipShown++) {
        const next = shown.slice(at + skipShown, at + skipShown + AGREE);
        if (source.startsWith(next, from + size - skipShown))
          step = [skipShown, size - skipShown];
      }
    if (!step) return null;
    for (let i = 0; i < step[0]; i++) places.push(-1);
    at += step[0];
    from += step[1];
  }
  return places;
}

interface LocatedCharacter extends TextPosition {
  source: SourceSpan;
}

/** Only characters with both a DOM position and a place in the note. */
export function locateCharacters(
  root: HTMLElement,
  source: string,
  bounds: SourceSpan,
): LocatedCharacter[] {
  const shown = readSection(root);
  if (!shown.text) return [];
  const visible = readMarkdown(source.slice(bounds.from, bounds.to));
  const start = visible.text.indexOf(shown.text);
  if (start >= 0 && visible.text.indexOf(shown.text, start + 1) >= 0) return [];
  const places = start < 0 ? matchAcrossGaps(shown.text, visible.text) : null;
  if (start < 0 && !places) return [];

  const matches: LocatedCharacter[] = [];
  shown.points.forEach((point, index) => {
    const place = visible.points[places?.[index] ?? start + index];
    if (point && place)
      matches.push({
        ...point,
        source: { from: bounds.from + place.from, to: bounds.from + place.to },
      });
  });
  return matches;
}

/** The selected part of a section, unless an end of it has no known place. */
export function selectionInNote(
  root: HTMLElement,
  source: string,
  bounds: SourceSpan,
  range: Range,
): SourceSpan | 'nothing' | 'unclear' {
  const inSelection = ({ node, offset }: TextPosition) =>
    /\S/.test(node.data.charAt(offset)) &&
    range.isPointInRange(node, offset) &&
    range.isPointInRange(node, offset + 1);
  // The visible selection's endpoints, even if the source cannot be matched.
  const walker = root.ownerDocument.createTreeWalker(root, 4); // Text nodes.
  let first: TextPosition | null = null;
  let last: TextPosition | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!range.intersectsNode(node)) continue;
    if (node.parentElement?.closest('button, script, style')) continue;
    for (let offset = 0; offset < node.length; offset++) {
      const point = { node, offset };
      if (!inSelection(point)) continue;
      first ??= point;
      last = point;
    }
  }
  if (!first || !last) return 'nothing';
  // Text without a match, such as the title of a callout, may stand in the
  // middle, but the selection must not start or end in it.
  const mapping = locateCharacters(root, source, bounds);
  const sourceAt = ({ node, offset }: TextPosition) =>
    mapping.find((match) => match.node === node && match.offset === offset)
      ?.source;
  const [start, end] = [sourceAt(first), sourceAt(last)];
  return start && end ? { from: start.from, to: end.to } : 'unclear';
}
