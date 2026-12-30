// Opens an HTML file of the vault as a page that can be commented on.
import { FileView, arrayBufferToBase64 } from 'obsidian';
import type { TFile, Vault, WorkspaceLeaf } from 'obsidian';

import { readHtml } from './html.ts';
import { Page } from './page.ts';
import type { PageEvents } from './page.ts';

const PICTURES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

/**
 * The file that a page names, when it is in the folder of the page or below.
 * Anything else is left alone: other folders, the web, and full paths.
 */
export function pathBeside(page: string, link: string): string | null {
  let name: string;
  try {
    name = decodeURIComponent(link.trim().replace(/[?#].*$/s, ''));
  } catch {
    return null;
  }
  const parts = name.split('/').filter((part) => part !== '.');
  const isBelow =
    name !== '' &&
    !/[:\\\0]/.test(name) &&
    parts.every((part) => part !== '' && part !== '..');
  if (!isBelow) return null;
  return [...page.split('/').slice(0, -1), ...parts].join('/');
}

const escaped = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

/**
 * The page with its pictures and styles in it, because its frame loads none.
 * Number each tag so the page can identify the one under the pointer. It
 * loses orders to look up addresses or go to another page.
 */
export async function withFiles(
  vault: Vault,
  page: string,
  source: string,
): Promise<string> {
  let result = '';
  let at = 0;
  for (const [number, tag] of readHtml(source).tags.entries()) {
    const { name, from, to, attributes } = tag;
    const valueOf = (key: string): string => attributes.get(key) ?? '';
    const link = { img: 'src', link: 'href' }[name];
    const path = link ? pathBeside(page, valueOf(link)) : null;
    const file = path === null ? null : vault.getFileByPath(path);
    const kind = file?.extension.toLowerCase() ?? '';
    const isStyle = /\bstylesheet\b/i.test(valueOf('rel'));
    if (file && name === 'link' && isStyle && kind === 'css') {
      const style = await vault.cachedRead(file);
      const media = escaped(valueOf('media'));
      result += `${source.slice(at, from)}<style${media && ` media="${media}"`}>${style.replaceAll(/<\/(?=style)/gi, '<\\/')}</style>`;
      at = to;
    } else if (
      (name === 'meta' && /^refresh$/i.test(valueOf('http-equiv').trim())) ||
      (name === 'link' &&
        /(^|\s)(dns-prefetch|preconnect)(\s|$)/i.test(valueOf('rel')))
    ) {
      result += source.slice(at, from);
      at = to;
    } else {
      // In front of what the tag says: the first of two equal ones counts.
      const start = from + 1 + name.length;
      result += `${source.slice(at, start)} data-mc="${number}"`;
      at = start;
      if (!file || name !== 'img' || !PICTURES[kind]) continue;
      const data = arrayBufferToBase64(await vault.readBinary(file));
      result += ` src="data:${PICTURES[kind]};base64,${data}"`;
    }
  }
  return result + source.slice(at);
}

type Handed = 'missing' | 'printed';
export type PageViewEvents = Omit<PageEvents, Handed>;

/**
 * A page in a pane. Obsidian asks for its type while it is still being built,
 * so that comes from a class around this one.
 */
export abstract class PageView extends FileView {
  readonly #events: (view: PageView) => PageViewEvents;
  #page: Page | null = null;
  #bar: HTMLElement | null = null;
  /** Goes up with every drawing, so that a slow one does not come last. */
  #turn = 0;

  constructor(leaf: WorkspaceLeaf, events: (view: PageView) => PageViewEvents) {
    super(leaf);
    this.#events = events;
    this.icon = 'panel-top';
  }

  get page(): Page | null {
    return this.#page;
  }

  override canAcceptExtension(extension: string): boolean {
    return /^html?$/i.test(extension);
  }

  override onload(): void {
    super.onload();
    this.addAction(
      'square-dashed-mouse-pointer',
      'Comment on a picture or a chart',
      () => this.#page?.pick(),
    );
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file === this.file) void this.#draw(this.file, true);
      }),
    );
  }

  override async onLoadFile(file: TFile): Promise<void> {
    await this.#draw(file);
  }

  override async onUnloadFile(): Promise<void> {
    this.#turn++;
    this.#clear();
  }

  #clear(): void {
    if (this.#page) this.removeChild(this.#page);
    this.#page = null;
    this.contentEl.empty();
  }

  /** On redraw after a file change, `isAgain` preserves the scroll position. */
  async #draw(file: TFile, isAgain = false): Promise<void> {
    const turn = ++this.#turn;
    const { vault } = this.app;
    const source = await vault.cachedRead(file);
    const shown = await withFiles(vault, file.path, source);
    if (turn !== this.#turn) return;
    const top = isAgain ? (this.#page?.top ?? 0) : 0;
    const isPrinted = isAgain && this.#bar?.hasClass('is-on') === true;
    this.#clear();
    this.contentEl.addClass('mc-page-view');
    this.#bar = this.contentEl.createDiv({ cls: 'mc-page-bar' });
    this.#bar.hide();
    this.#page = this.addChild(
      new Page(
        this.contentEl,
        { source, shown, top },
        {
          ...this.#events(this),
          missing: (isOnPaper) => {
            if (isOnPaper) this.#offer(isPrinted);
            else this.#say('Some of this page is missing');
          },
          printed: () => this.#offer(true, false),
        },
      ),
    );
  }

  #say(what: string): HTMLElement | null {
    const bar = this.#bar;
    bar?.empty();
    bar?.show();
    const why = ': its script does not run here.';
    bar?.createSpan({ text: `${what}${what.endsWith('.') ? '' : why}` });
    return bar;
  }

  /** Many slides show only one at a time, and need their script for the next. */
  #offer(isOn: boolean, isAsked = true): void {
    const bar = this.#say(
      isOn ? 'Shown as if printed.' : 'Much of this page is hidden',
    );
    bar?.toggleClass('is-on', isOn);
    const button = bar?.createEl('button', {
      cls: 'mc-pill',
      text: isOn ? 'As it was' : 'Show all of it',
      attr: { type: 'button' },
    });
    button?.addEventListener('click', () => this.#offer(!isOn));
    if (isAsked) this.#page?.print(isOn);
  }
}
