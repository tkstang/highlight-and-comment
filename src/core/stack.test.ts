import { describe, expect, it } from 'vitest';

import { crowd, stack } from './stack.ts';

const card = (id: string, at: number, height = 100) => ({ id, at, height });
const tops = (cards: ReturnType<typeof card>[], open: string | null) => [
  ...stack(cards, open, 10).values(),
];

describe('stack', () => {
  it('leaves a card at its passage, and moves it down for the one above', () => {
    const cards = [card('a', 20), card('b', 60), card('c', 500)];
    expect(tops(cards, null)).toEqual([20, 130, 500]);
  });

  it('keeps the open one at its passage, and moves the others away', () => {
    const cards = [card('a', 300), card('b', 320), card('c', 340)];
    expect(tops(cards, 'b')).toEqual([210, 320, 430]);
    expect(tops(cards, 'c')).toEqual([120, 230, 340]);
  });

  it('moves the open one down only when the page ends above it', () => {
    const cards = [card('a', 20), card('b', 30), card('c', 40)];
    expect(tops(cards, 'c')).toEqual([0, 110, 220]);
  });
});

describe('crowd', () => {
  const cards = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, passage: 'p' }));
  const shown = (open: string | null, unfolded: string[] = []) => {
    const result = crowd(cards, 3, open, new Set(unfolded));
    return [result.shown.map(({ id }) => id).join(''), result.more.get('p')];
  };

  it('shows the first ones, and the open one', () => {
    expect(shown(null)).toEqual(['abc', 2]);
    expect(shown(null, ['p'])).toEqual(['abcde', undefined]);
    // One left over needs no line of its own.
    expect(shown('e')).toEqual(['abcde', undefined]);
  });
});
