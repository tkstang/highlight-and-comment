import { EditorState } from '@codemirror/state';
import type { ChangeSpec } from '@codemirror/state';
import { describe, expect, it } from 'vitest';

import { makeAnchor, placeOf } from './anchor.ts';
import type { Anchor } from './anchor.ts';
import { carried, settled } from './following.ts';
import type { Span } from './following.ts';

/** A note in an editor, with a comment on the first `quote` in it. */
function write(text: string, quote: string) {
  const from = text.indexOf(quote);
  let state = EditorState.create({ doc: text });
  let span: Span = { from, to: from + quote.length };
  const thread: { anchor: Anchor; moved?: Anchor } = {
    anchor: makeAnchor(text, from, from + quote.length),
  };
  const doc = () => state.doc.toString();
  const self = {
    change(changes: ChangeSpec) {
      const transaction = state.update({ changes });
      span = carried(span, transaction.changes);
      state = transaction.state;
      return self;
    },
    /** Replaces the first `old`. */
    replace(old: string, insert: string) {
      const at = doc().indexOf(old);
      return self.change({ from: at, to: at + old.length, insert });
    },
    pause() {
      const now = settled(thread, doc(), span);
      span = now.span;
      if (now.moved) thread.moved = now.moved;
      else delete thread.moved;
      return self;
    },
    /** The passage as the editor has it. */
    get here() {
      return doc().slice(span.from, span.to);
    },
    /** As it is found in the file later, or after another program wrote it. */
    found(later = doc()) {
      const place = placeOf(thread, later);
      return place && [later.slice(place.from, place.to), place.from];
    },
  };
  return self;
}

describe('A passage in the editor', () => {
  it('tracks edits inside the passage and excludes text added beside it', () => {
    const note = write('one abc end', 'abc');
    note.replace('b', 'b and b').replace('one ', 'one or two ');
    note.replace(' end', ' or more end').pause();
    expect(note.here).toBe('ab and bc');
    expect(note.found()).toEqual(['ab and bc', 11]);
  });

  it('tracks replacement text entered letter by letter or all at once', () => {
    const letters = write('one abc def', 'abc').replace('abc', 'x');
    letters.change({ from: 5, insert: 'y' }).pause();
    letters.change({ from: 6, insert: 'z' }).pause();
    expect(letters.here).toBe('xyz');
    const cut = write('one abc def', 'abc').replace('abc', '').pause();
    cut.change({ from: 4, insert: 'x' }).change({ from: 5, insert: 'yz' });
    expect(cut.pause().here).toBe('xyz');
    expect(cut.found()).toEqual(['xyz', 4]);
  });

  it('returns to the original passage when the edit is undone', () => {
    const note = write('two cats here', 'cats').replace('s here', ' here');
    expect(note.pause().found()).toEqual(['cat', 4]);
    note.replace(' here', 's here').pause();
    expect(note.here).toBe('cats');
    expect(note.found()).toEqual(['cats', 4]);
  });

  it('follows a passage cut and pasted elsewhere', () => {
    const note = write('one abc and two', 'abc').replace('abc ', '');
    expect(note.pause().found()).toBeNull();
    note.change({ from: 11, insert: ' abc' }).pause();
    expect(note.found()).toEqual(['abc', 12]);
  });

  it('includes the whole replacement even when it starts with the original text', () => {
    const note = write('one cat', 'cat').replace('cat', 'catalog').pause();
    expect(note.here).toBe('catalog');
    expect(note.found()).toEqual(['catalog', 4]);
  });

  it('is the first one again when another program takes it back', () => {
    const note = write('two cats', 'cats').replace('cats', 'cat').pause();
    expect(note.found('two cats')).toEqual(['cats', 4]);
  });

  it('does not go over to a copy of its paragraph', () => {
    const note = write('one abc end', 'abc');
    note.change({ from: 11, insert: '\none abc end' }).pause();
    // Edit the original before deleting it.
    note.replace('abc', 'xyz').pause();
    expect(note.found()).toEqual(['xyz', 4]);
    note.replace('xyz', '').pause();
    expect(note.here).toBe('');
    expect(note.found()).toBeNull();
  });

  it('knows of a copy made in the same moment', () => {
    const note = write('one abc end', 'abc');
    note.change({ from: 11, insert: '\none abc end' }).replace('abc', 'xyz');
    note.pause().replace('xyz', '').pause();
    expect(note.found()).toBeNull();
  });

  it('does not go over to a copy when its whole paragraph is gone', () => {
    const side = 'A sentence that is longer than what is looked at around it. ';
    const paragraph = `${side}abc ${side}`;
    const note = write(`${paragraph}\n`, 'abc');
    note.change({ from: paragraph.length + 1, insert: paragraph }).pause();
    note.replace('abc', 'xyz').pause();
    note.replace(paragraph.replace('abc', 'xyz'), '').pause();
    expect(note.found()).toBeNull();
  });

  it('does not go over to a copy of it', () => {
    const note = write('one abc end', 'abc');
    note.change({ from: 11, insert: ' abc' }).pause();
    note.replace('abc ', '').pause();
    expect(note.found()).toBeNull();
  });

  it('does not go over to the same words elsewhere in a new text', () => {
    const note = write('tea here', 'tea').replace('tea', 'coffee').pause();
    expect(note.found('tea here and coffee there')).toEqual(['tea', 0]);
  });

  it('loses its position when a replacement extends beyond the passage', () => {
    const note = write('one abc end', 'abc').replace('e abc e', 'xyz').pause();
    expect(note.here).toBe('');
    expect(note.found()).toBeNull();
  });
});
