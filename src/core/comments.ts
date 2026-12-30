import type { Anchor } from './anchor.ts';
import { fullName, plain } from './destination.ts';
import type {
  About,
  Answer,
  Destination,
  Item,
  Link,
  Outcome,
  Receiver,
} from './destination.ts';
import type { Picture } from './picture.ts';
import type { CommentStore } from './store.ts';
import type { Color, Message, Send, Thread, Waiting } from './thread.ts';
import { counted } from './words.ts';

export interface Status {
  state: 'waiting' | 'sending' | 'sent' | 'failed';
  /** Of the receiver, with what tells it apart from another of that name. */
  name: string;
  reason?: string;
  /** It may have arrived. */
  unsure?: boolean;
  canRetry?: boolean;
  canStop?: boolean;
  /** A question that got no answer. The reason says it all. */
  isQuestion?: boolean;
  /** A retry could send the message twice and requires confirmation. */
  isRisky?: boolean;
  /** How many comments the message carries, when there are several. */
  count?: number;
  /** Where it is, or may be. */
  link?: Link;
}

/** The comment and its recipient. Without a recipient it stays here. */
export interface Said extends Pick<Message, 'suggestion'> {
  /** Identifies the draft until the save completes. */
  submission?: string;
  body: string;
  /** Undefined keeps the current picture. Null removes it. */
  picture?: Picture | null | undefined;
  receiver: Receiver | null;
  /** Keep it until the user sends the batch. */
  collect?: boolean;
  /** The recipient came from the thread rather than an explicit choice. */
  isUsual?: boolean;
}

/** Everything that waits for one receiver, oldest first. */
export interface Batch {
  receiver: Receiver;
  comments: { note: string; thread: Thread; message: Message }[];
}

/** An answer, and who gave it. */
export interface Answered extends Answer {
  name: string;
  /** How many comments it answers together, when there are several. */
  count?: number;
}

export type Undo = () => Promise<void>;

const subject = (about: About, { moved }: Thread) => ({
  about,
  ...(moved && { moved }),
});

const LOST =
  'Its saved message is missing. Ask whether it arrived before you write it again.';
const CLOSED = 'Obsidian closed before the answer came.';
const NO_WAY = 'This version cannot send it there.';
export const CHANGED =
  'This comment changed meanwhile. Copy your draft before you cancel and reopen it.';
const GONE = 'This comment no longer exists.';
export const ELSEWHERE =
  'This thread goes elsewhere now. Look where your reply goes.';
/** So many are asked about at the same time. */
const AT_ONCE = 4;
/** An answer that is not there yet is not asked for again so soon. */
const PAUSE = 15_000;

/** Everything that can happen to a thread, without any interface. */
export class Comments {
  readonly store: CommentStore;
  readonly #author: () => string;
  readonly #report: (error: unknown) => void;
  readonly #destinations: ReadonlyMap<string, Destination>;
  /** Sends on their way. */
  readonly #sending = new Set<string>();
  readonly #runs = new Map<string, AbortController>();
  /** When each message was last asked about. */
  readonly #looked = new Map<string, number>();
  /** The last question on its way, for each destination. */
  readonly #looking = new Map<string, Promise<unknown>>();
  #isOff = false;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(
    store: CommentStore,
    options: {
      author: () => string;
      destinations: readonly Destination[];
      /** Something went wrong that nobody waits for. */
      report: (error: unknown) => void;
    },
  ) {
    this.store = store;
    this.#report = options.report;
    this.#author = options.author;
    this.#destinations = new Map(
      options.destinations.map((destination) => [destination.id, destination]),
    );
  }

  /**
   * Queue edits and deletions so a message cannot include a comment
   * while it changes. Release the queue as soon as the message leaves,
   * before waiting for an answer.
   */
  #alone<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  /**
   * The same receiver under its name of today. A message keeps the name it
   * was sent to: only an exact repeat is safe.
   */
  now(receiver: Receiver): Receiver {
    return (
      this.#destinations.get(receiver.to)?.now?.(plain(receiver)) ??
      plain(receiver)
    );
  }

  // --- Writing ---------------------------------------------------------------

  /** A new passage, or the whole note. Without `first` it is a highlight. */
  start(
    about: About,
    anchor: Anchor | null,
    color: Color,
    first?: Said,
  ): Promise<string> {
    return this.#alone(async () => {
      const thread: Thread = {
        id: crypto.randomUUID(),
        anchor,
        color,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
        messages: [],
      };
      const save = () =>
        this.store.update(about.note, (threads) => threads.push(thread));
      if (first)
        await this.#say(thread, { about }, first, (message) => {
          thread.messages.push(message);
          return save();
        });
      else await save();
      return thread.id;
    });
  }

  reply(id: string, about: About, said: Said): Promise<void> {
    return this.#alone(async () => {
      const thread = this.#thread(id);
      const now = this.goesOnTo(thread);
      // The comment before it may have been changed while this one waited.
      const to = said.receiver && this.now(said.receiver);
      const isElsewhere =
        now !== undefined && (now?.to !== to?.to || now?.key !== to?.key);
      if (said.isUsual && isElsewhere) throw new Error(ELSEWHERE);
      await this.#say(thread, subject(about, thread), said, (message) =>
        this.store.updateThread(id, (saved) => {
          saved.messages.push(message);
          saved.resolvedAt = null;
        }),
      );
    });
  }

  /** Only what no receiver has. A refused comment gets a new message. */
  edit(id: string, message: Message, about: About, said: Said): Promise<void> {
    return this.#alone(async () => {
      const thread = this.#thread(id);
      const old = thread.messages.find((entry) => entry.id === message.id);
      if (!old) throw new Error(GONE);
      if (JSON.stringify(old) !== JSON.stringify(message))
        throw new Error(CHANGED);
      if (!this.canEdit(old))
        throw new Error('It went out meanwhile. Reply instead.');
      const own = this.store.sends.get(old.send ?? '')?.picture;
      let { picture } = said;
      if (picture === undefined && own !== undefined) {
        picture = await this.store.readPicture(own);
        if (!picture)
          throw new Error(
            'The picture of this comment is gone. Remove it, or paste another one.',
          );
      }
      const next = { ...said, picture };
      this.#check(next);
      // A queued comment belongs to the note as it was when written.
      const at = old.waiting ?? subject(about, thread);
      await this.#say(thread, at, next, async ({ body, send, waiting }) => {
        await this.#retire(old);
        await this.store.updateThread(id, (saved) => {
          const entry = saved.messages.find(({ id: key }) => key === old.id);
          if (!entry) throw new Error(GONE);
          if (JSON.stringify(entry) !== JSON.stringify(message))
            throw new Error(CHANGED);
          delete entry.send;
          delete entry.waiting;
          Object.assign(entry, {
            submission: next.submission,
            suggestion: next.suggestion,
            body,
            ...(send !== undefined && { send }),
            ...(waiting && { waiting }),
          });
        });
      });
    });
  }

  /**
   * Replies default to the last comment's recipient, or stay here if that
   * comment stayed here. Undefined if there are no comments yet.
   */
  goesOnTo({ messages }: Thread): Receiver | null | undefined {
    const last = messages.at(-1);
    if (!last) return undefined;
    const receiver =
      last.waiting?.receiver ?? this.store.sends.get(last.send ?? '');
    return receiver ? this.now(receiver) : null;
  }

  canEdit(message: Message): boolean {
    const status = this.status(message);
    return (
      status === null ||
      status.state === 'waiting' ||
      (status.state === 'failed' && !status.unsure)
    );
  }

  #thread(id: string): Thread {
    const thread = this.store.find(id)?.thread;
    if (!thread) throw new Error('This thread no longer exists.');
    return thread;
  }

  /** Check again on submission in case two fields were open. */
  blocked(id: string, receiver: Receiver | null): string | null {
    if (!receiver || !this.#destinations.get(receiver.to)?.direct) return null;
    const messages = this.store.find(id)?.thread.messages ?? [];
    return messages.some(
      ({ send }) =>
        send &&
        this.#sending.has(send) &&
        this.#destinations.get(this.store.sends.get(send)?.to ?? '')?.direct,
    )
      ? 'Wait for the answer or press Stop.'
      : null;
  }

  /** A picture goes out with its comment now, or not at all. */
  #check({ picture, receiver, collect }: Said): void {
    if (collect && receiver && this.#destinations.get(receiver.to)?.direct)
      throw new Error('Send this question on its own. It cannot be collected.');
    if (!picture) return;
    if (receiver && this.#destinations.get(receiver.to)?.takesPictures) {
      if (!collect) return;
      throw new Error(
        'A comment with a picture cannot wait for others. Send it now, or remove the picture.',
      );
    }
    const able = [...this.#destinations.values()]
      .filter(({ takesPictures }) => takesPictures)
      .map(({ id }) => `@${id}`);
    if (!able.length) throw new Error('Comments cannot include pictures.');
    throw new Error(
      `A picture can only go to ${able.join(' or ')}. Choose that, or remove the picture.`,
    );
  }

  /** Makes a comment, saves it with `save` and sends it when it should go. */
  async #say(
    thread: Thread,
    at: Pick<Waiting, 'about' | 'moved'>,
    said: Said,
    save: (message: Message) => Promise<void>,
  ): Promise<void> {
    this.#check(said);
    const { body, picture, collect } = said;
    const receiver = said.receiver && this.now(said.receiver);
    const message: Message = {
      ...(said.suggestion && { suggestion: said.suggestion }),
      id: said.submission ?? crypto.randomUUID(),
      author: this.#author() || 'You',
      body,
      createdAt: new Date().toISOString(),
    };
    if (receiver === null) return save(message);
    const reason = this.blocked(thread.id, receiver);
    if (reason) throw new Error(reason);
    if (collect)
      return save({
        ...message,
        waiting: { ...at, about: { ...at.about }, receiver: plain(receiver) },
      });
    const items = [this.#item(thread, at, message, receiver)];
    const send = this.#prepare(receiver, items, 'sending');
    if (picture) {
      send.picture = `${send.id}.${picture.type}`;
      await this.store.savePicture(send.picture, picture);
    }
    // Saved before the comment that names it, so its request is never lost.
    await this.store.saveSend(send);
    this.#sending.add(send.id);
    try {
      await save({ ...message, send: send.id });
    } catch (error) {
      this.#sending.delete(send.id);
      throw error;
    }
    this.#deliver(send).catch(this.#report);
  }

  #item(
    thread: Thread,
    at: Pick<Waiting, 'about' | 'moved'>,
    message: Message,
    receiver: Receiver,
  ): Item {
    const anchor = at.moved ?? thread.anchor;
    return {
      about: at.about,
      quote: anchor?.shown ?? null,
      // Its words may be the same, and only what stands around them new.
      isMoved: !!at.moved && at.moved.quote !== thread.anchor?.quote,
      ...(anchor?.heading !== undefined && { heading: anchor.heading }),
      ...(message.suggestion && { suggestion: message.suggestion }),
      body: message.body,
      author: this.#author() || 'Someone',
      // Never a comment that was only kept here, or went to someone else.
      earlier: thread.messages.flatMap((one) => {
        const sent = this.store.sends.get(one.send ?? '');
        if (
          sent?.state !== 'sent' ||
          sent.to !== receiver.to ||
          this.now(sent).key !== receiver.key
        )
          return [];
        const answer = this.answer(thread, one);
        return answer?.text === undefined
          ? [one]
          : [one, { author: answer.name, body: answer.text }];
      }),
    };
  }

  #prepare(
    receiver: Receiver,
    items: readonly Item[],
    state: 'prepared' | 'sending',
  ): Send {
    const destination = this.#destinations.get(receiver.to);
    if (!destination) throw new Error(NO_WAY);
    return {
      version: 1,
      id: crypto.randomUUID(),
      ...plain(receiver),
      state,
      at: new Date().toISOString(),
      ...(items.length > 1 && { count: items.length }),
      request: destination.prepare(items),
    };
  }

  // --- Sending what waits ----------------------------------------------------

  /** The recipient for a queued comment, or null if it isn't queued. */
  #waiting({ send: id, waiting }: Message): Waiting | null {
    if (!waiting) return null;
    const state = id === undefined ? null : this.store.sends.get(id)?.state;
    return state === null || state === 'prepared' || state === 'withdrawn'
      ? { ...waiting, receiver: this.now(waiting.receiver) }
      : null;
  }

  waiting(): Batch[] {
    const batches = new Map<string, Batch>();
    for (const [note, { threads }] of this.store.notes)
      for (const thread of threads)
        for (const message of thread.messages) {
          const receiver = this.#waiting(message)?.receiver;
          if (!receiver) continue;
          const key = JSON.stringify([receiver.to, receiver.key]);
          const batch = batches.get(key) ?? { receiver, comments: [] };
          batch.comments.push({ note, thread, message });
          batches.set(key, batch);
        }
    for (const { comments } of batches.values())
      comments.sort((a, b) =>
        a.message.createdAt.localeCompare(b.message.createdAt),
      );
    return [...batches.values()];
  }

  /** What still waits for this receiver now: all of it, or of these. */
  #still({ to, key }: Receiver, only?: readonly Message[]): Batch['comments'] {
    const batch = this.waiting().find(
      ({ receiver }) => receiver.to === to && receiver.key === key,
    );
    return (batch?.comments ?? []).filter(
      ({ message }) =>
        // Skip comments edited since the user saw the list.
        only?.some(
          (seen) => JSON.stringify(seen) === JSON.stringify(message),
        ) ?? true,
    );
  }

  /** One message for everything that waits for this receiver, or for `only`. */
  async sendWaiting(to: Receiver, only?: readonly Message[]): Promise<void> {
    const send = await this.#alone(async () => {
      const receiver = this.now(to);
      const comments = this.#still(receiver, only);
      if (comments.length === 0) return null;
      const items = comments.flatMap(({ thread, message }) => {
        const { waiting } = message;
        return waiting ? [this.#item(thread, waiting, message, receiver)] : [];
      });
      // Until every comment names it, all of them still wait: a failure or a
      // closed Obsidian here leaves nothing to put right.
      const prepared = this.#prepare(receiver, items, 'prepared');
      await this.store.saveSend(prepared);
      for (const { thread, message } of comments)
        await this.store.updateThread(thread.id, (saved) => {
          const entry = saved.messages.find(({ id }) => id === message.id);
          // The comment may have changed since the message was prepared.
          // For example, the user may have chosen to keep it here.
          if (!entry || JSON.stringify(entry) !== JSON.stringify(message))
            throw new Error(
              'One of the comments was changed meanwhile. Look at it and send again.',
            );
          entry.send = prepared.id;
        });
      const ready: Send = { ...prepared, state: 'sending' };
      this.#sending.add(ready.id);
      try {
        await this.#replace(prepared, ready);
      } catch (error) {
        this.#sending.delete(ready.id);
        throw error;
      }
      return ready;
    });
    if (send) await this.#deliver(send);
  }

  /** They stay here, and go nowhere. */
  stopWaiting(receiver: Receiver): Promise<void> {
    return this.#alone(async () => {
      for (const { thread, message } of this.#still(this.now(receiver))) {
        await this.#retire(message);
        await this.store.updateThread(thread.id, (saved) => {
          const entry = saved.messages.find(({ id }) => id === message.id);
          if (!entry || JSON.stringify(entry) !== JSON.stringify(message))
            throw new Error(CHANGED);
          delete entry.waiting;
          delete entry.send;
        });
      }
    });
  }

  /** An edit and a retry must not both take the same refusal. */
  #replace(before: Send, after: Send): Promise<void> {
    return this.store.updateSend(before.id, (current) => {
      if (JSON.stringify(current) !== JSON.stringify(before))
        throw new Error('Delivery changed meanwhile. Check the comment again.');
      return after;
    });
  }

  /** Retire even a single refusal before unlinking it. A stale retry or a
   * batch still being prepared must then fail before it leaves. */
  async #retire(message: Message): Promise<void> {
    if (message.send === undefined) return;
    const send = this.store.sends.get(message.send);
    if (!send || !this.canEdit(message)) throw new Error(CHANGED);
    if (send.state !== 'withdrawn')
      await this.#replace(send, { ...send, state: 'withdrawn' });
  }

  /**
   * A refused message for several comments is given up when one of them
   * changes: repeating it would send the old text. The others wait again.
   */
  async #withdraw(messages: readonly Message[]): Promise<void> {
    for (const { send: id } of messages) {
      const send = id === undefined ? undefined : this.store.sends.get(id);
      if (
        send?.count !== undefined &&
        send.state === 'failed' &&
        !send.unsure &&
        !this.#sending.has(send.id)
      )
        await this.#replace(send, { ...send, state: 'withdrawn' });
    }
  }

  /** Comments that are carried by this message, as they are now. */
  #carried(id: string): number {
    let count = 0;
    for (const { threads } of this.store.notes.values())
      for (const { messages } of threads)
        count += messages.filter(({ send }) => send === id).length;
    return count;
  }

  #owner(id: string) {
    for (const [note, { threads }] of this.store.notes) {
      const thread = threads.find((one) =>
        one.messages.some((message) => message.send === id),
      );
      if (thread) return { note, thread };
    }
    return null;
  }

  /** A deletion can also arrive from another open copy of the vault. */
  async reload(path: string, exact = false): Promise<void> {
    await this.store.reload(path, exact);
    for (const [id, run] of this.#runs) if (!this.#owner(id)) run.abort();
  }

  cancel(message: Message): void {
    if (message.send) this.#runs.get(message.send)?.abort();
  }

  /** `send` is in `#sending` already. */
  async #deliver(send: Send): Promise<void> {
    const destination = this.#destinations.get(send.to);
    const run = destination?.direct ? new AbortController() : undefined;
    if (run) {
      if (this.#isOff) return;
      this.#runs.set(send.id, run);
    }
    const outcome = await (
      destination
        ? destination.deliver({
            ...send,
            ...(run && { signal: run.signal }),
            ...(send.picture !== undefined && {
              picture: this.store.pictureAt(send.picture).path,
            }),
          })
        : Promise.resolve({ sent: false as const, reason: NO_WAY })
    ).catch((error: unknown) => ({
      sent: false as const,
      reason: error instanceof Error ? error.message : String(error),
      unsure: true,
    }));
    await this.#alone(async () => {
      if (run) {
        this.#runs.delete(send.id);
        if (this.#isOff) return;
        if (run.signal.aborted || !this.#owner(send.id))
          return this.#settle(send, { sent: false, reason: 'Stopped.' });
      }
      await this.#settle(send, outcome);
    });
  }

  async #settle(send: Send, outcome: Outcome): Promise<void> {
    try {
      const { reason: _reason, unsure: _unsure, ...rest } = send;
      const at = new Date().toISOString();
      if (outcome.sent) {
        const { ref, answer } = outcome;
        await this.store.saveSend({
          ...rest,
          state: 'sent',
          at,
          ...(ref !== undefined && { ref }),
          ...(answer && { answer }),
        });
        // Even after an interrupted write the proposal is there to read.
        if (answer?.changes?.length && !this.#isOff)
          await this.#change(send.id, answer);
        return;
      }
      // An earlier try may have arrived. Only an answer settles that, and a
      // refusal now does not.
      const { reason } = outcome;
      // After a definite refusal, check for comments deleted in the meantime.
      // Retrying would send those too.
      const isLess =
        send.count !== undefined && this.#carried(send.id) < send.count;
      await this.store.saveSend({
        ...rest,
        state:
          isLess && !outcome.unsure && !send.unsure ? 'withdrawn' : 'failed',
        at,
        reason,
        ...((outcome.unsure || send.unsure) && { unsure: true }),
      });
    } finally {
      this.#sending.delete(send.id);
      this.store.changed(); // Also when the result could not be saved.
    }
  }

  // --- What became of it -----------------------------------------------------

  /** What a repeat would risk: without an answer, the last try may be there. */
  #risk(send: Send): string | null {
    const isUnsure = send.state === 'sending' || send.unsure === true;
    return (isUnsure && this.#destinations.get(send.to)?.risk) || null;
  }

  status(message: Message): Status | null {
    const waiting = this.#waiting(message);
    if (waiting) return { state: 'waiting', name: fullName(waiting.receiver) };
    if (message.send === undefined) return null;
    const send = this.store.sends.get(message.send);
    if (!send) return { state: 'failed', name: '', reason: LOST, unsure: true };
    const { state, count } = send;
    const name = fullName(this.now(send));
    const about = { name, ...(count !== undefined && { count }) };
    const link = this.#destinations.get(send.to)?.open?.(send.key);
    if (state === 'sent') return { state, ...about, ...(link && { link }) };
    if (state === 'withdrawn')
      return {
        state: 'failed',
        ...about,
        reason: 'The edit was interrupted. Edit this comment again.',
      };
    if (this.#sending.has(send.id))
      return {
        state: 'sending',
        ...about,
        ...(this.#runs.has(send.id) && { canStop: true }),
      };
    const risk = this.#risk(send);
    const reason = state === 'sending' ? CLOSED : (send.reason ?? '');
    const direct = this.#destinations.get(send.to)?.direct;
    return {
      state: 'failed',
      ...about,
      reason: risk ?? reason,
      ...(direct && { isQuestion: true }),
      ...(!direct &&
        (state === 'sending' || send.unsure) && {
          unsure: true,
          ...(link && { link }),
        }),
      canRetry: true,
      ...(risk !== null && { isRisky: true }),
    };
  }

  /** What waits still goes out with the others when its thread is resolved. */
  unsent(thread: Thread): boolean {
    return this.failed(thread) || thread.messages.some((m) => this.#waiting(m));
  }

  /** Resolving a thread settles its failures too. */
  failed(thread: Thread): boolean {
    return (
      thread.resolvedAt === null &&
      thread.messages.some(
        (message) => this.status(message)?.state === 'failed',
      )
    );
  }

  /**
   * Reuse the saved request and ID. `isAgreed` means the user accepted
   * the risk of sending the message twice.
   */
  async retry(message: Message, isAgreed = false): Promise<void> {
    const next = await this.#alone(async () => {
      if (message.send === undefined || this.#sending.has(message.send))
        return null;
      // The comment may have changed or disappeared since the button appeared.
      if (this.#carried(message.send) === 0) return null;
      const saved = this.store.sends.get(message.send);
      if (saved?.state !== 'failed' && saved?.state !== 'sending') return null;
      if (this.#destinations.get(saved.to)?.direct) {
        const reason = this.blocked(
          this.#owner(saved.id)?.thread.id ?? '',
          saved,
        );
        if (reason) throw new Error(reason);
      }
      const risk = this.#risk(saved);
      if (risk !== null && !isAgreed) throw new Error(risk);
      // Without an answer to the last try, that one may have arrived.
      const unsure =
        !this.#destinations.get(saved.to)?.direct &&
        (saved.unsure === true || saved.state === 'sending');
      const { reason: _reason, ...rest } = saved;
      const send: Send = {
        ...rest,
        state: 'sending',
        ...(unsure && { unsure }),
      };
      this.#sending.add(send.id);
      try {
        await this.#replace(saved, send);
      } catch (error) {
        this.#sending.delete(send.id);
        throw error;
      }
      return send;
    });
    if (next) await this.#deliver(next);
  }

  /** One comment for each message of the thread that failed. */
  #failures(thread: Thread): Message[] {
    const failed = thread.messages.filter(
      (message) => this.status(message)?.canRetry,
    );
    return [
      ...new Map(failed.map((message) => [message.send, message])).values(),
    ];
  }

  /** How many comments `retryAll` repeats, those of other threads included. */
  repeats(thread: Thread): number {
    return this.#failures(thread).reduce(
      (sum, message) => sum + (this.status(message)?.count ?? 1),
      0,
    );
  }

  async retryAll(thread: Thread): Promise<void> {
    for (const message of this.#failures(thread)) await this.retry(message);
  }

  /** Only the place changes. Even a collected message keeps its own passage. */
  async attach({ id, resolvedAt }: Thread, anchor: Anchor): Promise<Undo> {
    let before: Anchor | undefined;
    await this.store.updateThread(id, (thread) => {
      if (!thread.anchor || thread.resolvedAt !== resolvedAt)
        throw new Error(CHANGED);
      before = thread.moved;
      thread.moved = anchor;
    });
    return () =>
      this.store.updateThread(id, (thread) => {
        if (before) thread.moved = before;
        else delete thread.moved;
      });
  }

  async resolve(threads: readonly Thread[], resolved: boolean): Promise<void> {
    const at = resolved ? new Date().toISOString() : null;
    for (const { id } of threads)
      await this.store.updateThread(id, (saved) => {
        saved.resolvedAt = at;
      });
  }

  // --- Answers ---------------------------------------------------------------

  /**
   * What became of the message that carries this comment. A message may carry
   * several of a thread, and has one answer: it belongs to the last of them.
   */
  answer(thread: Thread, message: Message): Answered | null {
    const send = this.store.sends.get(message.send ?? '');
    if (!send?.answer) return null;
    const last = thread.messages.findLast((one) => one.send === send.id);
    if (last?.id !== message.id) return null;
    const { count, answer } = send;
    const { name } = this.now(send);
    return { ...answer, name, ...(count !== undefined && { count }) };
  }

  change(message: Message, seen: Answer, index: number): Promise<void> {
    return this.#alone(async () => {
      const reason = await this.#change(message.send ?? '', seen, index);
      if (reason !== undefined) throw new Error(reason);
    });
  }

  /** Makes all that are safe. The others need a click of their own. */
  changeAll({ send: id = '' }: Message, seen: Answer): Promise<void> {
    return this.#alone(async () => {
      const reason = await this.#change(id, seen, 'all');
      const { changes = [] } = this.store.sends.get(id)?.answer ?? {};
      const left = changes.filter(({ undo }) => !undo).length;
      if (reason !== undefined) throw new Error(reason);
      if (left > 0)
        throw new Error(
          `${counted(left, 'change')} not made. Look at ${left === 1 ? 'it' : 'each'} below the answer and choose “Make this change”.`,
        );
    });
  }

  async #change(
    id: string,
    seen: Answer,
    which?: number | 'all',
  ): Promise<string | undefined> {
    // Another copy of the vault may have made it already.
    if (which !== undefined) await this.store.readSend(id);
    const send = this.store.sends.get(id);
    if (which !== undefined && !send) throw new Error(LOST);
    const owner = this.#owner(id);
    const destination = send && this.#destinations.get(send.to);
    if (!destination?.change || !owner || !seen.changes || this.#isOff)
      return undefined;
    const before = JSON.stringify(seen.changes);
    if (JSON.stringify(send?.answer?.changes) !== before)
      throw new Error(CHANGED);
    const changes = structuredClone(seen.changes);
    const { moved, reason } = await destination.change(
      owner.note,
      owner.thread,
      changes,
      which,
    );
    if (JSON.stringify(changes) !== before)
      await this.store.updateSend(id, (current) => {
        if (
          !current.answer ||
          JSON.stringify(current.answer.changes) !== before
        )
          throw new Error(CHANGED);
        return { ...current, answer: { ...current.answer, changes } };
      });
    if (moved)
      await this.store.updateThread(owner.thread.id, (thread) => {
        if (JSON.stringify(thread.moved) === JSON.stringify(owner.thread.moved))
          thread.moved = moved;
      });
    return reason;
  }

  /** The latest completed answer after the last comment, if any. */
  newest(thread: Thread): Answered | null {
    const since = thread.messages.at(-1)?.createdAt ?? '';
    const when = ({ at = '' }: Answered): string => at;
    return (
      thread.messages
        .flatMap((message) => this.answer(thread, message) ?? [])
        .filter((answer) => answer.state === 'done' && when(answer) > since)
        .toSorted((a, b) => when(a).localeCompare(when(b)))
        .at(-1) ?? null
    );
  }

  /** Messages with unread answers that are final or need attention. */
  #unread(thread: Thread): Send[] {
    const ids = new Set(thread.messages.map(({ send }) => send ?? ''));
    return [...ids].flatMap((id) => {
      const send = this.store.sends.get(id);
      const isNews = send?.answer?.state === 'done' || send?.answer?.isUrgent;
      return send && isNews && !send.isRead ? [send] : [];
    });
  }

  isNew(thread: Thread): boolean {
    return thread.resolvedAt === null && this.#unread(thread).length > 0;
  }

  /** Open threads with unread answers across all notes. */
  news(): { note: string; thread: Thread }[] {
    return [...this.store.notes].flatMap(([note, { threads }]) =>
      threads
        .filter((thread) => this.isNew(thread))
        .map((thread) => ({ note, thread })),
    );
  }

  /** Mark current answers as read. Later answers still count as new. */
  async read(threads: readonly Thread[]): Promise<void> {
    const seen = new Map(
      threads
        .flatMap((thread) => this.#unread(thread))
        .map(({ id, answer }) => [id, JSON.stringify(answer)]),
    );
    for (const [id, answer] of seen)
      await this.store.updateSend(id, (send) =>
        JSON.stringify(send.answer) === answer
          ? { ...send, isRead: true }
          : send,
      );
  }

  /**
   * Asks what became of the messages of these threads, and returns how many
   * new answers there are to read. One that was is final and never asked about again.
   * Without an answer from the destination everything stays as it is. One call
   * goes after the other, so that nothing is asked twice at the same time.
   * `only` asks one destination.
   */
  async look(threads: readonly Thread[], only?: string): Promise<number> {
    // Each has a line of its own: one that is slow holds up no other.
    const counts = [...this.#destinations.keys()]
      .filter((to) => only === undefined || to === only)
      .map((to) => {
        const before = this.#looking.get(to) ?? Promise.resolve();
        const result = before.then(() => this.#look(threads, to));
        this.#looking.set(
          to,
          result.catch(() => undefined),
        );
        return result;
      });
    return (await Promise.all(counts)).reduce((all, count) => all + count, 0);
  }

  async #look(threads: readonly Thread[], to: string): Promise<number> {
    const ids = new Set(
      threads.flatMap(({ messages }) => messages.map(({ send }) => send ?? '')),
    );
    const open = [...ids].filter((id) => {
      const send = this.store.sends.get(id);
      return (
        send?.state === 'sent' &&
        send.to === to &&
        send.ref !== undefined &&
        send.answer?.state !== 'done' &&
        Date.now() - (this.#looked.get(id) ?? 0) > PAUSE
      );
    });
    let count = 0;
    const next = async (): Promise<void> => {
      const id = open.shift();
      if (id === undefined || this.#isOff) return;
      this.#looked.set(id, Date.now());
      if (await this.#ask(id).catch(() => false)) count++;
      await next();
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    return count;
  }

  /** True when it was dealt with since the last time, with a text to read. */
  async #ask(id: string): Promise<boolean> {
    const asked = this.store.sends.get(id);
    if (!asked) return false;
    const { to, key, ref, answer: before } = asked;
    const destination = this.#destinations.get(to);
    if (ref === undefined || !destination?.follow) return false;
    const answer = await destination.follow(ref, key);
    // Another window may have heard something since. Then this may be older,
    // unless it is the end.
    const isNews = (send: Send): boolean =>
      answer?.state === 'done' ||
      JSON.stringify(send.answer) === JSON.stringify(before);
    /** The same message still, and more than is known of it. */
    const isMore = (send: Send | undefined): boolean =>
      send?.ref === ref &&
      send.to === to &&
      send.key === key &&
      send.answer?.state !== 'done' &&
      isNews(send) &&
      (send.answer?.state !== answer?.state ||
        send.answer?.words !== answer?.words) &&
      !this.#isOff;
    if (!answer || !isMore(this.store.sends.get(id))) return false;
    let isNew = false;
    await this.store.updateSend(id, (send) => {
      isNew = isMore(send);
      const { isRead: _isRead, ...rest } = send;
      return isNew ? { ...rest, answer } : send;
    });
    return isNew && answer.state === 'done' && answer.words === undefined;
  }

  /** The plugin is turned off: nothing more is asked or written. */
  stop(): void {
    this.#isOff = true;
    for (const run of this.#runs.values()) run.abort();
  }

  // --- Deleting --------------------------------------------------------------

  /** Removes a thread here. What was sent stays where it is. */
  remove(id: string): Promise<Undo | null> {
    return this.#alone(async () => {
      const found = this.store.find(id);
      if (!found) return null;
      for (const message of found.thread.messages) this.cancel(message);
      await this.#withdraw(found.thread.messages);
      const restore = await this.store.remove(id);
      let isBack = false;
      return async () => {
        if (isBack) return;
        isBack = true; // Once, unless it could not be saved.
        await restore().catch((error: unknown) => {
          isBack = false;
          throw error;
        });
      };
    });
  }

  /** Removes one comment here, and with the last one its thread. */
  removeMessage(id: string, message: Message): Promise<Undo | null> {
    const thread = this.store.find(id)?.thread;
    if (thread?.messages.length === 1) return this.remove(id);
    return this.#alone(async () => {
      const old = this.#thread(id).messages.find(
        (entry) => entry.id === message.id,
      );
      if (!old) return null;
      this.cancel(old);
      await this.#withdraw([old]);
      let at = 0;
      let removed: Message | undefined;
      await this.store.updateThread(id, ({ messages }) => {
        at = messages.findIndex((entry) => entry.id === old.id);
        if (at >= 0) removed = messages.splice(at, 1)[0];
      });
      return async () => {
        const back = removed;
        removed = undefined; // Once, unless it could not be saved.
        if (back)
          await this.store
            .updateThread(id, ({ messages }) => messages.splice(at, 0, back))
            .catch((error: unknown) => {
              removed = back;
              throw error;
            });
      };
    });
  }
}
