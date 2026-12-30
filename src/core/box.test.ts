import { expect, it, vi } from 'vitest';

import { Box } from './box.ts';
import type { BoxHost } from './box.ts';

vi.mock('obsidian', () => ({
  Component: class {
    load() {}
  },
}));

it('shows the passage color on its thread box', () => {
  const thread = { anchor: {}, color: 'pink' };
  const box = new Box({
    comments: { store: { find: () => ({ thread }) } },
    focused() {},
  } as unknown as BoxHost);
  const classes: string[] = [];
  const doc = Object.assign(new EventTarget(), {
    body: {
      createEl: () => ({
        ownerDocument: doc,
        addClass: (name: string) => classes.push(name),
      }),
    },
  }) as unknown as Document;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
    },
  );
  try {
    box.show('ink', { note: 'Trip.md', place: '', lines: [] }, null, doc);
    expect(classes).toContain('mc-pink');
  } finally {
    vi.unstubAllGlobals();
  }
});
