// The list behind `@`.
import { setIcon } from 'obsidian';

import type { Row } from './destination.ts';

/** `@` and what follows it on the line: a word, or a title of several. */
const TYPED = /(?:^|\s)@([^\s@]*(?: [^\n@]*)?)$/;

/**
 * Shows choices when `@` is typed. `choices` gets what was typed after it, and
 * may answer later; an answer to something typed before is dropped.
 */
export function attachPicker(
  input: HTMLTextAreaElement,
  container: HTMLElement,
  choices: (typed: string) => Row[] | Promise<Row[]>,
): { toggle: () => void } {
  const list = container.createDiv({
    cls: 'mc-picker',
    attr: { role: 'listbox' },
  });
  list.hidden = true;
  let shown: Row[] = [];
  let selected = 0;
  let asked = 0;
  /** The `@` and what was typed after it, up to where the cursor was then, or
   * null when the list was opened by its button. */
  let mention: { from: number; to: number } | null = null;

  const hide = () => {
    asked++;
    list.hidden = true;
    input.removeAttribute('aria-activedescendant');
  };
  const choose = (choice: Row | undefined) => {
    if (!choice?.pick && choice?.fill === undefined) return;
    const caret = input.selectionStart;
    const from = mention?.from ?? caret;
    // The cursor may have gone elsewhere since. Take out the `@` and what is
    // between it and the cursor, but nothing beyond the mention: whatever else
    // follows may be part of the comment.
    const to = mention
      ? Math.min(mention.to, Math.max(caret, from + 1))
      : caret;
    const needsSpace = from > 0 && !/\s/.test(input.value[from - 1] ?? '');
    const fill =
      choice.fill === undefined
        ? ''
        : `${needsSpace ? ' ' : ''}@${choice.fill}`;
    input.setRangeText(fill, from, to, 'end');
    hide();
    choice.pick?.();
    input.focus({ preventScroll: true });
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const paint = () => {
    list.empty();
    shown.forEach((choice, index) => {
      const isRow = choice.pick ?? choice.fill !== undefined;
      const row = list.createDiv({
        cls: `mc-picker-row${index === selected && isRow ? ' is-selected' : ''}${isRow ? '' : ' is-text'}`,
        attr: {
          id: `mc-choice-${index}`,
          role: 'option',
          'aria-selected': String(index === selected),
        },
      });
      setIcon(row.createSpan({ cls: 'mc-picker-icon' }), choice.icon);
      row.createSpan({ cls: 'mc-picker-name', text: choice.name });
      row.createSpan({ cls: 'mc-picker-detail', text: choice.detail });
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', () => choose(choice));
    });
    input.setAttribute('aria-activedescendant', `mc-choice-${selected}`);
    list.children[selected]?.scrollIntoView({ block: 'nearest' });
  };
  const show = (next: Row[]) => {
    shown = next;
    selected = 0;
    list.hidden = next.length === 0;
    if (!list.hidden) paint();
  };
  const ask = (typed: string) => {
    const mine = ++asked;
    const answer = choices(typed);
    if (Array.isArray(answer)) {
      show(answer);
      return;
    }
    // At once: what was shown answers something else than what is typed now.
    show([{ name: 'Looking…', detail: '', icon: 'loader-2' }]);
    answer
      .catch((error: unknown): Row[] => [
        {
          name: error instanceof Error ? error.message : String(error),
          detail: '',
          icon: 'alert-circle',
        },
      ])
      .then((next) => {
        if (mine === asked) show(next);
      })
      .catch(() => undefined);
  };

  input.addEventListener('input', (event) => {
    // Letters still being put together start no mention of their own: the list
    // may have been opened with its button beside existing text.
    if ((event as InputEvent).isComposing && !mention) return;
    const before = input.value.slice(0, input.selectionStart);
    const typed = TYPED.exec(before)?.[1];
    const to = before.length;
    mention = typed === undefined ? null : { from: to - typed.length - 1, to };
    if (typed === undefined) hide();
    else ask(typed);
  });
  input.addEventListener('blur', hide);
  input.addEventListener('keydown', (event) => {
    if (list.hidden || event.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        selected = (selected + step + shown.length) % shown.length;
        paint();
        break;
      }
      case 'Enter':
      case 'Tab':
        choose(shown[selected]);
        break;
      case 'Escape':
        hide();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  });
  return {
    toggle: () => {
      mention = null;
      if (list.hidden) ask('');
      else hide();
    },
  };
}
