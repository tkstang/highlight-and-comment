import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { FileSystemAdapter } from 'obsidian';
import type { Plugin } from 'obsidian';
import { afterEach, expect, it, vi } from 'vitest';

import type { Item } from '#core/destination.ts';
import type { Thread } from '#core/thread.ts';

import { Agents } from './part.ts';

/** Chooses in the list of the settings. */
let choose: (value: string) => void = () => undefined;
vi.mock('obsidian', () => ({
  FileSystemAdapter: vi.fn(),
  MarkdownView: vi.fn(),
  Setting: class {
    setName = () => this;
    setDesc = () => this;
    setHeading = () => this;
    addText = () => this;
    addDropdown(build: (list: object) => void) {
      const list = {
        addOptions: () => list,
        setValue: () => list,
        onChange: (act: typeof choose) => (choose = act),
      };
      build(list);
      return this;
    }
  },
}));

let dir: string;
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

function installed(
  changes?: string,
  folder = mkdtempSync(path.join(tmpdir(), 'comment-')),
  vault = {},
) {
  vi.stubGlobal('window', globalThis);
  dir = folder;
  const claude = path.join(dir, 'tool');
  writeFileSync(
    claude,
    `#!${process.execPath}
const fs = require('node:fs');
fs.writeFileSync('question',fs.readFileSync(0));
console.log(JSON.stringify({structured_output:{answer:'OK',edits:[{old:'red',new:'blue'}]}}));`,
    { mode: 0o755 },
  );
  const adapter = Object.assign(Object.create(FileSystemAdapter.prototype), {
    getBasePath: () => dir,
  });
  const app = {
    vault: { adapter, ...vault },
    workspace: { getLeavesOfType: () => [] },
    loadLocalStorage: (key: string) =>
      key === 'plugin-agents'
        ? { claude, codex: path.join(dir, 'missing'), changes }
        : null,
    saveLocalStorage: () => undefined,
  };
  const agents = new Agents({
    app,
    manifest: { id: 'plugin' },
  } as unknown as Plugin);
  return agents;
}

const item: Item = {
  about: { note: 'folder/note.md', place: '', lines: [] },
  author: 'Pat',
  body: 'Is this right?',
  quote: 'the selection',
  suggestion: { old: 'red', new: 'green' },
  earlier: [
    { author: 'Pat', body: 'first' },
    { author: 'Claude', body: `${'word '.repeat(200)}last` },
  ],
};

it('offers only installed commands and waits for a choice', async () => {
  const pick = vi.fn();
  const rows = await Promise.all(
    installed().destinations.map((d) => d.rows('', item.about, pick)),
  );
  expect(rows.flat().map((row) => row.name)).toEqual(['@claude']);
  rows.flat()[0]?.pick?.();
  expect(pick).toHaveBeenCalledWith({
    to: 'claude',
    key: 'claude',
    name: 'Claude',
  });
});

it.each([
  { changes: 'never', note: 'folder/note.md', canChange: false },
  { changes: 'now', note: 'page.html', canChange: false },
  { changes: 'now', note: 'folder/note.md', canChange: true },
  { changes: 'ask', note: 'folder/note.md', canChange: true },
  // Without an explicit choice, changes require a click.
  { changes: undefined, note: 'folder/note.md', canChange: true },
])(
  'asks about $note with changes $changes and keeps only permitted edits',
  async ({ changes, note, canChange }) => {
    const [destination] = installed(changes).destinations;
    if (!destination) throw new Error('missing destination');
    expect(destination.unfinished('ask @claude', null)).toBeTruthy();
    const request = destination.prepare([
      { ...item, about: { ...item.about, note } },
    ]);
    const result = await destination.deliver({
      id: 'send',
      key: 'claude',
      request,
    });
    const text = readFileSync(path.join(dir, 'question'), 'utf8');
    for (const part of [
      note,
      'the selection',
      'Pat: Is this right?',
      'Pat: first',
      `Claude: ${'word '.repeat(200)}last`,
      'red',
      'green',
      'only read',
      canChange ? 'unique' : 'Leave edits empty',
    ])
      expect(text).toContain(part);
    if (!result.sent) throw new Error(result.reason);
    expect(result.answer?.text).toBe('OK');
    expect(result.answer?.changes).toEqual(
      canChange ? [{ old: 'red', new: 'blue' }] : undefined,
    );
  },
);

it.each([
  ['never', 'now'],
  ['ask', 'never'],
])(
  'keeps the stricter permission on retry after switching changes from %s to %s',
  async (first, second) => {
    const [before] = installed(first).destinations;
    const [after] = installed(second, dir).destinations;
    if (!before || !after) throw new Error('missing destination');
    const request = before.prepare([item]);
    const result = await after.deliver({ id: 'send', key: 'claude', request });
    if (!result.sent) throw new Error(result.reason);
    expect(result.answer?.changes).toBeUndefined();
    expect(readFileSync(path.join(dir, 'question'), 'utf8')).toContain(
      'Leave edits empty',
    );
  },
);

it.each([
  { setting: undefined, which: undefined, isMade: false },
  { setting: 'ask', which: undefined, isMade: false },
  { setting: 'ask', which: 'all', isMade: true },
  { setting: 'now', which: undefined, isMade: true },
  { setting: 'never', which: 'all', isMade: false },
  // The setting changes while the note is being read.
  { setting: 'now', which: undefined, later: 'ask', isMade: false },
] satisfies {
  setting?: string | undefined;
  which: 'all' | undefined;
  later?: string;
  isMade: boolean;
}[])(
  'respects the change setting: $setting, asked for $which, then $later',
  async ({ setting, which, later, isMade }) => {
    let text = 'a red flower';
    const agents = installed(setting, undefined, {
      getFileByPath: (file: string) => ({ path: file }),
      process: async (_file: unknown, change: (text: string) => string) => {
        if (later) choose(later);
        text = change(text);
      },
    });
    agents.showSettings({} as HTMLElement);
    const [destination] = agents.destinations;
    const thread = { anchor: null } as Thread;
    const changes = [{ old: 'red', new: 'blue' }];
    await destination?.change?.('a.md', thread, changes, which);
    expect(text).toBe(isMade ? 'a blue flower' : 'a red flower');
  },
);
