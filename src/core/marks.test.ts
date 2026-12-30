import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { drawSection, selectedPlace } from './marks.ts';
import type { Section } from './marks.ts';

beforeEach(() => {
  vi.stubGlobal('Text', vi.fn());
  vi.stubGlobal('HTMLElement', vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Each section shows one text node. The selection covers both sections. */
function paragraph(text: string, line: number, shown: string): Section {
  class Words {
    data = shown;
    length = shown.length;
    instanceOf(type: unknown) {
      return type === Text;
    }
  }
  const words = new Words();
  class Paragraph {
    tagName = 'P';
    childNodes = [words];
    matches() {
      return false;
    }
    instanceOf(type: unknown) {
      return type === HTMLElement;
    }
    ownerDocument = {
      defaultView: { HTMLElement: Paragraph, Text: Words },
      createTreeWalker: () => {
        const nodes = [words].values();
        return {
          currentNode: words,
          nextNode: () => nodes.next().value,
        };
      },
    };
  }
  return {
    root: new Paragraph(),
    note: 'Day.md',
    context: {
      getSectionInfo: () => ({ text, lineStart: line, lineEnd: line }),
    },
  } as unknown as Section;
}

const pane = { contains: () => true } as unknown as HTMLElement;
const selection = {
  intersectsNode: () => true,
  isPointInRange: () => true,
} as unknown as Range;

it('takes both ends in note order even when the lower section was registered first', () => {
  const text = 'Skip\n**A**\nB &amp; C';
  const lower = paragraph(text, 2, 'B & C');
  const upper = paragraph(text, 1, ' A ');
  expect(selectedPlace([lower, upper], 'Day.md', pane, selection)).toEqual({
    text,
    from: 7,
    to: 20,
  });
});

it('maps a selection inside a mark moved into a pop-out from another window', () => {
  const section = paragraph('**Port**', 0, 'Port');
  const mark = {
    tagName: 'SPAN',
    matches: () => false,
    instanceOf: (type: unknown) => type === HTMLElement,
    childNodes: section.root.childNodes,
  };
  Object.assign(section.root, { childNodes: [mark] });
  expect(selectedPlace([section], 'Day.md', pane, selection)).toEqual({
    text: '**Port**',
    from: 2,
    to: 6,
  });
});

it('never returns a partial selection when one section matches twice', () => {
  const text = 'North\nEast East';
  const sections = [paragraph(text, 0, 'North'), paragraph(text, 1, 'East')];
  expect(selectedPlace(sections, 'Day.md', pane, selection)).toBeNull();
});

it('keeps a selection in a later section when the first one contains only spaces', () => {
  const text = '  \n![[map]] [[place|Port]]';
  const sections = [paragraph(text, 0, '  '), paragraph(text, 1, 'Port')];
  expect(selectedPlace(sections, 'Day.md', pane, selection)).toEqual({
    text,
    from: 20,
    to: 24,
  });
});

it('opens the visible fragment of a passage that continues into the next section', () => {
  const section = paragraph('Log\nA &amp; B\nC', 1, 'A & B');
  const fragments: HTMLElement[] = [];
  // A one-node paragraph only needs a text range. Keep the visible result.
  Object.assign(section.root, { querySelectorAll: () => [], normalize() {} });
  const doc = section.root.ownerDocument;
  Object.assign(doc, {
    getSelection: () => ({ isCollapsed: true }),
    createRange() {
      let start = 0;
      let end = 0;
      return {
        setStart(_: Text, at: number) {
          start = at;
        },
        setEnd(_: Text, at: number) {
          end = at;
        },
        surroundContents(span: HTMLElement) {
          span.textContent = 'A & B'.slice(start, end);
          fragments.push(span);
        },
      };
    },
  });
  vi.stubGlobal('createSpan', ({ cls }: { cls: string }) =>
    Object.assign(new EventTarget(), {
      className: cls,
      dataset: {},
      ownerDocument: doc,
    }),
  );
  const open = vi.fn();
  try {
    drawSection(
      section,
      () => [
        {
          id: 'ink',
          cls: 'mc-blue',
          place: { from: 6, to: 15, changed: false },
          badge: { count: 1, failed: false, isNew: false },
        },
      ],
      open,
    );
    expect(fragments).toHaveLength(1);
    const [fragment] = fragments;
    expect(fragment?.textContent).toBe('& B');
    expect(fragment?.dataset.mcThread).toBe('ink');
    expect(fragment?.className.split(' ')).toEqual(
      expect.arrayContaining(['mc-mark', 'mc-blue']),
    );
    fragment?.dispatchEvent(new Event('click'));
    expect(open).toHaveBeenCalledWith('ink', fragment);
  } finally {
    vi.unstubAllGlobals();
  }
});
