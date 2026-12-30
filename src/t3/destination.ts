import { textOf } from '#core/destination.ts';
import type {
  Answer,
  Destination,
  Link,
  Receiver,
  Row,
} from '#core/destination.ts';
import { ago } from '#core/words.ts';

import { T3Error } from './client.ts';
import type { MissingMac, T3, T3Thread } from './client.ts';

const MOST = 50;
const NAMED = /(?:^|\s)@t3\b/i;

export interface T3Host {
  signIn: () => void;
  /** The thread chosen last. */
  last: () => Receiver | null;
  setLast: (receiver: Receiver) => void;
}

/** Every word typed must be in the title or the name of the Mac. */
export function matching(threads: T3Thread[], typed: string): T3Thread[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return threads.filter(({ title, mac }) => {
    const all = `${title} ${mac}`.toLowerCase();
    return words.every((word) => all.includes(word));
  });
}

const receiverOf = (thread: T3Thread): Receiver => ({
  to: 't3',
  key: `${thread.environmentId}/${thread.threadId}`,
  name: thread.title || 'Untitled',
  detail: thread.mac,
});

const threadOf = (key: string) => {
  const [environmentId = '', ...rest] = key.split('/');
  return { environmentId, threadId: rest.join('/') };
};

const ENDED = { state: 'done', words: 'Answered' } as const;
const FAILED = {
  state: 'done',
  words: 'Failed in T3',
  isUrgent: true,
} as const;
const STOPPED = { state: 'done', words: 'Stopped in T3' } as const;
const QUEUED = { state: 'seen', words: 'Waiting in T3' } as const;
const WORKING = { state: 'seen', words: 'Working on it' } as const;
/** What T3 calls the states of a turn. Another one says nothing. */
const STATES: Record<string, Answer> = {
  queued: QUEUED,
  preparing: QUEUED,
  starting: WORKING,
  running: WORKING,
  completed: ENDED,
  failed: FAILED,
  interrupted: STOPPED,
  cancelled: STOPPED,
  rolled_back: STOPPED,
};

/** `@t3`: a message to a T3 thread on this Mac or one linked to it. */
export class T3Destination implements Destination {
  readonly id = 't3';
  readonly icon = 'message-circle';
  /** T3 knows some repeats, but not all: nothing here can tell which. */
  readonly risk =
    'No answer came, so it may have arrived. Look in the thread first: trying again could send it twice.';
  readonly #t3: T3;
  readonly #host: T3Host;
  #recent: { at: number; found: ReturnType<T3['threads']> } | null = null;

  constructor(t3: T3, host: T3Host) {
    this.#t3 = t3;
    this.#host = host;
  }

  /** The list belongs to a sign-in. */
  forget(): void {
    this.#recent = null;
  }

  rows(
    typed: string,
    _about: unknown,
    pick: (receiver: Receiver) => void,
  ): Row[] | Promise<Row[]> {
    const choose = (receiver: Receiver) => {
      this.#host.setLast(receiver);
      pick(receiver);
    };
    const title = /^t3 (.*)$/i.exec(typed)?.[1];
    if (this.#t3.signedIn === null)
      return title !== undefined || 't3'.startsWith(typed.toLowerCase())
        ? [this.#signIn()]
        : [];
    if (title !== undefined) return this.#threads(title.trim(), choose);

    const last = this.#host.last();
    const rows: (Row & { words: string })[] = [
      ...(last
        ? [
            {
              words: `t3 ${last.name}`,
              name: '@t3',
              detail: `${last.name} · ${last.detail ?? ''}`,
              icon: this.icon,
              pick: () => choose(last),
            },
          ]
        : []),
      {
        words: 't3 thread',
        name: last ? 'Another T3 thread…' : '@t3',
        detail: last ? '' : 'Choose a thread',
        icon: 'search',
        fill: 't3 ',
      },
    ];
    return rows.filter(({ words }) =>
      words.toLowerCase().includes(typed.toLowerCase()),
    );
  }

  #signIn(): Row {
    return {
      name: '@t3',
      detail: this.#t3.hasExpired
        ? 'Your sign-in has expired: sign in again'
        : 'Sign in to T3 first',
      icon: 'log-in',
      // `@t3` stays in the text, so nothing is sent before a thread is chosen.
      fill: 't3 ',
      pick: this.#host.signIn,
    };
  }

  async #threads(
    title: string,
    choose: (receiver: Receiver) => void,
  ): Promise<Row[]> {
    const { threads, missing } = await this.#find(title);
    const rows: Row[] = threads.slice(0, MOST).map((thread) => ({
      name: thread.title || 'Untitled',
      detail: `${thread.isWaiting ? 'needs input · ' : ''}${thread.mac} · ${ago(thread.updatedAt)}`,
      icon: this.icon,
      pick: () => choose(receiverOf(thread)),
    }));
    if (rows.length === 0)
      rows.push({ name: 'No thread found', detail: '', icon: 'search-x' });
    for (const { name, hasExpired } of missing)
      rows.push({
        name: hasExpired
          ? `The link to ${name} has expired`
          : `${name} is offline`,
        detail: hasExpired
          ? 'In T3: Settings, Environments, Linked environments, Link'
          : 'Its threads are not listed',
        icon: hasExpired ? 'unlink' : 'cloud-off',
      });
    return rows;
  }

  /** The newest threads at once; older ones are looked up by title. */
  async #find(
    typed: string,
  ): Promise<{ threads: T3Thread[]; missing: MissingMac[] }> {
    if (!this.#recent || Date.now() - this.#recent.at > 30_000)
      this.#recent = { at: Date.now(), found: this.#t3.threads() };
    const { found } = this.#recent;
    found.catch(() => this.forget());
    const { threads, missing } = await found;
    const near = matching(threads, typed);
    if (near.length >= 5 || typed.length < 3) return { threads: near, missing };
    const more = await this.#t3.threads(typed);
    const known = new Set(near.map(({ threadId }) => threadId));
    return {
      threads: [
        ...near,
        ...more.threads.filter(({ threadId }) => !known.has(threadId)),
      ],
      missing,
    };
  }

  /** Picking a thread takes `@t3` out of the text. */
  unfinished(text: string): string | null {
    if (!NAMED.test(text)) return null;
    return this.#t3.signedIn === null
      ? '@t3 · sign in first'
      : '@t3 · choose a thread';
  }

  prepare(items: Parameters<Destination['prepare']>[0]): { body: string } {
    return { body: textOf(items, true) };
  }

  async deliver({
    id,
    key,
    request,
  }: Parameters<Destination['deliver']>[0]): ReturnType<
    Destination['deliver']
  > {
    try {
      const ref = await this.#t3.send(threadOf(key), request.body, id);
      return { sent: true, ...(ref !== undefined && { ref }) };
    } catch (error) {
      return {
        sent: false,
        reason: error instanceof Error ? error.message : String(error),
        ...((!(error instanceof T3Error) || error.unsure) && { unsure: true }),
      };
    }
  }

  async follow(ref: string, key: string): Promise<Answer | null> {
    const { status, isWaiting } = await this.#t3.turn(threadOf(key), ref);
    if (isWaiting)
      return { state: 'seen', words: 'Needs your answer', isUrgent: true };
    return Object.hasOwn(STATES, status) ? (STATES[status] ?? null) : null;
  }

  /** The address T3's own "Copy thread" gives, for its app or the browser. */
  open(key: string): Link {
    const { environmentId, threadId } = threadOf(key);
    const path = [environmentId, threadId].map(encodeURIComponent).join('/');
    return {
      label: 'Open in T3',
      href: `https://app.t3.codes/threads/${path}`,
    };
  }
}
