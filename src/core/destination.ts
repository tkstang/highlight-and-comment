import type { Anchor } from './anchor.ts';
import { isPage } from './html.ts';
import type { Message, Thread } from './thread.ts';

// Where a comment can go. This folder knows no destination by name: each is
// handed in by the plugin, and what only it understands is kept as it comes.

/**
 * Capture the vault's information about a note when a passage is selected
 * so later changes to the vault cannot affect it.
 */
export interface About {
  note: string;
  /** How a message names the note, in Markdown. */
  place: string;
  /** More for a reader who has only the message, such as how to open it. */
  lines: string[];
  /** `place` opens a file whose lines are the ones of the note. */
  hasSameLines?: boolean;
  /** First and last line of the passage there, when that is certain. */
  at?: readonly [number, number];
  /** For the destinations. */
  data?: unknown;
}

/** The note itself, when there is no other source to point to. */
export function aboutNote(
  note: string,
  vault: { name: string; host: string; path: string },
): About {
  return {
    note,
    place: `\`${note}\``,
    lines: [
      `It is in the Obsidian vault “${vault.name}” on the Mac “${vault.host}”${vault.path ? `, at \`${vault.path}\`` : ''}.`,
    ],
    hasSameLines: true,
  };
}

/** Such as "line 41", for text that says where a passage is. */
export const linesOf = ({ at }: About): string[] =>
  at === undefined
    ? []
    : [at[0] === at[1] ? `line ${at[0]}` : `lines ${at[0]} to ${at[1]}`];

export interface Receiver {
  /** ID of the destination. */
  to: string;
  /** The same for the same receiver, always. */
  key: string;
  /** Shown. It may change. */
  name: string;
  detail?: string;
}

/** Only what says who it is, whatever else came along. */
export const plain = ({ to, key, name, detail }: Receiver): Receiver => ({
  to,
  key,
  name,
  ...(detail !== undefined && { detail }),
});

/** With the Mac, or whatever tells two of the same name apart. */
export const fullName = ({ name, detail }: Receiver): string =>
  detail ? `${name} (${detail})` : name;

/** Exactly what is sent. A repeat sends it unchanged. */
export interface Request {
  body: string;
  [more: string]: unknown;
}

export type Outcome =
  /** `ref`: how the destination knows the message, to ask what became of it. */
  | { sent: true; ref?: string; answer?: Answer }
  /** `unsure`: no answer came, so it may have arrived. */
  | { sent: false; reason: string; unsure?: boolean };

/** Only a change that was made has neighbours for Undo. */
export interface Change {
  old: string;
  new: string;
  undo?: { prefix: string; suffix: string };
}

/** What became of a message that arrived. */
export interface Answer {
  /** `seen`: they will deal with it. `done`: they did, and nothing follows. */
  state: 'seen' | 'done';
  /** When they said so, for an answer that has a text. */
  at?: string;
  /** What they wrote, in Markdown. */
  text?: string;
  /** How far it is, in a few words, when the answer itself is only there. */
  words?: string;
  /** A question or failure needs the user's attention. */
  isUrgent?: boolean;
  changes?: Change[];
}

/** Where to read more outside this app. */
export interface Link {
  label: string;
  href: string;
}

/** One comment, as a destination turns it into a message. */
export interface Item extends Pick<Message, 'suggestion'> {
  about: About;
  /** Null for a comment on the whole note. */
  quote: string | null;
  /** The passage has changed since selection. */
  isMoved?: boolean;
  heading?: string;
  body: string;
  author: string;
  /** Comments of the same thread that this receiver already has. */
  earlier: readonly Pick<Message, 'author' | 'body' | 'suggestion'>[];
}

/** A line in the list behind `@`. */
export interface Row {
  name: string;
  detail: string;
  icon: string;
  /** Picks it. Without `pick` and `fill` it is only a line of text. */
  pick?: () => void;
  /** Goes on typing after `@` with this instead. */
  fill?: string;
}

export interface Destination {
  id: string;
  icon: string;
  /** The same receiver under its name of today, when that can change. */
  now?(receiver: Receiver): Receiver;
  /**
   * What `@` offers for what was typed after it. More than one word is only
   * asked of the destination whose ID is the first.
   */
  rows(
    typed: string,
    about: About,
    pick: (receiver: Receiver) => void,
  ): Row[] | Promise<Row[]>;
  /** What to show when the text names a receiver that was not picked. */
  unfinished(text: string, receiver: Receiver | null): string | null;
  /** One message for one comment or several. */
  prepare(items: readonly Item[]): Request;
  /** One picture can go along with a comment. */
  takesPictures?: boolean;
  /** Why to look there before a repeat, when no answer came to the last try. */
  risk?: string;
  /** Wait for the answer. One question at a time in a thread, never collected. */
  direct?: boolean;
  /**
   * Apply or undo a chosen change, or apply all safe changes together
   * on request ("all") or automatically if the user allows it.
   */
  change?(
    note: string,
    thread: Thread,
    changes: Change[],
    which?: number | 'all',
  ): Promise<{
    moved?: Anchor;
    reason?: string;
  }>;
  deliver(send: {
    signal?: AbortSignal;
    id: string;
    key: string;
    request: Request;
    /** Full path of the picture. It is never sent without it. */
    picture?: string;
  }): Promise<Outcome>;
  /**
   * Asks what became of a message to the receiver with this key. Null when
   * nothing has yet.
   */
  follow?(ref: string, key: string): Promise<Answer | null>;
  /** Opens the receiver with this key. */
  open?(key: string): Link;
}

const shorten = (value: string, length: number): string =>
  value.length <= length ? value : `${value.slice(0, length).trimEnd()}…`;

export const quoted = (value: string): string =>
  value
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');

const where = ({ about, quote, heading }: Item): string =>
  [
    quote === null ? `the whole of ${about.place}` : about.place,
    ...(quote === null ? [] : linesOf(about)),
    ...(heading ? [`under "${heading}"`] : []),
  ].join(', ');

function fenced(text: string): string {
  let size = 3;
  for (const [ticks] of text.matchAll(/`{3,}/g))
    size = Math.max(size, ticks.length + 1);
  const fence = '`'.repeat(size);
  return `${fence}\n${text}\n${fence}`;
}

const partsOf = (item: Item): string[] => {
  const { about, quote, body, earlier, suggestion } = item;
  const history = earlier
    .slice(-5)
    .map(({ author, body: words, suggestion: edit }) => {
      let brief = words;
      if (edit && !words)
        brief =
          edit.new === null
            ? `Delete "${edit.old}"`
            : `Replace "${shorten(edit.old, 120)}" with "${edit.new}"`;
      return `- ${author}: ${shorten(brief, 300)}`;
    });
  const passage: string[] = [];
  if (suggestion) {
    const { old, new: replacement } = suggestion;
    passage.push(
      replacement === null ? 'Delete this:' : 'Replace this:',
      fenced(old),
    );
    if (replacement !== null) passage.push('with this:', fenced(replacement));
    if (!isPage(about.note) && /\]\(|\[\[|\]\[|https?:\/\//i.test(old))
      passage.push(
        "Link targets are written as in Obsidian's copy. Keep the file's own targets.",
      );
    if (item.isMoved && quote !== null)
      passage.push(
        'The passage has changed since. It now reads:',
        quoted(shorten(quote, 2000)),
      );
  } else if (quote !== null) passage.push(quoted(shorten(quote, 2000)));
  return [
    ...passage,
    ...(body ? [body] : []),
    ...(history.length > 0
      ? [`Earlier in this thread:\n${history.join('\n')}`]
      : []),
  ];
};

/**
 * The comments as text that makes sense without Obsidian. `more` adds what the
 * vault says about a note, once after the comments on it.
 */
export function textOf(items: readonly Item[], more = false): string {
  const author = items[0]?.author ?? '';
  const isOne = items.length === 1;
  const hasEdits = items.some((item) => item.suggestion);
  const kind = hasEdits ? 'comments and suggestions' : 'comments';
  const parts = isOne
    ? []
    : [`${author} made ${items.length} ${kind} in Obsidian.`];
  items.forEach((item, index) => {
    const action = item.suggestion ? 'suggested an edit' : 'commented';
    const label = hasEdits ? `${author} ${action} on` : 'On';
    parts.push(
      isOne
        ? `${author} ${action} in Obsidian on ${where(item)}.`
        : `**${index + 1}.** ${label} ${where(item)}:`,
      ...partsOf(item),
    );
    const lines = item.about.lines.join(' ');
    if (more && lines !== items[index + 1]?.about.lines.join(' ') && lines)
      parts.push(lines);
  });
  return parts.join('\n\n');
}
