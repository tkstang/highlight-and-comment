import { expect, it } from 'vitest';

import { makeAnchor } from './anchor.ts';
import { settled } from './following.ts';
import { foundIn, placeIn } from './thread.ts';

it('keeps the mark but warns when only another row says Open', () => {
  const before = '| One | Open |\n| Two | Closed |';
  const after = '| One | Closed |\n| Two | Open |';
  const anchor = makeAnchor(before, 8, 12);
  expect(placeIn('a.md', { anchor }, after)?.from).toBe(after.indexOf('Open'));
  expect(foundIn('a.md', { anchor }, after)).toBe('uncertain');

  const from = after.indexOf('Open');
  const moved = makeAnchor(after, from, from + 4);
  expect(foundIn('a.md', { anchor, moved }, after)).toBe('yes');
  expect(foundIn('a.md', { anchor, moved }, 'Now Open.')).toBe('uncertain');
});

it('uses the neighbours saved after writing beside the passage', () => {
  const anchor = makeAnchor('one cat here', 4, 7);
  const text = 'one black cat here';
  const now = settled({ anchor }, text, { from: 10, to: 13 });
  expect(foundIn('a.md', { anchor, ...now }, text)).toBe('yes');
});

it('is sure of a passage that is back as it was at first', () => {
  const text = 'The south bed is dry this week, they say.';
  const later = 'The north bed is wet this week, they say.';
  const anchor = makeAnchor(text, 4, 20);
  const moved = makeAnchor(later, 4, 20);
  expect(foundIn('a.md', { anchor, moved }, text)).toBe('yes');
});

it('leaves whole notes, unread notes and HTML pages alone', () => {
  const anchor = makeAnchor('<p>Opening hours today</p>', 3, 22);
  const text = '<div>Opening hours today</div>';
  expect(foundIn('a.md', { anchor: null }, text)).toBe('yes');
  expect(foundIn('a.md', { anchor }, undefined)).toBe('yes');
  expect(foundIn('a.html', { anchor }, text)).toBe('yes');
});
