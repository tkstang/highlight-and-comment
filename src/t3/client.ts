// T3 Code as an outside client: signing in, listing threads and sending to
// one. T3's guide is docs/user/outside-agents.md in pingdotgg/t3code.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

import { NotReached } from './http.ts';
import type { Http, HttpAnswer } from './http.ts';

/** What is kept of a sign-in, in Obsidian's secret storage. */
interface SignIn {
  /** Names this sign-in, without telling anything about the token. */
  id: string;
  address: string;
  token: string;
  expiresAt: number;
}
export interface SecretBox {
  read(): string | null;
  write(value: string): void;
}

export interface T3Thread {
  /** The Mac it runs on, and its ID there. */
  environmentId: string;
  threadId: string;
  title: string;
  mac: string;
  updatedAt: string;
  /** It waits for an answer from the user. */
  isWaiting: boolean;
}

/** A linked Mac whose threads are not in the list. */
export interface MissingMac {
  name: string;
  hasExpired: boolean;
}

/** `unsure`: it may have arrived all the same. */
export class T3Error extends Error {
  readonly unsure: boolean;
  constructor(message: string, unsure = false) {
    super(message);
    this.unsure = unsure;
  }
}

const SIGN_IN = 'Sign in to T3 in the settings of this plugin.';
export const STILL_VALID =
  'T3 could not be told to end the old sign-in, so it stays valid there. End it in T3, under Settings, Sharing & access.';
/** How long to wait for a thread status update. */
const SOON = 15_000;
/** States of a turn that goes on. */
const OPEN = new Set(['queued', 'preparing', 'starting', 'running']);
const PROTOCOL = '2025-06-18';
const STOPPED = 'The sign-in was stopped.';
const NOT_RUNNING = 'T3 does not answer. Is it running on this Mac?';

/**
 * T3 gives a refusal as a sentence, without a code. Only these say for sure
 * that nothing was sent. A linked Mac may have taken a message whose answer
 * was lost, so anything else counts as not confirmed.
 */
const REFUSALS =
  /was not found|is not linked|read-only|above th|did not run there|cannot run in|nothing was sent|no longer accepts|linked environments turned off/i;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/** The token is only ever sent to T3 on this machine. */
export function checkAddress(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new T3Error(`${address} is not an address.`);
  }
  const isHere = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'http:' || !isHere || url.username || url.password)
    throw new T3Error('Use T3 on this Mac, such as http://127.0.0.1:3773.');
  return url.origin;
}

/** One JSON-RPC answer, sent as JSON or as an event stream. */
function readAnswer(answer: HttpAnswer, id: number): Record<string, unknown> {
  const found = answer.text
    .split(/\r?\n/)
    .map((line) => line.replace(/^data: ?/, ''))
    .concat(answer.text)
    .flatMap((part) => {
      try {
        const value: unknown = JSON.parse(part);
        return isObject(value) && value['id'] === id ? [value] : [];
      } catch {
        return [];
      }
    });
  if (!found[0]) throw new T3Error('T3 gave no answer it could read.', true);
  return found[0];
}

/** Parameters from T3's redirect, or null for any other request. */
function readReturn(
  address: string | undefined,
  state: string,
): URLSearchParams | null {
  try {
    const url = new URL(address ?? '', 'http://127.0.0.1');
    const isOurs =
      url.pathname === '/callback' && url.searchParams.get('state') === state;
    return isOurs ? url.searchParams : null;
  } catch {
    return null;
  }
}

export class T3 {
  readonly #client: { id: string; name: string };
  readonly #http: Http;
  readonly #secrets: SecretBox;
  #session: { signIn: string; id: string } | null = null;
  #calls = 0;
  #abort: (() => void) | null = null;
  #attempt = 0;

  constructor(options: {
    client: { id: string; name: string };
    http: Http;
    secrets: SecretBox;
  }) {
    this.#client = options.client;
    this.#http = options.http;
    this.#secrets = options.secrets;
  }

  #stored(): SignIn | null {
    try {
      return JSON.parse(this.#secrets.read() ?? '') as SignIn | null;
    } catch {
      return null;
    }
  }

  #signIn(): SignIn | null {
    const value = this.#stored();
    return value?.token && value.expiresAt > Date.now() ? value : null;
  }

  /** Drops the token, but remembers that there was a sign-in. */
  #expire(signIn: SignIn): void {
    this.#secrets.write(JSON.stringify({ ...signIn, token: '', expiresAt: 0 }));
    this.#session = null;
  }

  /** The previous sign-in expired or ended in T3. */
  get hasExpired(): boolean {
    return this.#stored() !== null && this.#signIn() === null;
  }

  /** The sign-in's ID and last day, or null when there is none. */
  get signedIn(): { id: string; until: Date } | null {
    const signIn = this.#signIn();
    return signIn && { id: signIn.id, until: new Date(signIn.expiresAt) };
  }

  /**
   * Forgets the token here and has T3 end it. False when T3 could not be told:
   * the sign-in then stays valid there.
   */
  async signOut(): Promise<boolean> {
    this.cancelSignIn();
    const signIn = this.#signIn();
    this.#secrets.write('');
    this.#session = null;
    return signIn === null || this.#end(signIn);
  }

  async #end({ address, token }: SignIn): Promise<boolean> {
    try {
      const answer = await this.#http({
        url: `${address}/oauth/mcp/revoke`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
      });
      return answer.status >= 200 && answer.status < 300;
    } catch {
      return false;
    }
  }

  // --- Signing in ----------------------------------------------------------

  cancelSignIn(): void {
    this.#attempt++;
    this.#abort?.();
  }

  /**
   * OAuth with PKCE. The user approves access on T3's page in the browser.
   * End the previous sign-in and return false if T3 could not be told.
   */
  async signInAt(
    address: string,
    openPage: (url: string) => void,
    timeout = 5 * 60_000,
  ): Promise<boolean> {
    this.cancelSignIn();
    const attempt = this.#attempt;
    const isCurrent = () => attempt === this.#attempt;
    const issuer = checkAddress(address);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const waiting = await this.#waitForReturn(state, issuer, timeout);
    try {
      const client = await this.#post(`${issuer}/oauth/mcp/register`, {
        client_name: `${this.#client.name} in Obsidian`,
        redirect_uris: [waiting.redirect],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
      });
      if (!isCurrent()) throw new T3Error(STOPPED);
      const page = new URL(`${issuer}/oauth/mcp/authorize`);
      page.search = new URLSearchParams({
        response_type: 'code',
        client_id: text(client['client_id']),
        redirect_uri: waiting.redirect,
        code_challenge: createHash('sha256')
          .update(verifier)
          .digest('base64url'),
        code_challenge_method: 'S256',
        state,
        resource: `${issuer}/mcp`,
        scope: 'orchestration:read orchestration:operate',
      }).toString();
      openPage(page.toString());
      const code = await waiting.code;
      const answer = await this.#post(
        `${issuer}/oauth/mcp/token`,
        new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: waiting.redirect,
          client_id: text(client['client_id']),
          code_verifier: verifier,
          resource: `${issuer}/mcp`,
        }),
      );
      const token = text(answer['access_token']);
      const seconds = Number(answer['expires_in']);
      if (!token || !(seconds > 0))
        throw new T3Error('T3 did not complete the sign-in.');
      const signIn: SignIn = {
        id: crypto.randomUUID(),
        address: issuer,
        token,
        expiresAt: Date.now() + seconds * 1000,
      };
      if (!isCurrent()) {
        // Another attempt took over, so nobody would ever end this one.
        const isEnded = await this.#end(signIn);
        throw new T3Error(isEnded ? STOPPED : `${STOPPED} ${STILL_VALID}`);
      }
      const before = this.#signIn();
      this.#secrets.write(JSON.stringify(signIn));
      this.#session = null;
      return before === null || (await this.#end(before));
    } finally {
      waiting.close();
    }
  }

  async #post(
    url: string,
    body: Record<string, unknown> | URLSearchParams,
  ): Promise<Record<string, unknown>> {
    const isForm = body instanceof URLSearchParams;
    const answer = await this.#http({
      url,
      headers: {
        'Content-Type': isForm
          ? 'application/x-www-form-urlencoded'
          : 'application/json',
      },
      body: isForm ? body.toString() : JSON.stringify(body),
    }).catch(() => {
      throw new T3Error(NOT_RUNNING);
    });
    let value: unknown;
    try {
      value = JSON.parse(answer.text);
    } catch {
      value = null;
    }
    if (answer.status >= 300 || !isObject(value))
      throw new T3Error(
        // T3's words, never the request: that holds the code.
        `T3 refused the sign-in. ${isObject(value) ? text(value['error_description']) : ''}`.trim(),
      );
    return value;
  }

  /** A local page for the browser to return to during this sign-in. */
  async #waitForReturn(state: string, issuer: string, timeout: number) {
    const { promise: code, resolve, reject } = Promise.withResolvers<string>();
    code.catch(() => undefined); // It is awaited later.
    let port = 0;
    const server = createServer((request, response) => {
      const given = readReturn(request.url, state);
      // Anything on this Mac can call this page; only T3 knows the state.
      if (!given || request.headers.host !== `127.0.0.1:${port}`) {
        response.writeHead(404).end();
        return;
      }
      const result = given.get('code');
      const isFine = result !== null && given.get('iss') === issuer;
      response.once('finish', () => server.closeAllConnections());
      response
        .writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          Connection: 'close',
        })
        .end(
          isFine
            ? 'Signed in. You can close this page and go back to Obsidian.'
            : 'Not signed in. You can close this page.',
        );
      if (isFine) finish(() => resolve(result));
      else
        finish(() =>
          reject(new T3Error('The sign-in was not approved in T3.')),
        );
    });
    // Whatever comes first ends it, and the page is gone from then on.
    const timers =
      typeof window === 'undefined' ? { setTimeout, clearTimeout } : window;
    const finish = (settle: () => void) => {
      timers.clearTimeout(timer);
      this.#abort = null;
      server.close();
      // The last page gets a moment to arrive; nothing else may linger.
      const cleanup = timers.setTimeout(
        () => server.closeAllConnections(),
        500,
      );
      if (typeof cleanup !== 'number') cleanup.unref?.();
      settle();
    };
    const timer = timers.setTimeout(
      () => finish(() => reject(new T3Error('The sign-in took too long.'))),
      timeout,
    );
    this.#abort = () => finish(() => reject(new T3Error(STOPPED)));
    const abort = this.#abort;
    await new Promise<void>((ready, failed) => {
      server.once('error', failed);
      server.listen(0, '127.0.0.1', ready);
    });
    const address = server.address();
    port = typeof address === 'object' && address ? address.port : 0;
    return {
      redirect: `http://127.0.0.1:${port}/callback`,
      code,
      close: () => {
        if (this.#abort === abort) abort();
      },
    };
  }

  // --- Calling T3 ----------------------------------------------------------

  async #rpc(
    signIn: SignIn,
    session: string | null,
    method: string,
    params: unknown,
    timeout?: number,
  ): Promise<{ answer: HttpAnswer; id: number }> {
    const id = ++this.#calls;
    const isNotice = method.startsWith('notifications/');
    let answer: HttpAnswer;
    try {
      answer = await this.#http({
        url: `${signIn.address}/mcp`,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${signIn.token}`,
          'MCP-Protocol-Version': PROTOCOL,
          ...(session !== null && { 'Mcp-Session-Id': session }),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          ...(!isNotice && { id }),
          method,
          params,
        }),
        ...(timeout !== undefined && { timeout }),
      });
    } catch (error) {
      if (error instanceof NotReached) throw new T3Error(NOT_RUNNING);
      throw new T3Error('T3 did not answer.', true);
    }
    if (answer.status === 401) {
      // A late answer to an older sign-in says nothing about the one now.
      if (this.#stored()?.id === signIn.id) this.#expire(signIn);
      throw new T3Error(`T3 no longer knows this sign-in. ${SIGN_IN}`);
    }
    if (answer.status === 404 && session !== null) {
      this.#session = null;
      throw new T3Error('T3 was restarted. Try again.');
    }
    if (answer.status >= 500) throw new T3Error('T3 had an error.', true);
    if (answer.status >= 300) throw new T3Error('T3 refused the call.');
    return { answer, id };
  }

  /** Kept only once T3 has started it completely. */
  async #open(signIn: SignIn): Promise<string> {
    if (this.#session?.signIn === signIn.id) return this.#session.id;
    try {
      const { answer, id } = await this.#rpc(signIn, null, 'initialize', {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: this.#client.id, version: '1' },
      });
      const session = answer.headers['mcp-session-id'];
      if (!session || !isObject(readAnswer(answer, id)['result']))
        throw new T3Error('T3 did not start a session.');
      await this.#rpc(signIn, session, 'notifications/initialized', {});
      this.#session = { signIn: signIn.id, id: session };
      return session;
    } catch (error) {
      // No tool was called yet, so nothing can have been sent.
      throw new T3Error(error instanceof Error ? error.message : String(error));
    }
  }

  async #tool(
    name: string,
    input: Record<string, unknown>,
    timeout?: number,
  ): Promise<Record<string, unknown>> {
    const signIn = this.#signIn();
    if (!signIn)
      throw new T3Error(
        this.hasExpired
          ? `Your sign-in to T3 has expired. ${SIGN_IN}`
          : SIGN_IN,
      );
    const session = await this.#open(signIn);
    const call = { name, arguments: input };
    const { answer, id } = await this.#rpc(
      signIn,
      session,
      'tools/call',
      call,
      timeout,
    );
    const value = readAnswer(answer, id);
    if (isObject(value['error']))
      throw new T3Error(text(value['error']['message']) || 'T3 refused it.');
    const result = isObject(value['result']) ? value['result'] : {};
    const said = list(result['content'])
      .map((part) => text(part['text']))
      .join('\n');
    let content: unknown = result['structuredContent'];
    if (!isObject(content))
      try {
        content = JSON.parse(said);
      } catch {
        content = null;
      }
    if (result['isError'] === true) {
      const reason = (isObject(content) && text(content['message'])) || said;
      throw new T3Error(reason || 'T3 gave no reason.', !REFUSALS.test(reason));
    }
    if (!isObject(content))
      throw new T3Error('T3 gave no answer it could read.', true);
    return content;
  }

  /** Threads of every Mac T3 reaches, last changed first. */
  async threads(
    title = '',
  ): Promise<{ threads: T3Thread[]; missing: MissingMac[] }> {
    const links = await this.#tool('t3_environment_links', {});
    const here = text(links['environmentId']);
    const missing: MissingMac[] = [];
    const macs = [{ id: here, name: 'this Mac' }];
    for (const link of list(links['links']))
      if (link['status'] === 'reachable')
        macs.push({
          id: text(link['environmentId']),
          name: text(link['label']),
        });
      else
        missing.push({
          name: text(link['label']),
          hasExpired: link['status'] === 'expired',
        });
    const lists = await Promise.all(
      macs.map(async (mac) => {
        try {
          const page = await this.#tool('t3_thread_list', {
            allProjects: true,
            limit: 100,
            ...(title !== '' && { titleContains: title }),
            ...(mac.id !== here && { environmentId: mac.id }),
          });
          return list(page['threads'])
            .filter((entry) => !entry['readOnly'] && !entry['movedTo'])
            .map((entry) => ({
              environmentId: mac.id,
              threadId: text(entry['threadId']),
              title: text(entry['title']),
              mac: mac.name,
              updatedAt: text(entry['updatedAt']),
              isWaiting: entry['waitingForInput'] === true,
            }));
        } catch (error) {
          if (mac.id === here) throw error;
          missing.push({ name: mac.name, hasExpired: false });
          return [];
        }
      }),
    );
    return {
      threads: lists
        .flat()
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      missing,
    };
  }

  /**
   * Queued, so that it never cuts into what the thread is doing. T3 answers a
   * repeated request ID with the first result, but only within one sign-in.
   * Returns the ID of the turn it is given, unless that is the turn of another
   * message.
   */
  async send(
    thread: Pick<T3Thread, 'environmentId' | 'threadId'>,
    message: string,
    requestId: string,
  ): Promise<string | undefined> {
    const sent = await this.#tool('t3_thread_send', {
      environmentId: thread.environmentId,
      threadId: thread.threadId,
      message,
      mode: 'queue',
      clientRequestId: requestId,
    });
    if (!text(sent['messageId']))
      throw new T3Error('T3 did not confirm the message.', true);
    // An earlier attempt arrived and the user moved it into the running turn.
    // T3 may still take it out again, and then this ID says nothing about it.
    if (sent['delivery'] === 'steered') return undefined;
    return text(sent['runId']) || undefined;
  }

  /**
   * Check progress on the turn that received the message. If the user moved
   * the message into the previous turn, T3 reports that turn instead.
   */
  async turn(
    { environmentId, threadId }: Pick<T3Thread, 'environmentId' | 'threadId'>,
    runId: string,
  ): Promise<{ status: string; isWaiting: boolean }> {
    const ask = (name: string, input: Record<string, unknown>) =>
      this.#tool(name, { environmentId, threadId, ...input }, SOON);
    // It is only asked, not waited for.
    const turn = await ask('t3_thread_wait', { runId, timeoutMs: 1 });
    const status = text(turn['status']);
    const isOver = turn['timedOut'] === false;
    // That turn ended without reading the message, which gets another one.
    if (!isOver && !OPEN.has(status)) return { status: '', isWaiting: false };
    if (status !== 'running') return { status, isWaiting: false };
    // T3 reports a turn awaiting user input as running. Check the thread
    // without reading messages by asking for a position beyond the last one.
    const { thread: now } = await ask('t3_thread_read', {
      afterPosition: Number.MAX_SAFE_INTEGER,
      limit: 1,
    });
    const isWaiting =
      isObject(now) &&
      now['activeRunId'] === turn['runId'] &&
      Number(now['pendingRequestCount']) > 0;
    return { status, isWaiting };
  }
}
