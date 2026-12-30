import { describe, expect, it } from 'vitest';

import { CommentStore } from './store.ts';
import type { Files } from './store.ts';
import type { Send, Thread } from './thread.ts';

const FOLDER = 'Comments';
const fileOf = (note: string) => `${FOLDER}/${note}.json`;

function memory(start: Record<string, string> = {}, ignoresCase = false) {
  const disk = new Map(Object.entries(start));
  /** The path as the disk has it. */
  const at = (path: string): string =>
    (ignoresCase &&
      [...disk.keys()].find(
        (one) => one.toLowerCase() === path.toLowerCase(),
      )) ||
    path;
  const read = (path: string): string => {
    const text = disk.get(at(path));
    if (text === undefined) throw new Error(`no file ${path}`);
    return text;
  };
  const files: Files = {
    exists: async (path, isExact) => disk.has(isExact ? path : at(path)),
    read: async (path) => read(path),
    write: async (path, text) => void disk.set(path, text),
    process: async (path, change) =>
      void disk.set(at(path), change(read(path))),
    readPicture: () => Promise.reject(new Error('none')),
    writePicture: async () => undefined,
    pictureAt: (path) => ({ url: path, path }),
    rename: async (from, to) => {
      const text = read(from);
      disk.delete(at(from));
      disk.set(to, text);
    },
    list: async () => [...disk.keys()],
  };
  return { disk, files };
}

const thread = (id: string): Thread => ({
  id,
  anchor: { shown: 'q', quote: 'q', prefix: '', suffix: '', repeated: false },
  color: 'yellow',
  createdAt: '2026-01-01T00:00:00Z',
  resolvedAt: null,
  messages: [],
});

const shown = ({ notes }: CommentStore) =>
  Object.fromEntries(
    [...notes].map(([note, { threads }]) => [
      note,
      threads.map(({ id }) => id).toSorted(),
    ]),
  );

describe('CommentStore', () => {
  it('keeps a change made outside and fields it does not know', async () => {
    const { disk, files } = memory();
    const store = new CommentStore(FOLDER, files, () => undefined);
    await store.update('a.md', (threads) => threads.push(thread('1')));
    const outside = JSON.parse(disk.get(fileOf('a.md')) ?? '');
    outside.threads.push({ ...thread('2'), later: 'kept' });
    outside.extra = 1;
    disk.set(fileOf('a.md'), JSON.stringify(outside));

    await store.update('a.md', (threads) => threads.push(thread('3')));
    const now = JSON.parse(disk.get(fileOf('a.md')) ?? '');
    expect(now.threads.map((entry: Thread) => entry.id)).toEqual([
      '1',
      '2',
      '3',
    ]);
    expect([now.threads[1].later, now.extra]).toEqual(['kept', 1]);
    expect(store.threads('a.md')).toHaveLength(3);
  });

  it('makes changes that come at once one after the other', async () => {
    const { files } = memory();
    const store = new CommentStore(FOLDER, files, () => undefined);
    await Promise.all(
      ['1', '2', '3'].map((id) =>
        store.update('a.md', (threads) => threads.push(thread(id))),
      ),
    );
    expect(store.threads('a.md')).toHaveLength(3);
  });

  it('never writes a file it cannot read, and names it', async () => {
    const path = fileOf('a.md');
    const { disk, files } = memory({ [path]: '{"version":2}' });
    const store = new CommentStore(FOLDER, files, () => undefined);
    await store.load();
    expect([...store.unreadable.keys()]).toEqual([path]);
    await expect(
      store.update('a.md', (threads) => threads.push(thread('1'))),
    ).rejects.toThrow();
    expect(disk.get(path)).toBe('{"version":2}');
  });

  it('refuses IDs from a file that would lead elsewhere', async () => {
    const path = fileOf('a.md');
    const message = {
      id: 'm',
      author: 'T',
      body: 'b',
      createdAt: '2026-01-01T00:00:00Z',
      send: '../../a',
    };
    const { files } = memory({
      [path]: JSON.stringify({
        version: 1,
        note: 'a.md',
        threads: [{ ...thread('1'), messages: [message] }],
      }),
      'Comments/_sent/one.json': JSON.stringify({
        version: 1,
        id: 'other',
        to: 'somewhere',
        key: 'team',
        name: 'team',
        state: 'failed',
        at: '',
        request: { body: '', pointers: [] },
      }),
    });
    const store = new CommentStore(FOLDER, files, () => undefined);
    await store.load();
    expect([store.notes.size, store.sends.size]).toEqual([0, 0]);
    expect(store.unreadable.size).toBe(2);
  });

  it('loads threads and sends, and follows a note that moves', async () => {
    const { disk, files } = memory();
    const first = new CommentStore(FOLDER, files, () => undefined);
    const send: Send = {
      version: 1,
      id: 's1',
      to: 'somewhere',
      key: 'one',
      name: 'One',
      state: 'sent',
      at: '2026-01-01T00:00:00Z',
      request: { body: 'b', more: [1] },
    };
    await first.saveSend(send);
    await first.update('a/x.md', (threads) => threads.push(thread('1')));
    await first.move('a/x.md', 'b/y.md');

    const second = new CommentStore(FOLDER, files, () => undefined);
    await second.load();
    expect(second.sends.get('s1')).toEqual(send);
    expect(second.notes.get('b/y.md')?.note).toBe('b/y.md');
    expect(disk.has(fileOf('a/x.md'))).toBe(false);
    expect(second.unreadable.size).toBe(0);
  });

  describe('shows comments on notes that moved outside Obsidian', () => {
    const MOVES = [{ from: 'a/old/', to: 'a/new/' }];
    const start = async (...notes: [note: string, ...ids: string[]][]) => {
      const { disk, files } = memory();
      const first = new CommentStore(FOLDER, files, () => undefined);
      for (const [note, ...ids] of notes)
        await first.update(note, (threads) =>
          threads.push(...ids.map((id) => thread(id))),
        );
      const store = new CommentStore(FOLDER, files, () => undefined);
      await store.follow(MOVES);
      await store.load();
      return { disk, store };
    };

    it('from the files of both paths, which stay as they are', async () => {
      const { disk, store } = await start(
        ['a/old/x.md', '1', '2'],
        ['a/old/deep/y.md', '3'],
        ['a/new/x.md', '4'],
        ['a/older/x.md', '5'],
      );
      const all = {
        'a/new/x.md': ['1', '2', '4'],
        'a/new/deep/y.md': ['3'],
        'a/older/x.md': ['5'],
      };
      const before = new Map(disk);
      expect(shown(store)).toEqual(all);
      await store.follow(MOVES);
      await store.reload(fileOf('a/old/x.md'));
      expect(shown(store)).toEqual(all);
      expect(disk).toEqual(before);
    });

    it('and changes each in the file that holds it', async () => {
      const { disk, store } = await start(
        ['a/old/x.md', '1', '2'],
        ['a/new/x.md', '4'],
      );
      await store.updateThread('1', (one) => (one.resolvedAt = 'now'));
      const restore = await store.remove('2');
      expect(shown(store)).toEqual({ 'a/new/x.md': ['1', '4'] });
      // A file that cannot be read must not stand in the way of Undo.
      const good = disk.get(fileOf('a/new/x.md')) ?? '';
      disk.set(fileOf('a/new/x.md'), 'not ours');
      await restore();
      disk.set(fileOf('a/new/x.md'), good);
      await store.updateAll('a/new/x.md', (threads) => {
        for (const one of threads) one.color = 'pink';
      });
      // The edit began before the refresh.
      await store.update('a/old/x.md', (threads) => threads.push(thread('6')));
      const held = (note: string) =>
        JSON.parse(disk.get(fileOf(note)) ?? '').threads.map(
          ({ id, resolvedAt }: Thread) => [id, resolvedAt],
        );
      expect(held('a/old/x.md')).toEqual([
        ['1', 'now'],
        ['2', null],
      ]);
      expect(held('a/new/x.md')).toEqual([
        ['4', null],
        ['6', null],
      ]);
      expect(shown(store)).toEqual({ 'a/new/x.md': ['1', '2', '4', '6'] });
      expect(store.threads('a/new/x.md').map(({ color }) => color)).toEqual([
        'pink',
        'pink',
        'pink',
        'yellow',
      ]);
    });

    it('when the folder is renamed again, or back', async () => {
      const { store } = await start(['a/old/x.md', '1'], ['a/new/x.md', '2']);
      await store.follow([
        { from: 'a/old/', to: 'a/last/' },
        { from: 'a/new/', to: 'a/last/' },
      ]);
      await store.update('a/last/x.md', (threads) => threads.push(thread('3')));
      expect(shown(store)).toEqual({ 'a/last/x.md': ['1', '2', '3'] });
      await store.follow([
        { from: 'a/last/', to: 'a/old/' },
        { from: 'a/new/', to: 'a/old/' },
      ]);
      await store.update('a/old/x.md', (threads) => threads.push(thread('4')));
      expect(shown(store)).toEqual({ 'a/old/x.md': ['1', '2', '3', '4'] });
    });

    it('and takes all along or none, also while a change is being saved', async () => {
      const { disk, store } = await start(
        ['a/old/x.md', '1'],
        ['a/new/x.md', '2'],
      );
      disk.set(fileOf('a/new/y.md'), 'not ours');
      const before = new Map(disk);
      await store.move('a/new/x.md', 'a/new/y.md');
      expect(disk).toEqual(before);
      disk.delete(fileOf('a/new/y.md'));
      await Promise.all([
        store.updateAll('a/new/x.md', (threads) => {
          for (const one of threads) one.color = 'pink';
        }),
        store.move('a/new/x.md', 'a/new/y.md'),
      ]);
      expect(shown(store)).toEqual({ 'a/new/y.md': ['1', '2'] });
      expect(store.threads('a/new/y.md').map(({ color }) => color)).toEqual([
        'pink',
        'pink',
      ]);
      await store.move('a/new/y.md', 'a/new/x.md');
      expect(shown(store)).toEqual({ 'a/new/x.md': ['1', '2'] });
    });

    it('and takes all along when it is then renamed in Obsidian', async () => {
      const { disk, store } = await start(
        ['a/old/x.md', '1'],
        ['a/new/x.md', '2'],
        ['a/old/z.md', '3'],
      );
      await store.move('a/new/x.md', 'a/new/y.md');
      const all = { 'a/new/y.md': ['1', '2'], 'a/new/z.md': ['3'] };
      expect(shown(store)).toEqual(all);
      // Comments are there already.
      await store.move('a/new/y.md', 'a/new/z.md');
      expect(shown(store)).toEqual(all);
      expect([...disk.keys()].toSorted()).toEqual(
        ['a/new/y.md', 'a/old/y.md', 'a/old/z.md'].map(fileOf),
      );
    });
  });

  it('follows a note of which only the capitals change', async () => {
    const { disk, files } = memory({}, true);
    const store = new CommentStore(FOLDER, files, () => undefined);
    await store.update('a/N.md', (threads) => threads.push(thread('1')));
    await store.move('a/N.md', 'a/n.md');
    // Obsidian tells of the comment file that was renamed just now.
    await store.reload(fileOf('a/N.md'), true);
    await store.reload(fileOf('a/n.md'));
    const again = new CommentStore(FOLDER, files, () => undefined);
    await again.load();
    for (const { notes } of [store, again]) {
      expect(notes.size).toBe(1);
      expect(notes.get('a/n.md')).toMatchObject({
        note: 'a/n.md',
        threads: [{ id: '1' }],
      });
    }
    expect([...disk.keys()]).toEqual([fileOf('a/n.md')]);
  });

  it.each([
    ['another name', 'a/N.md', 'a/other.md', false],
    ['the same letters, where case counts', 'a/N.md', 'a/n.md', false],
    ['the same letters, put there by a sync', 'a/N.md', 'a/n.md', true],
    ['the same letters in its folder', 'a/N.md', 'A/N.md', true],
  ])('leaves a file at the target alone: %s', async (...given) => {
    const [, from, to, ignoresCase] = given;
    const { disk, files } = memory({}, ignoresCase);
    const store = new CommentStore(FOLDER, files, () => undefined);
    await store.update(from, (threads) => threads.push(thread('1')));
    if (ignoresCase) disk.delete(fileOf(from));
    disk.set(fileOf(to), 'not ours');
    const before = new Map(disk);
    await store.move(from, to);
    expect(disk).toEqual(before);
  });

  it('keeps comments on a new note that has the old name', async () => {
    const { files } = memory();
    const store = new CommentStore(FOLDER, files, () => undefined);
    await store.update('a.md', (threads) => threads.push(thread('1')));
    await store.move('a.md', 'b.md');
    await store.update('a.md', (threads) => threads.push(thread('2')));
    await store.reload(fileOf('a.md'), true);
    expect(store.threads('a.md')).toHaveLength(1);
  });
});
