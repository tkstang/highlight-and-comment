import { setIcon } from 'obsidian';

import { COLORS } from './thread.ts';
import type { Color } from './thread.ts';

/** The small bar above selected text: comment, or highlight in a color. */
export class Toolbar {
  #element: HTMLElement | null = null;

  hide(): void {
    this.#element?.remove();
    this.#element = null;
  }

  /** Into its first button, for the keyboard. False when it is not there. */
  focus(): boolean {
    const button = this.#element?.querySelector('button');
    const { activeElement } = this.#element?.ownerDocument ?? {};
    if (!button || this.#element?.contains(activeElement ?? null)) return false;
    button.focus();
    return true;
  }

  show(
    rect: DOMRect,
    doc: Document,
    actions:
      | {
          comment: () => void;
          suggest?: () => void;
          highlight: (color: Color) => void;
        }
      | { attach: () => void },
  ): void {
    this.hide();
    const bar = doc.body.createDiv({
      cls: 'mc-toolbar',
      attr: { role: 'toolbar' },
    });
    this.#element = bar;
    // The selection must survive the click.
    bar.addEventListener('mousedown', (event) => event.preventDefault());
    bar.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      this.hide();
    });
    const add = (icon: string, text: string, act: () => void) => {
      const button = bar.createEl('button', {
        cls: 'mc-toolbar-comment',
        attr: { type: 'button' },
      });
      setIcon(button.createSpan(), icon);
      button.createSpan({ text });
      button.addEventListener('click', () => {
        this.hide();
        act();
      });
    };
    const attaching = 'attach' in actions;
    if (attaching) add('link', 'Attach here', actions.attach);
    else {
      add('message-square-plus', 'Comment', actions.comment);
      if (actions.suggest) add('pencil-line', 'Suggest edit', actions.suggest);
    }
    let colors: HTMLElement | undefined;
    for (const color of COLORS) {
      if (attaching) break;
      colors ??= bar.createDiv({ cls: 'mc-colors' });
      const swatch = colors.createEl('button', {
        cls: `mc-swatch mc-${color}`,
        attr: { type: 'button', 'aria-label': `Highlight in ${color}` },
      });
      swatch.addEventListener('click', () => {
        this.hide();
        actions.highlight(color);
      });
    }
    const { width, height } = bar.getBoundingClientRect();
    const win = doc.defaultView ?? window;
    const middle = rect.left + rect.width / 2 - width / 2;
    bar.setCssStyles({
      left: `${Math.max(12, Math.min(middle, win.innerWidth - width - 12))}px`,
      top: `${rect.top - height - 8 > 12 ? rect.top - height - 8 : rect.bottom + 8}px`,
    });
  }
}
