import { describe, expect, it } from 'vitest';

import {
  anchorOn,
  placeOnPage,
  placesOf,
  readHtml,
  thingIn,
  wordsIn,
} from './html.ts';

const words = (source: string, first: string, last = first) => {
  const html = readHtml(source);
  const from = html.text.indexOf(first);
  const to = html.text.indexOf(last, from) + last.length;
  const part = wordsIn(html, placesOf(html, html.text), from, to);
  if (!part) throw new Error('no words');
  return anchorOn(html, part);
};
const thing = (source: string, name: string, index = 0) => {
  const html = readHtml(source);
  const all = [...html.tags.entries()].filter(([, tag]) => tag.name === name);
  const part = thingIn(html, all[index]?.[0] ?? -1, name);
  if (!part) throw new Error('no thing');
  return anchorOn(html, part);
};
const found = (anchor: ReturnType<typeof words>, source: string) => {
  const place = placeOnPage(anchor, source);
  return place && [source.slice(place.from, place.to), place.changed];
};

describe('readHtml', () => {
  it('reads the words that a page shows, and nothing else', () => {
    const source = `<!doctype html><!-- a > b --><title>No</title>
      <style>p > a { }</style><script>if (1 < 2) "</p>"</script>
      <h1 title="x > y">One &amp;  two</h1><p data-a='>'>a < b &lt; c<br>d`;
    expect(readHtml(source).text).toBe('One & twoa < b < cd');
  });

  it('knows its tags as the browser does', () => {
    const source = `<p a="<img>"><IMG src=x/><!--<img>--><script><img></script><img alt='>'`;
    expect(readHtml(source).tags.map(({ name }) => name)).toEqual([
      'p',
      'img',
      'script',
    ]);
  });

  it('reads attributes as the browser does', () => {
    const [tag] = readHtml(
      `<img alt='Write src="no.png"' SRC = a&amp;b.png src="2.png" hidden>`,
    ).tags;
    expect([...(tag?.attributes ?? [])]).toEqual([
      ['alt', 'Write src="no.png"'],
      ['src', 'a&b.png'],
      ['hidden', ''],
    ]);
    // A quote that is never closed takes the rest of the page along.
    expect(readHtml(`<p>One<img alt="two>three<p>`).tags).toHaveLength(1);
  });

  it('is not slowed down by a page made for that', () => {
    const size = 200_000;
    const start = performance.now();
    for (const part of ['<a "', '<a b="', '<!--', '<script>', '&#', '<', "='"])
      readHtml(part.repeat(size));
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe('A comment on a page', () => {
  const PAGE = `<h2>Water</h2>\n<p>The beds were watered <b>twice a week</b>, and all did well.</p>\n<svg width="10" aria-label="By month"></svg>\n<h2>Soil</h2><p>One</p><p>Two</p>`;

  it('is on the source, with its heading and words for people', () => {
    expect(words(PAGE, 'watered twice', 'week')).toMatchObject({
      quote: 'watered <b>twice a week',
      shown: 'watered twice a week',
      heading: 'Water',
    });
    expect(words(PAGE, 'One', 'Two').shown).toBe('One Two');
    expect(thing(PAGE, 'svg').shown).toBe('Drawing "By month"');
  });

  it('is on the right letters behind an emoji', () => {
    const page = '<p>&#128512;ABC 😀 and DEF</p>';
    expect(words(page, 'A').quote).toBe('A');
    expect(words(page, 'DEF').quote).toBe('DEF');
  });

  it('is on the right letters behind an ampersand', () => {
    const page = '<p>AT&Tower, AT&ampere and &quot;x&quot;</p>';
    expect(readHtml(page).text).toBe('AT&Tower, AT&ere and "x"');
    expect(words(page, 'ower').quote).toBe('ower');
    expect(words(page, 'ere').quote).toBe('ere');
    expect(words(page, '"x"').quote).toBe('&quot;x&quot;');
    const signs = '<p>a&#59;&semi;&#59;&#x3b;b</p>';
    expect(words(signs, ';').quote).toBe('&#59;');
    expect(words(signs, 'b').quote).toBe('b');
  });

  it('finds the same words when only the markup is another', () => {
    const anchor = words(PAGE, 'watered twice', 'week');
    const other = PAGE.replace(
      '<b>twice a week</b>, and all did',
      '<i>twice</i>\n  a week, and some did',
    );
    expect(found(anchor, `<p>New.</p>${other}`)).toEqual([
      'watered <i>twice</i>\n  a week',
      true,
    ]);
  });

  it('never goes over to the twin of a passage that is gone', () => {
    // The same words, one of them in other markup.
    for (const twin of [
      'quarterly sales went up',
      'quarterly <b>sales</b> went up',
    ]) {
      const page = `<p>In the north quarterly sales went up.</p>\n<p>In the south ${twin} too.</p>`;
      const anchor = words(page, 'quarterly sales went up');
      expect(found(anchor, page)).toEqual(['quarterly sales went up', false]);
      const without = page.replace(
        '<p>In the north quarterly sales went up.</p>',
        '',
      );
      expect(found(anchor, without)).toBeNull();
    }
  });

  it('follows a thing that was changed, but not to another thing', () => {
    const anchor = thing(PAGE, 'svg');
    const wide = PAGE.replace('width="10"', 'width="20"');
    expect(found(anchor, wide)).toEqual([
      '<svg width="20" aria-label="By month">',
      true,
    ]);
    const other = PAGE.replace(/<svg.*<\/svg>/, '<p>No chart any more.</p>');
    expect(found(anchor, other)).toBeNull();
  });

  it('does not go over to another picture', () => {
    const row = '<img src="line.png">';
    const page = `<p>Sales</p>${row}<img src="a.png" alt="Sales">${row}<p>Costs</p>`;
    const anchor = thing(page, 'img', 1);
    const change = (tag: string) =>
      page.replace('<img src="a.png" alt="Sales">', tag);
    expect(found(anchor, change('<img src="b.png" alt="Costs">'))).toBeNull();
    const again = '<img src="a2.png" alt="Sales">';
    expect(found(anchor, change(again))).toEqual([again, true]);
  });

  it('needs a neighbour where the words or the tag say little', () => {
    const page =
      '<p>Year one</p><figure><img src="s.png"></figure><p>Costs</p><img src="c.png"><table><tr><td>2025</td><td>30</td></tr><tr><td>2026</td><td>50</td></tr></table>';
    const number = words(page, '30');
    const figure = thing(page, 'figure');
    const swapped = page.replace('>30<', '>40<').replace('>50<', '>30<');
    expect(found(number, swapped)).toBeNull();
    const moved = page
      .replace('<figure><img src="s.png"></figure>', '<img src="s.png">')
      .replace('<img src="c.png">', '<figure><img src="c.png"></figure>');
    expect(found(figure, moved)).toBeNull();
    // Something new elsewhere, or on one side, changes nothing.
    const longer = `<h1>New</h1>${page.replace('Year one', 'The first year')}`;
    expect(found(number, longer)).toEqual(['30', false]);
    expect(found(figure, longer)).toEqual(['<figure>', false]);
  });

  it('has no place where the page shows something else than its file', () => {
    const html = readHtml('<table><tr><td>1</td></tr></table>');
    expect(thingIn(html, 2, 'tr')).toBeNull();
    expect(thingIn(html, 3, 'td')).toBeNull();
    expect(wordsIn(html, [-1, 0], 0, 1)).toBeNull();
    expect(wordsIn(html, null, 0, 1)).toBeNull();
    // Numbers that make no sense, as they come from the page.
    expect(wordsIn(html, [0], 5, 1e9)).toBeNull();
    expect(placesOf(html, 'Something a script would have written')).toBeNull();
  });
});
