import { describe, expect, it } from 'vitest';

import { findPlace, linesAt, makeAnchor } from './anchor.ts';

const TEXT =
  'The first paragraph sets the scene for the reader. The bread was baked in the wrong machine. Nobody had read the label on its lid, so it came out flat.';

function select(text: string, quote: string, nth = 0) {
  let from = -1;
  for (let i = 0; i <= nth; i++) from = text.indexOf(quote, from + 1);
  return makeAnchor(text, from, from + quote.length);
}
const found = (anchor: Parameters<typeof findPlace>[0], text: string) => {
  const place = findPlace(anchor, text);
  return place && [text.slice(place.from, place.to), place.changed];
};

describe('findPlace', () => {
  it('finds a passage that moved, and one that came back', () => {
    const anchor = select(TEXT, 'the wrong machine');
    expect(found(anchor, `New top.\n\n${TEXT}`)).toEqual([
      'the wrong machine',
      false,
    ]);
    expect(findPlace(anchor, 'Something else entirely.')).toBeNull();
    expect(found(anchor, TEXT)).toEqual(['the wrong machine', false]);
  });

  it('marks what stands between the same neighbours as changed', () => {
    const anchor = select(TEXT, 'the wrong machine');
    expect(
      found(anchor, TEXT.replace('the wrong machine', 'a machine nobody knew')),
    ).toEqual(['a machine nobody knew', true]);
  });

  it('does not take unrelated text for a changed passage', () => {
    const anchor = select(TEXT, 'the wrong machine');
    const removed = TEXT.replace('the wrong machine', '');
    expect(findPlace(anchor, removed)).toBeNull();
    const far = TEXT.replace('the wrong machine', 'x'.repeat(500));
    expect(findPlace(anchor, far)).toBeNull();
  });

  it('tells equal passages apart by their neighbours', () => {
    const twice = `One says it works. ${TEXT} Two says it works. The end.`;
    const second = select(twice, 'says it works', 1);
    const place = findPlace(second, twice);
    expect(place?.from).toBe(twice.lastIndexOf('says it works'));
  });

  it('tells passages apart whose neighbours are equal as well', () => {
    const block = `Start of a block that is always the same, word for word. It works. End of a block that is always the same, word for word.\n`;
    const twice = `One.\n${block}Two.\n${block}Three.`;
    const second = select(twice, 'It works', 1);
    expect(findPlace(second, twice)?.from).toBe(twice.lastIndexOf('It works'));
    expect(findPlace(second, `One.\n${block}Two.\nThree.`)).toBeNull();
  });

  it('does so at the start and the end of a note as well', () => {
    const block = 'It works, and here is more of the same text.';
    const twice = `${block}\n${block}`;
    for (const nth of [0, 1]) {
      const anchor = select(twice, 'It works', nth);
      const from = nth === 0 ? 0 : twice.lastIndexOf('It works');
      expect(findPlace(anchor, twice)?.from).toBe(from);
      expect(findPlace(anchor, block)).toBeNull();
    }
  });

  it('never moves to the other one when the selected one is gone', () => {
    const twice = `One says it works. ${TEXT} Two says it works. The end.`;
    const second = select(twice, 'says it works', 1);
    expect(findPlace(second, twice.replace(' Two says it works.', ''))).toBe(
      null,
    );
  });
});

it('counts the lines of a passage as an editor does', () => {
  const text = '---\na: 1\n---\n\n# Head\n\nOne line.\nNext and\nlast.\n';
  const at = (quote: string) => linesAt(select(text, quote), text);
  expect(at('One line.')).toEqual([7, 7]);
  // A selection often takes the break behind it along.
  expect(at('One line.\n')).toEqual([7, 7]);
  expect(at('line.\nNext and\nlast')).toEqual([7, 9]);
  expect(linesAt(select(text, 'One line.'), 'Something else.')).toBeNull();
});

it('names no line when the words stand somewhere else now', () => {
  const text = `# Safety\n\nThis is what is Allowed here, always.\n\n# Other\n\nNothing of note.\n`;
  const anchor = select(text, 'Allowed');
  const moved = text.replace('Allowed', 'Denied').replace('Nothing', 'Allowed');
  expect(linesAt(anchor, moved)).toBeNull();
  // Different words between the same neighbours are not the original quote.
  expect(linesAt(anchor, text.replace('Allowed', 'Denied'))).toBeNull();
  // Lines of a list begin alike.
  const list = 'Access status: Allowed for A.\nAccess status: Denied for B.\n';
  const swapped =
    'Access status: Denied for A.\nAccess status: Allowed for B.\n';
  expect(linesAt(select(list, 'Allowed'), swapped)).toBeNull();
  // Something above it, or a change on one side, moves it for sure.
  const longer = `New.\n${text}`.replace('here, always', 'now');
  expect(linesAt(anchor, longer)).toEqual([4, 4]);
});
