import { expect, it } from 'vitest';

import { formulas } from './math.ts';

const found = (text: string) =>
  formulas(text).map(({ from, to }) => text.slice(from, to));

it('finds adjacent formulas with their delimiters', () => {
  expect(found('$$a\n b$$\\( z \\)\\[v\\]')).toEqual([
    '$$a\n b$$',
    '\\( z \\)',
    '\\[v\\]',
  ]);
});

it('keeps looking past a space, a digit and an escaped closing dollar', () => {
  expect(found('x $a $b$9c\\$d$!')).toEqual(['$a $b$9c\\$d$']);
});

it('recovers on the next line and distinguishes one backslash from two', () => {
  expect(found('\\$4 $x\n\\\\$y$')).toEqual(['$y$']);
});

it('finds none in code, unfinished code and empty formulas', () => {
  const text = '    $ink$\n\n~~~\n$pen$\n~~~\n\n`$tip$` $$  $$ `lost $end$';
  expect(found(text)).toEqual([]);
});

it('a single dollar can close at the second of two adjacent dollars', () => {
  expect(found('$b$$c$')).toEqual(['$b$$']);
});
