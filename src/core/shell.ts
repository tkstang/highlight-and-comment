import {
  Component,
  FileView,
  MarkdownRenderChild,
  MarkdownView,
  Notice,
  TFile,
} from 'obsidian';
import type { App, Plugin, TAbstractFile } from 'obsidian';

import { linesAt, makeAnchor } from './anchor.ts';
import type { Anchor } from './anchor.ts';
import { partsOf, plainText } from './body.ts';
import type { Part } from './body.ts';
import { Box } from './box.ts';
import type { Focus } from './box.ts';
import { Comments } from './comments.ts';
import type { Undo } from './comments.ts';
import { Composer } from './composer.ts';
import type { ConversationHost } from './conversation.ts';
import { asText } from './copy.ts';
import type { About, Destination, Receiver } from './destination.ts';
import { Drafts } from './drafts.ts';
import { Editing } from './editing.ts';
import { filesOn } from './files.ts';
import { isEmpty, settled } from './following.ts';
import type { Span } from './following.ts';
import { isPage, isThing } from './html.ts';
import { Margin } from './margin.ts';
import type { MarginHost } from './margin.ts';
import { clearMarks, drawSection, selectedPlace } from './marks.ts';
import type { Mark, Section } from './marks.ts';
import { PageView } from './page-view.ts';
import type { PageViewEvents } from './page-view.ts';
import type { Rect } from './page.ts';
import { passageText, includeCutMarkup } from './project.ts';
import { Sidebar } from './sidebar.ts';
import type { Entry, Extra } from './sidebar.ts';
import { CommentStore } from './store.ts';
import type { Move } from './store.ts';
import { canAttach, foundIn, placeIn } from './thread.ts';
import type { Color, Found, Message, Thread } from './thread.ts';
import { Toolbar } from './toolbar.ts';
import { notify, report } from './ui.ts';
import { counted } from './words.ts';

/** Selected text, and where it stands in the source. */
interface Selected {
  note: string;
  anchor: Anchor;
  /** Null when nothing on the page is selected, only in the editor. */
  rect: DOMRect | null;
  doc: Document;
  /** The active editor and its text, including any unsaved changes. */
  writing?: { view: MarkdownView; text: string };
  /** The note's source and where the passage is in it. A page has none. */
  source?: { text: string; from: number; to: number };
}

const canSuggest = ({ note, anchor }: Selected): boolean =>
  !isPage(note) || !isThing(anchor.quote);

/** The passage as it can be replaced: with all of its bold text and links. */
function wholeAnchor({ anchor, source }: Selected): Anchor {
  if (!source) return anchor;
  const { from, to } = includeCutMarkup(source.text, source);
  if (from === source.from && to === source.to) return anchor;
  const shown = passageText(source.text.slice(from, to));
  return makeAnchor(source.text, from, to, shown);
}

export interface ShellOptions {
  /** Obsidian's name for the sidebar, different from every other plugin's. */
  viewType: string;
  /** Folder of the vault that holds all comment files. */
  folder: string;
  author: () => string;
  destinations: readonly Destination[];
  about: (note: string, text: string) => Promise<About>;
  /** Filled in for a comment on this note. */
  usual: (about: About) => Receiver | null;
  /** Where a comment stays when the note has no default receiver. */
  nobody: string;
  /** Empty state of the Not sent tab. */
  nothingWaiting: string;
  /** Whether comments stand beside the text, where there is room. */
  cards: { isOn: () => boolean; set: (isOn: boolean) => void };
  /** Running text, with links to notes for what the vault knows, such as IDs. */
  linked: (text: string) => Part[];
  /** Buttons of other parts, for the sidebar. */
  extras: readonly Extra[];
  /** A shorter name than its path, for a note without a title. */
  titleOf: (note: string) => string | null;
  /** Where notes are now that were moved outside Obsidian. */
  moves?: () => readonly Move[];
}

/** The vault's comment interface, shared by all destinations. */
export class Shell extends Component {
  readonly app: App;
  readonly store: CommentStore;
  readonly comments: Comments;
  readonly #plugin: Plugin;
  readonly #options: ShellOptions;
  readonly #toolbar = new Toolbar();
  readonly #sections = new Map<HTMLElement, Section>();
  readonly #bubbles = new Map<FileView, HTMLElement>();
  readonly #margins = new Map<MarkdownView, Margin>();
  /** Text of each note with threads, to say whether a passage is still there. */
  readonly #texts = new Map<string, string>();
  readonly #box: Box;
  readonly #marginHost: MarginHost;
  readonly #editing: Editing;
  /** Places of passages on their way to the file. */
  #settling = 0;
  #focused: Focus = {};
  #pulse: string | null = null;
  #redraw = 0;
  #isOff = false;
  /** The button that shows the sidebar, which may be closed. */
  #ribbon: HTMLElement | null = null;
  /** How many reasons there are not to draw what depends on a note's text. */
  #holds = 0;
  /** Obsidian's name for the view of a page. */
  readonly #pageType: string;
  /** What is selected in a page: its frame does not tell the document. */
  #onPage: Selected | null = null;
  #attaching: (Entry & { text: string; cancel: () => void }) | null = null;
  #notice: Notice | null = null;
  /** Increment for each request to show something. The latest wins. */
  #wish = 0;
  /** The thread opened from the sidebar with the keyboard. */
  #backTo: string | null = null;
  /** Notes being opened for a wish, which that does not end. */
  readonly #going = new Set<string>();

  constructor(plugin: Plugin, options: ShellOptions) {
    super();
    this.app = plugin.app;
    this.#plugin = plugin;
    this.#options = options;
    this.#pageType = `${options.viewType}-page`;
    const files = filesOn(plugin.app.vault.adapter);
    this.store = new CommentStore(options.folder, files, () => this.refresh());
    this.comments = new Comments(this.store, { ...options, report });
    // On this Mac only, and for this vault: a draft is no comment yet.
    const place = `${plugin.manifest.id}-drafts`;
    const drafts = new Drafts({
      read: (): unknown => plugin.app.loadLocalStorage(place),
      linked: (id) => this.store.linked(id),
      write: (value) => plugin.app.saveLocalStorage(place, value),
    });
    const host: ConversationHost = {
      app: plugin.app,
      linked: options.linked,
      comments: this.comments,
      composer: new Composer({ app: plugin.app, drafts, ...options }),
      remove: (thread) => this.#remove(thread),
      found: (note, thread) => this.#found(note, thread),
      attach: (note, thread) => this.#beginAttach(note, thread),
      removeMessage: (thread, message) => this.#remove(thread, message),
      copy: (note, thread) => void this.#copy([{ note, thread }]),
    };
    this.#box = new Box({
      ...host,
      focused: (state) => this.#focus(state),
      paneOf: (note, doc) => this.#paneOf(note, doc),
      started: (id, about, rect, doc) => {
        this.#box.close();
        // Show the box if there is no new card, unless the comment was
        // collected for later so the user can keep reading.
        const message = this.store.find(id)?.thread.messages[0];
        const waits =
          message && this.comments.status(message)?.state === 'waiting';
        if (!waits && !this.#marginWith(about.note, id))
          this.#box.show(id, about, rect, doc);
      },
      escaped: (id) => {
        if (id !== null && this.#goBack(id)) return;
        // Resume editing the note.
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (view?.getMode() === 'source') view.editor.focus();
      },
    });
    this.#editing = new Editing({
      marks: (note, text, known) => this.#marks(note, text, known),
      open: (note, id, element) => void this.#show(note, id, element),
      settle: (note, text, spans) => this.#settle(note, text, spans),
    });
    this.#marginHost = {
      ...host,
      isOn: options.cards.isOn,
      isHeld: () => this.#holds > 0,
      show: (note, id, element) => void this.#show(note, id, element),
      moved: (note, id, editing, doc) => {
        const thread = this.store.find(id)?.thread;
        const anchor = thread?.moved ?? thread?.anchor ?? null;
        void this.#ready(note, anchor).then((about) => {
          if (about) this.#box.show(id, about, null, doc, editing);
        });
      },
      escaped: (id) => this.#goBack(id),
      focused: (id) => this.#focus(id === null ? {} : { id }),
    };
  }

  override onload(): void {
    const plugin = this.#plugin;
    const { viewType } = this.#options;
    class View extends Sidebar {
      override getViewType(): string {
        return viewType;
      }
    }
    plugin.registerView(
      viewType,
      (leaf) =>
        new View(leaf, {
          app: this.app,
          linked: this.#options.linked,
          comments: this.comments,
          opened: () => void this.look().catch(report),
          extras: this.#options.extras,
          nothingWaiting: this.#options.nothingWaiting,
          currentNote: () => this.app.workspace.getActiveFile()?.path ?? null,
          found: (note, thread) => this.#found(note, thread),
          attach: (note, thread) => this.#beginAttach(note, thread),
          attaching: () => this.#attaching,
          placeOf: (note, thread) => {
            const text = this.#texts.get(note);
            return text !== undefined
              ? (placeIn(note, thread, text)?.from ?? null)
              : null;
          },
          titleOf: (note) => this.#titleOf(note),
          reveal: (note, thread, isByKey) => {
            this.#backTo = isByKey ? thread.id : null;
            return this.#reveal(note, thread);
          },
          remove: (thread) => this.#remove(thread),
          copy: (entries) => void this.#copy(entries),
          composeNote: () => void this.#composeNote(),
        }),
    );
    plugin.registerMarkdownPostProcessor((root, context) => {
      const section = { root, context, note: context.sourcePath };
      this.#sections.set(root, section);
      const child = new MarkdownRenderChild(root);
      child.register(() => {
        this.#sections.delete(root);
        clearMarks(root);
      });
      context.addChild(child);
      // Its place in the note is known only once it is on the page.
      window.requestAnimationFrame(() => this.#draw(section));
    }, 1000);

    this.#ribbon = plugin.addRibbonIcon(
      'message-square-text',
      'Comments',
      () => void this.#openSidebar().catch(report),
    );
    plugin.addCommand({
      id: 'open-sidebar',
      name: 'Open the comments sidebar',
      callback: () => void this.#openSidebar().catch(report),
    });
    plugin.addCommand({
      id: 'comment',
      name: 'Comment on the selected text',
      checkCallback: (checking) => {
        const selected = this.#selected();
        if (selected && !checking) void this.#compose(selected);
        return selected !== null;
      },
    });
    plugin.addCommand({
      id: 'suggest-edit',
      name: 'Suggest an edit to the selected text',
      checkCallback: (checking) => {
        const selected = this.#selected();
        if (!selected || !canSuggest(selected)) return false;
        if (!checking) void this.#compose(selected, true);
        return true;
      },
    });
    plugin.addCommand({
      id: 'comment-note',
      name: 'Comment on the whole note',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (file && !checking) void this.#composeNote();
        return file !== null;
      },
    });
    plugin.addCommand({
      id: 'cards',
      name: 'Show or hide comments beside the text',
      callback: () => {
        const { cards } = this.#options;
        cards.set(!cards.isOn());
        for (const margin of this.#margins.values()) margin.update();
        notify(
          cards.isOn()
            ? 'Comments stand beside the text where there is room.'
            : 'Comments open at the passage.',
        );
      },
    });
    plugin.addCommand({
      id: 'highlight',
      name: 'Highlight the selected text',
      checkCallback: (checking) => {
        const selected = this.#selected();
        if (selected && !checking) void this.#highlight(selected, 'yellow');
        return selected !== null;
      },
    });
    plugin.registerEditorExtension(this.#editing.extension);
    this.#registerPages();
    this.#watchSelection();
    this.app.workspace.onLayoutReady(() => {
      this.#watchVault();
      this.follow()
        .then(() => this.store.load())
        .then(() => this.#lookIfSeen())
        .catch(report);
      for (const leaf of this.app.workspace.getLeavesOfType('markdown'))
        if (leaf.view instanceof MarkdownView)
          leaf.view.previewMode.rerender(true);
    });
  }

  /** Shows comments and drafts on notes that were moved outside Obsidian. */
  async follow(): Promise<void> {
    // A refresh may end after the plugin was turned off, and the drafts that
    // this one knows are old then.
    if (this.#isOff) return;
    const moves = this.#options.moves?.() ?? [];
    for (const move of moves) this.#box.follow(move);
    await this.store.follow(moves);
  }

  override onunload(): void {
    this.#isOff = true;
    this.comments.stop();
    this.#notice?.hide();
    window.clearTimeout(this.#redraw);
    this.#box.close();
    this.#toolbar.hide();
    for (const { root } of this.#sections.values()) clearMarks(root);
    for (const button of this.#bubbles.values()) button.remove();
  }

  // --- What the vault says -------------------------------------------------

  #watchVault(): void {
    const { vault, workspace } = this.app;
    let isLooking = false;
    this.registerInterval(
      window.setInterval(() => {
        this.refresh(); // "5 min ago", everywhere at once.
        // An answer may arrive while the same note stays open. Wait for
        // any slow check to finish before starting another.
        if (isLooking || !activeDocument.hasFocus()) return;
        isLooking = true;
        this.look()
          .catch(report)
          .finally(() => {
            isLooking = false;
          });
      }, 60_000),
    );
    const changed = (file: TAbstractFile) => {
      this.#texts.delete(file.path);
      if (this.store.isOurs(file.path)) void this.comments.reload(file.path);
      else if (this.store.notes.has(file.path)) this.refresh();
    };
    this.registerEvent(vault.on('modify', changed));
    this.registerEvent(vault.on('create', changed));
    this.registerEvent(vault.on('delete', changed));
    this.registerEvent(
      vault.on('rename', (file, from) => {
        // An open note is not drawn again for this.
        for (const section of this.#sections.values())
          if (section.note === from) section.note = file.path;
        if (this.store.isOurs(from) || this.store.isOurs(file.path)) {
          void this.comments.reload(from, true);
          void this.comments.reload(file.path);
        } else if (this.#holds === 0) {
          // A note that a refresh puts aside leaves its comments behind.
          this.#box.moved(from, file.path);
          void this.store.move(from, file.path).catch(report);
        }
      }),
    );
    // Check immediately on returning to Obsidian.
    this.registerDomEvent(window, 'focus', () => {
      this.#lookIfSeen().catch(report);
    });
    // Going to the sidebar and back is not a change of note.
    let current = workspace.getActiveFile()?.path;
    this.registerEvent(
      workspace.on('file-open', () => {
        // The event of a note opened before may come after the newest one.
        const now = workspace.getActiveFile()?.path;
        if (now === current) return;
        current = now;
        if (!this.#going.delete(current ?? '')) this.#wish++;
        this.#toolbar.hide();
        if (this.#box.note !== current) this.#box.close();
        this.refresh();
      }),
    );
    this.registerEvent(workspace.on('layout-change', () => this.#dress()));
    // Closing the pane with the sidebar is not always a change of layout.
    this.registerEvent(
      workspace.on('resize', () => {
        this.#box.place();
        if (this.#attaching) this.#attachNotice();
      }),
    );
    this.#dress();
  }

  /** Fixed when a passage is selected: the vault may change after that. */
  async #about(note: string, anchor: Anchor | null = null): Promise<About> {
    const file = this.app.vault.getFileByPath(note);
    // Only line numbers require the text. Comments still work if a refresh
    // temporarily removes the note.
    const text =
      file && anchor
        ? await this.app.vault.cachedRead(file).catch(() => '')
        : '';
    const about = await this.#options.about(note, text);
    const at = anchor && about.hasSameLines ? linesAt(anchor, text) : null;
    return at ? { ...about, at } : about;
  }

  /** Return null if a newer request has taken over. */
  async #ready(
    note: string,
    anchor: Anchor | null,
    wish = ++this.#wish,
  ): Promise<About | null> {
    const about = await this.#about(note, anchor);
    return this.#isWanted(wish) ? about : null;
  }

  #isWanted(wish: number): boolean {
    return wish === this.#wish && !this.#isOff;
  }

  #titleOf(note: string): string {
    const file = this.app.vault.getFileByPath(note);
    const title: unknown = file
      ? this.app.metadataCache.getFileCache(file)?.frontmatter?.['title']
      : undefined;
    if (typeof title === 'string') return title;
    return this.#options.titleOf(note) ?? note.replace(/\.md$/, '');
  }

  #found(note: string, thread: Thread): Found {
    if (!this.app.vault.getFileByPath(note)) return 'note is gone';
    return foundIn(note, thread, this.#texts.get(note));
  }

  // --- Drawing -------------------------------------------------------------

  sidebarSeen(): boolean {
    return this.#sidebars().some((one) => one.containerEl.isShown());
  }

  async #lookIfSeen(): Promise<void> {
    if (this.sidebarSeen()) await this.look();
  }

  /**
   * Asks what became of all open comments, or of those to one destination, and
   * returns how many new answers there are.
   */
  look(only?: string): Promise<number> {
    const threads = [...this.store.notes.values()].flatMap((note) =>
      note.threads.filter(({ resolvedAt }) => resolvedAt === null),
    );
    return this.comments.look(threads, only);
  }

  /** The user is typing in a note or comment. */
  isTyping(): boolean {
    const at = activeDocument.hasFocus() ? activeDocument.activeElement : null;
    return !!at?.closest('input, textarea, [contenteditable="true"]');
  }

  /** New answers show on the button too: the sidebar may be closed. */
  #drawRibbon(): void {
    const count = this.comments.news().length;
    this.#ribbon?.toggleClass('mc-has-news', count > 0);
    this.#ribbon?.setAttribute(
      'aria-label',
      count > 0
        ? `Comments: ${counted(count, 'thread')} with new answers`
        : 'Comments',
    );
  }

  /**
   * While another program replaces notes, some are missing for a moment. Until
   * what it returns is called, marks, cards and the sidebar stay as they are.
   */
  hold(): () => void {
    this.#holds++;
    let isHeld = true;
    return () => {
      if (!isHeld) return;
      isHeld = false;
      this.#holds--;
      this.#texts.clear();
      this.refresh();
    };
  }

  /** Draws everything again, once for changes that come together. */
  refresh(): void {
    window.clearTimeout(this.#redraw);
    if (this.#isOff) return;
    this.#redraw = window.setTimeout(() => {
      this.#box.refresh();
      this.#drawRibbon();
      if (this.#holds > 0) {
        for (const sidebar of this.#sidebars()) sidebar.drawExtras();
        return;
      }
      void this.#readTexts().then(() => {
        if (this.#isOff) return;
        for (const section of this.#sections.values()) this.#draw(section);
        this.#dress();
        this.#editing.update();
        this.#drawPages();
        for (const sidebar of this.#sidebars()) sidebar.render();
      });
    }, 60);
  }

  /** Reads only what is new; a changed note is dropped from the map. */
  async #readTexts(): Promise<void> {
    for (const note of this.store.notes.keys()) {
      const file = this.app.vault.getFileByPath(note);
      if (!file || this.#texts.has(note)) continue;
      try {
        this.#texts.set(note, await this.app.vault.cachedRead(file));
      } catch {
        // A renewal took it away just now; its own event follows.
      }
    }
  }

  #draw(section: Section): void {
    if (this.#isOff || this.#holds > 0 || !section.root.isConnected) return;
    drawSection(
      section,
      (text) => this.#marks(section.note, text),
      (id, element) => void this.#show(section.note, id, element),
    );
    for (const margin of this.#margins.values()) margin.update();
  }

  #marks(
    note: string,
    text: string,
    known?: ReadonlyMap<string, Span>,
  ): Mark[] {
    const marks: Mark[] = [];
    // Of several on one passage, a click finds the one that is drawn last.
    for (const thread of this.store.threads(note).toReversed()) {
      const count = thread.messages.length;
      // Mark a resolved thread only while it is in view.
      const isLookedAt =
        this.#focused.id === thread.id || this.#pulse === thread.id;
      if (!thread.anchor || (thread.resolvedAt !== null && !isLookedAt))
        continue;
      const states = [
        count > 0 ? 'mc-commented' : 'mc-highlight',
        `mc-${thread.color}`,
        ...(this.#focused.id === thread.id ? ['is-active'] : []),
        ...(this.#pulse === thread.id ? ['is-pulsing'] : []),
      ];
      const span = known?.get(thread.id);
      const place =
        span && (span.isOpen || !isEmpty(span))
          ? {
              ...span,
              changed: text.slice(span.from, span.to) !== thread.anchor.quote,
            }
          : placeIn(note, thread, text);
      if (!place) continue;
      marks.push({
        id: thread.id,
        place,
        cls: [...states, ...(place.changed ? ['is-changed'] : [])].join(' '),
        ...(count > 0 && {
          badge: {
            count,
            failed: this.comments.failed(thread),
            isNew: this.comments.isNew(thread),
          },
        }),
      });
    }
    const { anchor } = this.#focused;
    const draft =
      anchor && this.#focused.note === note
        ? placeIn(note, { anchor }, text)
        : null;
    if (draft) marks.push({ id: '', place: draft, cls: 'mc-draft mc-yellow' });
    return marks;
  }

  /** Record passage positions after an edit to the note. */
  #settle(
    note: string,
    text: string,
    spans: ReadonlyMap<string, Span>,
  ): Map<string, Span> {
    const settle = ({ id, anchor, moved }: Thread) => {
      const span = spans.get(id);
      return span && anchor
        ? settled({ anchor, ...(moved && { moved }) }, text, span)
        : { span: undefined, moved };
    };
    const now = new Map(spans);
    if (this.store.threads(note).length === 0) return now;
    let isNews = this.#settling > 0; // What is being written may differ.
    for (const thread of this.store.threads(note)) {
      const { span, moved } = settle(thread);
      if (span) now.set(thread.id, span);
      if (moved !== thread.moved) isNews = true;
    }
    if (!isNews) return now;
    this.#settling++;
    this.store
      .updateAll(note, (threads) => {
        for (const thread of threads) {
          const { moved } = settle(thread);
          if (moved) thread.moved = moved;
          else delete thread.moved;
        }
      })
      .catch(report)
      .finally(() => this.#settling--);
    return now;
  }

  #sidebars(): Sidebar[] {
    return this.app.workspace
      .getLeavesOfType(this.#options.viewType)
      .map((leaf) => leaf.view)
      .filter((view) => view instanceof Sidebar);
  }

  #focus(state: Focus): void {
    const same = JSON.stringify(state) === JSON.stringify(this.#focused);
    this.#focused = state;
    if (same) return;
    for (const section of this.#sections.values()) this.#draw(section);
    this.#editing.update();
    this.#drawPages();
    for (const sidebar of this.#sidebars()) sidebar.setActive(state.id ?? null);
  }

  // --- Selecting and commenting --------------------------------------------

  #selected(): Selected | null {
    const page = this.app.workspace.getActiveViewOfType(PageView);
    if (page)
      return this.#onPage?.note === page.file?.path ? this.#onPage : null;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const selection = view?.containerEl.ownerDocument.getSelection();
    const range =
      selection && selection.toString().trim() !== ''
        ? selection.getRangeAt(0)
        : null;
    const isHere = view?.contentEl.contains(
      range?.commonAncestorContainer ?? null,
    );
    if (!view?.file) return null;
    // Something selected elsewhere is not what the editor still has selected.
    if (view.getMode() === 'source')
      return range && !isHere ? null : this.#selectedInEditor(view, range);
    if (!selection || !range || !isHere) return null;
    // From a card into the text: the comment's words would go along.
    const cards = view.contentEl.querySelectorAll('.mc-margin-card');
    if ([...cards].some((card) => range.intersectsNode(card))) return null;
    const place = selectedPlace(
      this.#sections.values(),
      view.file.path,
      view.contentEl,
      range,
    );
    if (!place) return null;
    return {
      note: view.file.path,
      anchor: makeAnchor(
        place.text,
        place.from,
        place.to,
        selection.toString(),
      ),
      rect: range.getBoundingClientRect(),
      doc: view.containerEl.ownerDocument,
      source: place,
    };
  }

  /** The editor knows the place itself. */
  #selectedInEditor(view: MarkdownView, range: Range | null): Selected | null {
    const { editor, file } = view;
    const { startContainer = null } = range ?? {};
    const element = startContainer?.instanceOf(Element)
      ? startContainer
      : startContainer?.parentElement;
    // The properties and another note shown in this one are not its text.
    if (element?.closest('.metadata-container, .markdown-embed')) return null;
    if (editor.listSelections().length > 1) return null; // Which one?
    const text = editor.getValue();
    const start = editor.posToOffset(editor.getCursor('from'));
    const quote = text.slice(start, editor.posToOffset(editor.getCursor('to')));
    if (!file || quote.trim() === '') return null;
    const from = start + quote.length - quote.trimStart().length;
    const to = start + quote.trimEnd().length;
    return {
      note: file.path,
      anchor: makeAnchor(text, from, to, passageText(text.slice(from, to))),
      rect: range?.getBoundingClientRect() ?? null,
      doc: view.containerEl.ownerDocument,
      writing: { view, text },
      source: { text, from, to },
    };
  }

  async #beginAttach(note: string, thread: Thread): Promise<void> {
    const file = this.app.vault.getFileByPath(note);
    if (!file || !canAttach(this.#found(note, thread))) return;
    this.#attaching?.cancel();
    this.#closeAll();
    this.#toolbar.hide();
    const wish = ++this.#wish;
    await this.#openNote(file);
    if (!this.#isWanted(wish)) return;
    const body = thread.messages[0]?.body || (thread.anchor?.shown ?? '');
    const words = plainText(partsOf(body)).trim().split(' ');
    const start = words.slice(0, 6).join(' ') + (words.length > 6 ? '…' : '');
    this.#attaching = {
      note,
      thread,
      text: `Select the new text for “${start}”`,
      cancel: () => {
        this.#attaching = null;
        this.#toolbar.hide();
        this.#attachNotice();
      },
    };
    this.#attachNotice();
  }

  #attachNotice(): void {
    const target = this.#attaching;
    if (target && !this.#canAttach(target)) return target.cancel();
    if (target && !this.sidebarSeen()) {
      if (this.#notice) return;
      const content = createFragment((fragment) => {
        fragment.createSpan({ text: `${target.text} ` });
        const button = fragment.createEl('button', { text: 'Cancel' });
        button.addEventListener('click', target.cancel);
      });
      this.#notice = new Notice(content, 0);
    } else {
      this.#notice?.hide();
      this.#notice = null;
    }
    for (const sidebar of this.#sidebars()) sidebar.drawExtras();
  }

  #canAttach({ note, thread }: Entry): boolean {
    const now = this.store.find(thread.id);
    return (
      now?.note === note &&
      now.thread.resolvedAt === thread.resolvedAt &&
      !!this.app.vault.getFileByPath(note)
    );
  }

  async #attach({ note, writing, anchor, doc }: Selected): Promise<void> {
    const target = this.#attaching;
    if (!target || target.note !== note) return;
    if (writing && !(await this.#save(note, writing))) return;
    const { thread } = target;
    if (target !== this.#attaching || !this.#canAttach(target)) return;
    const undo = await this.comments.attach(thread, anchor);
    target.cancel();
    this.#deselect(doc);
    this.#editing.update(thread.id);
    if (thread.resolvedAt !== null) this.#pulseFor(thread.id);
    this.#offer(async () => {
      await undo();
      this.#editing.update(thread.id);
    }, 'Attached to new text.');
  }

  /** The toolbar for the current selection, if any. */
  #showBar(selected: Selected | null): void {
    if (!selected?.rect) {
      this.#toolbar.hide();
      return;
    }
    if (this.#attaching) {
      if (this.#attaching.note !== selected.note) return this.#toolbar.hide();
      return this.#toolbar.show(selected.rect, selected.doc, {
        attach: () => void this.#attach(selected).catch(report),
      });
    }
    this.#toolbar.show(selected.rect, selected.doc, {
      comment: () => void this.#compose(selected),
      ...(canSuggest(selected) && {
        suggest: () => void this.#compose(selected, true),
      }),
      highlight: (color) => void this.#highlight(selected, color),
    });
  }

  #watchSelection(): void {
    let timer = 0;
    let isDown = false;
    let isByMouse = false;
    this.register(() => window.clearTimeout(timer));
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (isDown) return;
        const selected = this.#box.isOpen ? null : this.#selected();
        // A toolbar for every keyboard selection would interrupt typing.
        const writing = selected?.writing && !isByMouse && !this.#attaching;
        this.#showBar(writing ? null : selected);
      }, 120);
    };
    const watch = (doc: Document) => {
      const escape = (event: KeyboardEvent) => {
        if (event.key === 'Escape') this.#attaching?.cancel();
      };
      this.registerDomEvent(doc, 'keydown', escape, true);
      this.registerDomEvent(doc, 'keydown', (event) => {
        isByMouse = false;
        // From the selected text into the bar; in the editor, Tab indents.
        const { key, shiftKey, altKey, ctrlKey, metaKey } = event;
        const isTab = key === 'Tab' && !shiftKey && !altKey;
        if (!isTab || ctrlKey || metaKey || event.defaultPrevented) return;
        const selected = this.#selected();
        if (selected?.doc !== doc || selected.writing) return;
        if (this.#toolbar.focus()) event.preventDefault();
      });
      this.registerDomEvent(doc, 'mousedown', () => {
        isDown = true;
        isByMouse = true;
        this.#onPage = null; // Not in a page: those clicks come from its frame.
      });
      this.registerDomEvent(doc, 'mouseup', () => {
        isDown = false;
        update();
      });
      this.registerDomEvent(doc, 'selectionchange', update);
      this.registerDomEvent(doc, 'scroll', () => this.#toolbar.hide(), true);
    };
    watch(document);
    this.registerEvent(
      this.app.workspace.on('window-open', (win) => watch(win.doc)),
    );
  }

  async #compose(selected: Selected, suggest = false): Promise<void> {
    this.#toolbar.hide();
    const { note, rect, doc, writing } = selected;
    const anchor = suggest ? wholeAnchor(selected) : selected.anchor;
    const wish = ++this.#wish;
    if (writing && !(await this.#save(note, writing))) return;
    const about = this.#isWanted(wish)
      ? await this.#ready(note, anchor, wish)
      : null;
    if (!about) return;
    // Keep the editor selection so typing can continue there.
    if (!writing) this.#deselect(doc);
    this.#closeAll();
    const passage = isPage(note) ? anchor.shown : anchor.quote;
    this.#box.compose(about, anchor, rect, doc, suggest ? passage : undefined);
  }

  /**
   * Whoever gets the comment may read the file, and it must say the same. False
   * when it does not, or when the view shows another note by now.
   */
  async #save(
    note: string,
    { view, text }: { view: MarkdownView; text: string },
  ): Promise<boolean> {
    const { file } = view;
    try {
      if (file?.path !== note) return false;
      if ((await this.app.vault.cachedRead(file)) === text) return true;
      if (view.file !== file) return false;
      await view.save();
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  }

  async #highlight(
    { note, anchor, doc }: Selected,
    color: Color,
  ): Promise<void> {
    this.#toolbar.hide();
    this.#deselect(doc);
    const about = await this.#about(note);
    await this.comments.start(about, anchor, color).catch(report);
  }

  #closeAll(except: Margin | null = null): void {
    for (const margin of this.#margins.values())
      if (margin !== except) margin.close();
    this.#box.close();
  }

  /** Prefer the pane clicked in over the active pane when locating a card. */
  #marginWith(
    note: string,
    id: string,
    element: HTMLElement | null = null,
  ): Margin | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    const panes = [...this.#margins].toSorted(
      ([a], [b]) => Number(b === active) - Number(a === active),
    );
    for (const [view, margin] of panes) {
      if (element && !view.containerEl.contains(element)) continue;
      if (margin.has(note, id)) return margin;
    }
    return null;
  }

  async #show(
    note: string,
    id: string,
    element: HTMLElement | null,
    given?: number,
    at?: Rect | null,
  ): Promise<void> {
    if (given === undefined) this.#backTo = null; // Not from the sidebar.
    const wish = given ?? ++this.#wish;
    const opened = this.store.find(id)?.thread;
    if (opened) this.comments.look([opened]).catch(report);
    // Drawing again replaces the element, so its place is read at once.
    const rect = element?.getBoundingClientRect() ?? at ?? null;
    // Without a place in the text, at least in the window of the note.
    const { view } = this.app.workspace.getMostRecentLeaf() ?? {};
    const doc = (element ?? view?.containerEl)?.ownerDocument ?? document;
    const anchor = opened?.moved ?? opened?.anchor ?? null;
    const about = await this.#ready(note, anchor, wish);
    if (!about) return;
    const margin = this.#marginWith(note, id, element);
    // Only one thread is open, beside the text or in the box.
    this.#closeAll(margin);
    if (margin) margin.open(id, about);
    else this.#box.show(id, about, rect, doc);
  }

  // --- The whole note --------------------------------------------------------

  /** Gives each open note its bubble and its cards. */
  #dress(): void {
    if (this.#attaching) this.#attachNotice();
    const views = this.app.workspace
      .getLeavesOfType('markdown')
      .map(({ view }) => view)
      .filter((view) => view instanceof MarkdownView);
    for (const [view, margin] of this.#margins)
      if (!views.includes(view)) {
        this.#margins.delete(view);
        this.removeChild(margin);
      }
    for (const view of views) {
      const margin = this.#margins.get(view);
      if (margin) margin.update();
      else
        this.#margins.set(
          view,
          this.addChild(new Margin(view, this.#marginHost)),
        );
    }
    this.#addBubbles([...views, ...this.#pageViews()]);
  }

  /** A speech bubble in the header of each note, with the count of comments. */
  #addBubbles(views: readonly FileView[]): void {
    for (const [view, button] of this.#bubbles)
      if (!views.includes(view)) {
        button.remove();
        this.#bubbles.delete(view);
      }
    for (const view of views) {
      let button = this.#bubbles.get(view);
      if (!button) {
        const bubble = view.addAction('message-square', '', () => {
          if (view.file) void this.#openWhole(view.file.path, bubble);
        });
        button = bubble;
        button.addClass('mc-bubble');
        this.#bubbles.set(view, button);
      }
      const count = view.file ? this.#whole(view.file.path).length : 0;
      if (count > 0) button.dataset['mcCount'] = String(count);
      else delete button.dataset['mcCount'];
      button.setAttribute(
        'aria-label',
        count > 0
          ? `${counted(count, 'comment')} on the whole note`
          : 'Comment on the whole note',
      );
    }
  }

  /** Open threads on the whole note, the newest last. */
  #whole(note: string): Thread[] {
    return this.store
      .threads(note)
      .filter(({ anchor, resolvedAt }) => !anchor && resolvedAt === null);
  }

  /** The thread that is there, or a new one. */
  async #openWhole(note: string, bubble: HTMLElement): Promise<void> {
    const last = this.#whole(note).at(-1);
    if (last) await this.#show(note, last.id, bubble);
    else await this.#composeNote(note, bubble);
  }

  /** Where the window shows the note, even when opened from the sidebar. */
  #paneOf(note: string, doc: Document): DOMRect | null {
    const active = this.app.workspace.getActiveViewOfType(FileView);
    const shown = [...this.#bubbles.keys()].filter(
      ({ file, contentEl }) =>
        file?.path === note &&
        contentEl.ownerDocument === doc &&
        contentEl.isShown(),
    );
    const view = shown.find((one) => one === active) ?? shown[0];
    return view?.contentEl.getBoundingClientRect() ?? null;
  }

  #bubbleOf(note: string): HTMLElement | null {
    const shown = [...this.#bubbles].filter(
      ([view, button]) => view.file?.path === note && button.isShown(),
    );
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    const own = shown.find(([view]) => view === active) ?? shown[0];
    return own?.[1] ?? null;
  }

  async #composeNote(
    note = this.app.workspace.getActiveFile()?.path,
    clicked?: HTMLElement,
  ): Promise<void> {
    if (note === undefined) return;
    this.#toolbar.hide();
    const about = await this.#ready(note, null);
    if (!about) return;
    const bubble = clicked ?? this.#bubbleOf(note);
    this.#closeAll();
    const rect = bubble?.getBoundingClientRect() ?? null;
    this.#box.compose(about, null, rect, bubble?.ownerDocument ?? document);
  }

  // --- Pages -----------------------------------------------------------------

  #registerPages(): void {
    const plugin = this.#plugin;
    const type = this.#pageType;
    class View extends PageView {
      override getViewType(): string {
        return type;
      }
    }
    const events = (view: PageView) => this.#eventsOf(view);
    plugin.registerView(type, (leaf) => new View(leaf, events));
    let isOurs = true;
    // Once all plugins are there: only one can have a kind of file, and a
    // viewer the user already installed keeps it.
    this.app.workspace.onLayoutReady(() => {
      try {
        plugin.registerExtensions(['html', 'htm'], type);
      } catch {
        isOurs = false;
      }
    });
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (isOurs || !(file instanceof TFile) || !isPage(file.path)) return;
        menu.addItem((item) =>
          item
            .setTitle('Open for comments')
            .setIcon('message-square-text')
            .onClick(() => void this.#openPage(file).catch(report)),
        );
      }),
    );
  }

  #pageViews(): PageView[] {
    return this.app.workspace
      .getLeavesOfType(this.#pageType)
      .map(({ view }) => view)
      .filter((view) => view instanceof PageView);
  }

  async #openPage(file: TFile): Promise<PageView | null> {
    const leaf = this.app.workspace.getMostRecentLeaf();
    const isOpen = leaf?.view instanceof PageView && leaf.view.file === file;
    if (!isOpen)
      await this.#go(file.path, async () =>
        leaf?.setViewState({
          type: this.#pageType,
          state: { file: file.path },
          active: true,
        }),
      );
    return leaf?.view instanceof PageView ? leaf.view : null;
  }

  #eventsOf(view: PageView): PageViewEvents {
    const { workspace } = this.app;
    return {
      ready: () => this.refresh(),
      pressed: () => {
        // The document hears nothing of a click in a frame.
        this.#onPage = null;
        this.#toolbar.hide();
        this.#box.close();
        workspace.setActiveLeaf(view.leaf, { focus: false });
      },
      tab: () => void this.#toolbar.focus(),
      escape: () => this.#attaching?.cancel(),
      selected: (anchor, { left, top, right, bottom }) => {
        const note = view.file?.path;
        this.#onPage =
          anchor && note !== undefined
            ? {
                note,
                anchor,
                rect: new DOMRect(left, top, right - left, bottom - top),
                doc: view.containerEl.ownerDocument,
              }
            : null;
        this.#showBar(this.#box.isOpen ? null : this.#onPage);
      },
      opened: (id, rect) => {
        if (view.file)
          void this.#show(view.file.path, id, null, undefined, rect);
      },
    };
  }

  /** What was selected becomes a comment, in the document or in a page. */
  #deselect(doc: Document): void {
    this.#onPage = null;
    doc.getSelection()?.removeAllRanges();
    for (const { page } of this.#pageViews()) page?.deselect();
  }

  #drawPages(): void {
    if (this.#holds > 0) return;
    for (const { page, file } of this.#pageViews()) {
      // It is drawn again in a moment when its file has just changed.
      if (!page || !file) continue;
      const colors = new Map(
        this.store.threads(file.path).map(({ id, color }) => [id, color]),
      );
      const { id: active } = this.#focused;
      const marks = this.#marks(file.path, page.source);
      page.mark(
        marks.map(({ id, place: { from, to } }) => ({
          id,
          from,
          to,
          look:
            id === '' || id === active || id === this.#pulse
              ? 'active'
              : (colors.get(id) ?? 'yellow'),
        })),
      );
    }
  }

  // --- Taking away and copying -----------------------------------------------

  async #copy(entries: readonly Entry[]): Promise<void> {
    if (entries.length === 0) {
      notify('Nothing to copy: no comments are shown.');
      return;
    }
    try {
      const copied = await Promise.all(
        entries.map(async ({ note, thread }) => ({
          about: await this.#about(note, thread.moved ?? thread.anchor),
          thread,
          found: this.#found(note, thread),
          answer: (message: Message) => this.comments.answer(thread, message),
        })),
      );
      await navigator.clipboard.writeText(asText(copied));
      notify(
        entries.length === 1
          ? 'Copied as text.'
          : `Copied ${entries.length} as text.`,
      );
    } catch (error) {
      report(error);
    }
  }

  /** The whole thread, or one of its comments. */
  #remove(thread: Thread, message?: Message): void {
    const removed: Promise<Undo | null> = message
      ? this.comments.removeMessage(thread.id, message)
      : this.comments.remove(thread.id);
    removed
      .then((undo) => {
        if (undo)
          this.#offer(undo, `${message ? 'Comment' : 'Thread'} deleted here.`);
      })
      .catch(report);
  }

  #offer(undo: Undo, what: string): void {
    const text = createFragment((fragment) => {
      fragment.createSpan({ text: `${what} ` });
      const button = fragment.createEl('button', { text: 'Undo' });
      button.addEventListener('click', () => {
        button.disabled = true;
        undo().catch((error: unknown) => {
          report(error);
          this.#offer(undo, what);
        });
      });
    });
    notify(text);
  }

  /** Return to the sidebar card that opened the thread by keyboard. */
  #goBack(id: string): boolean {
    const isFrom = this.#backTo === id;
    this.#backTo = null;
    return isFrom && this.#sidebars().some((sidebar) => sidebar.focusCard(id));
  }

  // --- From the sidebar to the passage -------------------------------------

  async #openSidebar(): Promise<void> {
    const { workspace } = this.app;
    const leaf =
      workspace.getLeavesOfType(this.#options.viewType)[0] ??
      workspace.getRightLeaf(false);
    await leaf?.setViewState({ type: this.#options.viewType, active: true });
    if (leaf) await workspace.revealLeaf(leaf);
    await this.#lookIfSeen();
  }

  async #reveal(note: string, thread: Thread): Promise<void> {
    const wish = ++this.#wish;
    const file = this.app.vault.getFileByPath(note);
    const text = file ? await this.app.vault.cachedRead(file) : '';
    if (!this.#isWanted(wish)) return;
    const place = placeIn(note, thread, text);
    if (file && place && isPage(note)) {
      const page = (await this.#openPage(file))?.page;
      if (!page || !this.#isWanted(wish)) return;
      this.#pulseFor(thread.id);
      this.#drawPages();
      page.show(thread.id);
      return;
    }
    if (!(file instanceof TFile) || !place) {
      if (file) await this.#openNote(file);
      if (!this.#isWanted(wish)) return;
      this.#dress();
      const bubble = thread.anchor ? null : this.#bubbleOf(note);
      await this.#show(note, thread.id, bubble, wish);
      return;
    }
    const line = text.slice(0, place.from).split('\n').length - 1;
    const view = await this.#openNote(file, line);
    if (!this.#isWanted(wish)) return;
    this.#pulseFor(thread.id);
    // The section may still have to be drawn.
    for (let tries = 0; tries < 20; tries++) {
      await sleep(80);
      if (!this.#isWanted(wish)) return;
      for (const section of this.#sections.values())
        if (section.note === note && tries % 5 === 0) this.#draw(section);
      // The other view of the note is still there, and hidden.
      const part =
        view?.getMode() === 'source'
          ? '.markdown-source-view'
          : '.markdown-reading-view';
      const mark = () =>
        view?.contentEl.querySelector<HTMLElement>(
          `${part} [data-mc-thread="${thread.id}"]`,
        ) ?? null;
      if (!mark()) continue;
      mark()?.scrollIntoView({ block: 'center' });
      await sleep(200);
      if (thread.messages.length > 0 && this.#isWanted(wish))
        await this.#show(note, thread.id, mark(), wish);
      return;
    }
    await this.#show(note, thread.id, null, wish);
  }

  /** Shows for a moment which one it is. */
  #pulseFor(id: string): void {
    this.#pulse = id;
    this.#editing.update();
    window.setTimeout(() => {
      if (this.#pulse !== id) return;
      this.#pulse = null;
      this.refresh(); // A resolved one loses its mark with it.
    }, 1400);
  }

  /** Obsidian says that a note is open a moment after it was asked to. */
  async #go(note: string, open: () => Promise<void>): Promise<void> {
    this.#going.add(note);
    try {
      await open();
    } finally {
      window.setTimeout(() => this.#going.delete(note), 500);
    }
  }

  async #openNote(file: TFile, line?: number): Promise<MarkdownView | null> {
    if (isPage(file.path)) {
      await this.#openPage(file);
      return null;
    }
    const { workspace } = this.app;
    const active = workspace.getMostRecentLeaf();
    const view = active?.view;
    const isOpen =
      view instanceof MarkdownView && view.file?.path === file.path;
    if (isOpen) {
      if (line !== undefined) view.currentMode.applyScroll(line);
    } else
      await this.#go(file.path, async () =>
        active?.openFile(file, {
          active: true,
          state: { mode: 'preview' },
          ...(line !== undefined && { eState: { line } }),
        }),
      );
    return active?.view instanceof MarkdownView ? active.view : null;
  }
}
