import { GFM, parser } from '@lezer/markdown';

const markdown = parser.configure([GFM]);
const ACTIVE = new Set([
  'FencedCode',
  'CodeBlock',
  'HTMLBlock',
  'HTMLTag',
  'CommentBlock',
  'Comment',
  'ProcessingInstructionBlock',
  'ProcessingInstruction',
  'Image',
  // A picture elsewhere may take its address from it.
  'LinkReference',
]);

/** What Obsidian does not show or read as Markdown, and this parser does. */
const HIDDEN = [
  /^---\r?\n[^]*?\n(?:---|\.\.\.)[ \t]*(?=\r?\n|$)/g,
  /%%[^]*?(?:%%|$)/g,
  /\$\$[^]*?(?:\$\$|$)|\$[^$\n]+\$/g,
];

// Dataview lets the reader choose the signs that start an inline query.
function activeInline(part: string): boolean {
  const ticks = part.search(/[^`]/);
  const code = part.slice(ticks, -ticks).trimStart();
  return /^(?:[^\p{L}\p{Nd}_]|dv(?:js)?\b)/iu.test(code);
}

/**
 * Everything in a text that Obsidian may load, or a plugin may run, each with
 * all that is in it: one letter within a code block makes it another program.
 */
function activeIn(text: string): string[] {
  // A template command, which Markdown does not know.
  const parts: string[] = text.match(/<%[^]*?(?:%>|$)/g) ?? [];
  markdown.parse(text).iterate({
    enter({ name, from, to }) {
      const part = text.slice(from, to);
      if (ACTIVE.has(name) || (name === 'InlineCode' && activeInline(part)))
        parts.push(part);
    },
  });
  return parts;
}

/** All of it in its order, and once more what is hidden, by how. */
const outline = (text: string): string =>
  JSON.stringify([
    activeIn(text),
    ...HIDDEN.map((hidden) =>
      (text.match(hidden) ?? [])
        .map(activeIn)
        .filter((parts) => parts.length > 0),
    ),
  ]);

/**
 * Whether anything active differs, also when it is gone or in another order:
 * of two definitions with one name, the first one counts. What is hidden now
 * must stay hidden.
 */
export const changesActive = (text: string, next: string): boolean =>
  outline(text) !== outline(next);
