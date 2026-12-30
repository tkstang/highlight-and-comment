import { Notice } from 'obsidian';
import type { App, Component } from 'obsidian';
import { expect, it, vi } from 'vitest';

import { Composer } from './composer.ts';
import type { Writing } from './composer.ts';
import { Drafts } from './drafts.ts';

vi.mock('obsidian', () => ({
  Platform: {},
  Scope: class {
    register() {}
  },
  setIcon: () => undefined,
  Notice: vi.fn(),
}));

function field(drafts: Drafts, takesPictures = true) {
  return new Composer({
    app: {} as App,
    author: () => '',
    destinations: [
      {
        id: 'team',
        icon: '',
        takesPictures,
        rows: () => [],
        unfinished: () => null,
        prepare: () => ({ body: '' }),
        deliver: async () => ({ sent: true }),
      },
    ],
    usual: () => null,
    nobody: '',
    drafts,
  });
}

/** Keep the buttons used to choose a receiver or go on without a picture. */
function open(
  drafts: Drafts,
  submit: Writing['submit'],
  old?: Writing['old'],
  composer = field(drafts),
  suggestion?: Writing['suggestion'],
) {
  const form = new EventTarget();
  const target = new EventTarget();
  const without = new EventTarget();
  const replacement = Object.assign(new EventTarget(), {
    value: '',
    hidden: false,
  });
  const toggle = new EventTarget();
  const input = Object.assign(new EventTarget(), {
    value: '',
    selectionStart: 0,
    /** As in a browser: a range beyond the text ends with it, and one that
     * runs backwards throws. */
    setRangeText(text: string, from: number, to: number) {
      if (from > to) throw new RangeError('The range runs backwards.');
      const before = input.value.slice(0, from) + text;
      input.value = before + input.value.slice(to);
      input.selectionStart = before.length;
    },
  });
  const element = {
    isConnected: true,
    children: [],
    createEl: (tag: string, { cls, text }: Record<string, string> = {}) => {
      if (cls === 'mc-replacement') return Object.assign(replacement, element);
      if (cls === 'mc-pill' && !text) return Object.assign(toggle, element);
      if (tag === 'textarea') return Object.assign(input, element);
      if (tag === 'form') return Object.assign(form, element);
      if (cls === 'mc-target') return Object.assign(target, element);
      if (text === 'Continue without it')
        return Object.assign(without, element);
      return Object.assign(new EventTarget(), element);
    },
    createDiv: () => Object.assign(new EventTarget(), element),
    createSpan: () => element,
    setAttribute() {},
    removeAttribute() {},
    setSelectionRange() {},
    setText() {},
    toggleClass() {},
    removeClass() {},
    style: { removeProperty() {} },
    setCssStyles() {},
    empty() {},
    focus() {},
  };
  composer.open(element as unknown as HTMLElement, {
    key: old ? 'edit:x' : 'new:x',
    ...(old && { old }),
    suggestion,
    owner: { register: () => undefined } as unknown as Component,
    placeholder: '',
    about: { note: 'x', place: 'x', lines: [] },
    submit,
  });
  return {
    input,
    replacement,
    toggle: () => toggle.dispatchEvent(new Event('click')),
    composer,
    /** The button that says where the comment goes. */
    target,
    send: () => form.dispatchEvent(new Event('submit')),
    without: () => without.dispatchEvent(new Event('click')),
    paste: () =>
      input.dispatchEvent(
        Object.assign(new Event('paste'), {
          clipboardData: {
            getData: () => '',
            files: [new Blob(['pixels'], { type: 'image/png' })],
          },
        }),
      ),
  };
}

function shelfForDrafts() {
  let saved = 'null';
  return {
    read: (): unknown => JSON.parse(saved),
    write: (value: unknown) => {
      saved = JSON.stringify(value);
    },
  };
}

it('declines a paste at once when no destination takes pictures', () => {
  const drafts = new Drafts(shelfForDrafts());
  vi.mocked(Notice).mockClear();
  open(drafts, async () => undefined, undefined, field(drafts, false)).paste();
  expect(vi.mocked(Notice).mock.calls[0]?.[0]).toMatch(
    /cannot include pictures/,
  );
  expect(drafts.get('new:x')).toBeUndefined();
});

it('blocks sending and collecting after restart until the picture is pasted again', async () => {
  const shelf = shelfForDrafts();
  const submit = vi.fn(async () => undefined);
  const drafts = new Drafts(shelf);
  drafts.set('new:x', {
    text: 'look here',
    receiver: { to: 'team', key: 'a', name: 'A' },
    start: '',
    isPicked: true,
  });
  open(drafts, submit).paste();
  const next = open(new Drafts(shelf), submit);
  vi.mocked(Notice).mockClear();
  next.send();
  next.input.dispatchEvent(
    Object.assign(new Event('keydown'), {
      key: 'Enter',
      ctrlKey: true,
      shiftKey: true,
    }),
  );
  await Promise.resolve();
  expect(Notice).toHaveBeenCalledTimes(2);
  expect(vi.mocked(Notice).mock.calls[0]?.[0]).toMatch(/paste it again/i);
  expect(submit).not.toHaveBeenCalled();
  expect(next.input.value).toBe('look here');
  next.paste();
  next.send();
  await vi.waitFor(() =>
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        body: 'look here',
        picture: expect.objectContaining({ type: 'png' }),
      }),
    ),
  );
});

it('keeps a picture-only reminder when the empty field closes', () => {
  const shelf = shelfForDrafts();
  const submit = vi.fn(async () => undefined);
  open(new Drafts(shelf), submit).paste();
  open(new Drafts(shelf), submit).composer.closed();
  expect(new Drafts(shelf).get('new:x')).toMatchObject({
    missingPicture: true,
  });
});

it('recovers the words and reminder if the app closes while fitting the picture', async () => {
  const shelf = shelfForDrafts();
  const drafts = new Drafts(shelf);
  const file = new Blob(['pixels'], { type: 'image/png' });
  const fitting = Promise.withResolvers<ArrayBuffer>();
  file.arrayBuffer = () => fitting.promise;
  drafts.set('new:x', {
    text: 'keep me',
    picture: file,
    receiver: null,
    start: '',
    isPicked: false,
  });
  const submit = vi.fn(async () => undefined);
  open(drafts, submit).send();
  expect(submit).not.toHaveBeenCalled();
  const recovered = open(new Drafts(shelf), submit);
  expect(recovered.input.value).toBe('keep me');
  recovered.send();
  await Promise.resolve();
  expect(submit).not.toHaveBeenCalled();

  const next = open(drafts, submit);
  expect(next.input.value).toBe('');
  next.input.value = 'next comment';
  next.input.dispatchEvent(new Event('input'));
  fitting.resolve(new ArrayBuffer(1));
  await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(new Drafts(shelf).get('new:x')?.text).toBe('next comment');
});

const original = {
  original: 'v1',
  text: 'before',
  receiver: null,
  waits: false,
};

it('can save an edit without either picture after another restart', async () => {
  const shelf = shelfForDrafts();
  const submit = vi.fn(async () => undefined);
  const old = { ...original, picture: 'original.png' };
  open(new Drafts(shelf), submit, old).paste();
  const next = open(new Drafts(shelf), submit, old);
  next.send();
  await Promise.resolve();
  expect(submit).not.toHaveBeenCalled();
  next.without();
  open(new Drafts(shelf), submit, old).send();
  await Promise.resolve();
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ body: 'before', picture: null }),
  );
});

it('keeps an edit tied to the version opened before a redraw', async () => {
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const submit = vi.fn(async () => undefined);
  const first = open(drafts, submit, original);
  first.input.value = 'my words';
  first.input.dispatchEvent(new Event('input'));
  const next = open(drafts, submit, {
    ...original,
    original: 'v2',
    text: 'their words',
  });
  next.send();
  await Promise.resolve();
  expect(submit).not.toHaveBeenCalled();
  expect(drafts.get('edit:x')?.text).toBe('my words');
});

it('restores the submitted edit in a field redrawn during a failed save', async () => {
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const saving = Promise.withResolvers<void>();
  const submit = vi.fn(() => saving.promise);
  const first = open(drafts, submit, original);
  first.input.value = 'do not lose this';
  first.input.dispatchEvent(new Event('input'));
  first.send();
  await Promise.resolve();
  expect(submit).toHaveBeenCalledOnce();
  const next = open(drafts, submit, original, first.composer);
  saving.reject(new Error('no room'));
  await vi.waitFor(() =>
    expect(drafts.get('edit:x')?.text).toBe('do not lose this'),
  );
  expect(next.input.value).toBe('do not lose this');
});

it('shows the unsent words for copying when the comment went out during the edit', async () => {
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const saving = Promise.withResolvers<void>();
  const first = open(drafts, () => saving.promise, original);
  first.input.value = 'new words';
  first.input.dispatchEvent(new Event('input'));
  first.send();
  const copy = { value: '', readOnly: false };
  const row = {
    isConnected: true,
    createEl: (tag: string): unknown => (tag === 'textarea' ? copy : row),
  };
  const redrawn = first.composer.showUnsentEdit(
    row as unknown as HTMLElement,
    'edit:x',
  );
  saving.reject(new Error('already sent'));
  await redrawn;
  expect(copy).toMatchObject({ value: 'new words', readOnly: true });
});

const TEXT = 'Fix the second row';
/** Typed text and the resulting cursor position. */
const type = (
  input: ReturnType<typeof open>['input'],
  value: string,
  caret: number,
  isComposing = false,
) => {
  input.value = value;
  input.selectionStart = caret;
  input.dispatchEvent(Object.assign(new Event('input'), { isComposing }));
};
const press = (input: EventTarget, key: string) =>
  input.dispatchEvent(
    Object.assign(new Event('keydown', { cancelable: true }), { key }),
  );

// Type `@`, optionally move the cursor with the list open, then press Enter.
it.each([
  ['at once', `Fix @the second row`, 5, 5, TEXT],
  ['with the cursor moved to the end', `@${TEXT}`, 1, TEXT.length + 1, TEXT],
  ['with the cursor moved back', `${TEXT} @`, TEXT.length + 2, 0, `${TEXT} `],
])('a choice from the list takes out only the `@`, %s', async (...given) => {
  const [, typed, caret, movedTo, left] = given;
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const submit = vi.fn(async () => undefined);
  const { input } = open(drafts, submit);
  type(input, typed, caret);
  input.selectionStart = movedTo;
  press(input, 'Enter');
  // Sending starts a moment later.
  await new Promise((done) => void setImmediate(done));
  expect(submit).not.toHaveBeenCalled();
  expect(input.value).toBe(left);
  expect(drafts.get('new:x')).toMatchObject({ text: left, isPicked: true });
});

it('takes out letters that an input method put after the `@`', () => {
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const { input } = open(drafts, async () => undefined);
  type(input, `@${TEXT}`, 1);
  type(input, `@k${TEXT}`, 2, true);
  press(input, 'Enter');
  expect(input.value).toBe(TEXT);
});

it('keeps the words after a mention when the user corrects it', () => {
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const { input } = open(drafts, async () => undefined);
  type(input, `@kee ${TEXT}`, TEXT.length + 5);
  type(input, `@ke ${TEXT}`, 3);
  press(input, 'Enter');
  expect(input.value).toBe(` ${TEXT}`);
});

it('keeps a word that only looked like the mention, once the cursor is back at the `@`', () => {
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const { input } = open(drafts, async () => undefined);
  type(input, '@Keep my words', 1);
  // Undo the text typed after the first word.
  type(input, '@Keep my words', 5);
  input.selectionStart = 1;
  press(input, 'Enter');
  expect(input.value).toBe('Keep my words');
});

it('keeps the text when an accent is put together elsewhere in it', () => {
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const { input } = open(drafts, async () => undefined);
  type(input, '@Keep the cafe', 1);
  type(input, '@Keep the caf\u00e9', 14, true);
  input.selectionStart = 1;
  press(input, 'Enter');
  expect(input.value).toContain('Keep the caf\u00e9');
});

it('takes out nothing when the button opened the list', () => {
  const drafts = new Drafts({ read: () => null, write: () => undefined });
  const { input, target } = open(drafts, async () => undefined);
  type(input, `@${TEXT}`, 1);
  press(input, 'Escape');
  input.selectionStart = TEXT.length;
  target.dispatchEvent(new Event('click'));
  // From an input method, which leaves the list open.
  type(input, `@Keep ${TEXT}`, 5, true);
  press(input, 'Enter');
  expect(input.value).toBe(`@Keep ${TEXT}`);
  expect(drafts.get('new:x')?.isPicked).toBe(true);
});

it('requires a change even with a reason, and only deletes on request', async () => {
  const submit = vi.fn(async () => undefined);
  const draft = new Drafts(shelfForDrafts());
  const box = open(draft, submit, undefined, undefined, {
    old: 'one',
    new: 'one',
  });
  expect(box.replacement.value).toBe('one');
  type(box.input, 'Too long', 8);
  vi.mocked(Notice).mockClear();
  press(box.replacement, 'Enter');
  box.replacement.value = '';
  box.replacement.dispatchEvent(new Event('input'));
  box.send();
  await Promise.resolve();
  expect(submit).not.toHaveBeenCalled();
  expect(Notice).toHaveBeenCalledTimes(2);
  box.toggle();
  box.send();
  await Promise.resolve();
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      body: 'Too long',
      suggestion: { old: 'one', new: null },
    }),
  );
});

it('resumes the latest replacement without a reason after restarting', async () => {
  const shelf = shelfForDrafts();
  const submit = vi.fn(async () => undefined);
  const start = () =>
    open(new Drafts(shelf), submit, undefined, undefined, {
      old: 'one',
      new: 'one',
    });
  const box = start();
  for (const text of ['t', 'two']) {
    box.replacement.value = text;
    box.replacement.dispatchEvent(new Event('input'));
  }
  box.composer.closed();
  const next = start();
  expect(next.replacement.value).toBe('two');
  next.toggle();
  next.toggle();
  press(next.replacement, 'Enter');
  await Promise.resolve();
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      body: '',
      suggestion: { old: 'one', new: 'two' },
    }),
  );
});
