// A page of the vault in a frame that can reach nothing. No script of the page
// runs, nothing is loaded from the web, and it cannot go to another address.
// What comes out of the frame is still not believed: it is taken as numbers,
// and what they stand for is looked up in the file here.
import { Component } from 'obsidian';

import type { Anchor } from './anchor.ts';
import { bridge } from './bridge.ts';
import type { PaintedMark, ToPage } from './bridge.ts';
import {
  UNSEEN,
  anchorOn,
  placesOf,
  readHtml,
  thingIn,
  wordsIn,
} from './html.ts';
import type { Html, Part } from './html.ts';
import type { Color } from './thread.ts';

export type Rect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

export interface PageMark {
  id: string;
  from: number;
  to: number;
  look: Color | 'active';
}

export interface PageEvents {
  /** The page is there, and can be marked. */
  ready: () => void;
  selected: (anchor: Anchor | null, rect: Rect) => void;
  /** A mark was clicked or requested. Hide it if it has no position. */
  opened: (id: string, rect: Rect | null) => void;
  /** A click anywhere on the page. */
  pressed: () => void;
  /** Continue from the current selection using the keyboard. */
  tab: () => void;
  escape: () => void;
  /** Its script would show more. Some of that can be shown as if printed. */
  missing: (isOnPaper: boolean) => void;
  /** It is shown like that now. */
  printed: () => void;
}

/** As on notes. A page has its own look, so the theme does not count here. */
const COLORS_ON_PAGES: Readonly<Record<Color | 'active', string>> = {
  yellow: '234 179 8',
  green: '34 197 94',
  blue: '59 130 246',
  pink: '236 72 153',
  active: '139 92 246',
};
const HIGHLIGHTS = Object.entries(COLORS_ON_PAGES)
  .map(
    ([look, color]) =>
      `::highlight(mc-${look}){background-color:rgb(${color} / .34)}`,
  )
  .join('');
// The page's own styles follow ours. Keep them off the outline layer.
const STYLE = `${HIGHLIGHTS}
:root > mc-outlines {
  all: initial !important;
  position: absolute !important;
  left: 0 !important;
  top: 0 !important;
  z-index: 2147483647 !important;
  pointer-events: none !important;
}`;
/** Longer pages can be read, but not commented on. */
const LONGEST = 10_000_000;

/**
 * The page in two frames of ours. The rules of the outer one say where the
 * inner one may go: nowhere, so that nothing leaves in an address either.
 */
export function framed(shown: string, key: string, nonce: string): string {
  const rules = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`, // Only ours: the page cannot know it.
    "style-src 'unsafe-inline'",
    'img-src data:',
    'font-src data:',
    'media-src data:',
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
  ].join('; ');
  const policy = `<meta http-equiv="Content-Security-Policy" content="${rules}">`;
  const script = `(${bridge.toString()})(${JSON.stringify(key)}, ${JSON.stringify(UNSEEN)}, ${JSON.stringify(COLORS_ON_PAGES)})`;
  const page = `<!doctype html><meta charset="utf-8">${policy}<style>${STYLE}</style><script nonce="${nonce}">${script}</script>${shown}`;
  const inner = page.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return `<!doctype html>${policy}<style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block;overflow:hidden}</style><iframe sandbox="allow-scripts" srcdoc="${inner}"></iframe>`;
}

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

export class Page extends Component {
  readonly #parent: HTMLElement;
  readonly #html: Html;
  readonly #shown: string;
  readonly #events: PageEvents;
  #frame: HTMLIFrameElement | null = null;
  #port: MessagePort | null = null;
  /** Undefined until the page said its text, null when it is another one. */
  #places: number[] | null | undefined;
  #marks: readonly PageMark[] = [];
  #wanted: string | null = null;
  #top = 0;

  /** `shown` is the source with the pictures and styles it needs in it. */
  constructor(
    parent: HTMLElement,
    page: { source: string; shown: string; top?: number },
    events: PageEvents,
  ) {
    super();
    this.#parent = parent;
    this.#html = readHtml(page.source);
    this.#shown = page.shown;
    this.#top = page.top ?? 0;
    this.#events = events;
  }

  override onload(): void {
    const key = crypto.randomUUID();
    const frame = this.#parent.createEl('iframe', {
      cls: 'mc-page',
      attr: { sandbox: 'allow-scripts', referrerpolicy: 'no-referrer' },
    });
    this.#frame = frame;
    const win = this.#parent.ownerDocument.defaultView ?? window;
    this.registerDomEvent(
      win,
      'message',
      ({ data, ports, source }: MessageEvent<unknown>) => {
        const [port] = ports;
        const isOurs =
          source === frame.contentWindow?.[0] &&
          typeof data === 'object' &&
          data !== null &&
          'key' in data &&
          data.key === key;
        if (!isOurs || this.#port || !port) return;
        this.#port = port;
        port.addEventListener('message', (event) => this.#hear(event.data));
        port.start();
      },
    );
    this.register(() => {
      this.#port?.close();
      frame.remove();
    });
    frame.srcdoc = framed(this.#shown, key, crypto.randomUUID());
  }

  #tell(message: ToPage): void {
    this.#port?.postMessage(message);
  }

  /** The file as it was when the page was drawn. */
  get source(): string {
    return this.#html.source;
  }

  /** Nothing is selected any more: a comment took it over. */
  deselect(): void {
    this.#tell({ kind: 'deselect' });
  }

  /** The current scroll position. */
  get top(): number {
    return this.#top;
  }

  /** Toggle selection of an item without text. */
  pick(): void {
    this.#tell({ kind: 'pick' });
  }

  /** As if printed: many slides show themselves only that way. */
  print(isOn: boolean): void {
    this.#tell({ kind: 'print', isOn });
  }

  /** Goes to a mark, as soon as the page is there and has it. */
  show(id: string): void {
    this.#wanted = id;
    this.#show();
  }

  #show(): void {
    const id = this.#wanted;
    if (id === null || !this.#marks.some((mark) => mark.id === id)) return;
    if (this.#places === undefined) return;
    this.#wanted = null;
    this.#tell({ kind: 'show', id });
  }

  mark(marks: readonly PageMark[]): void {
    this.#marks = marks;
    this.#tell({
      kind: 'marks',
      marks: marks.flatMap((mark) => this.#painted(mark) ?? []),
    });
    this.#show();
  }

  #painted({ id, from, to, look }: PageMark): PaintedMark | null {
    const { tags, points } = this.#html;
    const thing = tags.findIndex((one) => one.from === from && one.to === to);
    if (thing >= 0) return { id, look, thing };
    const isInside = (place: number): boolean => {
      const point = points[place];
      return point !== undefined && point.from < to && point.to > from;
    };
    const first = this.#places?.findIndex(isInside) ?? -1;
    const last = this.#places?.findLastIndex(isInside) ?? -1;
    return first < 0 ? null : { id, look, words: [first, last + 1] };
  }

  /** Never outside the frame, whatever the page says. */
  #rect(value: unknown): Rect {
    const frame = this.#frame?.getBoundingClientRect() ?? new DOMRect();
    const given = Object(value) as Record<string, unknown>;
    const within = (
      side: keyof Rect,
      start: number,
      low: number,
      high: number,
    ) => Math.max(low, Math.min(high, start + (Number(given[side]) || 0)));
    const { left, top, right, bottom } = frame;
    return {
      left: within('left', left, left, right),
      right: within('right', left, left, right),
      top: within('top', top, top, bottom),
      bottom: within('bottom', top, top, bottom),
    };
  }

  #choose(part: Part | null, rect: unknown): void {
    const anchor = part && anchorOn(this.#html, part);
    this.#events.selected(anchor, this.#rect(rect));
  }

  #hear(data: unknown): void {
    const said = Object(data) as Record<string, unknown>;
    const { from, to, id, name, number, text } = said;
    const events = this.#events;
    switch (said['kind']) {
      case 'text':
        if (typeof text !== 'string' || text.length > LONGEST) return;
        this.#places = placesOf(this.#html, text);
        this.#tell({ kind: 'scroll', to: this.#top });
        events.ready();
        return;
      case 'selected':
        if (!isCount(from) || !isCount(to)) return;
        this.#choose(
          wordsIn(this.#html, this.#places ?? null, from, to),
          said['rect'],
        );
        return;
      case 'picked':
        if (typeof name !== 'string' || !isCount(number)) return;
        this.#choose(thingIn(this.#html, number, name), said['rect']);
        return;
      case 'opened':
        if (this.#marks.some((mark) => mark.id === id))
          events.opened(
            String(id),
            said['rect'] === undefined ? null : this.#rect(said['rect']),
          );
        return;
      case 'scrolled':
        if (isCount(said['to'])) this.#top = said['to'];
        events.selected(null, this.#rect(null));
        return;
      case 'nothing':
        events.selected(null, this.#rect(null));
        return;
      case 'pressed':
        events.pressed();
        return;
      case 'escape':
        events.escape();
        return;
      case 'tab':
        events.tab();
        return;
      case 'missing':
        events.missing(said['isOnPaper'] === true);
        return;
      case 'printed':
        events.printed();
    }
  }
}
