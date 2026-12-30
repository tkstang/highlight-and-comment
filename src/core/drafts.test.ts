import { expect, it, vi } from 'vitest';

import { Drafts, resumed } from './drafts.ts';

/** As local storage: only what JSON can hold comes back. */
function shelf(text = 'null') {
  let kept = text;
  return {
    read: (): unknown => JSON.parse(kept),
    write: (value: unknown) => {
      kept = JSON.stringify(value);
    },
  };
}
const draft = (text: string) => ({
  text,
  receiver: null,
  isPicked: true,
  start: '',
});

it('keeps a draft over a restart, with the choice to send it nowhere', () => {
  const place = shelf();
  const before = new Drafts(place);
  before.set('a', draft('half a sen'));
  before.set('sent', draft('done'));
  before.delete('sent');
  // Only a receiver was picked there.
  before.set('empty', draft(' '));
  const after = new Drafts(place);
  expect(after.get('a')).toMatchObject(draft('half a sen'));
  expect(after.get('sent')).toBeUndefined();
  expect(after.get('empty')).toBeUndefined();
});

it('keeps a picture until restart, then remembers it even without words', () => {
  const place = shelf();
  const drafts = new Drafts(place);
  const picture = new Blob(['pixels']);
  drafts.set('a', { ...draft('text'), picture });
  drafts.set('b', { ...draft(''), picture });
  drafts.set('c', draft(''));
  // The user removed the comment's original picture.
  drafts.set('d', { ...draft('text'), picture: null });
  drafts.closed();
  expect(drafts.get('a')?.picture).toBe(picture);
  expect(drafts.get('b')?.picture).toBe(picture);
  expect(drafts.get('c')).toBeUndefined();
  expect(drafts.get('d')?.picture).toBeNull();
  // Also when it goes elsewhere now.
  expect(resumed({ ...draft('text'), picture }, null, 'x').picture).toBe(
    picture,
  );
  const after = new Drafts(place);
  expect(after.get('a')).toMatchObject({
    ...draft('text'),
    missingPicture: true,
  });
  expect(after.get('a')).not.toHaveProperty('picture');
  expect(after.get('d')).not.toHaveProperty('missingPicture');
  after.closed();
  after.move('b', 'renamed');
  expect(new Drafts(place).get('renamed')).toMatchObject({
    text: '',
    missingPicture: true,
  });
});

it('forgets a draft after a week without a change', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const place = shelf();
  const drafts = new Drafts(place);
  const start = Date.now();
  drafts.set('old', draft('old'));
  drafts.set('changed', draft('new'));
  const day = 24 * 60 * 60_000;
  vi.setSystemTime(start + 5 * day);
  drafts.set('changed', draft('newer'));
  // Viewing the draft without editing it.
  drafts.set('old', draft('old'));
  drafts.set('old', { ...draft('old'), isPicked: false });
  vi.setSystemTime(start + 8 * day);
  expect(drafts.get('old')).toBeUndefined();
  const after = new Drafts(place);
  vi.useRealTimers();
  expect(JSON.stringify(place.read())).not.toContain('"old"');
  expect(after.get('old')).toBeUndefined();
  expect(after.get('changed')?.text).toBe('newer');
});

it('starts empty when something else was kept there', () => {
  const some = { text: 'x', start: '', at: Date.now(), isPicked: true };
  const broken = [
    { text: 1 },
    { ...some, receiver: { to: 'somewhere', name: 'A' } },
    { ...some, receiver: null, isPicked: undefined },
  ];
  for (const text of ['null', '"x"', '{"b":null}'])
    expect(new Drafts(shelf(text)).get('b')).toBeUndefined();
  for (const b of broken)
    expect(new Drafts(shelf(JSON.stringify({ b }))).get('b')).toBeUndefined();
});

it('goes on without a place to keep them', () => {
  const drafts = new Drafts({
    read: () => {
      throw new Error('Not there.');
    },
    write: () => {
      throw new Error('No room.');
    },
  });
  drafts.set('a', draft('text'));
  expect(drafts.get('a')?.text).toBe('text');
});

const to = (key: string) => ({ to: 'somewhere', key, name: key });

it('never redirects a draft to a recipient the user has not seen', () => {
  const again = (
    saved: { receiver: ReturnType<typeof to> | null; isPicked: boolean },
    usual: ReturnType<typeof to> | null,
    start = '',
  ) => {
    const found = resumed({ text: 'x', start: '', ...saved }, usual, start);
    return found.receiver?.key ?? null;
  };
  const left = { receiver: to('a'), isPicked: false };
  expect(again(left, to('a'))).toBe('a');
  // The note has another owner now, or none, or got its first one.
  expect(again(left, to('b'))).toBeNull();
  expect(again(left, null)).toBeNull();
  expect(again({ receiver: null, isPicked: false }, to('b'))).toBeNull();
  // Keep an explicit choice unless the underlying comment changed.
  const picked = { receiver: to('t'), isPicked: true };
  expect(again(picked, to('b'))).toBe('t');
  expect(again(picked, to('b'), 'changed')).toBeNull();
  const kept = { receiver: null, isPicked: true };
  expect(again(kept, to('b'), 'changed')).toBeNull();
});

it('moves drafts and pending saves to another place', () => {
  const place = shelf();
  const drafts = new Drafts(place);
  drafts.set('new:a.md:', draft('whole'));
  drafts.set('new:a.md2:', draft('another note'));
  const saving = drafts.begin('new:a.md:words', draft('passage'));
  drafts.move('new:a.md:', 'new:b.md:');
  for (const now of [drafts, new Drafts(place)]) {
    if (now === drafts) now.finish(saving, false);
    expect(now.get('new:a.md:')).toBeUndefined();
    expect(now.get('new:a.md:words')).toBeUndefined();
    expect(now.get('new:a.md2:')?.text).toBe('another note');
    expect(now.get('new:b.md:')?.text).toBe('whole');
    expect(now.get('new:b.md:words')?.text).toBe('passage');
  }
});

it.each(['has a draft', 'is open and empty', 'is being saved'])(
  'loses no draft at the new place when the one that moves %s',
  (state) => {
    const drafts = new Drafts(shelf());
    drafts.set('b', draft('was there'));
    if (state === 'has a draft') drafts.set('a', draft('mine'));
    const saving =
      state === 'is being saved' ? drafts.begin('a', draft('mine')) : null;
    drafts.move('a', 'b');
    if (saving !== null) drafts.finish(saving, false);
    if (state !== 'is open and empty')
      expect(drafts.get('b')?.text).toBe('mine');
    // The user keeps typing in the moved field, and the next save fails.
    drafts.set('b', draft('mine, longer'));
    drafts.finish(drafts.begin('b', draft('mine, longer')), false);
    expect(drafts.get('b')?.text).toBe('mine, longer');
    drafts.finish(drafts.begin('b', draft('mine, longer')), true);
    expect(drafts.get('b')?.text).toBe('was there');
  },
);

it('keeps new text at the destination and restores the older draft after saving', () => {
  const place = shelf();
  const drafts = new Drafts(place);
  drafts.set('new:a/old/x.md:', draft('from before'));
  drafts.set('new:a/old/y.md:', draft('alone'));
  const saving = drafts.begin('new:a/old/z.md:', draft('on its way'));
  drafts.set('new:a/new/x.md:', draft('he is wri'));
  // Again at the next start: nothing is left to do.
  for (let time = 0; time < 2; time++)
    drafts.follow('new:a/old/', 'new:a/new/');
  drafts.set('new:a/new/x.md:', draft('he is writing'));
  drafts.finish(saving, false);
  for (const now of [drafts, new Drafts(place)]) {
    expect(now.get('new:a/new/x.md:')?.text).toBe('he is writing');
    expect(now.get('new:a/new/y.md:')?.text).toBe('alone');
    expect(now.get('new:a/new/z.md:')?.text).toBe('on its way');
  }
  drafts.finish(drafts.begin('new:a/new/x.md:', draft('he is writing')), true);
  expect(drafts.get('new:a/new/x.md:')?.text).toBe('from before');
});
