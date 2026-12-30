import type { Answered } from './comments.ts';
import { linesOf, quoted, textOf } from './destination.ts';
import type { About } from './destination.ts';
import type { Found, Message, Thread } from './thread.ts';

const two = (value: number): string => String(value).padStart(2, '0');

/** When it was written, for a reader anywhere: `2026-12-24 10:31`. */
const when = (iso: string): string => {
  const date = new Date(iso);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
};

const STATE: Record<Found, string | null> = {
  yes: null,
  uncertain: null,
  changed: 'The passage has changed since.',
  no: 'The passage is no longer in the note.',
  'note is gone': 'The note is gone.',
};

export interface Copied {
  about: About;
  thread: Thread;
  found: Found;
  answer: (message: Message) => Answered | null;
}

/** Comments as text that someone else, or an agent, can act on alone. */
export function asText(copied: readonly Copied[]): string {
  const parts: string[] = [];
  copied.forEach(({ about, thread, found, answer }, index) => {
    if (copied[index - 1]?.about.note !== about.note)
      parts.push(`# Comments on ${about.place}`, about.lines.join(' '));
    const { messages, resolvedAt } = thread;
    const anchor = thread.moved ?? thread.anchor;
    parts.push(
      anchor
        ? `## ${[anchor.heading ? `Under "${anchor.heading}"` : 'A passage', ...linesOf(about)].join(', ')}`
        : '## The whole note',
      anchor && !messages.some((m) => m.suggestion) ? quoted(anchor.shown) : '',
      [STATE[found], resolvedAt === null ? null : 'Resolved.']
        .filter(Boolean)
        .join(' '),
      ...messages.flatMap((message) => {
        const { author, createdAt, body } = message;
        const { state, name, at, text } = answer(message) ?? {};
        return [
          message.suggestion
            ? `${when(createdAt)} · ${textOf([{ ...message, about, quote: anchor?.shown ?? null, isMoved: !!anchor && anchor.quote !== thread.anchor?.quote, earlier: [] }])}`
            : `**${author}**, ${when(createdAt)}:\n${body}`,
          ...(state === 'done' && at !== undefined
            ? [`**${name}** answered, ${when(at)}:\n${text ?? ''}`]
            : []),
        ];
      }),
    );
  });
  return `${parts.filter((part) => part !== '').join('\n\n')}\n`;
}
