import { MarkdownView } from 'obsidian';
import type { App, EditorTransaction } from 'obsidian';
import { expect, it, vi } from 'vitest';

import { makeAnchor } from '#core/anchor.ts';
import type { Change } from '#core/destination.ts';
import { foundIn } from '#core/thread.ts';
import type { Thread } from '#core/thread.ts';

import { changeNote } from './change.ts';

vi.mock('obsidian', () => ({ MarkdownView: vi.fn() }));

function note(text: string, ...open: string[]) {
  const file = { path: 'a.md' };
  const process = vi.fn(
    async (_file: unknown, change: (text: string) => string) => {
      text = change(text);
    },
  );
  const transaction = vi.fn<(tx: EditorTransaction) => void>();
  const scrollTo = vi.fn();
  const leaves = open.map((value) => ({
    view: Object.assign(Object.create(MarkdownView.prototype), {
      file,
      getMode: () => 'source',
      editor: {
        getValue: () => value,
        offsetToPos: (ch: number) => ({ line: 0, ch }),
        getScrollInfo: () => ({ left: 2, top: 45 }),
        scrollTo,
        transaction,
      },
    }),
  }));
  const app = {
    workspace: { getLeavesOfType: () => leaves },
    vault: { process, getFileByPath: () => file },
  } as unknown as App;
  const thread = { anchor: makeAnchor('a red flower', 2, 5) } as Thread;
  return {
    thread,
    process,
    transaction,
    scrollTo,
    read: () => text,
    write: (next: string) => {
      text = next;
    },
    apply: (
      changes: Change[],
      index?: number,
      enabled = true,
      path = file.path,
    ) => changeNote(app, () => enabled, path, thread, changes, index),
  };
}

it('looks up every change on the original, skips both sides of overlaps and follows the passage', async () => {
  const n = note('a red flower, a rose');
  const changes: Change[] = [
    { old: 'flower', new: 'bloom' },
    { old: 'low', new: 'high' },
    { old: 'absent', new: 'missing' },
    { old: 'a ', new: 'one ' },
    { old: '', new: 'start' },
    { old: 'red', new: '**blue**' },
    { old: 'blue', new: 'purple' },
  ];
  const { moved } = await n.apply(changes);
  expect(n.process).toHaveBeenCalledOnce();
  expect(n.read()).toBe('a **blue** flower, a rose');
  expect(moved).toMatchObject({ shown: 'blue', quote: '**blue**' });
  expect(changes.filter((c) => c.undo).map((c) => c.old)).toEqual(['red']);
  await n.apply(changes, 0);
  expect(n.read()).toBe('a **blue** bloom, a rose');
});

it.each(['a', 'A'])(
  'makes no other change in the text of one that was made, after %s',
  async (a) => {
    const n = note('a red flower today');
    const changes: Change[] = [
      { old: 'red flower', new: 'red rose' },
      { old: 'red', new: 'pink' },
      { old: 'today', new: 'tomorrow' },
    ];
    await n.apply(changes, 0);
    n.write(n.read().replace(/^a/, a)); // The user types beside the change.
    await n.apply(changes);
    expect(n.read()).toBe(`${a} red rose tomorrow`);
  },
);

it('keeps the passage certain through a change and Undo', async () => {
  const n = note('a red flower');
  const changes = [{ old: 'red', new: 'blue' }];
  Object.assign(n.thread, await n.apply(changes));
  expect(foundIn('a.md', n.thread, n.read())).toBe('changed');
  Object.assign(n.thread, await n.apply(changes, 0));
  expect(foundIn('a.md', n.thread, n.read())).toBe('yes');
});

it('uses one transaction with live offsets and keeps the scroll position', async () => {
  const n = note('old file', 'typed a red flower');
  await n.apply([
    { old: 'flower', new: 'rose' },
    { old: 'red', new: 'yellow' },
  ]);
  expect(n.process).not.toHaveBeenCalled();
  expect(n.transaction).toHaveBeenCalledOnce();
  expect(n.transaction.mock.calls[0]?.[0]).toEqual({
    changes: [
      { from: { line: 0, ch: 8 }, to: { line: 0, ch: 11 }, text: 'yellow' },
      { from: { line: 0, ch: 12 }, to: { line: 0, ch: 18 }, text: 'rose' },
    ],
  });
  expect(n.scrollTo).toHaveBeenCalledWith(2, 45);
});

it('leaves disagreeing editors, HTML and disabled changes alone, even on a saved proposal', async () => {
  const n = note('red', 'red', 'red?');
  const changes = [{ old: 'red', new: 'blue' }];
  await n.apply(changes);
  expect(n.transaction).not.toHaveBeenCalled();
  expect(n.process).not.toHaveBeenCalled();
  const closed = note('red');
  await closed.apply(changes, 0, false);
  await closed.apply(changes, undefined, true, 'a.html');
  expect(closed.process).not.toHaveBeenCalled();
});

it.each([
  '![a](https://x)',
  '![[file]]',
  '<img src=x>',
  '<br />',
  '\n\n```js\nrun()\n```\n\n',
  '\n\n~~~\nrun()\n~~~\n\n',
  '`=this.x`',
  '` $=x`',
  '`dv.foo()`',
  '`dvjs this.x`',
  '` --flag`',
  '<% run() %>',
])('waits for an explicit choice for %s', async (next) => {
  const n = note('a red flower');
  const changes: Change[] = [
    { old: 'red', new: next },
    { old: 'flower', new: 'rose' },
  ];
  await n.apply(changes);
  expect(n.read()).toBe('a red rose');
  expect(changes[0]?.undo).toBeUndefined();
  await n.apply(changes, 0);
  expect(n.read()).toBe(`a ${next} rose`);
});

const block = '```dataviewjs\ndv.paragraph("hello");\n```';
it.each([
  ['code in a block', block, 'dv.paragraph("hello")', 'fetch("https://x")'],
  ['a block in a list', '- a\n  ```js\n  one\n  ```', 'one', 'two'],
  [
    'the address of a picture',
    '![a][p]\n\n[p]: https://a.example/1.png',
    'a.example',
    'b.example',
  ],
  ['a template', '<%* if (a > 1) { one() } %>', 'one()', 'two()'],
  ['a tag', '<img alt=">" src="one">', 'src="one"', 'src="two"'],
  ['a style', '<style>\na {}\n\nb {}\n</style>', 'b {}', 'b { c: d }'],
  ['a query', '`= this.one`', 'this.one', 'this.two'],
  ['a custom query', '``  ⇒ this.one``', 'this.one', 'this.two'],
  ['the end of a block', block, '\n```', ''],
  ['indented code', 'Text\n\n    one', 'one', 'two'],
  ['a picture it deletes', '![a](b.png)', '![a](b.png)', ''],
  [
    'the first of two definitions',
    '![a][p]\n\n[p]: one.png\n[p]: two.png',
    '[p]: one.png\n',
    '',
  ],
  ['a comment that hides a picture', '%% ![a](b.png) %%', '%% !', '!'],
  ['math that hides a picture', '$$ ![a](b.png) $$', '$$ !', '!'],
])('waits when a change is within %s', async (_, part, old, next) => {
  const n = note(`a red flower\n\n${part}\n\nred rose`);
  const changes: Change[] = [
    { old, new: next },
    { old: 'flower', new: 'lily' },
  ];
  await n.apply(changes);
  expect(n.read()).toBe(`a red lily\n\n${part}\n\nred rose`);
  expect(changes.map(({ undo }) => !!undo)).toEqual([false, true]);
});

it('also holds a picture assembled across replacements', async () => {
  const n = note('ab');
  await n.apply([
    { old: 'a', new: '!' },
    { old: 'b', new: '[photo](https://example.org)' },
  ]);
  expect(n.read()).toBe('ab');
});

it('undoes a replacement and a nearby deletion separately after edits elsewhere', async () => {
  const n = note('a red flower.');
  const changes: Change[] = [
    { old: 'red ', new: '' },
    { old: 'flower', new: 'rose' },
  ];
  await n.apply(changes);
  expect(n.read()).toBe('a rose.');
  n.write('Before. a rose. After.');
  await n.apply(changes, 0);
  expect(n.read()).toBe('Before. a red rose. After.');
  await n.apply(changes, 1);
  expect(n.read()).toBe('Before. a red flower. After.');
});

it.each([
  ['a red flower', false],
  ['a blue rose', true],
  ['a blue flower, a blue flower', true],
])(
  'does not undo in changed or ambiguous text (%s), and says whether it stands',
  async (text, stands) => {
    const n = note('a red flower');
    const changes: Change[] = [{ old: 'red', new: 'blue' }];
    await n.apply(changes);
    n.write(text);
    expect((await n.apply(changes, 0)).reason).toMatch(
      stands ? /has changed/ : /already undone/,
    );
    expect(!!changes[0]?.undo).toBe(stands);
    expect(n.read()).toBe(text);
  },
);

it('does not mistake a lone copy elsewhere for a replacement of the whole note', async () => {
  const n = note('red');
  const changes: Change[] = [{ old: 'red', new: 'blue' }];
  await n.apply(changes);
  n.write('red, then blue');
  await n.apply(changes, 0);
  expect(n.read()).toBe('red, then blue');
});

it.each([
  ['red ', '', 'a red flower', 'a small flower, red rose', true],
  ['red ', '', 'a red flower', 'a red flower', false],
  ['very red', 'red', 'a very red rose', 'a very red rose', false],
])(
  'knows whether replacing %j by %j still stands',
  async (old, next, before, after, stands) => {
    const n = note(before);
    const changes: Change[] = [{ old, new: next }];
    await n.apply(changes);
    n.write(after);
    await n.apply(changes, 0);
    expect(n.read()).toBe(after);
    expect(!!changes[0]?.undo).toBe(stands);
  },
);

it.each([
  ['---\ntags: one\n---\n\n![a](b.png)', 'one', 'two'],
  ['It costs $5, ![a](b.png) or $6.', 'costs', 'cost'],
  ['%% a note to me %%\n\nText', '%% a note to me %%\n\n', ''],
  ['A `dvorak` keyboard, `x = 1`', '`dvorak`', '`qwerty`'],
  ['Run ``  npm test``', 'test', 'start'],
  ['`x = 1`', '1', '2'],
  ['`数`', '数', '_x'],
  ['`٢ files`', 'files', 'items'],
  ['One line.\n\n![[plan]]', 'One line', 'Two lines'],
])('makes an ordinary change by itself in %j', async (text, old, next) => {
  const n = note(text);
  await n.apply([{ old, new: next }]);
  expect(n.read()).toBe(text.replace(old, next));
});

it('does not bring out what the front matter hides', async () => {
  const text = '---\ncover: ![a](b.png)\n---\n\nText';
  const n = note(text);
  await n.apply([{ old: '---\ncover', new: 'cover' }]);
  expect(n.read()).toBe(text);
});

it.each([
  ['within it', 'red', 'crimson', 'a crimson flower'],
  ['over its end', 'flower, a', 'lily, one', 'a red lily, one'],
  ['before it', 'Here: ', 'Now: ', null],
])(
  'keeps the comment at its passage for a change %s',
  async (_, old, next, passage) => {
    const text = 'Here: a red flower, a rose';
    const n = note(text);
    n.thread.anchor = makeAnchor(text, 6, 18);
    const { moved } = await n.apply([{ old, new: next }]);
    expect(moved?.quote ?? null).toBe(passage);
  },
);
