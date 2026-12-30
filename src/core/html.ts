// Reads the source of an HTML page: its words and its tags, each with its place
// in the file. It only looks, and runs nothing. A comment on a page is anchored
// in this source, like one on a note. Where the page as the browser shows it
// differs from what is read here, there is no place rather than a wrong one.
import { decodeHTML, decodeHTMLAttribute, decodeHTMLStrict } from 'entities';

import { linesAt, makeAnchor, placeOf } from './anchor.ts';
import type { Anchor, Place } from './anchor.ts';
import { matchAcrossGaps } from './project.ts';
import type { SourceSpan } from './project.ts';

export const isPage = (note: string): boolean => /\.html?$/i.test(note);

type Attributes = ReadonlyMap<string, string>;

interface Tag extends SourceSpan {
  name: string;
  attributes: Attributes;
}

export interface Html {
  source: string;
  /** The words, with white space as one space. */
  text: string;
  /** For each character of `text`, where it is in the source. */
  points: SourceSpan[];
  tags: Tag[];
  /** Each with where it ends. */
  headings: { to: number; text: string }[];
}

/** What people call these. */
const KINDS: Readonly<Record<string, string>> = {
  img: 'Picture',
  picture: 'Picture',
  svg: 'Drawing',
  canvas: 'Drawing',
  figure: 'Figure',
  table: 'Table',
  video: 'Video',
};

/** What is in these is not text of the page. The frame leaves out the same. */
export const UNSEEN =
  'script,style,template,noscript,title,textarea,iframe,noembed,noframes,xmp';
const UNSEEN_NAMES = new Set(UNSEEN.split(','));
const BLOCK =
  /<\/?(?:p|div|br|li|ul|ol|h[1-6]|t[dhr]|table|section|article|header|footer|main|aside|nav|blockquote|pre|figure|figcaption|dt|dd|dl|hr)\b/i;

const matchAt = (pattern: RegExp, source: string, at: number): string => {
  pattern.lastIndex = at;
  return pattern.exec(source)?.[0] ?? '';
};

const ATTRIBUTE =
  /([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?/y;

/** The rest of a tag, from behind its name. Null when it never ends. */
function readTag(
  source: string,
  start: number,
): { to: number; attributes: Attributes } | null {
  const attributes = new Map<string, string>();
  let at = start;
  for (;;) {
    at += matchAt(/[\s/]*/y, source, at).length;
    if (source[at] === '>') return { to: at + 1, attributes };
    ATTRIBUTE.lastIndex = at;
    const [all, name, ...values] = ATTRIBUTE.exec(source) ?? [];
    if (all === undefined || name === undefined) return null;
    at += all.length;
    const value = values.find((one) => one !== undefined);
    // A quote that is opened and never closed.
    if (value === undefined && matchAt(/\s*=\s*["']/y, source, at) !== '')
      return null;
    // The first of two equal ones counts.
    const key = name.toLowerCase();
    if (!attributes.has(key))
      attributes.set(key, decodeHTMLAttribute(value ?? ''));
  }
}

/** Behind something that is no tag, such as a comment or the doctype. */
function endOfOther(source: string, at: number): number {
  const isComment = source.startsWith('<!--', at);
  const end = source.indexOf(isComment ? '-->' : '>', at + 2);
  return end < 0 ? source.length : end + (isComment ? 3 : 1);
}

let last: Html | null = null;

/** Goes through the source once, so that no page can make it slow. */
export function readHtml(source: string): Html {
  if (last?.source === source) return last;
  const chars: string[] = [];
  const points: SourceSpan[] = [];
  const tags: Tag[] = [];
  const headings: Html['headings'] = [];
  /** Where the words of an open heading begin. */
  let heading: number | null = null;
  // By halves of a character, as the page counts too: an emoji has two.
  const add = (text: string, from: number, to: number) => {
    for (let i = 0; i < text.length; i++) {
      const isSpace = /\s/.test(text.charAt(i));
      if (isSpace && (chars.length === 0 || chars.at(-1) === ' ')) continue;
      chars.push(isSpace ? ' ' : text.charAt(i));
      points.push({ from, to });
    }
  };
  let at = 0;
  while (at < source.length) {
    if (source[at] === '&') {
      const entity = matchAt(/&(?:#\d+|#x[\da-f]+|[a-z\d]+);?/iy, source, at);
      const text = decodeHTML(entity);
      // `AT&Tower` has none, and in `&ampere` only the beginning is one.
      const isWhole = entity[1] === '#' || decodeHTMLStrict(entity) !== entity;
      const isLeft = (i: number) => !isWhole && text.at(i) === entity.at(i);
      let rest = 0;
      while (rest < text.length && isLeft(-1 - rest)) rest++;
      if (rest < text.length) {
        const end = at + entity.length - rest;
        add(text.slice(0, text.length - rest), at, end);
        at = end;
        continue;
      }
    }
    const [, slash, tag = ''] =
      source[at] === '<'
        ? (/^<(\/?)([a-z][^\s/>]*)/i.exec(source.slice(at, at + 66)) ?? [])
        : [];
    if (tag === '') {
      if (/^<[!?/]/.test(source.slice(at, at + 2))) at = endOfOther(source, at);
      else {
        add(source.charAt(at), at, at + 1);
        at++;
      }
      continue;
    }
    const name = tag.toLowerCase();
    const read = readTag(source, at + 1 + (slash ?? '').length + tag.length);
    if (!read) break; // The browser drops a tag that never ends, too.
    if (slash === '') {
      tags.push({ name, from: at, ...read });
      if (/^h[1-6]$/.test(name)) heading = chars.length;
    } else if (heading !== null && /^h[1-6]$/.test(name)) {
      const text = chars.slice(heading).join('').trim();
      if (text !== '') headings.push({ to: at, text });
      heading = null;
    }
    at = read.to;
    if (slash !== '' || !UNSEEN_NAMES.has(name)) continue;
    const close = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
    close.lastIndex = at;
    at = close.exec(source)?.index ?? source.length;
  }
  if (chars.at(-1) === ' ') {
    chars.pop();
    points.pop();
  }
  last = { source, text: chars.join(''), points, tags, headings };
  return last;
}

/** A part of a page: words, or one thing by its tag. */
export interface Part extends SourceSpan {
  /** For people to read. */
  shown: string;
}

/**
 * For each character the page shows, its number in the text of the source. Null
 * when they are too different to tell.
 */
export const placesOf = (html: Html, shown: string): number[] | null =>
  matchAcrossGaps(shown.trimEnd(), html.text);

/** The words between two characters that the page shows. */
export function wordsIn(
  { source, text, points }: Html,
  places: readonly number[] | null,
  from: number,
  to: number,
): Part | null {
  const start = places?.[from] ?? -1;
  const end = places?.[to - 1] ?? -1;
  const [first, final] = [points[start], points[end]];
  if (!first || !final || end < start) return null;
  let shown = text.charAt(start);
  for (let at = start + 1; at <= end; at++) {
    // Two paragraphs may have nothing between them but tags.
    const gap = source.slice(points[at - 1]?.to, points[at]?.from);
    if (gap !== '' && BLOCK.test(gap)) shown += ' ';
    shown += text.charAt(at);
  }
  shown = shown.replaceAll(/ +/g, ' ').trim();
  return shown === '' ? null : { from: first.from, to: final.to, shown };
}

/** What people read when they cannot see it. */
const labelOf = (attributes: Attributes): string =>
  ['aria-label', 'alt', 'title', 'id']
    .map((name) => attributes.get(name)?.trim() ?? '')
    .find((label) => label !== '') ?? '';

/** One thing, by the number of its tag. */
export function thingIn(
  { tags }: Html,
  number: number,
  name: string,
): Part | null {
  const tag = tags[number];
  if (tag?.name !== name) return null;
  const { from, to, attributes } = tag;
  const label = labelOf(attributes).slice(0, 80);
  const kind = KINDS[name] ?? `<${name}>`;
  return { from, to, shown: label === '' ? kind : `${kind} "${label}"` };
}

export const isThing = (quote: string): boolean => /^<[a-z]/i.test(quote);
/** Fewer letters than this could stand anywhere. */
const MEANT = 12;
const packed = (text: string): string => text.replaceAll(' ', '');

export function anchorOn(html: Html, { from, to, shown }: Part): Anchor {
  const { source, headings } = html;
  const { heading: _heading, ...anchor } = makeAnchor(source, from, to, shown);
  const heading = headings.findLast((one) => one.to <= from)?.text;
  const all = packed(html.text);
  const words = packed(shown);
  const isTwice = !isThing(anchor.quote) && all.split(words).length > 2;
  return {
    ...anchor,
    repeated: anchor.repeated || isTwice,
    ...(heading !== undefined && { heading }),
  };
}

/** The same words, when only the markup in them or around them differs. */
function byWords({ text, points }: Html, { shown }: Anchor): Place | null {
  const words = packed(shown);
  if (words.length < MEANT) return null;
  const spots = [...text.matchAll(/[^ ]/g)];
  const all = packed(text);
  const at = all.indexOf(words);
  if (at < 0 || all.indexOf(words, at + 1) >= 0) return null;
  const first = points[spots[at]?.index ?? -1];
  const final = points[spots[at + words.length - 1]?.index ?? -1];
  return first && final
    ? { from: first.from, to: final.to, changed: true }
    : null;
}

/** Which one it is, as far as its tag says: `<table>` alone says nothing. */
const namesOf = (attributes: Attributes): string[] =>
  [attributes.get('src') ?? '', labelOf(attributes)].filter(Boolean);

/** Where a thread's passage or thing is in a page now, when that is certain. */
export function placeOnPage(anchor: Anchor, source: string): Place | null {
  const html = readHtml(source);
  const found = placeOf({ anchor }, source);
  const [, name = ''] = /^<([a-z][^\s/>]*)/i.exec(anchor.quote) ?? [];
  const names =
    name === ''
      ? []
      : namesOf(
          readTag(anchor.quote, 1 + name.length)?.attributes ?? new Map(),
        );
  // `30` may be another number by now, and `<figure>` another figure. Those
  // must have a neighbour of theirs left.
  const isPlain =
    name === '' ? packed(anchor.shown).length < MEANT : names.length === 0;
  const isSure = found?.changed || !isPlain || linesAt(anchor, source) !== null;
  const place = isSure ? found : null;
  if (name !== '') {
    const tag = html.tags.find(
      ({ from, to }) => from === place?.from && to === place.to,
    );
    if (tag?.name !== name.toLowerCase()) return null;
    const now = namesOf(tag.attributes);
    const isSame = now.some((one) => names.includes(one));
    return isSame || now.length + names.length === 0 ? place : null;
  }
  const isSeen = html.points.some(
    ({ from, to }) => place && from < place.to && to > place.from,
  );
  if (place && isSeen) return place;
  // Of two that were the same, nothing tells which one is left.
  return anchor.repeated ? null : byWords(html, anchor);
}
