import { expect, it } from 'vitest';

import type { T3 } from './client.ts';
import { T3Destination } from './destination.ts';

const t3 = new T3Destination({} as T3, {
  signIn: () => undefined,
  last: () => null,
  setLast: () => undefined,
});

const note = {
  about: { note: 'a.md', place: '`a.md`', lines: [] },
  quote: 'Monday',
  body: 'Why?',
  author: 'Reader',
  earlier: [],
};
const replace = { ...note, suggestion: { old: 'Monday', new: 'Tuesday' } };
const remove = { ...note, body: '', suggestion: { old: 'Monday', new: null } };
const before = 'Replace this:\n\n```\nMonday\n```';
const after = 'with this:\n\n```\nTuesday\n```';
const deletion = 'Delete this:\n\n```\nMonday\n```';

it('distinguishes comments and both kinds of suggestion in one message', () => {
  expect(t3.prepare([replace, remove, note]).body).toBe(
    [
      'Reader made 3 comments and suggestions in Obsidian.',
      '**1.** Reader suggested an edit on `a.md`:',
      before,
      after,
      'Why?',
      '**2.** Reader suggested an edit on `a.md`:',
      deletion,
      '**3.** Reader commented on `a.md`:',
      '> Monday',
      'Why?',
    ].join('\n\n'),
  );
});
