// Show passages in editing view and track them through edits.
import { StateEffect } from '@codemirror/state';
import type { Extension, Text } from '@codemirror/state';
import { Decoration, ViewPlugin, WidgetType } from '@codemirror/view';
import type {
  DecorationSet,
  EditorView,
  PluginValue,
  ViewUpdate,
} from '@codemirror/view';
import { MarkdownView, editorInfoField } from 'obsidian';

import { carried, isEmpty } from './following.ts';
import type { Span } from './following.ts';
import { drawCount } from './marks.ts';
import type { Mark } from './marks.ts';

/** How long to wait after typing stops, in milliseconds. */
const PAUSE = 400;

export interface EditingHost {
  /** What to mark. `known` is where the editor has a passage already. */
  marks: (
    note: string,
    text: string,
    known: ReadonlyMap<string, Span>,
  ) => Mark[];
  open: (note: string, id: string, element: HTMLElement) => void;
  /** Record the passages after an edit and return their positions. */
  settle: (
    note: string,
    text: string,
    spans: ReadonlyMap<string, Span>,
  ) => Map<string, Span>;
}

const redraw = StateEffect.define();

type Badge = NonNullable<Mark['badge']>;

class Count extends WidgetType {
  readonly #id: string;
  readonly #badge: Badge;
  readonly #open: (element: HTMLElement) => void;

  constructor(id: string, badge: Badge, open: (element: HTMLElement) => void) {
    super();
    this.#id = id;
    this.#badge = badge;
    this.#open = open;
  }

  override eq(other: Count): boolean {
    return (
      this.#id === other.#id &&
      JSON.stringify(this.#badge) === JSON.stringify(other.#badge)
    );
  }

  override toDOM(): HTMLElement {
    const badge = drawCount(this.#badge);
    // Keep the cursor in the editor.
    badge.addEventListener('mousedown', (event) => event.preventDefault());
    badge.addEventListener('click', () => this.#open(badge));
    return badge;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

/** The note of an editor. Null for a part of one, such as a table cell. */
function noteOf(view: EditorView): string | null {
  const info = view.state.field(editorInfoField, false);
  if (!(info instanceof MarkdownView)) return null;
  const { cm } = info.editor as { cm?: EditorView };
  return cm === view ? (info.file?.path ?? null) : null;
}

/** The rest of a word, and what closes it, stay with the passage. */
const REST = /^[\p{L}\p{N}'’-]*[.,;:!?)\]]*/u;

/** The passages of one editor. As long as it is open, it knows where they are. */
class Passages implements PluginValue {
  decorations: DecorationSet = Decoration.none;
  readonly #view: EditorView;
  readonly #host: EditingHost;
  readonly #forget: (passages: Passages) => void;
  #note: string | null = null;
  #doc: Text;
  #marks: Mark[] = [];
  #spans = new Map<string, Span>();
  #timer = 0;
  /** The text has changed since the last recorded positions. */
  #isWritten = false;

  constructor(
    view: EditorView,
    host: EditingHost,
    forget: (passages: Passages) => void,
  ) {
    this.#view = view;
    this.#host = host;
    this.#forget = forget;
    this.#doc = view.state.doc;
    // An editor cannot be changed while it is being made.
    this.#timer = window.setTimeout(() => this.redraw());
  }

  redraw(forget?: string): void {
    if (forget) this.#spans.delete(forget);
    this.#view.dispatch({ effects: redraw.of(null) });
  }

  update({
    docChanged,
    selectionSet,
    changes,
    state,
    transactions,
  }: ViewUpdate): void {
    if (docChanged) {
      if (noteOf(this.#view) !== this.#note) {
        // The editor shows another note now.
        this.#remember();
        this.#note = noteOf(this.#view);
        this.#marks = [];
        this.#spans.clear();
      }
      for (const [id, span] of this.#spans)
        this.#spans.set(id, carried(span, changes));
      this.#doc = state.doc;
      this.#isWritten = true;
      this.#marks = this.#marks.map((mark) => {
        const span = this.#spans.get(mark.id);
        return span ? { ...mark, place: { ...mark.place, ...span } } : mark;
      });
      this.#decorate();
      this.#later();
    }
    if (
      transactions.some(({ effects }) =>
        effects.some((effect) => effect.is(redraw)),
      )
    )
      this.#draw();
    else if (selectionSet) {
      // The selection moved outside the passage being replaced.
      const { from: start, to: end } = state.selection.main;
      for (const [id, { from, to, isOpen }] of this.#spans)
        if (isOpen && (start < from || end > to)) {
          this.#spans.set(id, { from, to });
          this.#later();
        }
    }
  }

  #later(): void {
    window.clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => {
      this.#remember();
      this.redraw();
    }, PAUSE);
  }

  #remember(): void {
    if (!this.#isWritten || this.#note === null) return;
    this.#isWritten = false;
    this.#spans = this.#host.settle(
      this.#note,
      this.#doc.toString(),
      this.#spans,
    );
  }

  #draw(): void {
    this.#note = noteOf(this.#view);
    this.#marks =
      this.#note === null
        ? []
        : this.#host.marks(this.#note, this.#doc.toString(), this.#spans);
    const spans = new Map<string, Span>();
    for (const [id, span] of this.#spans) if (span.isOpen) spans.set(id, span);
    for (const { id, place } of this.#marks)
      if (id !== '' && !spans.has(id))
        spans.set(id, { from: place.from, to: place.to });
    this.#spans = spans;
    this.#decorate();
  }

  #decorate(): void {
    const doc = this.#doc;
    const decorations = this.#marks
      .filter(({ place }) => !isEmpty(place))
      .flatMap(({ id, cls, place: { from, to }, badge }) => {
        const passage = Decoration.mark({
          class: `mc-mark ${cls}`,
          attributes: { 'data-mc-thread': id },
        }).range(from, to);
        if (!badge) return [passage];
        const open = (element: HTMLElement) =>
          this.#host.open(this.#note ?? '', id, element);
        const rest = REST.exec(doc.sliceString(to, doc.lineAt(to).to))?.[0];
        return [
          passage,
          Decoration.widget({
            widget: new Count(id, badge, open),
            side: 1,
          }).range(to + (rest?.length ?? 0)),
        ];
      });
    this.decorations = Decoration.set(decorations, true);
  }

  destroy(): void {
    window.clearTimeout(this.#timer);
    this.#forget(this);
    this.#remember();
  }
}

/** All open editors of a vault. */
export class Editing {
  readonly #all = new Set<Passages>();
  readonly extension: Extension;

  constructor(host: EditingHost) {
    const all = this.#all;
    this.extension = ViewPlugin.define(
      (view) => {
        const passages = new Passages(view, host, (one) => all.delete(one));
        all.add(passages);
        return passages;
      },
      { decorations: (passages) => passages.decorations },
    );
  }

  /** Draws the passages of every open editor again. */
  update(forget?: string): void {
    for (const passages of this.#all) passages.redraw(forget);
  }
}
