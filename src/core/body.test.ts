import { describe, expect, it } from 'vitest';

import { partsOf } from './body.ts';
import type { Part } from './body.ts';

/** As short HTML, only to read the tests. */
const shown = (source: string): string => {
  const print = (part: Part): string => {
    if (typeof part === 'string') return part;
    const { tag, href, isNote, start, parts } = part;
    const more =
      (href === undefined ? '' : ` ${isNote ? 'note' : 'href'}=${href}`) +
      (start === undefined || start === 1 ? '' : ` start=${start}`);
    return tag === 'br' || tag === 'hr'
      ? `<${tag}>`
      : `<${tag}${more}>${parts.map(print).join('')}</${tag}>`;
  };
  return partsOf(source).map(print).join('');
};

describe('partsOf', () => {
  it.each([
    [
      'a **b** *c* ~~d~~ `e *f*`',
      '<p>a <strong>b</strong> <em>c</em> <del>d</del> <code>e *f*</code></p>',
    ],
    ['one\ntwo\n\nthree', '<p>one<br>two</p><p>three</p>'],
    [
      'Why:\n- a\n- b\n  - c',
      '<p>Why:</p><ul><li><p>a</p></li><li><p>b</p><ul><li><p>c</p></li></ul></li></ul>',
    ],
    ['3. x\n4. y', '<ol start=3><li><p>x</p></li><li><p>y</p></li></ol>'],
    ['> a\n> b', '<blockquote><p>a<br>b</p></blockquote>'],
    ['## Head', '<h4>Head</h4>'],
    [
      '[a *b*](https://x.example) https://y.example',
      '<p><a href=https://x.example>a <em>b</em></a> <a href=https://y.example>https://y.example</a></p>',
    ],
    [
      'see [[Note]] and [[a/b|that]]',
      '<p>see <a note=Note>Note</a> and <a note=a/b>that</a></p>',
    ],
    [String.raw`5 \* 3 &lt; 16 & [no] link`, '<p>5 * 3 < 16 & [no] link</p>'],
  ])('%j', (source, expected) => {
    expect(shown(source)).toBe(expected);
  });

  it('leaves nothing that is fetched, embedded or run', () => {
    expect(shown('![a](https://x.example/a.png)')).toBe(
      '<p><a href=https://x.example/a.png>a</a></p>',
    );
    expect(shown('!![[Note]]')).toBe('<p>!<a note=Note>Note</a></p>');
    expect(shown('[a](javascript:alert(1))')).toBe(
      '<p>[a](javascript:alert(1))</p>',
    );
    expect(shown('```dataviewjs\nrun()\n```')).toBe(
      '<pre><code>run()</code></pre>',
    );
    const html = '<img src=x>\n\n<div><iframe src=x></iframe></div>';
    // As text: a string never becomes an element.
    expect(partsOf(`a ${html}`).flatMap((part) => part)).toEqual([
      { tag: 'p', parts: ['a <img src=x>'] },
      '<div><iframe src=x></iframe></div>',
    ]);
  });
});
