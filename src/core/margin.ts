import { Component, setIcon } from 'obsidian';
import type { MarkdownView } from 'obsidian';

import { Conversation, drawEnd, drawShort } from './conversation.ts';
import type { ConversationHost } from './conversation.ts';
import type { About } from './destination.ts';
import { crowd, stack } from './stack.ts';
import type { Thread } from './thread.ts';
import { NOT_OUTSIDE } from './ui.ts';
import { ago, initial } from './words.ts';

/** With less room than this, comments open in the box at the passage. */
const NARROWEST = 800;
const GAP = 8;
const TOP = 12;
/** Obsidian's own bar covers this much of the pane's end. */
const STATUS_BAR = 24;
/** Of so many on one passage, the rest are behind one line. */
const MOST = 3;

export interface MarginHost extends ConversationHost {
  isOn: () => boolean;
  /** Notes are being replaced: what is drawn says nothing about them. */
  isHeld: () => boolean;
  /** The user opened a card. It comes back as `open`. */
  show: (note: string, id: string, element: HTMLElement) => void;
  /** There is no room for the open card any more. */
  moved: (
    note: string,
    id: string,
    editing: string | null,
    doc: Document,
  ) => void;
  /** Escape closed the card. True if the cursor returned to another field. */
  escaped: (id: string) => boolean;
  /** This thread is open beside the text now, or none. */
  focused: (id: string | null) => void;
}

interface Card {
  element: HTMLElement;
  /** Its content belongs to this, and goes with it. */
  content: Component;
  conversation: Conversation | null;
  drawn: string;
}

/**
 * Cards beside the text of one reading pane, each level with its passage. They
 * are inside the element that scrolls, so they move with the text by
 * themselves. Obsidian only draws the part of a note near the screen, so only
 * passages that are drawn have a card.
 */
export class Margin extends Component {
  readonly #view: MarkdownView;
  readonly #host: MarginHost;
  readonly #cards = new Map<string, Card>();
  /** Passages whose cards are all shown. */
  readonly #unfolded = new Set<string>();
  readonly #sizes = new ResizeObserver(() => this.update());
  readonly #parts = new MutationObserver(() => this.update());
  #sizer: Element | null = null;
  #watched = new Set<Element>();
  /** Threads that can have a card now, the ones behind "2 more" included. */
  #ids = new Set<string>();
  #layer: HTMLElement | null = null;
  #scroller: HTMLElement | null = null;
  #note: string | null = null;
  #open: string | null = null;
  /** Where the open one stood last. */
  #openAt = 0;
  #openHeight = 0;
  #about: About | null = null;
  #tops: ReadonlyMap<string, number> = new Map();
  #frame = 0;

  constructor(view: MarkdownView, host: MarginHost) {
    super();
    this.#view = view;
    this.#host = host;
  }

  override onload(): void {
    const { ownerDocument } = this.#view.containerEl;
    this.registerDomEvent(ownerDocument, 'mousedown', (event) => {
      const target = event.targetNode;
      if (this.#open === null || !target?.instanceOf(Element)) return;
      const isOurs = target.closest(
        `.mc-margin, .mc-mark, .mc-count, ${NOT_OUTSIDE}`,
      );
      if (!isOurs) this.close();
    });
    this.registerDomEvent(ownerDocument, 'keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (this.#open === null) return;
      const id = this.#open;
      event.preventDefault();
      this.close();
      if (!this.#host.escaped(id))
        this.#cards.get(id)?.element.focus({ preventScroll: true });
    });
    this.update();
  }

  override onunload(): void {
    window.cancelAnimationFrame(this.#frame);
    this.#sizes.disconnect();
    this.#parts.disconnect();
    this.#clear();
    if (this.#open !== null) this.#host.focused(null);
  }

  /** The thread is shown here, or can be: there is room, and its passage. */
  has(note: string, id: string): boolean {
    this.#draw();
    return this.#note === note && this.#ids.has(id);
  }

  open(id: string, about: About): void {
    this.#about = about;
    if (this.#open === id) this.#cards.get(id)?.conversation?.focus();
    this.#setOpen(id);
    this.#bringIntoView(id);
  }

  /**
   * The bubble in the header may be clicked far below the top, and a long
   * thread may reach below the window. Its field must be seen, and its
   * beginning before that.
   */
  #bringIntoView(id: string): void {
    const element = this.#cards.get(id)?.element;
    const scroller = this.#scroller;
    if (!element || !scroller) return;
    const start = Math.max(0, (this.#tops.get(id) ?? 0) - TOP);
    const end = start + element.offsetHeight + 2 * TOP + STATUS_BAR;
    const { scrollTop, clientHeight } = scroller;
    if (scrollTop + clientHeight < end)
      scroller.scrollTop = Math.min(start, end - clientHeight);
    else if (scrollTop > start) scroller.scrollTop = start;
  }

  close(): void {
    if (this.#open === null) return;
    this.#host.composer.closed();
    this.#setOpen(null);
  }

  #setOpen(id: string | null): void {
    if (this.#open === id) return;
    this.#open = id;
    this.#openHeight = 0;
    // Cards glide on opening and stay still while scrolling.
    this.#layer?.addClass('is-moving');
    window.setTimeout(() => this.#layer?.removeClass('is-moving'), 220);
    this.#host.focused(id);
    this.#draw();
  }

  /** Something may have moved or changed. */
  update(): void {
    if (this.#host.isHeld()) return;
    window.cancelAnimationFrame(this.#frame);
    this.#frame = window.requestAnimationFrame(() => {
      if (!this.#host.isHeld()) this.#draw();
    });
  }

  #clear(): void {
    for (const id of this.#cards.keys()) this.#drop(id);
    this.#layer?.remove();
    this.#layer = null;
    this.#scroller?.removeClass('mc-has-margin');
    this.#scroller = null;
  }

  #drop(id: string): void {
    const card = this.#cards.get(id);
    if (!card) return;
    this.#cards.delete(id);
    this.#sizes.unobserve(card.element);
    this.removeChild(card.content);
    card.element.remove();
  }

  // --- Which cards, and where ------------------------------------------------

  #draw(): void {
    const note = this.#view.file?.path ?? null;
    if (note !== this.#note) {
      this.#note = note;
      this.#unfolded.clear();
      this.#clear();
    }
    const scroller = this.#view.contentEl.querySelector<HTMLElement>(
      '.markdown-reading-view > .markdown-preview-view',
    );
    const found =
      scroller && note !== null && this.#hasRoom(scroller)
        ? this.#found(scroller, note)
        : [];
    this.#ids = new Set(found.map(({ id }) => id));
    if (this.#open !== null && !this.#ids.has(this.#open)) {
      const id = this.#open;
      this.#open = null;
      this.#host.focused(null);
      // A sidebar or narrower window can force the conversation into a box.
      const isShown = scroller !== null && scroller.clientWidth > 0;
      if (note !== null && isShown && !this.#hasRoom(scroller))
        this.#host.moved(
          note,
          id,
          this.#cards.get(id)?.conversation?.editing ?? null,
          this.#view.containerEl.ownerDocument,
        );
    }
    if (!scroller || found.length === 0) {
      this.#clear();
      this.#watch(scroller);
      return;
    }
    if (this.#scroller !== scroller || !this.#layer?.isConnected) {
      if (this.#scroller) this.#clear();
      this.#scroller = scroller;
      this.#layer = scroller.createDiv({ cls: 'mc-margin' });
      // Makes room for the cards, which moves the text.
      scroller.addClass('mc-has-margin');
      this.#draw();
      return;
    }
    this.#watch(scroller);

    const { shown, more } = crowd(found, MOST, this.#open, this.#unfolded);
    const kept = new Set(shown.map(({ id }) => id));
    for (const { passage } of found)
      if (more.has(passage)) kept.add(`more:${passage}`);
    for (const id of this.#cards.keys()) if (!kept.has(id)) this.#drop(id);

    const order: { id: string; at: number }[] = [];
    shown.forEach((entry, index) => {
      this.#card(entry.thread);
      order.push({ id: entry.id, at: entry.at });
      const count = more.get(entry.passage);
      const isLast = shown[index + 1]?.passage !== entry.passage;
      if (count === undefined || !isLast) return;
      order.push({ id: this.#more(entry.passage, count), at: entry.at });
    });
    this.#tops = stack(
      order.map(({ id, at }) => ({
        id,
        at,
        height: this.#cards.get(id)?.element.offsetHeight ?? 0,
      })),
      this.#open,
      GAP,
    );
    for (const [id, top] of this.#tops)
      this.#cards.get(id)?.element.setCssStyles({
        transform: `translateY(${Math.round(top)}px)`,
      });
    this.#arrange(
      this.#layer,
      order.flatMap(({ id }) => this.#cards.get(id)?.element ?? []),
    );
    this.#followGrowth(scroller);
  }

  /** A reply or an answer makes the open card longer, and its field sinks. */
  #followGrowth(scroller: HTMLElement): void {
    const element = this.#cards.get(this.#open ?? '')?.element;
    const height = element?.offsetHeight ?? 0;
    const hasGrown = this.#openHeight > 0 && height > this.#openHeight;
    this.#openHeight = height;
    if (!element || !hasGrown || this.#open === null) return;
    const { activeElement } = element.ownerDocument;
    const top = this.#tops.get(this.#open) ?? 0;
    const { scrollTop, clientHeight } = scroller;
    // Don't scroll back to a card the user has scrolled past.
    const isInSight =
      top < scrollTop + clientHeight && top + height > scrollTop;
    if (isInSight && element.contains(activeElement))
      this.#bringIntoView(this.#open);
  }

  /** The keyboard follows the order of the text. */
  #arrange(layer: HTMLElement, order: readonly HTMLElement[]): void {
    if (order.every((element, index) => layer.children[index] === element))
      return;
    // Move the other cards around the active one. Moving it would take
    // the cursor out of its field.
    const active = layer.ownerDocument.activeElement;
    const at = order.findIndex((element) => element.contains(active));
    order.forEach((element, index) => {
      if (index < at) layer.insertBefore(element, order[at] ?? null);
      else if (index > at) layer.append(element);
    });
  }

  #hasRoom(scroller: HTMLElement): boolean {
    return this.#host.isOn() && scroller.clientWidth >= NARROWEST;
  }

  /** What changes the place of a passage: parts that come, go or grow. */
  #watch(scroller: HTMLElement | null): void {
    const sizer = scroller?.querySelector('.markdown-preview-sizer') ?? null;
    if (sizer !== this.#sizer) {
      this.#sizer = sizer;
      this.#parts.disconnect();
      if (sizer) this.#parts.observe(sizer, { childList: true });
    }
    const now = new Set<Element>(sizer?.children);
    if (scroller) now.add(scroller);
    for (const part of this.#watched)
      if (!now.has(part)) this.#sizes.unobserve(part);
    for (const part of now)
      if (!this.#watched.has(part)) this.#sizes.observe(part);
    this.#watched = now;
  }

  /** Open threads whose passage is drawn in this pane, in the text's order. */
  #found(
    scroller: HTMLElement,
    note: string,
  ): { id: string; passage: string; at: number; thread: Thread }[] {
    const start = scroller.getBoundingClientRect().top - scroller.scrollTop;
    const threads = this.#host.comments.store
      .threads(note)
      .filter(
        ({ messages, resolvedAt }) =>
          messages.length > 0 && resolvedAt === null,
      );
    const places = new Map<string, number>();
    const sizer = scroller.querySelector('.markdown-preview-sizer');
    for (const mark of sizer?.querySelectorAll<HTMLElement>(
      '.mc-commented[data-mc-thread]',
    ) ?? []) {
      const id = mark.dataset['mcThread'] ?? '';
      // Not the same note embedded in this one, nor a part that is folded.
      const rect = mark.getClientRects()[0];
      if (places.has(id) || !rect || mark.closest('.markdown-embed')) continue;
      places.set(id, rect.top - start - 4);
    }
    return threads
      .flatMap((thread) => {
        const { id } = thread;
        const anchor = thread.moved ?? thread.anchor;
        // Keep the open card and its input field in place even when the
        // passage scrolls out of sight.
        const last = id === this.#open ? this.#openAt : undefined;
        const at = anchor ? (places.get(id) ?? last) : TOP;
        if (at !== undefined && id === this.#open) this.#openAt = at;
        const passage = anchor
          ? JSON.stringify([anchor.prefix, anchor.quote, anchor.suffix])
          : '';
        return at === undefined ? [] : [{ id, passage, at, thread }];
      })
      .toSorted(
        (a, b) =>
          a.at - b.at ||
          a.passage.localeCompare(b.passage) ||
          a.thread.createdAt.localeCompare(b.thread.createdAt),
      );
  }

  // --- A card ----------------------------------------------------------------

  #add(id: string, cls: string): Card {
    const element = createDiv({ cls: `mc-margin-card ${cls}` });
    this.#layer?.append(element);
    const card: Card = {
      element,
      content: this.addChild(new Component()),
      conversation: null,
      drawn: '',
    };
    this.#cards.set(id, card);
    this.#sizes.observe(element);
    return card;
  }

  #card(thread: Thread): void {
    const { id } = thread;
    const card = this.#cards.get(id) ?? this.#add(id, `mc-${thread.color}`);
    const isOpen = this.#open === id && this.#about !== null;
    const { comments } = this.#host;
    const state = isOpen
      ? 'open'
      : JSON.stringify([
          comments.isNew(thread),
          thread.messages.map((message) => [
            message,
            comments.status(message),
            comments.answer(thread, message),
            ago(message.createdAt),
          ]),
        ]);
    if (card.drawn === state) {
      card.conversation?.refresh();
      return;
    }
    card.drawn = state;
    this.removeChild(card.content);
    card.element.empty();
    card.element.toggleClass('is-open', isOpen);
    card.conversation = null;
    card.element.tabIndex = isOpen ? -1 : 0;
    if (isOpen && this.#about) {
      card.element.setAttribute('role', 'group');
      card.conversation = new Conversation(
        this.#host,
        card.element,
        id,
        this.#about,
        () => this.close(),
      );
      card.content = this.addChild(card.conversation);
      return;
    }
    card.element.setAttribute('role', 'button');
    card.content = this.addChild(new Component());
    this.#closed(card, thread);
  }

  #closed({ element, content }: Card, thread: Thread): void {
    const { comments, show } = this.#host;
    const last = thread.messages.at(-1);
    if (!last) return;
    if (!thread.anchor) {
      const subject = element.createDiv({ cls: 'mc-whole' });
      setIcon(subject.createSpan(), 'file-text');
      subject.createSpan({ text: 'Whole note' });
    }
    const heading = element.createDiv({ cls: 'mc-message-heading' });
    heading.createSpan({ cls: 'mc-avatar', text: initial(last.author) });
    heading.createEl('strong', { text: last.author });
    heading.createEl('time', { text: ago(last.createdAt) });
    drawShort(this.#host, element, last, this.#note ?? '');
    drawEnd(element, comments, thread, true);
    const open = () => show(this.#note ?? '', thread.id, element);
    content.registerDomEvent(element, 'click', (event) => {
      const target = event.targetNode;
      if (target?.instanceOf(Element) && target.closest('a')) return;
      open();
    });
    content.registerDomEvent(element, 'keydown', (event) => {
      if (event.target !== element) return;
      const { key } = event;
      if (key === 'Enter' || key === ' ') open();
      else if (key === 'ArrowDown' || key === 'ArrowUp') {
        const sibling =
          key === 'ArrowDown'
            ? element.nextElementSibling
            : element.previousElementSibling;
        if (sibling?.instanceOf(HTMLElement)) sibling.focus();
      } else return;
      event.preventDefault();
    });
  }

  /** "2 more" below the cards of one passage. */
  #more(passage: string, count: number): string {
    const id = `more:${passage}`;
    const card = this.#cards.get(id) ?? this.#add(id, 'mc-margin-more');
    const state = String(count);
    if (card.drawn === state) return id;
    card.drawn = state;
    card.element.empty();
    const button = card.element.createEl('button', {
      cls: 'mc-text-button',
      text: `${count} more here`,
      attr: { type: 'button' },
    });
    button.addEventListener('click', () => {
      this.#unfolded.add(passage);
      this.#draw();
    });
    return id;
  }
}
