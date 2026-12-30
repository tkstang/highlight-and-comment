import { GFM, parser } from '@lezer/markdown';
import { decodeHTMLStrict } from 'entities';

/** A piece of a comment, made of nothing but these. */
export type Part =
  | string
  | {
      tag: (typeof TAGS)[number];
      parts: Part[];
      /** An address, or with `isNote` the name of a note. */
      href?: string;
      isNote?: boolean;
      start?: number;
    };

const TAGS = [
  'p',
  'h4',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'strong',
  'em',
  'del',
  'a',
  'br',
  'hr',
] as const;

const BLOCKS: Record<string, (typeof TAGS)[number]> = {
  Paragraph: 'p',
  BulletList: 'ul',
  OrderedList: 'ol',
  ListItem: 'li',
  Blockquote: 'blockquote',
  StrongEmphasis: 'strong',
  Emphasis: 'em',
  Strikethrough: 'del',
};
/** Signs that mean something and are not shown. */
const SIGNS =
  /^(?:Emphasis|Header|Code|Quote|List|Strikethrough)Mark$|^CodeInfo$/;

const markdown = parser.configure([GFM]);
type SyntaxNode = ReturnType<typeof markdown.parse>['topNode'];

const childrenOf = (node: SyntaxNode): SyntaxNode[] => {
  const children: SyntaxNode[] = [];
  for (let at = node.firstChild; at; at = at.nextSibling) children.push(at);
  return children;
};

/** Preserve line breaks the user entered in the comment. */
const withBreaks = (text: string): Part[] =>
  text
    .split(/[ \t]*\n[ \t]*/)
    .flatMap((line, index): Part[] =>
      index === 0 ? [line] : [{ tag: 'br', parts: [] }, line],
    );

/**
 * Reads a comment into the few elements above. Obsidian's own renderer would
 * fetch images, put other notes inside, and hand code blocks to every plugin;
 * a comment may come from anyone. What has no element here is shown as it is
 * written.
 */
export function partsOf(source: string): Part[] {
  const text = (from: number, to: number) => source.slice(from, to);

  const link = (node: SyntaxNode): Part[] => {
    const marks = node.getChildren('LinkMark');
    const address = node.getChild('URL');
    const [first, second] = marks;
    const href = address ? text(address.from, address.to) : '';
    if (!first || !second || !/^(?:https?:\/\/|mailto:)/i.test(href))
      return [text(node.from, node.to)];
    const label = inside(node, first.to, second.from);
    return [{ tag: 'a', href, parts: label.length > 0 ? label : [href] }];
  };

  const one = (node: SyntaxNode): Part[] => {
    const { name, from, to } = node;
    const all = () => inside(node, from, to);
    if (SIGNS.test(name)) return [];
    if (/^(?:ATX|Setext)Heading/.test(name))
      return [{ tag: 'h4', parts: trimmed(all()) }];
    if (name === 'FencedCode' || name === 'CodeBlock') {
      const code = node
        .getChildren('CodeText')
        .map((part) => text(part.from, part.to))
        .join('');
      return [{ tag: 'pre', parts: [{ tag: 'code', parts: [code] }] }];
    }
    if (name === 'InlineCode')
      return [
        { tag: 'code', parts: [text(from, to).replaceAll(/^`+ ?| ?`+$/g, '')] },
      ];
    if (name === 'Link' || name === 'Image') return link(node);
    if (name === 'Autolink' || name === 'URL') {
      const shown = text(from, to).replaceAll(/^<|>$/g, '');
      const href = /^www\./i.test(shown) ? `https://${shown}` : shown;
      return /^(?:https?:\/\/|mailto:)/i.test(href)
        ? [{ tag: 'a', href, parts: [shown] }]
        : [text(from, to)];
    }
    if (name === 'Escape') return [text(from + 1, to)];
    if (name === 'Entity') return [decodeHTMLStrict(text(from, to))];
    if (name === 'HardBreak') return [{ tag: 'br', parts: [] }];
    if (name === 'HorizontalRule') return [{ tag: 'hr', parts: [] }];
    if (name === 'Task') return all();
    const tag = BLOCKS[name];
    if (!tag) return withBreaks(text(from, to));
    if (tag !== 'ol') return [{ tag, parts: all() }];
    const mark = node.getChild('ListItem')?.getChild('ListMark');
    const start = mark ? Number.parseInt(text(mark.from, mark.to), 10) : 1;
    return [{ tag, start, parts: all() }];
  };

  const inside = (node: SyntaxNode, from: number, to: number): Part[] => {
    const holdsBlocks =
      /^(?:Document|BulletList|OrderedList|ListItem|Blockquote)$/;
    const isBlock = holdsBlocks.test(node.name);
    const parts: Part[] = [];
    let at = from;
    const rest = (end: number) => {
      // Between blocks there is only space.
      if (end > at && !isBlock) parts.push(...withBreaks(text(at, end)));
    };
    for (const child of childrenOf(node)) {
      if (child.from < from || child.to > to) continue;
      rest(child.from);
      parts.push(...one(child));
      at = child.to;
    }
    rest(to);
    return withNotes(parts);
  };

  return inside(markdown.parse(source).topNode, 0, source.length);
}

const trimmed = (parts: Part[]): Part[] =>
  parts.map((part, index) =>
    index === 0 && typeof part === 'string' ? part.trimStart() : part,
  );

/** Joins neighbours, and makes `[[Note]]` and `[[Note|words]]` links. */
function withNotes(parts: readonly Part[]): Part[] {
  const joined: Part[] = [];
  for (const part of parts) {
    const last = joined.at(-1);
    if (typeof part !== 'string') joined.push(part);
    else if (typeof last === 'string') joined[joined.length - 1] = last + part;
    else {
      const isNewLine = last?.tag === 'br';
      const words = isNewLine ? part.trimStart() : part;
      if (words !== '') joined.push(words);
    }
  }
  return joined.flatMap((part): Part[] => {
    if (typeof part !== 'string') return [part];
    const found: Part[] = [];
    let at = 0;
    for (const match of part.matchAll(
      /!?\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
    )) {
      const [all, note = '', words] = match;
      if (match.index > at) found.push(part.slice(at, match.index));
      found.push({
        tag: 'a',
        href: note.trim(),
        isNote: true,
        parts: [words ?? note],
      });
      at = match.index + all.length;
    }
    if (at < part.length) found.push(part.slice(at));
    return found;
  });
}

/**
 * Turns names that the vault knows into links. `linked` gets running text. A
 * name in code counts when it is all that stands there. Links and blocks of
 * code stay as they are.
 */
export const withNames = (
  parts: readonly Part[],
  linked: (text: string) => Part[],
): Part[] =>
  parts.flatMap((part): Part[] => {
    if (typeof part === 'string') return linked(part);
    if (part.tag === 'a' || part.tag === 'pre') return [part];
    if (part.tag !== 'code')
      return [{ ...part, parts: withNames(part.parts, linked) }];
    const inside = withNames(part.parts, linked);
    const [only] = inside;
    const isName = inside.length === 1 && typeof only === 'object';
    return isName ? inside : [part];
  });

/** Only the words, in one line. */
export const plainText = (parts: readonly Part[]): string =>
  parts
    .map((part) => {
      if (typeof part === 'string') return part;
      const isApart = /^(?:p|h4|li|pre|blockquote|br|hr)$/.test(part.tag);
      return `${plainText(part.parts)}${isApart ? ' ' : ''}`;
    })
    .join('')
    .replaceAll(/\s+/g, ' ');

/** Draws them, and nothing else. `open` goes to a note. */
export function drawParts(
  parent: HTMLElement,
  parts: readonly Part[],
  open: (note: string) => void,
): void {
  for (const part of parts) {
    if (typeof part === 'string') {
      parent.appendText(part);
      continue;
    }
    const element = parent.createEl(part.tag);
    if (part.start !== undefined && part.start !== 1)
      element.setAttribute('start', String(part.start));
    const { href } = part;
    if (href !== undefined && part.isNote) {
      element.addClass('internal-link');
      element.setAttribute('href', '#');
      element.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        open(href);
      });
    } else if (href !== undefined) {
      element.addClass('external-link');
      element.setAttribute('href', href);
      element.setAttribute('target', '_blank');
      element.setAttribute('rel', 'noopener nofollow');
    }
    drawParts(element, part.parts, open);
  }
}
