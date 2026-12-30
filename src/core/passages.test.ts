import { expect, it } from 'vitest';

import { findPlace, makeAnchor } from './anchor.ts';
import { readMarkdown, spanOfLines } from './project.ts';

it('counts overlapping quotes when saving and finding a passage', () => {
  const saved = {
    shown: 'aba',
    quote: 'aba',
    prefix: 'ab',
    suffix: '',
    repeated: true,
  };
  expect(makeAnchor('ababa', 2, 5)).toEqual(saved);
  expect(findPlace(saved, 'x ababa!')).toEqual({
    from: 4,
    to: 7,
    changed: false,
  });
  expect(findPlace(saved, 'x aba!')).toBeNull();
});

it('keeps the first space and maps both halves of an entity to its full spelling', () => {
  expect(readMarkdown('a  $m$\t&#x1F41D; z')).toEqual({
    text: 'a 🐝 z',
    points: [
      { from: 0, to: 1 },
      { from: 1, to: 2 },
      { from: 7, to: 16 },
      { from: 7, to: 16 },
      { from: 16, to: 17 },
      { from: 17, to: 18 },
    ],
  });
});

it('includes the last line break and leaves the final line intact', () => {
  const note = 'a\r\nb\r\nc';
  expect(spanOfLines(note, 1, 1)).toEqual({ from: 3, to: 6 });
  expect(spanOfLines(note, 1, 2)).toEqual({ from: 3, to: 7 });
});

it('stores forty neighbors on either side even when the quote is unique', () => {
  const left = 'L'.repeat(40);
  const right = 'R'.repeat(40);
  expect(makeAnchor(`!${left}go${right}?`, 41, 43)).toEqual({
    shown: 'go',
    quote: 'go',
    prefix: left,
    suffix: right,
    repeated: false,
  });
});
