import { request } from 'node:http';

import { Notice } from 'obsidian';
import type { App, PluginManifest } from 'obsidian';
import { expect, it, vi } from 'vitest';

import pluginManifest from '../manifest.json';
import CommentsPlugin from './main.ts';

vi.mock('node:http', () => ({ request: vi.fn() }));

vi.mock('obsidian', () => {
  class Component {
    load(): void {}
    unload(): void {}
    register(): void {}
    registerEvent(): void {}
    registerDomEvent(): void {}
    registerInterval(): void {}
  }
  return {
    Component,
    Plugin: class extends Component {
      constructor(app: App, manifest: PluginManifest) {
        super();
        Object.assign(this, { app, manifest });
      }
    },
    PluginSettingTab: Component,
    ItemView: Component,
    FileView: Component,
    FileSystemAdapter: Component,
    MarkdownView: Component,
    Notice: vi.fn(),
    Platform: {},
    Scope: Component,
    setIcon: () => undefined,
  };
});

/** Obsidian with one note open, as far as a comment on it needs that. */
function vaultWith(note: string) {
  let active = note;
  let kept = '{}';
  const disk = new Map<string, string>();
  const events = new Map<string, (...given: unknown[]) => void>();
  const commands = new Map<string, () => unknown>();
  const ready: (() => void)[] = [];
  const on = (name: string, act: () => void) => events.set(name, act);
  const app = {
    secretStorage: { getSecret: () => null },
    keymap: { popScope() {}, pushScope() {} },
    loadLocalStorage: (): unknown => JSON.parse(kept),
    saveLocalStorage: (_: string, value: unknown) =>
      void (kept = JSON.stringify(value)),
    vault: {
      on,
      getName: () => 'Notebook',
      getFileByPath: () => null,
      adapter: {
        exists: async (path: string) => disk.has(path),
        mkdir: async () => undefined,
        write: async (path: string, text: string) => disk.set(path, text),
      },
    },
    workspace: {
      on: () => undefined,
      onLayoutReady: (act: () => void) => ready.push(act),
      getActiveFile: () => ({ path: active }),
      getActiveViewOfType: () => null,
      getLeavesOfType: () => [],
    },
  };
  const plugin = new CommentsPlugin(app as unknown as App, pluginManifest);
  Object.assign(plugin, {
    loadData: async () => null,
    addChild: (child: { onload(): void }) => child.onload(),
    addSettingTab() {},
    registerView() {},
    registerMarkdownPostProcessor() {},
    registerExtensions() {},
    addRibbonIcon() {},
    addCommand: ({ id, checkCallback }: Record<string, unknown>) =>
      commands.set(id as string, () =>
        (checkCallback as (checking: boolean) => boolean)?.(false),
      ),
    registerEditorExtension() {},
  });
  return {
    plugin,
    disk,
    drafts: () => JSON.parse(kept) as Record<string, { text: string }>,
    start: () => ready.forEach((act) => act()),
    command: (id: string) => commands.get(id)?.(),
    rename: (to: string) => {
      const from = active;
      active = to;
      events.get('rename')?.({ path: to }, from);
    },
  };
}

/** A page on which only the last field and its form hear anything. */
function page() {
  const last = { input: new EventTarget(), form: new EventTarget() };
  const choices: string[] = [];
  const target: string[] = [];
  const make = (tag?: string): object => {
    const element = Object.assign(new EventTarget(), {
      isConnected: true,
      value: '',
      children: [],
      createEl: make,
      createDiv: () => make(),
      createSpan: (options?: { cls?: string; text?: string }) => {
        if (options?.cls === 'mc-target-name' && options.text)
          target.push(options.text);
        if (options?.cls === 'mc-picker-name' && options.text)
          choices.push(options.text);
        return make();
      },
      style: { removeProperty() {} },
      getBoundingClientRect: () => ({ width: 0, height: 0 }),
      ...Object.fromEntries(
        [
          'addClass',
          'toggleClass',
          'setText',
          'setAttribute',
          'removeAttribute',
          'setCssStyles',
          'setSelectionRange',
          'empty',
          'focus',
          'remove',
        ].map((name) => [name, () => undefined]),
      ),
    });
    if (tag === 'textarea') last.input = element;
    if (tag === 'form') last.form = element;
    return Object.assign(element, { ownerDocument: document });
  };
  const document = Object.assign(new EventTarget(), {
    body: { createEl: make },
    defaultView: null,
  });
  return {
    document,
    choices,
    target,
    write: (value: string) => {
      Object.assign(last.input, { value, selectionStart: value.length });
      last.input.dispatchEvent(new Event('input'));
    },
    send: () => last.form.dispatchEvent(new Event('submit')),
  };
}

// The box stays open when the user renames the note from a dialog.
it('keeps a local draft through a rename and saves it without contacting T3', async () => {
  const { document, choices, target, write, send } = page();
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', {
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  try {
    const vault = vaultWith('a.md');
    await vault.plugin.onload();
    vault.start();
    vault.command('comment-note');
    await vi.waitFor(() => {
      write('half');
      expect(Object.keys(vault.drafts())).toEqual(['new:a.md:']);
    });
    expect(target.at(-1)).toBe('Only kept here');
    write('@');
    expect(choices).toEqual(['@t3', 'Only keep it here']);
    write('half');
    vault.rename('b.md');
    expect(vault.drafts()).toMatchObject({ 'new:b.md:': { text: 'half' } });
    write('half a comment');
    expect(Object.keys(vault.drafts())).toEqual(['new:b.md:']);
    send();
    // Also while it is being saved.
    vault.rename('c.md');
    await vi.waitFor(() =>
      expect([...vault.disk.keys()]).toEqual(['Comment Threads/c.md.json']),
    );
    expect(vault.plugin.shell.comments.waiting()).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    expect(Notice).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(vault.drafts()).toEqual({}));
  } finally {
    vi.unstubAllGlobals();
  }
});
