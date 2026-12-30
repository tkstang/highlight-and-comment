import { afterEach, expect, it, vi } from 'vitest';

import { Page } from './page.ts';
import type { PageMark } from './page.ts';

vi.mock('obsidian', () => ({
  Component: class {
    register() {}
    registerDomEvent(target: EventTarget, name: string, act: EventListener) {
      target.addEventListener(name, act);
    }
  },
}));
afterEach(() => vi.unstubAllGlobals());

/** A page whose frame says what the test wants. */
function open(source: string) {
  const inner = {};
  let shown = '';
  const frame = {
    contentWindow: [inner],
    getBoundingClientRect: () => ({
      left: 100,
      top: 50,
      right: 500,
      bottom: 350,
    }),
    set srcdoc(value: string) {
      shown = value;
    },
  };
  const win = new EventTarget();
  const parent = { createEl: () => frame, ownerDocument: { defaultView: win } };
  const events = {
    ready: vi.fn(),
    selected: vi.fn(),
    opened: vi.fn(),
    pressed: vi.fn(),
    tab: vi.fn(),
    escape: vi.fn(),
    missing: vi.fn(),
    printed: vi.fn(),
  };
  vi.stubGlobal('DOMRect', Object);
  const page = new Page(
    parent as unknown as HTMLElement,
    { source, shown: source },
    events,
  );
  page.onload();
  const key = /\}\)\(&quot;([^&]+)&quot;/.exec(shown)?.[1];
  const knock = (from: unknown, word: unknown) => {
    const port = Object.assign(new EventTarget(), {
      start: vi.fn(),
      postMessage: vi.fn(),
    });
    const data = { data: { key: word }, ports: [port], source: from };
    win.dispatchEvent(Object.assign(new Event('message'), data));
    return port;
  };
  return { page, events, inner, key, knock };
}
const say = (port: EventTarget, data: unknown) =>
  port.dispatchEvent(Object.assign(new Event('message'), { data }));

it('listens to its own frame only, and once', () => {
  const { events, inner, key, knock } = open('<p>One two</p>');
  expect(key).toBeTruthy();
  const strangers = [knock({}, key), knock(inner, 'other')];
  const ours = knock(inner, key);
  for (const port of [...strangers, knock(inner, key)])
    say(port, { kind: 'pressed' });
  expect(events.pressed).not.toHaveBeenCalled();
  say(ours, { kind: 'pressed' });
  expect(events.pressed).toHaveBeenCalledOnce();
});

it('believes nothing that a page could make up', () => {
  const { page, events, inner, key, knock } = open('<p>One two</p>');
  const port = knock(inner, key);
  say(port, { kind: 'text', text: 'One two' });
  for (const data of [
    null,
    'selected',
    { kind: 'constructor' },
    { kind: 'selected', from: -1, to: 3 },
    { kind: 'selected', from: '0', to: 3 },
    { kind: 'picked', number: 0, name: {} },
    { kind: 'opened', id: 'not a mark' },
  ])
    say(port, data);
  expect(events.selected).not.toHaveBeenCalled();
  expect(events.opened).not.toHaveBeenCalled();
  // The words come from the file, and the place stays within the frame.
  const rect = { left: -9999, top: 10, right: 1e9, bottom: 'x' };
  say(port, { kind: 'selected', from: 0, to: 3, rect, shown: 'Pay' });
  expect(events.selected).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ shown: 'One', quote: 'One' }),
    { left: 100, top: 60, right: 500, bottom: 50 },
  );
  expect(page.source).toBe('<p>One two</p>');
});

it('goes to a picture also when the words are not those of the file', () => {
  const { page, inner, key, knock } = open('<img src="a.png"><p>One</p>');
  const mark: PageMark = { id: 'a', from: 0, to: 17, look: 'yellow' };
  const port = knock(inner, key);
  page.mark([mark]);
  page.show('a');
  const show = { kind: 'show', id: 'a' };
  expect(port.postMessage).not.toHaveBeenCalledWith(show);
  say(port, { kind: 'text', text: 'Nothing of what the file says, at all' });
  page.mark([mark]);
  expect(port.postMessage).toHaveBeenCalledWith({
    kind: 'marks',
    marks: [{ id: 'a', look: 'yellow', thing: 0 }],
  });
  expect(port.postMessage).toHaveBeenCalledWith(show);
});
