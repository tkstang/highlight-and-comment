import { expect, it } from 'vitest';

import { asText } from './copy.ts';
import type { Thread } from './thread.ts';

const about = {
  note: 'a.md',
  place: '`a.md`',
  lines: ['To read it: `cat a`.'],
};
const thread: Thread = {
  id: '1',
  anchor: {
    shown: 'one\ntwo',
    quote: '',
    prefix: '',
    suffix: '',
    repeated: false,
    heading: 'Goal',
  },
  color: 'yellow',
  createdAt: '',
  resolvedAt: null,
  messages: [
    // Without a zone it is local time, as it is shown.
    { id: 'm', author: 'R', body: 'Why?', createdAt: '2026-01-02T03:04:00' },
  ],
};

const ANSWER = {
  state: 'done',
  at: '2026-01-02T05:06:00',
  text: 'Because.',
  name: 'a',
} as const;

it('says everything that a reader without Obsidian needs', () => {
  const whole = { ...thread, anchor: null, resolvedAt: 'x' };
  expect(
    asText([
      { about, thread, found: 'no', answer: () => ANSWER },
      { about, thread: whole, found: 'yes', answer: () => null },
      {
        about: { ...about, note: 'b.md', place: '`b.md`', lines: [] },
        thread,
        found: 'yes',
        answer: () => null,
      },
    ]),
  ).toBe(`# Comments on \`a.md\`

To read it: \`cat a\`.

## Under "Goal"

> one
> two

The passage is no longer in the note.

**R**, 2026-01-02 03:04:
Why?

**a** answered, 2026-01-02 05:06:
Because.

## The whole note

Resolved.

**R**, 2026-01-02 03:04:
Why?

# Comments on \`b.md\`

## Under "Goal"

> one
> two

**R**, 2026-01-02 03:04:
Why?
`);
});

it('copies the suggestion once and keeps the response', () => {
  const messages = thread.messages.map((message) => ({
    ...message,
    body: '',
    suggestion: { old: 'one\ntwo', new: null },
  }));
  const text = asText([
    {
      about,
      thread: { ...thread, messages },
      found: 'yes',
      answer: () => ANSWER,
    },
  ]);
  expect(text).toContain('R suggested an edit in Obsidian on `a.md`.');
  expect(text).toContain('Delete this:\n\n```\none\ntwo\n```');
  expect(text).not.toContain('> one');
  expect(text).toContain('Because.');
});
