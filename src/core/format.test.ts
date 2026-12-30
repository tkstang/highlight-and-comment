import { describe, expect, it } from 'vitest';

import { formatted } from './format.ts';
import type { Format } from './format.ts';

/** `[` and `]` stand for the ends of the selection, `|` for both. */
function press(shown: string, format: Format): string {
  const marked = shown.replace('|', '[]');
  const from = marked.indexOf('[');
  const to = marked.indexOf(']') - 1;
  const text = marked.replace('[', '').replace(']', '');
  const change = formatted(text, from, to, format);
  const next =
    text.slice(0, change.from) + change.insert + text.slice(change.to);
  const [start, end] = change.select;
  return start === end
    ? `${next.slice(0, start)}|${next.slice(start)}`
    : `${next.slice(0, start)}[${next.slice(start, end)}]${next.slice(end)}`;
}

/** The link it makes of all of `text`, and where the cursor is then. */
const linked = (text: string) => {
  const { insert, select } = formatted(text, 0, text.length, 'link');
  return [insert, select[0]];
};

describe('formatted', () => {
  it.each<[string, Format, string]>([
    ['a [b] c', 'bold', 'a **[b]** c'],
    ['a **[b]** c', 'bold', 'a [b] c'],
    ['a *[b]* c', 'bold', 'a ***[b]*** c'],
    ['a **[b]** c', 'italic', 'a ***[b]*** c'],
    ['a ***[b]*** c', 'italic', 'a **[b]** c'],
    ['a |', 'code', 'a `|`'],
    ['one\nt[wo\nth]ree', 'list', 'one\n[- two\n- three]'],
    ['- one|', 'list', 'one|'],
  ])('%j with %s is %j', (before, format, after) => {
    expect(press(before, format)).toBe(after);
  });

  it('puts the cursor where a link still lacks something', () => {
    expect(linked('words')).toEqual(['[words]()', 8]);
    expect(linked('https://x.example')).toEqual(['[](https://x.example)', 1]);
  });
});
