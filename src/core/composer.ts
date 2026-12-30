// The field for a comment.
import { Platform, Scope, setIcon } from 'obsidian';
import type { App, Component } from 'obsidian';

import { CHANGED, ELSEWHERE } from './comments.ts';
import type { Said } from './comments.ts';
import { plain } from './destination.ts';
import type { About, Destination, Receiver, Row } from './destination.ts';
import { resumed } from './drafts.ts';
import type { Draft, Drafts } from './drafts.ts';
import { formatted } from './format.ts';
import type { Format } from './format.ts';
import { attachPicker } from './picker.ts';
import { fitted, pictureIn } from './picture.ts';
import type { Suggestion } from './thread.ts';
import { drawImage, iconButton, notify, report } from './ui.ts';
import { initial } from './words.ts';

export interface ComposerHost {
  app: App;
  author: () => string;
  destinations: readonly Destination[];
  usual: (about: About) => Receiver | null;
  nobody: string;
  drafts: Drafts;
}

export interface Writing {
  suggestion?: Suggestion;
  /** The field is there as long as this is. */
  owner: Component;
  /** The same for the same place: its draft is found again by it. */
  key: string;
  placeholder: string;
  about: About;
  /** Default recipient. Undefined falls back to the note's owner. */
  usual?: () => Receiver | null | undefined;
  /** The comment being edited. */
  old?: {
    original: string;
    text: string;
    receiver: Receiver | null;
    waits: boolean;
    /** Where to see the picture it has. */
    picture?: string;
  };
  blocked?: (receiver: Receiver | null) => string | null;
  submit: (said: Said) => Promise<void>;
  cancel?: () => void;
}

const MISSING_PICTURE = 'The pasted picture was not kept. Paste it again';
const FORMATS: [Format, string, string][] = [
  ['bold', 'bold', 'Bold'],
  ['italic', 'italic', 'Italic'],
  ['code', 'code', 'Code'],
  ['link', 'link', 'Link'],
  ['list', 'list', 'List'],
];
const KEYS = { bold: 'B', italic: 'I', code: 'E', link: 'K', list: '⇧8' };

export class Composer {
  readonly #host: ComposerHost;
  readonly #drafts: Drafts;
  readonly #savingEdits = new Map<string, Promise<void>>();

  constructor(host: ComposerHost) {
    this.#host = host;
    this.#drafts = host.drafts;
  }

  /** When a field closes, discard any choice made without a comment. */
  closed(): void {
    this.#drafts.closed();
  }

  follow(from: string, to: string): void {
    this.#drafts.follow(from, to);
  }

  /** The places that start with `from` start with `to` now. */
  moved(from: string, to: string): void {
    this.#drafts.move(from, to);
  }

  /** A comment sent elsewhere can no longer be edited. Its unsent words
   * still belong to the writer, who can copy them into a reply. */
  async showUnsentEdit(parent: HTMLElement, key: string): Promise<void> {
    const saving = this.#savingEdits.get(key);
    if (saving) {
      await saving;
      if (!parent.isConnected) return;
    }
    const draft = this.#drafts.get(key);
    if (!draft?.text.trim() && !draft?.suggestion) return;
    const details = parent.createEl('details');
    details.createEl('summary', { text: 'Unsent edit · copy into a reply' });
    const input = details.createEl('textarea', {
      attr: { 'aria-label': 'Unsent edit', rows: '3' },
    });
    input.readOnly = true;
    const edit = draft.suggestion;
    input.value = edit
      ? `${edit.new ?? `Delete: ${edit.old}`}\n${draft.text}`
      : draft.text;
  }

  #unfinished({ text, receiver }: Draft): string | null {
    for (const destination of this.#host.destinations) {
      const label = destination.unfinished(text, receiver);
      if (label !== null) return label;
    }
    return null;
  }

  /** The button under the text: where the comment goes as it stands. */
  #describe(
    draft: Draft,
    about: About,
  ): { icon: string; label: string; detail: string; action: string } {
    const unfinished = this.#unfinished(draft);
    if (unfinished !== null)
      return {
        icon: 'help-circle',
        label: unfinished,
        detail: '',
        action: 'Choose where it goes first',
      };
    const { receiver } = draft;
    if (receiver === null)
      return {
        icon: 'lock',
        label:
          this.#host.usual(about) === null
            ? this.#host.nobody
            : 'Only kept here',
        detail: '',
        action: 'Save here',
      };
    const { to, name, detail } = receiver;
    return {
      icon: this.#host.destinations.find(({ id }) => id === to)?.icon ?? 'send',
      label: `@${to} · to ${name}`,
      detail: detail ? `(${detail})` : '',
      action: `Send now to ${name}${detail ? ` on ${detail}` : ''}`,
    };
  }

  /** What every destination offers, and the choice to send it nowhere. */
  #rows(
    typed: string,
    about: About,
    pick: (receiver: Receiver | null) => void,
  ): Row[] | Promise<Row[]> {
    // A space ends the mention unless the first word takes more input.
    const [first = '', ...more] = typed.toLowerCase().split(' ');
    const asked = this.#host.destinations.filter(
      ({ id }) => more.length === 0 || id === first,
    );
    const parts = asked.map((destination) =>
      destination.rows(typed, about, pick),
    );
    const keep: Row = {
      name: 'Only keep it here',
      detail: 'Nothing is sent',
      icon: 'lock',
      pick: () => pick(null),
    };
    const own =
      more.length === 0 && 'only keep it here private'.includes(first)
        ? [keep]
        : [];
    if (parts.every((part) => Array.isArray(part)))
      return [...parts.flat(), ...own];
    return Promise.all(parts.map((part) => Promise.resolve(part))).then(
      (rows) => [...rows.flat(), ...own],
    );
  }

  /** In the field, keys that format a note format the comment instead. */
  #ownKeys(
    input: HTMLElement,
    owner: Component,
    apply: (format: Format) => void,
  ): void {
    const { keymap, scope } = this.#host.app;
    const own = new Scope(scope);
    for (const format of ['bold', 'italic', 'code', 'link'] as const)
      own.register(['Mod'], KEYS[format], () => {
        apply(format);
        return false;
      });
    const release = () => keymap.popScope(own);
    input.addEventListener('focus', () => {
      release();
      keymap.pushScope(own);
    });
    input.addEventListener('blur', release);
    owner.register(release);
  }

  /**
   * Draws the field and puts the cursor in it. Call what it returns when the
   * comment may go elsewhere now.
   */
  open(parent: HTMLElement, writing: Writing): () => void {
    const { owner, placeholder, about, old, submit, cancel } = writing;
    // A redraw during a save must not open a second editor with the old
    // words. Wait for the draft to be restored if the save fails.
    const pending = old && this.#savingEdits.get(writing.key);
    if (pending) {
      void pending
        .then(() => {
          if (parent.isConnected) this.open(parent, writing);
        })
        .catch(report);
      return () => undefined;
    }
    // New comments default to the note's owner, replies to the thread's
    // recipient and edits to the existing comment's recipient.
    const usual = (): Receiver | null => {
      if (old) return old.receiver && plain(old.receiver);
      const own = writing.usual?.();
      return own === undefined ? this.#host.usual(about) : own;
    };
    // A receiver may have another name by now.
    const today = (receiver: Receiver | null): Receiver | null =>
      receiver &&
      (this.#host.destinations
        .find(({ id }) => id === receiver.to)
        ?.now?.(receiver) ??
        receiver);
    const kept = this.#drafts.get(writing.key);
    const saved = kept && {
      ...kept,
      receiver: today(kept.receiver),
      start:
        kept.start &&
        JSON.stringify(today(JSON.parse(kept.start) as Receiver | null)),
    };
    let from = usual();
    const start = old ? JSON.stringify(from) : '';
    const draft: Draft = saved
      ? resumed(saved, from, start)
      : { text: old?.text ?? '', receiver: from, isPicked: false, start };

    if (old) draft.original ??= old.original;
    const edit = draft.suggestion ?? writing.suggestion;

    const form = parent.createEl('form', { cls: 'mc-composer' });
    if (!old)
      form.createSpan({
        cls: 'mc-avatar',
        text: initial(this.#host.author() || 'You'),
        attr: { 'aria-hidden': 'true' },
      });
    const main = form.createDiv({ cls: 'mc-composer-main' });
    let replacement: HTMLTextAreaElement | undefined;
    if (edit) {
      const heading = main.createDiv({ cls: 'mc-edit-heading' });
      const title = heading.createSpan();
      const toggle = heading.createEl('button', {
        cls: 'mc-pill',
        attr: { type: 'button' },
      });
      const field = main.createEl('textarea', {
        cls: 'mc-replacement',
        attr: { 'aria-label': 'New text', rows: '2' },
      });
      replacement = field;
      field.value = edit.new ?? edit.old;
      const removed = main.createEl('del', { cls: 'mc-old', text: edit.old });
      const show = (deleting: boolean) => {
        removed.hidden = !deleting;
        field.hidden = deleting;
        title.setText(deleting ? 'Delete this text' : 'New text');
        toggle.setText(deleting ? 'Write new text' : 'Delete this');
      };
      show(edit.new === null);
      toggle.addEventListener('click', () => {
        if (busy) return;
        show(!field.hidden);
        sync();
        (field.hidden ? input : field).focus({ preventScroll: true });
      });
      field.addEventListener('input', () => sync());
    }
    const prompt = edit ? 'Why? (optional)' : placeholder;
    const input = main.createEl('textarea', {
      attr: { rows: '1', placeholder: prompt },
    });
    input.value = draft.text;

    const preview = main.createDiv({ cls: 'mc-picture' });
    const tools = main.createDiv({ cls: 'mc-composer-tools' });
    const apply = (format: Format) => {
      const field = replacement?.matches(':focus') ? replacement : input;
      field.focus({ preventScroll: true });
      const { selectionStart, selectionEnd, value } = field;
      const change = formatted(value, selectionStart, selectionEnd, format);
      field.setSelectionRange(change.from, change.to);
      // The old way, because it is the one that Undo knows.
      field.ownerDocument.execCommand('insertText', false, change.insert);
      field.setSelectionRange(...change.select);
    };
    const formats = tools.createDiv({
      cls: 'mc-formats',
      attr: { role: 'group' },
    });
    // The selection in the field must survive the click.
    tools.addEventListener('mousedown', (event) => event.preventDefault());
    const command = Platform.isMacOS ? '⌘' : 'Ctrl+';
    for (const [format, icon, label] of FORMATS)
      iconButton(
        formats,
        icon,
        `${label} ${command}${KEYS[format]}`,
        'mc-format',
        () => apply(format),
      ).tabIndex = -1; // Each has a key, and Tab leads on to sending.
    if (cancel) {
      const button = tools.createEl('button', {
        cls: 'mc-text-button',
        text: 'Cancel',
        attr: { type: 'button' },
      });
      button.addEventListener('click', () => {
        this.#drafts.delete(writing.key);
        cancel();
      });
    }
    const actions = tools.createDiv({ cls: 'mc-submit' });
    const collect = actions.createEl('button', {
      cls: 'mc-pill mc-collect',
      attr: {
        type: 'button',
        'aria-label': `Collect this comment to send with others later. Nothing is sent until you press Send in the sidebar. ⇧${command}↵`,
      },
    });
    setIcon(collect.createSpan(), 'list-plus');
    collect.createSpan({ text: 'Collect' });
    const send = actions.createEl('button', {
      cls: 'mc-send',
      attr: { type: 'submit' },
    });

    const footer = main.createDiv({ cls: 'mc-composer-footer' });
    const target = footer.createEl('button', {
      cls: 'mc-target',
      attr: { type: 'button' },
    });
    target.addEventListener('mousedown', (event) => event.preventDefault());
    const hint = footer.createSpan({
      cls: 'mc-hint',
      attr: { 'aria-hidden': 'true' },
    });

    // The keyboard hints in the footer are clipped on a narrow card.
    const wait = main.createDiv({
      cls: 'mc-wait',
      attr: { role: 'status' },
    });
    let busy = false;
    const direct = () =>
      this.#host.destinations.some(
        (one) => one.id === draft.receiver?.to && one.direct,
      );
    const blocked = () => writing.blocked?.(draft.receiver) ?? null;
    /** Enter keeps a waiting comment waiting, if it still can. */
    const waits = () =>
      old?.waits === true &&
      draft.receiver !== null &&
      !draft.picture &&
      !direct();
    const sync = (persist = true) => {
      if (edit && replacement) {
        const next = replacement.hidden ? null : replacement.value;
        draft.suggestion = { old: edit.old, new: next };
        replacement.readOnly = busy;
      }
      const isEmpty = !edit && input.value.trim() === '';
      draft.text = input.value;
      const reason = blocked();
      wait.hidden = !reason;
      wait.setText(reason ?? '');
      send.disabled = busy || isEmpty || !!reason;
      collect.disabled = send.disabled;
      const isReady = this.#unfinished(draft) === null;
      form.toggleClass('has-text', !isEmpty && isReady);
      const { icon, label, detail, action } = this.#describe(draft, about);
      target.empty();
      setIcon(target.createSpan(), icon);
      target.createSpan({ cls: 'mc-target-name', text: label });
      target.createSpan({ text: detail });
      target.toggleClass('is-private', draft.receiver === null);
      target.toggleClass('is-unfinished', this.#unfinished(draft) !== null);
      target.setAttribute(
        'aria-label',
        `${label} ${detail}. Choose where it goes`,
      );
      const stays = draft.receiver === null || waits();
      hint.setText(`↵ ${stays ? 'save' : 'send'} · ⇧↵ new line · @ choose`);
      collect.hidden = stays || direct();
      setIcon(send, stays ? 'check' : 'arrow-up');
      send.setAttribute('aria-label', waits() ? 'Save, not sent yet' : action);
      input.style.removeProperty('height');
      input.setCssStyles({ height: `${Math.min(160, input.scrollHeight)}px` });
      if (busy || !persist) return; // The submitted draft is kept separately.
      // Keep an explicit choice even for an empty field. It may be
      // redrawn before the user starts typing.
      const isNew =
        (!isEmpty && input.value !== (old?.text ?? '')) ||
        draft.suggestion?.new !== writing.suggestion?.new ||
        draft.picture !== undefined;
      if (isNew || draft.isPicked || draft.missingPicture)
        this.#drafts.set(writing.key, draft);
      else this.#drafts.delete(writing.key);
    };
    input.addEventListener('input', () => sync());
    let url = '';
    const drawPicture = () => {
      URL.revokeObjectURL(url);
      preview.empty();
      if (draft.missingPicture) {
        preview.createSpan({ text: `${MISSING_PICTURE}. ` });
        const button = preview.createEl('button', {
          cls: 'mc-pill',
          text: 'Continue without it',
          attr: { type: 'button' },
        });
        button.addEventListener('click', () => setPicture(draft.picture));
        return;
      }
      const { picture } = draft;
      url = picture ? URL.createObjectURL(picture) : '';
      const shown = picture === undefined ? old?.picture : url;
      input.placeholder = shown && !edit ? 'Add a few words…' : prompt;
      if (!shown) return;
      // It moves the button to send down, perhaps out of sight.
      drawImage(preview, shown).addEventListener('load', () =>
        form.scrollIntoView({ block: 'nearest' }),
      );
      iconButton(preview, 'x', 'Remove the picture', '', () =>
        setPicture(old?.picture === undefined ? undefined : null),
      );
    };
    const setPicture = (picture: Blob | null | undefined) => {
      if (busy) return;
      delete draft.missingPicture;
      draft.picture = picture;
      drawPicture();
      sync();
      input.focus({ preventScroll: true });
    };
    owner.register(() => URL.revokeObjectURL(url));
    const paste = (event: ClipboardEvent) => {
      const file = pictureIn(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      if (!this.#host.destinations.some((one) => one.takesPictures)) {
        notify('Comments cannot include pictures.');
        return;
      }
      setPicture(file);
    };
    drawPicture();
    const picker = attachPicker(input, main, (typed) =>
      this.#rows(typed, about, (receiver) => {
        draft.receiver = receiver;
        // The note may change owners before the draft reopens. Preserve
        // an explicit choice to keep the comment here or send it elsewhere.
        draft.isPicked =
          receiver === null ||
          receiver.to !== from?.to ||
          receiver.key !== from.key;
        sync();
      }),
    );
    target.addEventListener('click', () => {
      input.focus({ preventScroll: true });
      picker.toggle();
    });

    /** Follow the thread's default without switching to a new recipient. */
    const update = (): boolean => {
      const now = usual();
      if (busy) return true;
      if (JSON.stringify(now) === JSON.stringify(from)) {
        if (direct()) sync(false);
        return true;
      }
      from = now;
      if (draft.isPicked) return true;
      const before = today(draft.receiver);
      Object.assign(
        draft,
        !edit && input.value.trim() === ''
          ? { receiver: now }
          : resumed(
              { ...draft, receiver: before, text: input.value },
              now,
              start,
            ),
      );
      sync();
      return (
        draft.receiver?.key === before?.key && draft.receiver?.to === before?.to
      );
    };
    const finish = (later: boolean) => {
      const body = input.value.trim();
      if (busy) return;
      if (draft.missingPicture) {
        notify(`${MISSING_PICTURE} or choose “Continue without it”.`);
        input.focus({ preventScroll: true });
        return;
      }
      const { suggestion } = draft;
      if (
        suggestion &&
        suggestion.new !== null &&
        (!suggestion.new.trim() ||
          suggestion.new === suggestion.old.replaceAll(/\r\n?/g, '\n'))
      ) {
        notify('Change the new text or choose “Delete this”.');
        replacement?.focus({ preventScroll: true });
        return;
      }
      if (!suggestion && body === '') return;
      if (old && draft.original !== old.original) {
        notify(CHANGED);
        return;
      }
      if (!update()) {
        notify(ELSEWHERE);
        return;
      }
      // Picking a receiver takes the `@` out of the text. One that is still
      // there was meant for someone else than the box would send to.
      if (this.#unfinished(draft) !== null) {
        notify('Choose where it goes from the list, or take the @ out.');
        input.focus({ preventScroll: true });
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      const reason = blocked();
      if (reason) {
        notify(reason);
        return;
      }
      busy = true;
      input.readOnly = true;
      const submission = this.#drafts.begin(writing.key, draft);
      sync();
      const { picture, receiver, isPicked } = draft;
      const isLater = later || waits();
      const saving = Promise.resolve(picture && fitted(picture))
        .then((small) =>
          submit({
            submission,
            ...(suggestion && { suggestion }),
            body,
            picture: small,
            receiver,
            collect: isLater,
            isUsual: !isPicked,
          }),
        )
        .then(() => {
          this.#drafts.finish(submission, true);
          input.value = '';
          delete draft.picture;
          drawPicture();
          // The next one starts like every other: in a thread it goes on to
          // whoever got this one.
          from = usual();
          draft.receiver = from;
          draft.isPicked = false;
        })
        .catch((error: unknown) => {
          report(error);
          this.#drafts.finish(submission, false);
        })
        .finally(() => {
          if (old) this.#savingEdits.delete(writing.key);
          busy = false;
          input.readOnly = false;
          if (!form.isConnected) return;
          update();
          sync(false);
        });
      if (old) this.#savingEdits.set(writing.key, saving);
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const isCommand = Platform.isMacOS ? event.metaKey : event.ctrlKey;
      if (isCommand && event.shiftKey && event.code === 'Digit8') apply('list');
      else if (event.key === 'Enter' && isCommand && event.shiftKey)
        finish(true);
      else if (event.key === 'Enter' && !event.shiftKey) finish(false);
      else if (event.key === 'Escape' && cancel) cancel();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    for (const field of replacement ? [replacement, input] : [input]) {
      this.#ownKeys(field, owner, apply);
      field.addEventListener('keydown', keydown);
      field.addEventListener('paste', paste);
    }
    collect.addEventListener('click', () => finish(true));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      finish(false);
    });
    sync();
    const first = replacement && !replacement.hidden ? replacement : input;
    first.focus({ preventScroll: true });
    first.setSelectionRange(first.value.length, first.value.length);
    return () => void update();
  }
}
