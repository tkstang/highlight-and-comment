// The sidebar.
import { ItemView, Menu, setIcon } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';

import type { Batch, Comments } from './comments.ts';
import { drawEnd, drawShort, drawSubject } from './conversation.ts';
import type { BodyHost } from './conversation.ts';
import { fullName } from './destination.ts';
import { canAttach } from './thread.ts';
import type { Found, Thread } from './thread.ts';
import { iconButton, pill, report } from './ui.ts';
import { ago, counted } from './words.ts';

const TABS = {
  open: 'Open',
  resolved: 'Resolved',
  failed: 'Not sent',
  highlights: 'Highlights',
} as const;
type Tab = keyof typeof TABS;

const EMPTY = {
  open: 'No open comments. Select text in a note to add one.',
  resolved: 'Nothing resolved yet.',
  highlights: 'No highlights. Select text in a note and pick a color.',
};

/** Which notes: this one, everything below a folder, or all. */
type Scope = { of: 'note' } | { of: 'folder'; path: string } | { of: 'all' };

export interface Entry {
  note: string;
  thread: Thread;
}

/** A button that another part puts in the sidebar. */
export interface Extra {
  icon: string;
  label: string;
  /** What to show before a click, as a short badge on the button
   * and a full explanation in words. */
  hint: () => { badge: string; text: string };
  isShown: () => boolean;
  /** What it is doing now, in words, or null. */
  busy: () => string | null;
  run: () => void;
}

/** The button of another part. It cannot be pressed again while it works. */
export function drawExtra(parent: HTMLElement, extra: Extra): void {
  const doing = extra.busy();
  const { badge, text } = extra.hint();
  const button = iconButton(
    parent,
    extra.icon,
    doing ?? `${extra.label}${text && `. ${text}`}`,
    'mc-extra',
    extra.run,
  );
  button.disabled = doing !== null;
  button.toggleClass('is-busy', doing !== null);
  if (doing === null && badge !== '')
    button.createSpan({ cls: 'mc-badge', text: badge });
}

export interface SidebarHost extends BodyHost {
  extras: readonly Extra[];
  nothingWaiting: string;
  attach: (note: string, thread: Thread) => Promise<void>;
  attaching: () => { text: string; cancel: () => void } | null;
  comments: Comments;
  currentNote: () => string | null;
  found: (note: string, thread: Thread) => Found;
  /** Where its passage begins, or null when it is not there. */
  placeOf: (note: string, thread: Thread) => number | null;
  titleOf: (note: string) => string;
  /** With `isByKey`, Escape returns focus to the card. */
  reveal: (note: string, thread: Thread, isByKey: boolean) => Promise<void>;
  remove: (thread: Thread) => void;
  copy: (entries: readonly Entry[]) => void;
  /** The sidebar opened. */
  opened: () => void;
  /** Starts a comment on the whole note that is open. */
  composeNote: () => void;
}

const parentOf = (path: string): string =>
  path.slice(0, Math.max(0, path.lastIndexOf('/')));
const lastOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

const barIn =
  (parent: HTMLElement) =>
  (icon: string, text: string): HTMLElement => {
    const element = parent.createDiv({ cls: 'mc-bar' });
    setIcon(element.createSpan({ cls: 'mc-bar-icon' }), icon);
    element.createSpan({ cls: 'mc-bar-text', text });
    return element;
  };

/** Its `getViewType` comes from the shell: Obsidian calls it while the view is
 * still being built, before any field is set. */
export abstract class Sidebar extends ItemView {
  readonly #host: SidebarHost;
  #scope: Scope = { of: 'note' };
  #tab: Tab = 'open';
  #query = '';
  #active: string | null = null;
  #extras: HTMLElement | null = null;
  #busy: HTMLElement | null = null;
  #scopes: HTMLElement | null = null;
  #tabs: HTMLElement | null = null;
  #waiting: HTMLElement | null = null;
  #bars: HTMLElement | null = null;
  #list: HTMLElement | null = null;
  #shown: Entry[] = [];
  #drawn = '';

  constructor(leaf: WorkspaceLeaf, host: SidebarHost) {
    super(leaf);
    this.#host = host;
  }

  override getDisplayText(): string {
    return 'Comments';
  }
  override getIcon(): string {
    return 'message-square-text';
  }

  override async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('mc-sidebar');
    const header = root.createDiv({ cls: 'mc-sidebar-header' });
    header.createEl('h3', { text: 'Comments' });
    const actions = header.createDiv({ cls: 'mc-actions' });
    this.#extras = actions.createDiv({ cls: 'mc-extras' });
    iconButton(
      actions,
      'message-square-plus',
      'Comment on the whole note',
      '',
      () => this.#host.composeNote(),
    );
    iconButton(
      actions,
      'copy',
      'Copy the comments shown here as text',
      '',
      () => this.#host.copy(this.#shown),
    );
    this.#busy = root.createDiv({ cls: 'mc-bars' });
    // Above the switches: what waits may be on any note.
    this.#waiting = root.createDiv({ cls: 'mc-bars' });
    this.#scopes = root.createDiv({
      cls: 'mc-scope',
      attr: { role: 'group' },
    });
    this.#tabs = root.createDiv({ cls: 'mc-tabs', attr: { role: 'tablist' } });
    const search = root.createDiv({ cls: 'mc-search' });
    setIcon(search.createSpan(), 'search');
    const input = search.createEl('input', {
      attr: { type: 'search', placeholder: 'Search comments' },
    });
    input.addEventListener('input', () => {
      this.#query = input.value.trim().toLowerCase();
      this.render();
    });
    this.#bars = root.createDiv({ cls: 'mc-bars' });
    this.#list = root.createDiv({ cls: 'mc-list' });
    this.#drawn = '';
    this.render();
    this.#host.opened();
  }

  focusCard(id: string): boolean {
    const card = this.#list?.querySelector<HTMLElement>(
      `[data-mc-thread="${id}"]`,
    );
    card?.focus();
    return card !== null && card !== undefined;
  }

  /** Marks the thread whose box is open, and brings its card into view. */
  setActive(id: string | null): void {
    if (this.#active === id) return;
    this.#active = id;
    for (const card of this.#list?.querySelectorAll<HTMLElement>('.mc-card') ??
      []) {
      const isActive = card.dataset['mcThread'] === id;
      card.toggleClass('is-active', isActive);
      if (isActive) card.scrollIntoView({ block: 'nearest' });
    }
  }

  #inTab(tab: Tab, { thread }: Entry): boolean {
    if (tab === 'failed') return this.#host.comments.unsent(thread);
    if (thread.resolvedAt !== null) return tab === 'resolved';
    if (thread.messages.length === 0) return tab === 'highlights';
    return tab === 'open';
  }

  #entries(): Entry[] {
    const current = this.#host.currentNote();
    const scope = this.#scope;
    const isIn = (note: string) =>
      scope.of === 'all' ||
      (scope.of === 'note'
        ? note === current
        : note.startsWith(`${scope.path}/`));
    const entries: Entry[] = [];
    for (const [note, { threads }] of this.#host.comments.store.notes)
      if (isIn(note))
        for (const thread of threads) entries.push({ note, thread });
    return entries;
  }

  #matches({ note, thread }: Entry): boolean {
    return [
      note,
      this.#host.titleOf(note),
      thread.moved?.shown ?? thread.anchor?.shown ?? 'whole note',
      ...thread.messages.flatMap((m) => [m.body, m.suggestion?.new]),
      ...thread.messages.map(
        (message) => this.#host.comments.answer(thread, message)?.text ?? '',
      ),
    ]
      .join('\n')
      .toLowerCase()
      .includes(this.#query);
  }

  /** Draws it again, unless everything it would show is there already. */
  render(): void {
    const list = this.#list;
    if (!list) return;
    const { comments } = this.#host;
    const entries = this.#entries().filter((entry) => this.#matches(entry));
    const shown = entries
      .filter((entry) => this.#inTab(this.#tab, entry))
      // As in the text: the whole note first, and what is gone at the end.
      .map((entry) => ({
        ...entry,
        at: entry.thread.anchor
          ? (this.#host.placeOf(entry.note, entry.thread) ?? Infinity)
          : -1,
      }))
      .toSorted(
        (a, b) =>
          a.note.localeCompare(b.note) ||
          (a.at === b.at ? 0 : a.at - b.at) ||
          a.thread.createdAt.localeCompare(b.thread.createdAt),
      );
    const found = new Map(
      shown.map(({ note, thread }) => [
        thread.id,
        this.#host.found(note, thread),
      ]),
    );
    const hasFailures = entries.some(({ thread }) => comments.failed(thread));
    const batches = comments.waiting();
    const news = comments.news();
    const extras = this.#host.extras.filter((extra) => extra.isShown());
    const drawn = JSON.stringify([
      extras.map((extra) => [extra.label, extra.busy(), extra.hint()]),
      this.#scope,
      this.#tab,
      this.#query,
      hasFailures,
      this.#host.currentNote(),
      Object.keys(TABS).map((tab) => this.#count(entries, tab as Tab)),
      batches.map(({ receiver, comments: all }) => [
        receiver,
        all.map(({ note, message }) => [
          note,
          this.#host.titleOf(note),
          message,
        ]),
      ]),
      news.map(({ thread }) => thread.id),
      [...comments.store.unreadable],
      shown.map(({ note, thread }) => [
        note,
        this.#host.titleOf(note),
        thread,
        found.get(thread.id),
        thread.messages.map((message) => [
          comments.status(message),
          comments.answer(thread, message),
          ago(message.createdAt),
        ]),
      ]),
    ]);
    if (drawn === this.#drawn) return;
    this.#drawn = drawn;
    this.#shown = shown;

    this.#drawScopes();
    this.#drawTabs(entries, hasFailures);
    this.#drawBars(batches, shown, found);
    this.#drawNews(news);
    this.drawExtras();

    // Someone using the keyboard stays on the same card.
    const focus = list.ownerDocument.activeElement;
    const focused = list.contains(focus)
      ? focus?.closest<HTMLElement>('.mc-card')?.dataset['mcThread']
      : undefined;
    const scroll = list.scrollTop;
    list.empty();
    if (shown.length === 0)
      list.createDiv({
        cls: 'mc-empty',
        text:
          this.#query !== ''
            ? 'Nothing matches.'
            : this.#tab === 'failed'
              ? this.#host.nothingWaiting
              : EMPTY[this.#tab],
      });
    let group = '';
    for (const { note, thread } of shown) {
      if (this.#scope.of !== 'note' && note !== group) {
        group = note;
        list.createDiv({
          cls: 'mc-group',
          text: this.#host.titleOf(note),
          attr: { 'aria-label': note },
        });
      }
      this.#card(list, note, thread, found.get(thread.id) ?? 'yes');
    }
    for (const [path, reason] of comments.store.unreadable)
      list.createDiv({
        cls: 'mc-unreadable',
        text: `${path} cannot be read, so it is left alone. ${reason}`,
      });
    list.scrollTop = scroll;
    if (focused !== undefined)
      list
        .querySelector<HTMLElement>(`[data-mc-thread="${focused}"]`)
        ?.focus({ preventScroll: true });
  }

  // --- Above the list --------------------------------------------------------

  #setScope(scope: Scope): void {
    this.#scope = scope;
    this.render();
  }

  #drawScopes(): void {
    const parent = this.#scopes;
    if (!parent) return;
    parent.empty();
    const scope = this.#scope;
    const button = (
      text: string,
      isOn: boolean,
      act: () => void,
      more = '',
    ) => {
      const element = parent.createEl('button', {
        attr: { type: 'button', 'aria-pressed': String(isOn) },
      });
      element.createSpan({ text });
      // Left out when the sidebar is narrow.
      if (more !== '') element.createSpan({ cls: 'mc-more', text: more });
      element.addEventListener('click', act);
      return element;
    };
    const note = () => this.#setScope({ of: 'note' });
    button('This', scope.of === 'note', note, 'note');
    // Keep the selection when switching notes.
    const here = parentOf(this.#host.currentNote() ?? '');
    const folder = scope.of === 'folder' ? scope.path : here;
    if (folder !== '') {
      const choose = (element: HTMLElement) => {
        const menu = new Menu();
        const levels = new Set<string>();
        for (const start of [here, folder])
          for (let at = start; at !== ''; at = parentOf(at)) levels.add(at);
        for (const path of levels)
          menu.addItem((item) =>
            item
              .setTitle(path)
              .setIcon('folder')
              .setChecked(scope.of === 'folder' && path === scope.path)
              .onClick(() => this.#setScope({ of: 'folder', path })),
          );
        const { left, bottom } = element.getBoundingClientRect();
        menu.showAtPosition({ x: left, y: bottom + 4 }, element.ownerDocument);
      };
      const element = button(lastOf(folder), scope.of === 'folder', () => {
        if (scope.of === 'folder') choose(element);
        else this.#setScope({ of: 'folder', path: folder });
      });
      element.addClass('mc-scope-folder');
      element.setAttribute(
        'aria-label',
        scope.of === 'folder'
          ? `Everything below ${folder}. Choose another folder`
          : `Everything below ${folder}`,
      );
      setIcon(element.createSpan(), 'chevron-down');
    }
    const all = () => this.#setScope({ of: 'all' });
    button('All', scope.of === 'all', all, 'notes');
  }

  #count(entries: readonly Entry[], tab: Tab): number {
    return entries.filter((entry) => this.#inTab(tab, entry)).length;
  }

  #drawTabs(entries: readonly Entry[], hasFailures: boolean): void {
    const parent = this.#tabs;
    if (!parent) return;
    parent.empty();
    for (const [tab, label] of Object.entries(TABS) as [Tab, string][]) {
      const count = this.#count(entries, tab);
      const button = parent.createEl('button', {
        text: label,
        attr: {
          type: 'button',
          role: 'tab',
          'aria-selected': String(tab === this.#tab),
        },
      });
      if (count > 0)
        button.createSpan({ cls: 'mc-tab-count', text: String(count) });
      button.toggleClass('is-warning', tab === 'failed' && hasFailures);
      button.addEventListener('click', () => {
        this.#tab = tab;
        this.render();
      });
    }
  }

  /** On its own, because it goes on while the rest is not drawn. */
  drawExtras(): void {
    this.#extras?.empty();
    this.#busy?.empty();
    const attaching = this.#host.attaching();
    if (this.#busy && attaching)
      pill(barIn(this.#busy)('link', attaching.text), 'Cancel', async () =>
        attaching.cancel(),
      );
    for (const extra of this.#host.extras) {
      if (!this.#extras || !this.#busy || !extra.isShown()) continue;
      drawExtra(this.#extras, extra);
      const doing = extra.busy();
      if (doing === null) continue;
      const bar = this.#busy.createDiv({
        cls: 'mc-bar',
        attr: { role: 'status' },
      });
      setIcon(bar.createSpan({ cls: 'mc-bar-icon is-busy' }), extra.icon);
      bar.createSpan({ cls: 'mc-bar-text', text: doing });
    }
  }

  /** What waits to be sent, and comments whose note is gone. */
  #drawBars(
    batches: readonly Batch[],
    shown: readonly Entry[],
    found: ReadonlyMap<string, Found>,
  ): void {
    const waiting = this.#waiting;
    const below = this.#bars;
    if (!waiting || !below) return;
    waiting.empty();
    below.empty();
    for (const batch of batches) this.#drawBatch(barIn(waiting), batch);
    const gone = shown.filter(
      ({ thread }) =>
        thread.resolvedAt === null && found.get(thread.id) === 'note is gone',
    );
    if (gone.length < 2) return;
    const element = barIn(below)(
      'file-x',
      `${gone.length} are on notes that are gone`,
    );
    pill(element, 'Dismiss all', () => this.#dismiss(gone));
  }

  /** Unread answers across notes, in the order the user can visit them. */
  #drawNews(news: readonly Entry[]): void {
    const [next] = news;
    if (!this.#waiting || !next) return;
    const { comments, reveal } = this.#host;
    const text = `${counted(news.length, 'thread')} with ${news.length > 1 ? 'new answers' : 'a new answer'}`;
    const element = barIn(this.#waiting)('message-square-reply', text);
    this.#waiting.prepend(element);
    pill(
      element,
      news.length > 1 ? 'Next' : 'Show',
      () => reveal(next.note, next.thread, false),
      'Go to the next new answer',
    ).addClass('is-main');
    iconButton(element, 'more-horizontal', 'More', '', (event) => {
      const menu = new Menu();
      menu.addItem((item) =>
        item
          .setTitle('Mark all as read')
          .setIcon('check-check')
          .onClick(
            () =>
              void comments
                .read(news.map(({ thread }) => thread))
                .catch(report),
          ),
      );
      menu.showAtMouseEvent(event);
    });
  }

  #drawBatch(
    bar: (icon: string, text: string) => HTMLElement,
    { receiver, comments: all }: Batch,
  ): void {
    const { comments } = this.#host;
    // They may be anywhere, whatever the list below shows.
    const name = fullName(receiver);
    const element = bar('clock', `${all.length} not sent yet, for ${name}`);
    pill(
      element,
      'Send',
      () =>
        // Use the batch shown on the button, excluding later additions.
        comments.sendWaiting(
          receiver,
          all.map(({ message }) => message),
        ),
      `Send ${counted(all.length, 'comment')} to ${name}${all.length > 1 ? ' in one message' : ''}`,
    ).addClass('is-main');
    iconButton(element, 'more-horizontal', 'More', '', (event) => {
      const menu = new Menu();
      menu.addItem((item) =>
        item
          .setTitle('Only keep them here')
          .setIcon('lock')
          .onClick(() => void comments.stopWaiting(receiver).catch(report)),
      );
      menu.showAtMouseEvent(event);
    });

    const current = this.#host.currentNote();
    if (all.every(({ note }) => note === current)) return;
    const counts = new Map<string, number>();
    for (const { note } of all) counts.set(note, (counts.get(note) ?? 0) + 1);
    element.addClass('mc-batch');
    const notes = element.createDiv({ cls: 'mc-batch-notes' });
    for (const [note, count] of counts)
      notes.createDiv({
        text: this.#host.titleOf(note) + (count > 1 ? ` (${count})` : ''),
        attr: { title: note },
      });
  }

  #dismiss(entries: readonly Entry[]): Promise<void> {
    return this.#host.comments.resolve(
      entries.map(({ thread }) => thread),
      true,
    );
  }

  // --- A thread ----------------------------------------------------------------

  #card(list: HTMLElement, note: string, thread: Thread, found: Found): void {
    const { comments } = this.#host;
    const card = list.createDiv({
      cls: `mc-card mc-${thread.color}`,
      attr: { tabindex: '0', role: 'button' },
    });
    card.dataset['mcThread'] = thread.id;
    card.toggleClass('is-active', this.#active === thread.id);
    const open = (isByKey: boolean) =>
      void this.#host.reveal(note, thread, isByKey).catch(report);
    card.addEventListener('click', (event) => {
      const target = event.targetNode;
      if (target?.instanceOf(Element) && target.closest('a')) return;
      open(false);
    });
    card.addEventListener('keydown', (event) => {
      if (event.target !== card) return;
      const { key } = event;
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        open(true);
      } else if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault();
        const cards = Array.from(
          list.querySelectorAll<HTMLElement>('.mc-card'),
        );
        const step = key === 'ArrowDown' ? 1 : -1;
        cards[cards.indexOf(card) + step]?.focus();
      }
    });

    const top = card.createDiv({ cls: 'mc-card-top' });
    // A suggestion shows the passage itself.
    if (thread.messages.at(-1)?.suggestion) top.createDiv();
    else drawSubject(top, thread);
    const actions = top.createDiv({ cls: 'mc-actions' });
    const isResolved = thread.resolvedAt !== null;
    if (isResolved || thread.messages.length > 0)
      iconButton(
        actions,
        isResolved ? 'undo-2' : 'check',
        isResolved ? 'Open again' : 'Resolve',
        'mc-resolve',
        () => void comments.resolve([thread], !isResolved).catch(report),
      );
    iconButton(actions, 'copy', 'Copy as text', '', () =>
      this.#host.copy([{ note, thread }]),
    );
    iconButton(actions, 'trash-2', 'Delete the thread here', 'mc-delete', () =>
      this.#host.remove(thread),
    );

    const last = thread.messages.at(-1);
    if (last) {
      drawShort(this.#host, card, last, note);
      drawEnd(card, comments, thread, false);
    }
    if (found === 'yes') return;
    const state = card.createDiv({ cls: 'mc-card-note' });
    state.createSpan({
      text: {
        changed: 'The text has changed since.',
        uncertain: 'This may have moved.',
        no: 'The passage is no longer in the note.',
        'note is gone': 'The note is gone.',
      }[found],
    });
    if (canAttach(found))
      pill(state, 'Attach to new text', () => this.#host.attach(note, thread));
    if (found === 'note is gone' && !isResolved)
      pill(state, 'Dismiss', () => this.#dismiss([{ note, thread }]));
  }
}
