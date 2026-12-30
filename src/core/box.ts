// The box at the passage.
import { Component } from 'obsidian';

import type { Anchor } from './anchor.ts';
import { Conversation, drawSubject } from './conversation.ts';
import type { ConversationHost } from './conversation.ts';
import type { About } from './destination.ts';
import { afterMove } from './store.ts';
import type { Move } from './store.ts';
import { NOT_OUTSIDE } from './ui.ts';

export type Rect = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

/** What the box shows now: a thread, a passage being commented on, or nothing. */
export interface Focus {
  anchor?: Anchor;
  note?: string;
  id?: string;
}

export interface BoxHost extends ConversationHost {
  focused: (state: Focus) => void;
  /** Where the note is shown, so that the box covers nothing beside it. */
  paneOf: (note: string, doc: Document) => Rect | null;
  /** The first comment is saved. */
  started: (id: string, about: About, rect: Rect | null, doc: Document) => void;
  /** Escape closed a thread or an unsaved first comment. */
  escaped: (id: string | null) => void;
}

/** Equal passages are told apart by what stands around them. */
const placeOf = (anchor: Anchor | null): string =>
  anchor?.repeated
    ? JSON.stringify([anchor.prefix, anchor.quote, anchor.suffix])
    : (anchor?.quote ?? '');

/** What every first comment on a note is kept under, until it is saved. */
const firstOn = (note: string, suggest = false): string =>
  `${suggest ? 'suggest' : 'new'}:${note}${note.endsWith('/') ? '' : ':'}`;

/** The same controls fit in a 280 px card beside the text. */
const NARROWEST = 280;

export class Box {
  readonly #host: BoxHost;
  #panel: HTMLElement | null = null;
  #rect: Rect | null = null;
  /** Kept after it closes: its comment may still be on the way to disk. */
  #about: About | null = null;
  #isWhole = false;
  #id: string | null = null;
  #conversation: Conversation | null = null;
  #content: Component | null = null;
  #dispose: (() => void) | null = null;

  constructor(host: BoxHost) {
    this.#host = host;
  }

  /** The note it is about, while it is open. */
  get note(): string | null {
    return this.#panel && this.#about ? this.#about.note : null;
  }

  get isOpen(): boolean {
    return this.#panel !== null;
  }

  close(): void {
    if (!this.#panel) return;
    this.#host.composer.closed();
    this.#dispose?.();
    this.#dispose = null;
    this.#content?.unload();
    this.#content = null;
    this.#conversation = null;
    this.#panel?.remove();
    this.#panel = null;
    this.#host.focused({});
  }

  /** After a rename, keep writing to the note at its new path. */
  moved(from: string, to: string): void {
    if (this.#about)
      this.#about.note =
        afterMove({ from, to }, this.#about.note) ?? this.#about.note;
    this.#host.composer.moved(firstOn(from), firstOn(to));
    this.#host.composer.moved(firstOn(from, true), firstOn(to, true));
  }

  /** Notes moved outside Obsidian. Asked again at every start. */
  follow(move: Move): void {
    const now = this.#about && afterMove(move, this.#about.note);
    if (now !== null && this.isOpen) {
      this.moved(move.from, move.to);
      return;
    }
    if (this.#about && now !== null) this.#about.note = now;
    for (const suggest of [false, true])
      this.#host.composer.follow(
        firstOn(move.from, suggest),
        firstOn(move.to, suggest),
      );
  }

  #open(rect: Rect | null, doc: Document, isWhole: boolean): HTMLElement {
    this.close();
    this.#isWhole = isWhole;
    this.#id = null;
    const panel = doc.body.createEl('section', {
      cls: 'mc-box',
      attr: { role: 'dialog' }, // A label would show as a tooltip.
    });
    this.#panel = panel;
    this.#rect = rect;
    const outside = (event: MouseEvent) => {
      const target = event.targetNode;
      if (!target || panel.contains(target)) return;
      const element = target.instanceOf(Element)
        ? target
        : target.parentElement;
      if (!element?.closest(NOT_OUTSIDE)) this.close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const id = this.#id;
      event.preventDefault();
      this.close();
      this.#host.escaped(id);
    };
    doc.addEventListener('mousedown', outside);
    doc.addEventListener('keydown', escape);
    const resize = new ResizeObserver(() => this.place());
    resize.observe(panel);
    this.#dispose = () => {
      resize.disconnect();
      doc.removeEventListener('mousedown', outside);
      doc.removeEventListener('keydown', escape);
    };
    return panel;
  }

  /** Below the passage, or above it when there is more room. */
  place(): void {
    const panel = this.#panel;
    const win = panel?.ownerDocument.defaultView;
    if (!panel || !win) return;
    const pane = this.#host.paneOf(this.note ?? '', panel.ownerDocument) ?? {
      left: 0,
      right: win.innerWidth,
    };
    const room = Math.max(NARROWEST, pane.right - pane.left - 24);
    panel.setCssStyles({ maxWidth: `${room}px` });
    const { width, height } = panel.getBoundingClientRect();
    const rect = this.#rect ?? {
      left: (pane.left + pane.right - width) / 2,
      right: (pane.left + pane.right + width) / 2,
      top: win.innerHeight / 4,
      bottom: win.innerHeight / 4,
    };
    const below = win.innerHeight - rect.bottom - 22;
    const top =
      height <= below || rect.top < below
        ? Math.min(rect.bottom + 10, win.innerHeight - height - 12)
        : rect.top - height - 10;
    // For the whole note it hangs from the bubble, and stays over the note.
    const left = this.#isWhole ? rect.right - width : rect.left;
    const right = pane.right - 12 - width;
    const x = Math.max(12, Math.min(right, Math.max(pane.left + 12, left)));
    panel.setCssStyles({ left: `${x}px`, top: `${Math.max(12, top)}px` });
  }

  /** A box for the first comment on a passage, or on the whole note. */
  compose(
    about: About,
    anchor: Anchor | null,
    rect: Rect | null,
    doc: Document,
    passage?: string,
  ): void {
    const panel = this.#open(rect, doc, anchor === null);
    panel.addClass('mc-box-new');
    if (anchor) panel.addClass('mc-yellow');
    this.#about = about;
    const { comments, composer } = this.#host;
    this.#host.focused({ ...(anchor && { anchor }), note: about.note });
    if (!anchor)
      drawSubject(panel.createEl('header', { cls: 'mc-box-header' }), {
        anchor,
      });
    this.#content = new Component();
    this.#content.load();
    composer.open(panel, {
      owner: this.#content,
      get key() {
        return firstOn(about.note, !!passage) + placeOf(anchor);
      },
      ...(passage && { suggestion: { old: passage, new: passage } }),
      placeholder: anchor ? 'Add a comment…' : 'Comment on the whole note…',
      about,
      submit: async (said) => {
        const id = await comments.start(about, anchor, 'yellow', said);
        // The panel may have closed or changed during the save.
        if (this.#panel === panel) this.#host.started(id, about, rect, doc);
      },
    });
    this.place();
  }

  show(
    id: string,
    about: About,
    rect: Rect | null,
    doc: Document,
    editing: string | null = null,
  ): void {
    const found = this.#host.comments.store.find(id);
    if (!found) return;
    const { anchor, color } = found.thread;
    const panel = this.#open(rect, doc, anchor === null);
    if (anchor) panel.addClass(`mc-${color}`);
    this.#about = about;
    this.#id = id;
    this.#host.focused({ id });
    this.#conversation = new Conversation(
      this.#host,
      panel,
      id,
      about,
      () => this.close(),
      editing,
    );
    this.#content = this.#conversation;
    this.#conversation.load();
    this.place();
  }

  refresh(): void {
    this.#conversation?.refresh();
  }
}
