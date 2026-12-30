// A thread with its comments and the field for a reply.
import { Component, setIcon } from 'obsidian';
import type { App } from 'obsidian';

import { drawParts, partsOf, plainText, withNames } from './body.ts';
import type { Part } from './body.ts';
import type { Answered, Comments } from './comments.ts';
import type { Composer } from './composer.ts';
import type { About } from './destination.ts';
import type { Found, Message, Thread } from './thread.ts';
import { drawImage, iconButton, pill, report } from './ui.ts';
import { ago, counted, initial } from './words.ts';

export interface BodyHost {
  app: App;
  /** Running text, with links to notes for what the vault knows, such as IDs. */
  linked: (text: string) => Part[];
}

export interface ConversationHost extends BodyHost {
  comments: Comments;
  composer: Composer;
  found: (note: string, thread: Thread) => Found;
  attach: (note: string, thread: Thread) => Promise<void>;
  /** Both offer to undo it. */
  remove: (thread: Thread) => void;
  removeMessage: (thread: Thread, message: Message) => void;
  copy: (note: string, thread: Thread) => void;
}

/** Draws a comment, with links that go to other notes. */
function drawBody(
  { app, linked }: BodyHost,
  { body, suggestion: edit }: Pick<Message, 'body' | 'suggestion'>,
  parent: HTMLElement,
  note: string,
): void {
  parent.addClass('mc-body');
  if (edit) {
    parent.createEl('del', { cls: 'mc-old', text: edit.old });
    if (edit.new !== null)
      parent.createEl('ins', { cls: 'mc-new-text', text: edit.new });
  }
  drawParts(parent, withNames(partsOf(body), linked), (link) => {
    app.workspace.openLinkText(link, note).catch(report);
  });
}

/** The last comment on a card, which shows the start of a long one. */
export function drawShort(
  host: BodyHost,
  card: HTMLElement,
  message: Message,
  note: string,
): void {
  drawBody(host, message, card.createDiv({ cls: 'mc-card-body' }), note);
}

/** What a thread is about: its passage, or the whole note. */
export function drawSubject(
  parent: HTMLElement,
  thread: Pick<Thread, 'anchor' | 'moved'>,
): void {
  const anchor = thread.moved ?? thread.anchor;
  if (anchor) {
    const quote = parent.createDiv({ cls: 'mc-quote', text: anchor.shown });
    if (thread.moved && thread.anchor)
      quote.setAttribute('aria-label', `It was: ${thread.anchor.shown}`);
    return;
  }
  const subject = parent.createDiv({ cls: 'mc-whole' });
  setIcon(subject.createSpan(), 'file-text');
  subject.createSpan({ text: 'Whole note' });
}

export class Conversation extends Component {
  readonly #host: ConversationHost;
  readonly #id: string;
  readonly #root: HTMLElement;
  readonly #about: About;
  /** Called when the thread is gone, resolved or deleted. */
  readonly #done: () => void;
  #messages: HTMLElement | null = null;
  /** Not scrolled away, in its pane or with it. */
  #isInView = false;
  /** The last comment may go elsewhere now, and a reply goes where it goes. */
  #updateReply: () => void = () => undefined;
  #drawn: Component | null = null;
  #editing: string | null = null;
  readonly #first: string | null;
  #shown = '';
  /** How many answers are drawn. */
  #answers = 0;

  constructor(
    host: ConversationHost,
    root: HTMLElement,
    id: string,
    about: About,
    done: () => void,
    /** The comment being edited before the conversation moved. */
    editing: string | null = null,
  ) {
    super();
    this.#host = host;
    this.#root = root;
    this.#id = id;
    this.#about = about;
    this.#done = done;
    this.#first = editing;
  }

  #thread(): Thread | null {
    return this.#host.comments.store.find(this.#id)?.thread ?? null;
  }

  override onload(): void {
    const thread = this.#thread();
    if (!thread) return;
    const { comments, composer } = this.#host;
    const header = this.#root.createEl('header', { cls: 'mc-box-header' });
    drawSubject(header, thread);
    const actions = header.createDiv({ cls: 'mc-actions' });
    const isResolved = thread.resolvedAt !== null;
    if (thread.messages.length > 0)
      iconButton(
        actions,
        isResolved ? 'undo-2' : 'check',
        isResolved ? 'Open again' : 'Resolve',
        'mc-resolve',
        () => {
          void comments
            .resolve([thread], !isResolved)
            .catch(report)
            .then(() => this.#done());
        },
      );
    iconButton(actions, 'copy', 'Copy as text', '', () =>
      this.#host.copy(this.#about.note, this.#thread() ?? thread),
    );
    iconButton(
      actions,
      'trash-2',
      'Delete the thread here',
      'mc-delete',
      () => {
        this.#done();
        this.#host.remove(thread);
      },
    );
    iconButton(actions, 'x', 'Close', '', () => this.#done());

    const { note } = this.#about;
    if (this.#host.found(note, thread) === 'no')
      pill(this.#root, 'Attach to new text', () =>
        this.#host.attach(note, thread),
      );

    this.#messages = this.#root.createDiv({ cls: 'mc-messages' });
    const view = new IntersectionObserver((entries) => {
      this.#isInView = entries.at(-1)?.isIntersecting === true;
      this.#read(this.#thread());
    });
    view.observe(this.#root);
    this.register(() => view.disconnect());
    this.refresh();
    this.#updateReply = composer.open(this.#root, {
      owner: this,
      key: `thread:${this.#id}`,
      placeholder: thread.messages.length > 0 ? 'Reply…' : 'Add a comment…',
      about: this.#about,
      usual: () => {
        const now = this.#thread();
        return now ? comments.goesOnTo(now) : null;
      },
      blocked: (receiver) => comments.blocked(this.#id, receiver),
      submit: (said) => comments.reply(this.#id, this.#about, said),
    });
    if (this.#first === null) {
      // To the newest one, once the field has taken its room.
      this.#toNewest(this.#messages);
      return;
    }
    this.#edit(this.#first);
    this.#messages
      .querySelector('.is-editing')
      ?.scrollIntoView({ block: 'nearest' });
  }

  /** All of it, or its beginning when there is no room for all. */
  #toNewest(list: HTMLElement): void {
    const { comments } = this.#host;
    const thread = this.#thread();
    // It may be an answer to an earlier comment than the last one.
    const at = thread && comments.newest(thread)?.at;
    const index =
      thread?.messages.findIndex(
        (message) =>
          at !== undefined && comments.answer(thread, message)?.at === at,
      ) ?? -1;
    const newest =
      list.children[index]?.querySelector('.mc-answer') ??
      list.lastElementChild;
    list.scrollTop = list.scrollHeight;
    if (!newest) return;
    const above =
      list.getBoundingClientRect().top - newest.getBoundingClientRect().top;
    if (above > 0) list.scrollTop -= above;
  }

  /** Draws the comments again when something about them changed. */
  refresh(): void {
    const list = this.#messages;
    if (!list) return;
    const thread = this.#thread();
    if (!thread) {
      this.#done();
      return;
    }
    this.#updateReply();
    const { comments } = this.#host;
    const state = JSON.stringify([
      this.#editing,
      ...thread.messages.map((message) => [
        message,
        comments.status(message),
        comments.answer(thread, message),
        // After a refresh there may be a note for an ID in it.
        this.#host.linked(comments.answer(thread, message)?.text ?? ''),
      ]),
    ]);
    if (state === this.#shown) {
      this.#read(thread);
      return;
    }
    const isLonger =
      this.#shown !== '' && thread.messages.length > list.children.length;
    this.#shown = state;
    const scroll = list.scrollTop;
    const isAtEnd = list.scrollHeight - list.clientHeight - scroll < 4;
    const answers = thread.messages.filter(
      (message) => comments.answer(thread, message)?.state === 'done',
    ).length;
    const isAnswered = isAtEnd && answers > this.#answers;
    this.#answers = answers;
    if (this.#drawn) this.removeChild(this.#drawn);
    this.#drawn = this.addChild(new Component());
    list.empty();
    for (const message of thread.messages)
      this.#message(list, thread, message, this.#drawn);
    if (isLonger || isAnswered) this.#toNewest(list);
    else list.scrollTop = scroll;
    this.#read(thread);
  }

  /** Answers that arrive out of view stay unread until the user returns. */
  #read(thread: Thread | null): void {
    if (thread && this.#isInView)
      this.#host.comments.read([thread]).catch(report);
  }

  #edit(message: string | null): void {
    this.#editing = message;
    this.refresh();
    if (message === null) this.focus();
  }

  /** The comment being edited. */
  get editing(): string | null {
    return this.#editing;
  }

  /** Puts the cursor in the field for a reply. */
  focus(): void {
    this.#root
      .querySelector<HTMLElement>(':scope > .mc-composer textarea')
      ?.focus({ preventScroll: true });
  }

  /** Distinguish the answer from the user's own comments. */
  #answer(
    row: HTMLElement,
    thread: Thread,
    message: Message,
    answer: Answered,
  ): void {
    const { name, at, text, count } = answer;
    const element = row.createDiv({ cls: 'mc-answer' });
    const heading = element.createDiv({ cls: 'mc-answer-heading' });
    setIcon(heading.createSpan(), 'corner-down-right');
    heading.createEl('strong', { text: name });
    heading.createSpan({
      text: count === undefined ? 'answered' : `answered ${count} together`,
    });
    if (at !== undefined)
      heading.createEl('time', {
        text: ago(at),
        attr: { datetime: at, 'aria-label': new Date(at).toLocaleString() },
      });
    const body = element.createDiv({ cls: 'mc-answer-body' });
    drawBody(this.#host, { body: text ?? '' }, body, this.#about.note);
    const { changes = [] } = answer;
    const open = changes.filter(({ undo }) => !undo).length;
    if (open > 1)
      pill(
        element,
        `Make ${open === changes.length ? 'all' : 'the other'} ${open} changes`,
        () => this.#host.comments.changeAll(message, answer),
      );
    changes.forEach((change, index) => {
      const pair = element.createDiv({ cls: 'mc-change' });
      const line = pair.createDiv({ cls: 'mc-change-line' });
      line.createSpan({
        text: change.undo ? 'Changed in this note' : 'Not in this note',
      });
      pair.createEl('del', { cls: 'mc-old', text: change.old });
      pair.createEl('ins', { cls: 'mc-new-text', text: change.new });
      pill(line, change.undo ? 'Undo' : 'Make this change', () =>
        this.#host.comments.change(message, answer, index),
      );
    });
    // What is left to do: look at it, and put the thread away.
    const isLast = this.#host.comments.newest(thread)?.at === at;
    if (isLast && thread.resolvedAt === null)
      pill(element, 'Resolve', async () => {
        await this.#host.comments.resolve([thread], true);
        this.#done();
      });
  }

  #message(
    list: HTMLElement,
    thread: Thread,
    message: Message,
    owner: Component,
  ): void {
    const { comments, composer } = this.#host;
    const row = list.createDiv({ cls: 'mc-message' });
    const heading = row.createDiv({ cls: 'mc-message-heading' });
    const { author, createdAt } = message;
    heading.createSpan({ cls: 'mc-avatar', text: initial(author) });
    heading.createEl('strong', { text: author });
    heading.createEl('time', {
      text: ago(createdAt),
      attr: {
        datetime: createdAt,
        'aria-label': new Date(createdAt).toLocaleString(),
      },
    });
    const canEdit = comments.canEdit(message);
    if (canEdit && this.#editing === message.id) {
      const status = comments.status(message);
      const send = comments.store.sends.get(message.send ?? '');
      const receiver = message.waiting?.receiver ?? send;
      row.addClass('is-editing');
      composer.open(row, {
        owner,
        key: `edit:${message.id}`,
        placeholder: 'Change this comment…',
        suggestion: message.suggestion,
        about: message.waiting?.about ?? this.#about,
        old: {
          original: JSON.stringify(message),
          text: message.body,
          receiver: receiver ? comments.now(receiver) : null,
          waits: status?.state === 'waiting' || send?.count !== undefined,
          ...(send?.picture !== undefined && {
            picture: comments.store.pictureAt(send.picture).url,
          }),
        },
        blocked: (to) => comments.blocked(this.#id, to),
        submit: async (said) => {
          await comments.edit(thread.id, message, this.#about, said);
          this.#edit(null);
        },
        cancel: () => this.#edit(null),
      });
      return;
    }
    const actions = heading.createDiv({ cls: 'mc-actions' });
    if (canEdit)
      iconButton(actions, 'pencil', 'Edit', '', () => this.#edit(message.id));
    // The button above deletes the whole thread, which is the same for one.
    if (thread.messages.length > 1)
      iconButton(
        actions,
        'trash-2',
        'Delete this comment here',
        'mc-delete',
        () => this.#host.removeMessage(thread, message),
      );
    const body = row.createDiv({ cls: 'mc-message-body' });
    drawBody(this.#host, message, body, this.#about.note);
    drawPicture(row, comments, message);
    const answer = comments.answer(thread, message);
    if (answer?.state === 'done' && answer.words === undefined)
      this.#answer(row, thread, message, answer);
    else statusLine(row, comments, thread, message);
    if (!canEdit)
      composer.showUnsentEdit(row, `edit:${message.id}`).catch(report);
  }
}

/** The file that went along. Images in the comment itself stay links. */
function drawPicture(
  row: HTMLElement,
  { store }: Comments,
  { send }: Message,
): void {
  const name = store.sends.get(send ?? '')?.picture;
  if (name === undefined) return;
  drawImage(row.createDiv({ cls: 'mc-picture' }), store.pictureAt(name).url);
}

/** What became of a comment that arrived, and with whom it is. */
function drawFate(
  element: HTMLElement,
  answer: Answered | null,
  name: string,
  isCard = false,
): void {
  const say = (words: string): string =>
    isCard ? `${words.slice(0, 1).toLowerCase()}${words.slice(1)}` : words;
  if (answer?.words === undefined) {
    element.setText(`${say(answer ? 'Seen by' : 'Sent to')} ${name}`);
    return;
  }
  const cls = answer.isUrgent ? 'mc-warning' : '';
  element.createSpan({ cls, text: say(answer.words) });
  element.appendText(` · ${name}`);
}

function iconOf(answer: Answered | null): string {
  if (!answer) return 'check';
  if (answer.isUrgent) return 'alert-circle';
  if (answer.words === undefined) return 'eye';
  return answer.state === 'done' ? 'check-check' : 'circle-dashed';
}

/** "Sending…", "Sent to …", or why it failed with "Try again". */
function statusLine(
  parent: HTMLElement,
  comments: Comments,
  thread: Thread,
  message: Message,
): void {
  const status = comments.status(message);
  const line = parent.createDiv({ cls: 'mc-status' });
  if (!status) {
    line.addClass('is-private');
    setIcon(line.createSpan(), 'lock');
    line.createSpan({ text: 'Only kept here' });
    return;
  }
  const { state, name, reason, unsure, canRetry, isRisky, count, link } =
    status;
  const answer = comments.answer(thread, message);
  line.addClass(`is-${state}`);
  line.toggleClass('is-urgent', answer?.isUrgent === true);
  line.setAttribute('role', 'status');
  setIcon(
    line.createSpan(),
    {
      waiting: 'clock',
      sending: 'loader-2',
      sent: iconOf(answer),
      failed: 'alert-circle',
    }[state],
  );
  const others = count === undefined ? '' : `, ${count} comments together`;
  const words = line.createSpan();
  if (state === 'sent') drawFate(words, answer, name);
  else
    words.setText(
      {
        waiting: `Not sent yet · for ${name}`,
        sending: status.canStop ? 'Working on it' : `Sending to ${name}…`,
        failed: status.isQuestion
          ? (reason ?? '')
          : `${unsure ? 'Not confirmed' : 'Not sent'}${others}. ${reason ?? ''}`,
      }[state],
    );
  if (status.canStop) pill(line, 'Stop', async () => comments.cancel(message));
  if (link) {
    words.appendText(' ');
    words.createEl('a', {
      cls: 'external-link',
      text: link.label,
      attr: { href: link.href, target: '_blank', rel: 'noopener nofollow' },
    });
  }
  const { waiting } = message;
  if (state === 'waiting' && waiting)
    pill(line, 'Send only this', () =>
      comments.sendWaiting(waiting.receiver, [message]),
    );
  if (canRetry)
    pill(line, isRisky ? 'Send again anyway' : 'Try again', () =>
      comments.retry(message, isRisky),
    );
}

/** Preview an answer newer than the last comment on the closed card. */
function drawHint(
  card: HTMLElement,
  { name, text, changes = [] }: Answered,
): void {
  const element = card.createDiv({ cls: 'mc-card-answer' });
  setIcon(element.createSpan(), 'corner-down-right');
  const words = element.createDiv();
  words.createEl('strong', { text: name });
  // Only its first words, as text: the thread has all of it.
  words.appendText(` ${plainText(partsOf(text ?? ''))}`);
  const made = changes.filter(({ undo }) => undo).length;
  const open = changes.length - made;
  if (made > 0)
    card.createDiv({
      cls: 'mc-card-changes',
      text: `${counted(made, 'change')} made in this note`,
    });
  if (open > 0)
    card.createDiv({
      cls: 'mc-card-changes',
      text: `${counted(open, 'change')} proposed, not made`,
    });
}

/** Below a card: who wrote last and when, and what became of the comments. */
export function drawEnd(
  card: HTMLElement,
  comments: Comments,
  thread: Thread,
  isInMargin: boolean,
): void {
  drawLine(card, comments, thread, isInMargin);
  const answer = comments.newest(thread);
  if (answer) drawHint(card, answer);
  if (comments.isNew(thread))
    card.createSpan({ cls: 'mc-new', attr: { 'aria-label': 'New answer' } });
}

function drawLine(
  card: HTMLElement,
  comments: Comments,
  thread: Thread,
  isInMargin: boolean,
): void {
  const last = thread.messages.at(-1);
  if (!last) return;
  const answer = comments.answer(thread, last);
  // In the margin, omit the expected status for a single sent comment.
  const isUsual =
    thread.messages.length === 1 &&
    comments.status(last)?.state === 'sent' &&
    (!answer || comments.newest(thread) !== null);
  if (isInMargin && isUsual) return;
  const line = card.createDiv({ cls: 'mc-card-line' });
  const count = thread.messages.length;
  if (!isInMargin)
    line.createSpan({ text: `${last.author} · ${ago(last.createdAt)}` });
  if (count > 1) line.createSpan({ text: counted(count, 'comment') });
  const failures = thread.messages
    .map((message) => comments.status(message))
    .filter((entry) => entry?.state === 'failed');
  const status = comments.status(last);
  if (failures.length === 0) {
    const words = line.createSpan({ cls: 'mc-card-status' });
    if (!status) words.setText('only kept here');
    else if (status.state === 'waiting')
      words.setText(`not sent yet · for ${status.name}`);
    else if (status.state === 'sending')
      words.setText(status.canStop ? 'Working on it' : 'sending…');
    // An answer to read stands below.
    else if (!comments.newest(thread))
      drawFate(words, answer, status.name, true);
    return;
  }
  const isSure = failures.every((entry) => !entry?.unsure);
  // What may arrive twice is for the thread, which says so for each comment.
  const canRetry =
    failures.some((entry) => entry?.canRetry) &&
    !failures.some((entry) => entry?.isRisky);
  const isQuestion = failures.every((entry) => entry?.isQuestion);
  const state = isQuestion
    ? 'No answer'
    : isSure
      ? 'Not sent'
      : 'Not confirmed';
  const all = comments.repeats(thread);
  const together = all > 1 ? ` (${all} comments)` : '';
  if (canRetry)
    pill(line, `${state} · Try again${together}`, () =>
      comments.retryAll(thread),
    ).addClass('is-warning');
  // The card opens the thread, which says why.
  else line.createSpan({ cls: 'mc-warning', text: `${state} · Open` });
}
