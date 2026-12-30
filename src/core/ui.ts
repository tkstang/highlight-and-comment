import { Notice, setIcon } from 'obsidian';

export function iconButton(
  parent: HTMLElement,
  icon: string,
  label: string,
  cls: string,
  onClick: (event: MouseEvent) => void,
): HTMLButtonElement {
  const button = parent.createEl('button', {
    cls: `mc-icon-button ${cls}`,
    attr: { type: 'button', 'aria-label': label },
  });
  setIcon(button, icon);
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick(event);
  });
  return button;
}

/** A small picture. A click shows it large, and small again. */
export function drawImage(parent: HTMLElement, src: string): HTMLElement {
  const image = parent.createEl('img', { attr: { src, alt: 'Picture' } });
  image.addEventListener('error', () =>
    image.replaceWith('The picture is no longer here.'),
  );
  parent.removeClass('is-large');
  image.addEventListener('click', () =>
    parent.toggleClass('is-large', !parent.hasClass('is-large')),
  );
  return image;
}

/** A button that waits for what it does, and can then be pressed again. */
export function pill(
  parent: HTMLElement,
  text: string,
  act: () => Promise<unknown>,
  label = text,
): HTMLButtonElement {
  const button = parent.createEl('button', {
    cls: 'mc-pill',
    text,
    attr: { type: 'button', 'aria-label': label },
  });
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    button.disabled = true;
    act()
      .catch(report)
      .finally(() => {
        button.disabled = false;
      });
  });
  return button;
}

/** A click here is no click beside the open thread: "Undo" in a notice, or
 * Refresh and its question. Keep the field open for more typing. */
export const NOT_OUTSIDE = '.notice, .mc-extras, .modal-container';

/** Offer the user an action in response to a notice. */
export function offer(text: string, label: string, act: () => void): void {
  notify(
    createFragment((fragment) => {
      fragment.createSpan({ text: `${text} ` });
      const button = fragment.createEl('button', { text: label });
      button.addEventListener('click', act, { once: true });
    }),
  );
}

export function notify(text: string | DocumentFragment): void {
  // oxlint-disable-next-line no-new -- making a Notice is what shows it
  new Notice(text, 8000);
}

export const report = (error: unknown): void =>
  notify(`Comments: ${error instanceof Error ? error.message : String(error)}`);
