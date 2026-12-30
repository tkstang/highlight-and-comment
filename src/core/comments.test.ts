import { describe, expect, it, vi } from 'vitest';

import { makeAnchor, placeOf } from './anchor.ts';
import { Comments } from './comments.ts';
import { textOf } from './destination.ts';
import type { Answer, Destination, Outcome, Receiver } from './destination.ts';
import { Drafts } from './drafts.ts';
import { CommentStore } from './store.ts';
import type { Files } from './store.ts';

const ABOUT = { note: 'a/x.md', place: '`a/x.md`', lines: [] };
const ANCHOR = {
  shown: 'q',
  quote: 'q',
  prefix: '',
  suffix: '',
  repeated: false,
};
const ONE: Receiver = { to: 'post', key: '1', name: 'One' };
/** Has the same name as the first one, but is not it. */
const TWIN: Receiver = { to: 'post', key: '2', name: 'One' };

function setUp() {
  const disk = new Map<string, string>();
  const read = (file: string) => disk.get(file) ?? '';
  const files: Files = {
    exists: async (file) => disk.has(file),
    read: async (file) => read(file),
    write: async (file, text) => void disk.set(file, text),
    process: async (file, change) => void disk.set(file, change(read(file))),
    readPicture: async (file) => {
      if (!disk.has(file)) throw new Error('no file');
      return new TextEncoder().encode(read(file)).buffer;
    },
    writePicture: async (file, data) =>
      void disk.set(file, new TextDecoder().decode(data)),
    pictureAt: (file) => ({ url: file, path: `/vault/${file}` }),
    rename: async () => undefined,
    list: async () => [...disk.keys()],
  };
  const calls: { id: string; key: string; body: string; picture?: string }[] =
    [];
  const post = {
    answer: { sent: true } as Outcome,
    calls,
    asked: [] as string[],
    fate: null as Answer | null | 'nobody',
  };
  let held = Promise.resolve();
  /** From now on answers wait until what it returns is called. */
  const hold = () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    held = promise;
    return resolve;
  };
  const destination: Destination = {
    id: 'post',
    icon: '',
    rows: () => [],
    unfinished: () => null,
    takesPictures: true,
    prepare: (items) => ({ body: textOf(items) }),
    deliver: async ({ id, key, request, picture }) => {
      calls.push({ id, key, body: request.body, ...(picture && { picture }) });
      await held;
      return post.answer;
    },
    follow: async (ref) => {
      post.asked.push(ref);
      if (post.fate === 'nobody') throw new Error('No answer.');
      return post.fate;
    },
  };
  /** Does not know a repeat. */
  const risky: Destination = {
    ...destination,
    id: 'risky',
    risk: 'It may repeat.',
  };
  /** Takes everything, and never says what became of it. */
  const mute: Destination = {
    ...destination,
    id: 'mute',
    takesPictures: false,
    deliver: async () => ({ sent: true, ref: 'x' }),
    follow: () => new Promise(() => undefined),
  };
  const make = (...extra: Destination[]) =>
    new Comments(new CommentStore('C', files, () => undefined), {
      author: () => 'T',
      destinations: [destination, risky, mute, ...extra],
      report: () => undefined,
    });
  return { make, disk, post, files, hold, destination };
}

const only = (comments: Comments) => {
  const thread = comments.store.threads(ABOUT.note)[0];
  const message = thread?.messages.at(-1);
  if (!thread || !message) throw new Error('no comment');
  return { thread, message, status: comments.status(message) };
};
const settled = (comments: Comments, state: string) =>
  vi.waitFor(() => expect(only(comments).status?.state).toBe(state));

describe('Comments', () => {
  it('goes on to a receiver under its new name, and repeats under the old one', async () => {
    const { make, post, destination } = setUp();
    let today = 'old';
    const named = () =>
      make({
        ...destination,
        id: 'named',
        now: (receiver) => ({ ...receiver, key: today, name: today }),
        follow: async () => ({ state: 'done', text: 'Done.' }),
      });
    const old = { to: 'named', key: 'old', name: 'old' };
    const first = named();
    post.answer = { sent: true, ref: 'm1' };
    const id = await first.start(ABOUT, ANCHOR, 'yellow', said('one', old));
    await settled(first, 'sent');
    await first.reply(id, ABOUT, { ...said('two', old), collect: true });
    post.answer = { sent: false, reason: 'No answer.', unsure: true };
    await first.reply(id, ABOUT, said('three', old));
    await settled(first, 'failed');

    today = 'new';
    const comments = named();
    await comments.store.load();
    const { thread, message } = only(comments);
    const now = { to: 'named', key: 'new', name: 'new' };
    expect(comments.goesOnTo(thread)).toEqual(now);
    expect(comments.waiting().map(({ receiver }) => receiver)).toEqual([now]);
    await comments.look([thread]);
    const [one] = thread.messages;
    expect(one && comments.answer(only(comments).thread, one)).toMatchObject({
      name: 'new',
      text: 'Done.',
    });
    post.answer = { sent: true };
    // The button beside a comment names the receiver as it was saved.
    await comments.sendWaiting(old);
    expect(post.calls.at(-1)).toMatchObject({ key: 'new' });
    expect(post.calls.at(-1)?.body).toContain(
      'Earlier in this thread:\n- T: one',
    );
    // It may have arrived. Only the very same send is known there.
    await comments.retry(message);
    await vi.waitFor(() => expect(post.calls).toHaveLength(4));
    expect(post.calls[3]).toEqual(post.calls[1]);
  });

  it('keeps a suggestion across restart, edits it before sending, and describes it in replies', async () => {
    const { make, post } = setUp();
    const first = make();
    const suggestion = { old: 'q', new: 'r' };
    const id = await first.start(ABOUT, ANCHOR, 'yellow', {
      ...said('', null),
      suggestion,
    });
    const reopened = make();
    await reopened.store.load();
    const { message } = only(reopened);
    expect(message.suggestion).toEqual(suggestion);
    await reopened.edit(id, message, ABOUT, {
      ...said('', ONE),
      collect: true,
      suggestion: { old: 'q', new: null },
    });
    const next = make();
    await next.store.load();
    await next.sendWaiting(ONE);
    await settled(next, 'sent');
    expect(post.calls[0]?.body).toContain('Delete this:');
    await next.reply(id, ABOUT, said('Still needed?', ONE));
    await settled(next, 'sent');
    expect(post.calls[1]?.body).toContain(
      'Earlier in this thread:\n- T: Delete "q"',
    );
  });

  it('finds the new passage after a reload and keeps the old one for Undo and collected comments', async () => {
    const { make, post } = setUp();
    const comments = make();
    const id = await comments.start(ABOUT, ANCHOR, 'yellow', {
      ...said('before', ONE),
      collect: true,
    });
    const text = '# Revised\nnew words';
    const found = (owner: Comments) => {
      const { anchor, moved } = only(owner).thread;
      expect(anchor).toEqual(ANCHOR);
      return anchor && placeOf({ anchor, ...(moved && { moved }) }, text);
    };
    expect(found(comments)).toBeNull();
    const undo = await comments.attach(
      only(comments).thread,
      makeAnchor(text, 10, 19),
    );
    const reopened = make();
    await reopened.store.load();
    expect(found(reopened)).toMatchObject({ from: 10, to: 19 });
    await reopened.reply(id, ABOUT, said('after', TWIN));
    await settled(reopened, 'sent');
    expect(post.calls[0]?.body).toContain(
      'under "Revised".\n\n> new words\n\nafter',
    );
    await reopened.sendWaiting(ONE);
    expect(post.calls[1]?.body).toContain('> q\n\nbefore');
    await undo();
    expect(found(comments)).toBeNull();
    expect(only(comments).thread.messages).toHaveLength(2);
  });

  it('does not recover a submission already saved when draft cleanup was interrupted', async () => {
    const { make, post } = setUp();
    const comments = make();
    const next = make();
    let saved = 'null';
    const shelf = {
      read: (): unknown => JSON.parse(saved),
      write: (value: unknown) => {
        saved = JSON.stringify(value);
      },
      linked: (id: string) => next.store.linked(id),
    };
    const drafts = new Drafts(shelf);
    const start = (key: string, body: string) => ({
      body,
      receiver: null,
      submission: drafts.begin(key, {
        text: body,
        receiver: null,
        start: '',
        isPicked: false,
      }),
    });
    const id = await comments.start(
      ABOUT,
      ANCHOR,
      'yellow',
      start('new', 'first'),
    );
    await comments.reply(id, ABOUT, start('reply', 'second'));
    await comments.edit(
      id,
      only(comments).message,
      ABOUT,
      start('edit', 'edited'),
    );
    start('interrupted', 'not yet saved');
    const reopened = new Drafts(shelf);
    expect(reopened.get('new')).toBeUndefined();
    await next.store.load();
    for (const key of ['new', 'reply', 'edit'])
      expect(reopened.get(key)).toBeUndefined();
    expect(reopened.get('interrupted')?.text).toBe('not yet saved');
    expect(only(next).thread.messages.map((m) => m.body)).toEqual([
      'first',
      'edited',
    ]);
    expect(post.calls).toHaveLength(0);
  });

  it('goes on to whoever got the last comment, or to nobody', async () => {
    const { make } = setUp();
    const comments = make();
    const goesOn = () => comments.goesOnTo(only(comments).thread);
    await comments.start(ABOUT, ANCHOR, 'yellow', said('mine', null));
    expect(goesOn()).toBeNull();
    const { id } = only(comments).thread;
    await comments.reply(id, ABOUT, { ...said('later', TWIN), collect: true });
    expect(goesOn()).toEqual(TWIN);
    await comments.reply(id, ABOUT, said('now', ONE));
    expect(goesOn()).toEqual(ONE);
    await comments.reply(id, ABOUT, said('a note', null));
    expect(goesOn()).toBeNull();
    // A highlight has no comment yet.
    await comments.start({ ...ABOUT, note: 'b.md' }, ANCHOR, 'yellow');
    const [thread] = comments.store.threads('b.md');
    expect(thread && comments.goesOnTo(thread)).toBeUndefined();
  });

  it('does not take a reply to someone the thread left just before', async () => {
    const { make, post } = setUp();
    const comments = make();
    const waits = { ...said('hi', ONE), collect: true };
    await comments.start(ABOUT, ANCHOR, 'yellow', waits);
    const { thread, message } = only(comments);
    // A reply starts just as the user switches to keeping the comment here.
    const edit = comments.edit(thread.id, message, ABOUT, said('hi', null));
    const usual = { ...said('more', ONE), isUsual: true };
    const reply = comments.reply(thread.id, ABOUT, usual);
    await expect(reply).rejects.toThrow('goes elsewhere now');
    await edit;
    // An explicit choice of recipient still works.
    await comments.reply(thread.id, ABOUT, said('picked', ONE));
    await vi.waitFor(() => expect(post.calls).toHaveLength(1));
    expect(post.calls[0]?.body).toContain('picked');
  });

  it('adds earlier comments only for the receiver that has them', async () => {
    const { make, post } = setUp();
    const comments = make();
    const first = { body: 'secret', receiver: null };
    await comments.start(ABOUT, ANCHOR, 'yellow', first);
    expect(only(comments).status).toBeNull();
    for (const [body, receiver] of [
      ['one', ONE],
      ['two', TWIN],
      ['three', ONE],
    ] as const) {
      await comments.reply(only(comments).thread.id, ABOUT, { body, receiver });
      await settled(comments, 'sent');
    }
    const last = post.calls[2]?.body;
    expect(last).toContain('- T: one');
    expect(last).not.toMatch(/two|secret/);
    expect(post.calls[1]?.body).not.toContain('Earlier');
  });

  it('keeps a refused comment and repeats it with the same ID', async () => {
    const { make, post } = setUp();
    const comments = make();
    post.answer = { sent: false, reason: 'Closed.' };
    const first = { body: 'hi', receiver: ONE };
    await comments.start(ABOUT, ANCHOR, 'yellow', first);
    await settled(comments, 'failed');
    expect(only(comments).status).toEqual({
      state: 'failed',
      name: 'One',
      reason: 'Closed.',
      canRetry: true,
    });
    post.answer = { sent: true };
    await comments.retry(only(comments).message);
    expect(only(comments).status).toEqual({ state: 'sent', name: 'One' });
    await comments.retry(only(comments).message);
    expect(post.calls).toHaveLength(2);
    expect(post.calls[1]).toEqual(post.calls[0]);
  });

  it('repeats the saved picture after a restart', async () => {
    const { make, post, disk, files } = setUp();
    const comments = make();
    post.answer = { sent: false, reason: 'Closed.' };
    const data = new TextEncoder().encode('pixels').buffer;
    await comments.start(ABOUT, ANCHOR, 'yellow', {
      body: 'look',
      picture: { type: 'png', data },
      receiver: ONE,
    });
    await settled(comments, 'failed');
    const [first] = post.calls;
    const file = `C/_sent/${first?.id}.png`;
    expect(first?.picture).toBe(`/vault/${file}`);
    expect(disk.get(file)).toBe('pixels');

    const next = make();
    await next.store.load();
    await next.retry(only(next).message);
    expect(post.calls[1]).toEqual(first);
    // A file that names another one is not shown and not sent.
    const send = `C/_sent/${first?.id}.json`;
    await files.process(send, (text) => text.replace('.png', '/../x.png'));
    const last = make();
    await last.store.load();
    expect([...last.store.unreadable.keys()]).toEqual([send]);
  });

  it('sends a picture at once and to who can take it, or says why not', async () => {
    const { make, post, disk } = setUp();
    const comments = make();
    const picture = { type: 'jpg', data: new ArrayBuffer(1) } as const;
    const refused = [
      { receiver: null, why: 'only go to @post or @risky' },
      { receiver: { ...ONE, to: 'mute' }, why: 'only go to @post' },
      { receiver: ONE, collect: true, why: 'cannot wait' },
    ];
    for (const { why, ...rest } of refused)
      await expect(
        comments.start(ABOUT, ANCHOR, 'yellow', {
          body: 'a',
          picture,
          ...rest,
        }),
      ).rejects.toThrow(why);
    expect(disk.size).toBe(0);

    // A message that was refused for several is not given up for nothing.
    post.answer = { sent: false, reason: 'Closed.' };
    const wait = { receiver: ONE, collect: true };
    await comments.start(ABOUT, ANCHOR, 'yellow', { body: 'one', ...wait });
    const { thread } = only(comments);
    await comments.reply(thread.id, ABOUT, { body: 'two', ...wait });
    await comments.sendWaiting(ONE);
    const { message } = only(comments);
    const changed = { body: 'a', picture, ...wait };
    await expect(
      comments.edit(thread.id, message, ABOUT, changed),
    ).rejects.toThrow('cannot wait');
    expect(only(comments).status).toMatchObject({ state: 'failed', count: 2 });
  });

  it('keeps the picture when editing a comment unless the user removes it', async () => {
    const { make, post, disk } = setUp();
    const comments = make();
    post.answer = { sent: false, reason: 'Closed.' };
    const data = new TextEncoder().encode('pixels').buffer;
    const picture = { type: 'png', data } as const;
    const first = { body: 'look', picture, receiver: ONE };
    await comments.start(ABOUT, ANCHOR, 'yellow', first);
    await settled(comments, 'failed');
    const edit = async (more: object) => {
      const { thread, message } = only(comments);
      const said = { body: 'again', receiver: ONE, ...more };
      await comments.edit(thread.id, message, ABOUT, said);
      await settled(comments, 'failed');
      return post.calls.at(-1)?.picture;
    };
    const copy = await edit({});
    expect(copy).toContain(`${post.calls[1]?.id}.png`);
    expect(disk.get(copy?.replace('/vault/', '') ?? '')).toBe('pixels');
    await expect(edit({ receiver: null })).rejects.toThrow('only go to');

    disk.delete(copy?.replace('/vault/', '') ?? '');
    await expect(edit({})).rejects.toThrow('is gone');
    expect(post.calls).toHaveLength(2);
    expect(await edit({ picture: null })).toBeUndefined();
    expect(post.calls).toHaveLength(3);
  });

  it.each(['removed', 'replaced'])(
    'does not send a %s picture after restarting an edit',
    async (action) => {
      const { make, post } = setUp();
      const comments = make();
      post.answer = { sent: false, reason: 'Closed.' };
      const id = await comments.start(ABOUT, ANCHOR, 'yellow', {
        body: 'look',
        receiver: ONE,
        picture: { type: 'png', data: new ArrayBuffer(1) },
      });
      await settled(comments, 'failed');
      expect(post.calls[0]?.picture).toBeDefined();
      const { message } = only(comments);
      const key = `edit:${message.id}`;
      let kept = 'null';
      const shelf = {
        read: (): unknown => JSON.parse(kept),
        write: (value: unknown) => {
          kept = JSON.stringify(value);
        },
      };
      new Drafts(shelf).set(key, {
        text: 'changed',
        original: JSON.stringify(message),
        picture: action === 'removed' ? null : new Blob(['replacement']),
        isPicked: false,
        receiver: ONE,
        start: JSON.stringify(ONE),
      });
      const next = make();
      await next.store.load();
      const draft = new Drafts(shelf).get(key);
      if (!draft || draft.picture)
        throw new Error('expected words without a picture');
      post.answer = { sent: true };
      await next.edit(id, only(next).message, ABOUT, {
        body: draft.text,
        receiver: draft.receiver,
        picture: draft.picture,
      });
      await settled(next, 'sent');
      expect(post.calls[1]?.body).toContain('changed');
      expect(post.calls[1]?.picture).toBeUndefined();
    },
  );

  it('stays unsure until an answer, and asks before a repeat', async () => {
    const { make, post } = setUp();
    const comments = make();
    post.answer = { sent: false, reason: 'No answer.', unsure: true };
    const receiver = { ...ONE, to: 'risky' };
    await comments.start(ABOUT, ANCHOR, 'yellow', { body: 'hi', receiver });
    await settled(comments, 'failed');
    const risky = { reason: 'It may repeat.', isRisky: true, unsure: true };
    const { message, status } = only(comments);
    expect(status).toMatchObject(risky);
    await expect(comments.retry(message)).rejects.toThrow('may repeat');
    expect(post.calls).toHaveLength(1);

    // A refusal now does not settle whether the first try arrived.
    post.answer = { sent: false, reason: 'Closed.' };
    await comments.retry(message, true);
    expect(only(comments).status).toMatchObject(risky);
    post.answer = { sent: true };
    await comments.retry(message, true);
    expect(only(comments).status?.state).toBe('sent');
    expect(post.calls[2]).toEqual(post.calls[0]);
  });

  it('asks nothing where a repeat is known, or was refused for sure', async () => {
    const { make, post } = setUp();
    const comments = make();
    post.answer = { sent: false, reason: 'No answer.', unsure: true };
    await comments.start(ABOUT, ANCHOR, 'yellow', { body: 'a', receiver: ONE });
    await settled(comments, 'failed');
    await comments.retry(only(comments).message);
    expect(post.calls).toHaveLength(2);
    const other = { ...ABOUT, note: 'b.md' };
    post.answer = { sent: false, reason: 'Closed.' };
    const receiver = { ...ONE, to: 'risky' };
    await comments.start(other, ANCHOR, 'yellow', { body: 'b', receiver });
    await vi.waitFor(() => expect(post.calls).toHaveLength(3));
    const message = comments.store.threads('b.md')[0]?.messages[0];
    if (!message) throw new Error('no comment');
    await vi.waitFor(() =>
      expect(comments.status(message)?.isRisky).toBeUndefined(),
    );
    await vi.waitFor(() =>
      expect(comments.status(message)?.state).toBe('failed'),
    );
    await comments.retry(message);
    expect(post.calls).toHaveLength(4);
  });

  it('does not make up a message when the saved one is gone', async () => {
    const { make, disk, post } = setUp();
    const before = make();
    const first = { body: 'hi', receiver: ONE };
    await before.start(ABOUT, ANCHOR, 'yellow', first);
    await settled(before, 'sent');
    for (const file of disk.keys())
      if (file.includes('_sent')) disk.set(file, 'not JSON');
    const next = make();
    await next.store.load();
    expect(only(next).status).toMatchObject({ unsure: true });
    expect(only(next).status?.canRetry).toBeUndefined();
    await next.retry(only(next).message);
    expect(post.calls).toHaveLength(1);
    expect([...disk.values()]).toContain('not JSON');
  });

  it('shows a send that Obsidian closed on as not confirmed', async () => {
    const { make, disk } = setUp();
    const comments = make();
    const first = { body: 'hi', receiver: ONE };
    await comments.start(ABOUT, ANCHOR, 'yellow', first);
    await settled(comments, 'sent');
    for (const [file, text] of disk)
      disk.set(file, text.replace('"state": "sent"', '"state": "sending"'));
    const next = make();
    await next.store.load();
    expect(only(next).status).toMatchObject({
      state: 'failed',
      unsure: true,
      canRetry: true,
    });
  });
});

/** Two comments for one receiver on two notes, and one for another. */
async function collect(comments: Comments) {
  for (const [note, body, receiver] of [
    ['a/x.md', 'first', ONE],
    ['a/y.md', 'second', ONE],
    ['a/x.md', 'other', TWIN],
  ] as const)
    await comments.start({ ...ABOUT, note }, ANCHOR, 'yellow', {
      body,
      receiver,
      collect: true,
    });
}
const find = (comments: Comments, body: string) => {
  for (const { threads } of comments.store.notes.values())
    for (const thread of threads)
      for (const message of thread.messages)
        if (message.body === body)
          return { thread, message, status: comments.status(message) };
  throw new Error(`no ${body}`);
};
const waiting = (comments: Comments) =>
  comments
    .waiting()
    .map(({ comments: all }) => all.map(({ message }) => message.body));

describe('Comments that wait', () => {
  it('counts each thread with waiting or failed comments once under Not sent', async () => {
    const { make, post } = setUp();
    const comments = make();
    const later = { ...said('later', ONE), collect: true };
    const first = await comments.start(ABOUT, ANCHOR, 'yellow', later);
    await comments.reply(first, ABOUT, { ...later, body: 'also later' });
    await comments.start(ABOUT, ANCHOR, 'yellow', said('private', null));
    const unsent = () =>
      comments.store
        .threads(ABOUT.note)
        .filter((thread) => comments.unsent(thread))
        .map((thread) => thread.id);
    expect(unsent()).toEqual([first]);

    post.answer = { sent: false, reason: 'Closed.' };
    const second = await comments.start(
      ABOUT,
      ANCHOR,
      'yellow',
      said('now', TWIN),
    );
    await vi.waitFor(() => expect(unsent()).toEqual([first, second]));
    post.answer = { sent: true };
    await comments.sendWaiting(ONE);
    expect(unsent()).toEqual([second]);

    // Resolving settles a failure, but what waits still goes out with others.
    const third = await comments.start(ABOUT, ANCHOR, 'yellow', later);
    await comments.resolve(comments.store.threads(ABOUT.note), true);
    expect(unsent()).toEqual([third]);
  });

  it('go out in one message, once, and all show its result', async () => {
    const { make, post } = setUp();
    const comments = make();
    await collect(comments);
    expect(post.calls).toHaveLength(0);
    expect(waiting(comments)).toEqual([['first', 'second'], ['other']]);
    // A second click, before the first has begun.
    await Promise.all([comments.sendWaiting(ONE), comments.sendWaiting(ONE)]);
    expect(post.calls).toHaveLength(1);
    expect(post.calls[0]?.body).toMatch(/2 comments[^]*first[^]*second/);
    for (const body of ['first', 'second'])
      expect(find(comments, body).status).toMatchObject({ state: 'sent' });
    expect(waiting(comments)).toEqual([['other']]);
  });

  it('still wait when Obsidian closes before the message is complete', async () => {
    const { make, post, files } = setUp();
    const comments = make();
    await collect(comments);
    const { process } = files;
    files.process = (path, change) =>
      path.includes('y.md')
        ? Promise.reject(new Error('full'))
        : process(path, change);
    await expect(comments.sendWaiting(ONE)).rejects.toThrow('full');
    files.process = process;
    const next = make();
    await next.store.load();
    expect(waiting(next)).toEqual([['first', 'second'], ['other']]);
    await next.sendWaiting(ONE);
    expect(post.calls).toHaveLength(1);
  });

  it('wait again when one of a refused message is changed', async () => {
    const { make, post } = setUp();
    const comments = make();
    await collect(comments);
    post.answer = { sent: false, reason: 'Closed.' };
    await comments.sendWaiting(ONE);
    const { thread, message, status } = find(comments, 'first');
    expect(status).toMatchObject({ state: 'failed', count: 2 });

    const said = { body: 'better', receiver: ONE, collect: true };
    await comments.edit(thread.id, message, ABOUT, said);
    // The button of the other one was still on screen.
    await comments.retry(message);
    expect(post.calls).toHaveLength(1);
    expect(waiting(comments)[0]).toEqual(['better', 'second']);
    post.answer = { sent: true };
    await comments.sendWaiting(ONE);
    expect(post.calls[1]?.body).not.toContain('first');
    expect(post.calls[1]?.id).not.toBe(post.calls[0]?.id);
  });

  it('are not sent when the file says something else by now', async () => {
    const { make, disk, post } = setUp();
    const comments = make();
    await collect(comments);
    // Another program took the receiver away, and it is not loaded yet.
    const file = 'C/a/y.md.json';
    const saved = JSON.parse(disk.get(file) ?? '');
    delete saved.threads[0].messages[0].waiting;
    disk.set(file, JSON.stringify(saved));
    await expect(comments.sendWaiting(ONE)).rejects.toThrow('changed');
    expect(post.calls).toHaveLength(0);
    await comments.store.load();
    expect(waiting(comments)).toEqual([['first'], ['other']]);
  });

  it('wait again when one is deleted before the refusal comes', async () => {
    const { make, post, hold } = setUp();
    const comments = make();
    await collect(comments);
    post.answer = { sent: false, reason: 'Closed.' };
    const release = hold();
    const sending = comments.sendWaiting(ONE);
    await vi.waitFor(() => expect(post.calls).toHaveLength(1));
    const { thread } = find(comments, 'second');
    const undo = await comments.remove(thread.id);
    release();
    await sending;
    expect(waiting(comments)).toEqual([['first'], ['other']]);
    // Twice, as with two quick clicks.
    await Promise.all([undo?.(), undo?.()]);
    expect(waiting(comments)).toEqual([['first', 'second'], ['other']]);
  });

  it('name what tells two receivers of the same name apart', async () => {
    const { make } = setUp();
    const comments = make();
    const receiver = { ...ONE, detail: 'Laptop' };
    const first = { ...said('hi', receiver), collect: true };
    await comments.start(ABOUT, ANCHOR, 'yellow', first);
    expect(only(comments).status?.name).toBe('One (Laptop)');
    await comments.sendWaiting(receiver);
    expect(only(comments).status?.name).toBe('One (Laptop)');
  });

  it('can be sent alone, or kept here', async () => {
    const { make, post } = setUp();
    const comments = make();
    await collect(comments);
    await comments.sendWaiting(ONE, [find(comments, 'second').message]);
    expect(waiting(comments)).toEqual([['first'], ['other']]);
    await comments.stopWaiting(ONE);
    expect(find(comments, 'first').status).toBeNull();
    expect(post.calls).toHaveLength(1);
  });

  it('go out only if unchanged since the button appeared', async () => {
    const { make, post } = setUp();
    const comments = make();
    await collect(comments);
    const seen = comments.waiting();
    const { thread, message } = find(comments, 'second');
    const changed = { ...said('changed since', ONE), collect: true };
    await comments.edit(thread.id, message, ABOUT, changed);
    for (const { receiver, comments: all } of seen)
      await comments.sendWaiting(
        receiver,
        all.map((one) => one.message),
      );
    expect(post.calls.map(({ body }) => body.split('\n').at(-1))).toEqual([
      'first',
      'other',
    ]);
    expect(waiting(comments)).toEqual([['changed since']]);
  });

  it('repeats a message once for a thread with two of its comments', async () => {
    const { make, post } = setUp();
    const comments = make();
    await collect(comments);
    const { thread } = find(comments, 'first');
    const said = { body: 'more', receiver: ONE, collect: true };
    await comments.reply(thread.id, ABOUT, said);
    post.answer = { sent: false, reason: 'No answer.', unsure: true };
    await comments.sendWaiting(ONE);
    expect(comments.repeats(find(comments, 'first').thread)).toBe(3);
    await comments.retryAll(find(comments, 'first').thread);
    expect(post.calls).toHaveLength(2);
    expect(post.calls[1]).toEqual(post.calls[0]);
  });
});

const said = (body: string, receiver: Receiver | null) => ({ body, receiver });

describe('Changing a comment', () => {
  it('rejects an edit based on older words even after the cache refreshes', async () => {
    const { make } = setUp();
    const a = make();
    const b = make();
    const id = await a.start(ABOUT, ANCHOR, 'yellow', said('old', null));
    await b.store.load();
    const opened = only(b).message;
    await a.edit(id, only(a).message, ABOUT, said('saved', null));
    for (const refresh of [false, true]) {
      if (refresh) await b.store.load();
      await expect(
        b.edit(id, opened, ABOUT, said('stale', null)),
      ).rejects.toThrow('changed');
    }
    await a.store.load();
    expect(only(a).message.body).toBe('saved');
  });

  it.each(['waiting', 'refused', 'refused batch'])(
    'keeps the receipt when a stale edit follows delivery of a %s comment',
    async (kind) => {
      const { make, post } = setUp();
      const a = make();
      const b = make();
      const first = { ...said('old', ONE), collect: kind !== 'refused' };
      post.answer = { sent: false, reason: 'Closed.' };
      const id = await a.start(ABOUT, ANCHOR, 'yellow', first);
      if (kind === 'refused batch') {
        await a.reply(id, ABOUT, { ...first, body: 'more' });
        await a.sendWaiting(ONE);
      }
      if (kind !== 'waiting') await settled(a, 'failed');
      await b.store.load();
      const opened = only(b).message;
      post.answer = { sent: true, ref: 'receipt' };
      if (kind === 'waiting') await a.sendWaiting(ONE);
      else await a.retry(only(a).message);
      await expect(
        b.edit(id, opened, ABOUT, { ...first, body: 'stale' }),
      ).rejects.toThrow();
      await b.store.load();
      expect(only(b).status?.state).toBe('sent');
      expect(b.store.sends.get(only(b).message.send ?? '')?.ref).toBe(
        'receipt',
      );
      await b.sendWaiting(ONE);
      expect(post.calls).toHaveLength(kind === 'waiting' ? 1 : 2);
    },
  );

  it('is possible until a receiver may have it', async () => {
    const { make, post } = setUp();
    const comments = make();
    const edit = (from: string, to: string, receiver: Receiver | null) => {
      const { thread, message } = find(comments, from);
      return comments.edit(thread.id, message, ABOUT, said(to, receiver));
    };
    await comments.start(ABOUT, ANCHOR, 'yellow', said('kept', null));
    await edit('kept', 'still kept', null);
    expect(post.calls).toHaveLength(0);

    post.answer = { sent: false, reason: 'Closed.' };
    await edit('still kept', 'refused', ONE);
    await settled(comments, 'failed');
    post.answer = { sent: false, reason: 'No answer.', unsure: true };
    await edit('refused', 'maybe there', ONE);
    await vi.waitFor(() =>
      expect(find(comments, 'maybe there').status).toMatchObject({
        unsure: true,
      }),
    );
    expect(post.calls.map(({ body }) => body.split('\n').at(-1))).toEqual([
      'refused',
      'maybe there',
    ]);
    expect(post.calls[1]?.id).not.toBe(post.calls[0]?.id);
    await expect(edit('maybe there', 'changed', ONE)).rejects.toThrow('Reply');
  });

  it('can be brought back after a try that failed', async () => {
    const { make, files } = setUp();
    const comments = make();
    const id = await comments.start(ABOUT, ANCHOR, 'yellow', said('a', null));
    const undo = await comments.remove(id);
    const { process } = files;
    files.process = () => Promise.reject(new Error('full'));
    await expect(undo?.()).rejects.toThrow('full');
    files.process = process;
    await undo?.();
    expect(comments.store.threads(ABOUT.note)).toHaveLength(1);
  });

  it('is never undone by a repeat that was asked for before', async () => {
    const { make, post, hold } = setUp();
    const comments = make();
    post.answer = { sent: false, reason: 'Closed.' };
    const id = await comments.start(ABOUT, ANCHOR, 'yellow', said('a', ONE));
    await comments.reply(id, ABOUT, said('b', ONE));
    await vi.waitFor(() =>
      expect(find(comments, 'b').status?.state).toBe('failed'),
    );
    const release = hold();
    const { thread, message } = find(comments, 'b');
    const all = comments.retryAll(thread);
    await vi.waitFor(() => expect(post.calls).toHaveLength(3));
    await comments.edit(id, message, ABOUT, said('mine', null));
    release();
    await all;
    expect(post.calls).toHaveLength(3);
    expect(find(comments, 'mine').status).toBeNull();
  });

  it('deletes one comment or, with the last, its thread, and undoes it', async () => {
    const { make } = setUp();
    const comments = make();
    const one = said('one', null);
    const id = await comments.start(ABOUT, ANCHOR, 'yellow', one);
    await comments.reply(id, ABOUT, said('two', null));
    const bodies = () =>
      comments.store
        .threads(ABOUT.note)
        .map(({ messages }) => messages.map(({ body }) => body));
    const undo = await comments.removeMessage(
      id,
      find(comments, 'one').message,
    );
    expect(bodies()).toEqual([['two']]);
    await undo?.();
    expect(bodies()).toEqual([['one', 'two']]);
    await comments.removeMessage(id, find(comments, 'one').message);
    const back = await comments.removeMessage(
      id,
      find(comments, 'two').message,
    );
    expect(bodies()).toEqual([]);
    await back?.();
    expect(bodies()).toEqual([['two']]);
  });
});

const all = (comments: Comments) =>
  [...comments.store.notes.values()].flatMap(({ threads }) => threads);

describe('An answer', () => {
  const DONE: Answer = { state: 'done', at: '9', text: 'Tracked.' };
  it('is asked for until it is there, and kept', async () => {
    const { make, post } = setUp();
    const comments = make();
    post.answer = { sent: true, ref: 'm1' };
    await comments.start(ABOUT, ANCHOR, 'yellow', said('hi', ONE));
    await comments.start(ABOUT, ANCHOR, 'yellow', said('mine', null));
    await vi.waitFor(() =>
      expect(find(comments, 'hi').status?.state).toBe('sent'),
    );
    const asked = async (fate: typeof post.fate) => {
      post.fate = fate;
      // Simulate a later visit.
      vi.setSystemTime(Date.now() + 60_000);
      const count = await comments.look(all(comments));
      const { thread, message } = find(comments, 'hi');
      return [count, comments.answer(thread, message)?.state];
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    expect(await asked(null)).toEqual([0, undefined]);
    expect(await asked('nobody')).toEqual([0, undefined]);
    expect(await asked({ state: 'seen', at: '8' })).toEqual([0, 'seen']);
    expect(await asked(DONE)).toEqual([1, 'done']);
    expect(await asked(null)).toEqual([0, 'done']);
    vi.useRealTimers();
    expect(post.asked).toEqual(['m1', 'm1', 'm1', 'm1']);

    const next = make();
    await next.store.load();
    const { thread, message } = find(next, 'hi');
    expect(next.answer(thread, message)).toEqual({ ...DONE, name: 'One' });
    // Whoever gets the next comment knows what was said.
    await next.reply(thread.id, ABOUT, said('And now?', ONE));
    await vi.waitFor(() => expect(post.calls).toHaveLength(2));
    expect(post.calls[1]?.body).toContain('- T: hi\n- One: Tracked.');
  });

  it('without a text says how far it is, and is no answer to read', async () => {
    const { make, post } = setUp();
    const comments = make();
    post.answer = { sent: true, ref: 'm1' };
    await comments.start(ABOUT, ANCHOR, 'yellow', said('hi', ONE));
    await settled(comments, 'sent');
    vi.useFakeTimers({ toFake: ['Date'] });
    const steps: Answer[] = [
      { state: 'seen', words: 'Queued' },
      { state: 'seen', words: 'At work' },
      { state: 'done', words: 'Answered' },
      { state: 'seen', words: 'At work' },
    ];
    const heard: unknown[] = [];
    for (const step of steps) {
      post.fate = step;
      vi.setSystemTime(Date.now() + 60_000);
      const count = await comments.look(all(comments));
      const { thread, message } = only(comments);
      heard.push([count, comments.answer(thread, message)?.words]);
      expect(comments.newest(thread)).toBeNull();
    }
    vi.useRealTimers();
    expect(heard).toEqual([
      [0, 'Queued'],
      [0, 'At work'],
      [0, 'Answered'],
      [0, 'Answered'],
    ]);
  });

  it('is never replaced by an older one, nor written over a newer file', async () => {
    const { make, post, disk } = setUp();
    const comments = make();
    post.answer = { sent: true, ref: 'm1' };
    await comments.start(ABOUT, ANCHOR, 'yellow', said('hi', ONE));
    await settled(comments, 'sent');
    post.fate = DONE;
    // The sidebar and a thread open at the same time.
    const both = [comments.look(all(comments)), comments.look(all(comments))];
    expect(await Promise.all(both)).toEqual([1, 0]);
    expect(post.asked).toEqual(['m1']);

    const [file = ''] = [...disk.keys()].filter((path) => /_sent/.test(path));
    const saved = JSON.parse(disk.get(file) ?? '');
    delete saved.answer;
    const load = make();
    disk.set(file, JSON.stringify(saved));
    await load.store.load();
    disk.set(file, JSON.stringify({ ...saved, added: 'outside' }));
    expect(await load.look(all(load))).toBe(1);
    // Another window got the answer first, and this one hears less, and late.
    const late = make();
    disk.set(file, JSON.stringify(saved));
    await late.store.load();
    const final = JSON.stringify({ ...saved, added: 'outside', answer: DONE });
    disk.set(file, final);
    post.fate = { state: 'seen', at: '8' };
    expect(await late.look(all(late))).toBe(0);
    expect(JSON.parse(disk.get(file) ?? '')).toMatchObject({
      added: 'outside',
      answer: DONE,
    });
  });

  it('that is late does not replace what another window heard since', async () => {
    const { make, post, disk } = setUp();
    const comments = make();
    post.answer = { sent: true, ref: 'm1' };
    await comments.start(ABOUT, ANCHOR, 'yellow', said('hi', ONE));
    await settled(comments, 'sent');
    const [file = ''] = [...disk.keys()].filter((path) => /_sent/.test(path));
    const newer = { state: 'seen', words: 'Asks you' };
    const saved = JSON.parse(disk.get(file) ?? '');
    disk.set(file, JSON.stringify({ ...saved, answer: newer }));
    post.fate = { state: 'seen', words: 'At work' };
    await comments.look(all(comments));
    expect(JSON.parse(disk.get(file) ?? '').answer).toEqual(newer);
  });

  it('does not wait for a destination that says nothing', async () => {
    const { make, post } = setUp();
    const comments = make();
    post.answer = { sent: true, ref: 'm1' };
    const slow: Receiver = { to: 'mute', key: '1', name: 'Slow' };
    for (const body of ['1', '2', '3', '4', '5'])
      await comments.start(ABOUT, ANCHOR, 'yellow', said(body, slow));
    await comments.start(ABOUT, ANCHOR, 'yellow', said('hi', ONE));
    await vi.waitFor(() =>
      expect(find(comments, 'hi').status?.state).toBe('sent'),
    );
    post.fate = DONE;
    void comments.look(all(comments));
    await vi.waitFor(() => {
      const { thread, message } = find(comments, 'hi');
      expect(comments.answer(thread, message)?.state).toBe('done');
    });
    // A refresh asks only the one whose answers it brings.
    expect(await comments.look(all(comments), 'post')).toBe(0);
  });

  it('is new until the thread opens and again when another answer arrives', async () => {
    const { make, post } = setUp();
    const comments = make();
    post.answer = { sent: true, ref: 'm1' };
    await comments.start(ABOUT, ANCHOR, 'yellow', said('hi', ONE));
    await settled(comments, 'sent');
    vi.useFakeTimers({ toFake: ['Date'] });
    const hear = async (fate: Answer) => {
      post.fate = fate;
      vi.setSystemTime(Date.now() + 60_000);
      await comments.look(all(comments));
      return comments.news().length;
    };
    // A read receipt alone needs no attention.
    expect(await hear({ state: 'seen', words: 'At work' })).toBe(0);
    const asks = { state: 'seen', words: 'Asks', isUrgent: true } as const;
    expect(await hear(asks)).toBe(1);
    await comments.read([only(comments).thread]);
    expect(comments.news()).toEqual([]);
    expect(await hear(DONE)).toBe(1);
    vi.useRealTimers();
    // Unread status survives a restart. Resolved threads are no longer new.
    const next = make();
    await next.store.load();
    expect(next.isNew(only(next).thread)).toBe(true);
    await next.resolve([only(next).thread], true);
    expect(next.news()).toEqual([]);
  });

  it('to several comments stands once in a thread, below the last', async () => {
    const { make, post } = setUp();
    const comments = make();
    await collect(comments);
    const { thread } = find(comments, 'first');
    const more = { ...said('more', ONE), collect: true };
    await comments.reply(thread.id, ABOUT, more);
    post.answer = { sent: true, ref: 'm1' };
    await comments.sendWaiting(ONE);
    post.fate = DONE;
    // Two threads, one message: it is asked about once.
    expect(await comments.look(all(comments))).toBe(1);
    expect(post.asked).toEqual(['m1']);
    const answers = ['first', 'more', 'second'].map((body) => {
      const { thread: at, message } = find(comments, body);
      return comments.answer(at, message)?.count;
    });
    expect(answers).toEqual([undefined, 3, 3]);
  });
});

describe('A question answered on delivery', () => {
  const receiver = { ...ONE, to: 'ask' };
  const question = said('why?', receiver);
  const answer: Answer = {
    state: 'done',
    text: 'because',
    changes: [{ old: 'a', new: 'b' }],
  };

  it('saves the proposal before changing the note and keeps its answer and Undo on restart', async () => {
    const { make, destination, post, disk } = setUp();
    post.answer = { sent: true, answer };
    let saved: unknown;
    const ask: Destination = {
      ...destination,
      id: 'ask',
      direct: true,
      change: async (_note, _thread, changes) => {
        saved = JSON.parse(
          disk.get(`C/_sent/${post.calls[0]?.id}.json`) ?? '{}',
        );
        Object.assign(changes[0] ?? {}, { undo: { prefix: 'p', suffix: 's' } });
        return { moved: makeAnchor('pbs', 1, 2) };
      },
    };
    const first = make(ask);
    await first.start(ABOUT, ANCHOR, 'yellow', question);
    await vi.waitFor(() => expect(only(first).thread.moved?.quote).toBe('b'));
    expect(saved).toMatchObject({ state: 'sent', answer });
    const next = make(ask);
    await next.store.load();
    const { thread, message } = only(next);
    expect(next.isNew(thread)).toBe(true);
    expect(next.answer(thread, message)?.changes).toEqual([
      { old: 'a', new: 'b', undo: { prefix: 'p', suffix: 's' } },
    ]);
    const file = `C/_sent/${message.send}.json`;
    const data = JSON.parse(disk.get(file) ?? '{}');
    data.answer.changes[0].undo.prefix = 5;
    disk.set(file, JSON.stringify(data));
    await next.store.reload(file);
    expect(next.store.unreadable.has(file)).toBe(true);
  });

  it('leaves the note alone until the user applies one or all changes', async () => {
    const { make, destination, post, disk } = setUp();
    const three = ['a', 'b', 'c'].map((old) => ({ old, new: `${old}!` }));
    post.answer = { sent: true, answer: { ...answer, changes: three } };
    const asked: (number | string)[] = [];
    const comments = make({
      ...destination,
      id: 'ask',
      direct: true,
      change: async (_note, _thread, changes, which) => {
        // The user wants to review changes before applying them.
        if (which === undefined) return { reason: 'Not now.' };
        asked.push(which);
        // The last one is not safe to make with the others.
        const made = which === 'all' ? changes.slice(0, 2) : [changes[which]];
        for (const change of made)
          if (change) change.undo = { prefix: '', suffix: '' };
        return {};
      },
    });
    await comments.start(ABOUT, ANCHOR, 'yellow', question);
    const now = () => {
      const { thread, message } = only(comments);
      const seen = comments.answer(thread, message);
      if (!seen) throw new Error('no answer');
      const made = (seen.changes ?? []).map(({ undo }) => undo !== undefined);
      return { message, seen, made };
    };
    await settled(comments, 'sent');
    await comments.store.load();
    expect(now().made).toEqual([false, false, false]);
    expect(asked).toEqual([]);
    const { message, seen } = now();
    await expect(comments.changeAll(message, seen)).rejects.toThrow(
      '1 change not made',
    );
    expect(now().made).toEqual([true, true, false]);
    await comments.change(now().message, now().seen, 2);
    expect(now().made).toEqual([true, true, true]);
    expect(asked).toEqual(['all', 2]);
    // Another copy of the vault still shows them as open.
    await expect(comments.changeAll(message, seen)).rejects.toThrow('changed');
    expect(asked).toHaveLength(2);
    disk.delete(`C/_sent/${message.send}.json`);
    await expect(comments.changeAll(message, seen)).rejects.toThrow('missing');
  });

  it('only holds back another question in the same thread, and never collects one', async () => {
    const { make, destination, hold, post } = setUp();
    const ask = { ...destination, id: 'ask', direct: true };
    const comments = make(ask, { ...ask, id: 'other' });
    const release = hold();
    const id = await comments.start(ABOUT, null, 'yellow', question);
    await comments.reply(id, ABOUT, said('aside', null));
    const other = said('more?', { ...receiver, to: 'other' });
    await expect(comments.reply(id, ABOUT, other)).rejects.toThrow('Wait');
    await expect(
      comments.start(ABOUT, null, 'yellow', { ...question, collect: true }),
    ).rejects.toThrow('collect');
    await comments.start(ABOUT, null, 'yellow', other);
    expect(post.calls).toHaveLength(2);
    release();
    await vi.waitFor(() => expect(comments.blocked(id, receiver)).toBeNull());
  });

  it.each([
    'Stop',
    'unload',
    'delete thread',
    'delete message',
    'delete elsewhere',
  ])('drops a late answer after %s', async (action) => {
    const { make, destination, hold, post, disk } = setUp();
    const release = hold();
    let signal: AbortSignal | undefined;
    post.answer = { sent: true, answer };
    const comments = make({
      ...destination,
      id: 'ask',
      direct: true,
      deliver: (send) => {
        signal = send.signal;
        return destination.deliver(send);
      },
    });
    const id = await comments.start(ABOUT, null, 'yellow', question);
    const { message, status } = only(comments);
    expect(status?.canStop).toBe(true);
    if (action === 'Stop') comments.cancel(message);
    if (action === 'unload') comments.stop();
    if (action === 'delete elsewhere') {
      const file = comments.store.fileOf(ABOUT.note);
      disk.delete(file);
      await comments.reload(file);
    }
    if (action === 'delete thread') await comments.remove(id);
    if (action === 'delete message') {
      await comments.reply(id, ABOUT, said('keep', null));
      await comments.removeMessage(id, message);
    }
    expect(signal?.aborted).toBe(true);
    release();
    await new Promise((resolve) => setImmediate(resolve));
    const saved = JSON.parse(disk.get(`C/_sent/${message.send}.json`) ?? '{}');
    expect(saved.answer).toBeUndefined();
    expect(saved.state).toBe(action === 'unload' ? 'sending' : 'failed');
    if (action === 'Stop') {
      await comments.retry(message);
      expect(comments.isNew(only(comments).thread)).toBe(true);
    }
  });
});
