import { describe, expect, it } from 'vitest';

import {
  matchAcrossGaps,
  readMarkdown,
  passageText,
  includeCutMarkup,
} from './project.ts';

describe('readMarkdown', () => {
  it('gives the text as it is shown, with its place in the source', () => {
    const source =
      'See **the** [`plan`](a%20b/plan.md) and [note] at 4 &amp; 5.';
    const shown = readMarkdown(source);
    expect(shown.text).toBe('See the plan and [note] at 4 & 5.');
    const at = shown.points[shown.text.indexOf('plan')];
    expect(at && source.slice(at.from, at.from + 4)).toBe('plan');
  });

  it('leaves out list marks, table lines and wikilink targets', () => {
    expect(readMarkdown('- one\n- [[a/b|two]]').text).toBe('one two');
    expect(readMarkdown('| A | B |\n| --- | --- |\n| c | d |').text).toBe(
      'A B c d',
    );
  });
});

it('takes in the whole of bold text or a link that a passage cuts', () => {
  const source = 'It is **twice** a week, see [the *old* plan](a.md) now.';
  const whole = (passage: string) => {
    const from = source.indexOf(passage);
    const span = includeCutMarkup(source, { from, to: from + passage.length });
    return source.slice(span.from, span.to);
  };
  expect(whole('is **twice')).toBe('is **twice**');
  expect(whole('ice** a week')).toBe('**twice** a week');
  expect(whole('see [the *old')).toBe('see [the *old* plan](a.md)');
  expect(whole('twice')).toBe('twice');
  expect(whole('a week')).toBe('a week');

  const others = 'See [[Plan|the day]] or <https://a.example>, [just so] now.';
  const wider = (passage: string) => {
    const from = others.indexOf(passage);
    const span = includeCutMarkup(others, { from, to: from + passage.length });
    return others.slice(span.from, span.to);
  };
  expect(wider('See [[Plan|the')).toBe('See [[Plan|the day]]');
  expect(wider('or <https')).toBe('or <https://a.example>');
  // No link: the brackets are only text.
  expect(wider('so] now')).toBe('so] now');
});

describe('matchAcrossGaps', () => {
  it('steps over a small difference and places the rest', () => {
    const shown = 'only tulips/ or sunflowers/ in pots remain';
    const source = 'only tulips/* or sunflowers/* in pots remain';
    const places = matchAcrossGaps(shown, source);
    expect(places?.map((place) => source[place]).join('')).toBe(shown);
    const word = shown.indexOf('pots');
    expect(places?.[word]).toBe(source.indexOf('pots'));
  });

  it('gives up when the texts are not the same', () => {
    expect(
      matchAcrossGaps(
        'something else that is long enough',
        'the words of the source',
      ),
    ).toBeNull();
  });
});

it('shows a passage line by line, and what has no text as it is written', () => {
  expect(passageText('## One **bold**\n\n- two `x`')).toBe('One bold\n\ntwo x');
  expect(passageText('![alt](a.png)')).toBe('![alt](a.png)');
});
