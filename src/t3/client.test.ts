import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Receiver } from '#core/destination.ts';

import { T3, checkAddress } from './client.ts';
import { T3Destination, matching } from './destination.ts';
import { postHere } from './http.ts';

async function bodyOf(request: IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of request) text += String(chunk);
  return text;
}

const threads = (mac: string) => [
  { threadId: `${mac}-1`, title: `Build on ${mac}`, updatedAt: '2026-01-02' },
  { threadId: `${mac}-2`, title: 'Old', updatedAt: '2026-01-01' },
  { threadId: `${mac}-3`, title: 'Child', updatedAt: '9', readOnly: true },
  { threadId: `${mac}-4`, title: 'Moved', updatedAt: '9', movedTo: {} },
];

const answerJson = (response: ServerResponse, status: number, value: unknown) =>
  response
    .writeHead(status, { 'Content-Type': 'application/json' })
    .end(JSON.stringify(value));

const tool = (name: string, input: Record<string, unknown>) => {
  const mac = String(input['environmentId'] ?? 'here');
  if (name === 't3_environment_links')
    return {
      environmentId: 'here',
      links: [
        { environmentId: 'dev', label: 'Dev', status: 'reachable' },
        { environmentId: 'srv', label: 'Server', status: 'expired' },
      ],
    };
  if (name === 't3_thread_list') return { threads: threads(mac) };
  if (name === 't3_thread_wait')
    // The user moved the message into the previous turn, which answers it.
    return { runId: 'run-1', status: turn.status, timedOut: turn.timedOut };
  if (name === 't3_thread_read')
    return {
      thread: { activeRunId: turn.active, pendingRequestCount: turn.asks },
    };
  return { messageId: 'm1', runId: 'run-2', delivery: turn.delivery };
};
const turn = {
  status: 'queued',
  timedOut: true,
  active: 'run-1',
  asks: 0,
  delivery: 'queued',
};

/** T3's sign-in and three tools, as its source at 0.1.18 has them. */
function fakeT3() {
  const state = {
    registration: '',
    client: '',
    challenge: '',
    redirect: '',
    tokens: new Set<string>(),
    calls: [] as [string, Record<string, unknown>][],
    drop: false,
    refuse: '',
    /** Paths that answer 500, or send the caller elsewhere. */
    broken: new Set<string>(),
    elsewhere: '',
  };
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://x');
      const body = await bodyOf(request);
      if (state.broken.has(url.pathname)) {
        answerJson(response, 500, {});
        return;
      }
      if (state.elsewhere) {
        response.writeHead(307, { Location: state.elsewhere }).end();
        return;
      }
      if (url.pathname === '/oauth/mcp/register') {
        const registration = JSON.parse(body);
        state.redirect = registration.redirect_uris[0];
        state.registration = registration.client_name;
        answerJson(response, 201, { client_id: 'client' });
      } else if (url.pathname === '/oauth/mcp/token') {
        const form = new URLSearchParams(body);
        const proof = createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url');
        if (form.get('code') !== 'code-1' || proof !== state.challenge) {
          answerJson(response, 400, {
            error: 'invalid_grant',
            error_description: 'No.',
          });
          return;
        }
        const token = `token-${state.tokens.size + 1}`;
        state.tokens.add(token);
        answerJson(response, 200, {
          access_token: token,
          expires_in: 2_592_000,
        });
      } else if (url.pathname === '/oauth/mcp/revoke') {
        state.tokens.delete(new URLSearchParams(body).get('token') ?? '');
        answerJson(response, 200, {});
      } else {
        const token = request.headers.authorization?.replace('Bearer ', '');
        if (!state.tokens.has(token ?? '')) {
          answerJson(response, 401, {});
          return;
        }
        const call = JSON.parse(body);
        if (call.method === 'initialize')
          state.client = call.params.clientInfo.name;
        if (call.method !== 'tools/call') {
          response.setHeader('Mcp-Session-Id', 's1');
          answerJson(response, 200, {
            jsonrpc: '2.0',
            id: call.id,
            result: {},
          });
          return;
        }
        const { name, arguments: input } = call.params;
        state.calls.push([name, input]);
        if (state.drop) {
          request.socket.destroy();
          return;
        }
        const result = state.refuse
          ? { isError: true, content: [{ type: 'text', text: state.refuse }] }
          : { structuredContent: tool(name, input), content: [] };
        // T3 may answer as an event stream.
        response
          .writeHead(200, { 'Content-Type': 'text/event-stream' })
          .end(
            `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: call.id, result })}\n\n`,
          );
      }
    })();
  });
  return { server, state };
}

let server: Server;
let state: ReturnType<typeof fakeT3>['state'];
let address = '';
let secret: string | null = null;
const client = { id: 'test-comments', name: 'Test Comments' };
let t3: T3;
beforeEach(async () => {
  vi.stubGlobal('window', globalThis);
  ({ server, state } = fakeT3());
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = server.address();
  address = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}`;
  secret = null;
  t3 = new T3({
    client,
    http: postHere(2000),
    secrets: {
      read: () => secret,
      write: (value) => {
        secret = value;
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  server.close();
});

/** Simulate the browser's return after approval or an earlier unrelated call. */
const approve =
  (change: (back: URL) => void = () => undefined) =>
  (page: string): void => {
    const asked = new URL(page).searchParams;
    state.challenge = asked.get('code_challenge') ?? '';
    const back = new URL(asked.get('redirect_uri') ?? '');
    back.searchParams.set('code', 'code-1');
    back.searchParams.set('state', asked.get('state') ?? '');
    back.searchParams.set('iss', address);
    change(back);
    void fetch(back).catch(() => undefined);
  };

describe('signing in', () => {
  it('keeps the token in the secret box, and ends it on signing out', async () => {
    await t3.signInAt(address, approve());
    expect(t3.signedIn?.until.getTime()).toBeGreaterThan(Date.now());
    expect(secret).toContain('token-1');
    await t3.signOut();
    expect([t3.signedIn, state.tokens.size]).toEqual([null, 0]);
  });

  it.each([
    ['a wrong state', (back: URL) => back.searchParams.set('state', 'x')],
    ['another path', (back: URL) => void (back.pathname = '/')],
  ])('ignores a call with %s', async (_name, change) => {
    await expect(t3.signInAt(address, approve(change), 300)).rejects.toThrow(
      'took too long',
    );
    expect(secret).toBeNull();
  });

  it('stops when T3 says no, or another server answers', async () => {
    const no = approve((back) => back.searchParams.delete('code'));
    await expect(t3.signInAt(address, no)).rejects.toThrow('not approved');
    const other = approve((back) => back.searchParams.set('iss', 'http://e'));
    await expect(t3.signInAt(address, other)).rejects.toThrow('not approved');
  });

  it('sends the token only to this machine', () => {
    expect(checkAddress('http://localhost:3773/x')).toBe(
      'http://localhost:3773',
    );
    for (const bad of [
      'http://example.org:3773',
      'https://127.0.0.1.example.org',
      'http://127.0.0.1@example.org',
      'file:///x',
      'nothing',
    ])
      expect(() => checkAddress(bad)).toThrow();
  });
});

describe('ending a sign-in', () => {
  it('says so when T3 could not be told', async () => {
    await t3.signInAt(address, approve());
    state.broken.add('/oauth/mcp/revoke');
    expect(await t3.signOut()).toBe(false);
    expect(t3.signedIn).toBeNull();
  });

  it('ends the previous sign-in when the user signs in again', async () => {
    await t3.signInAt(address, approve());
    expect(await t3.signInAt(address, approve())).toBe(true);
    expect([...state.tokens]).toHaveLength(1);
    expect(secret).toContain([...state.tokens][0]);
  });

  it('ends the token of an attempt that another one overtook', async () => {
    const real = postHere(2000);
    const slow = new T3({
      client,
      http: async (request) => {
        const answer = await real(request);
        if (request.url.endsWith('/token')) slow.cancelSignIn();
        return answer;
      },
      secrets: {
        read: () => secret,
        write: (value) => {
          secret = value;
        },
      },
    });
    await expect(slow.signInAt(address, approve())).rejects.toThrow('stopped');
    expect([state.tokens.size, secret]).toEqual([0, null]);
    state.broken.add('/oauth/mcp/revoke');
    await expect(slow.signInAt(address, approve())).rejects.toThrow(
      'stays valid',
    );
  });

  it('never follows a redirect with a token or a code', async () => {
    const other = fakeT3();
    const seen: string[] = [];
    other.server.on('request', (request) => seen.push(request.url ?? ''));
    await new Promise<void>((done) =>
      other.server.listen(0, '127.0.0.1', done),
    );
    const at = other.server.address();
    const port = typeof at === 'object' && at ? at.port : 0;
    await t3.signInAt(address, approve());
    state.elsewhere = `http://127.0.0.1:${port}/`;
    await expect(t3.threads()).rejects.toThrow();
    expect(await t3.signOut()).toBe(false);
    await expect(t3.signInAt(address, approve())).rejects.toThrow('refused');
    other.server.close();
    expect(seen).toEqual([]);
  });
});

describe('@t3', () => {
  const about = {
    note: 'x.md',
    place: '`x.md`',
    lines: ['To read it: `cat x.md`.'],
  };
  const setUp = () => {
    let last: Receiver | null = null;
    const picked: (Receiver | null)[] = [];
    const destination = new T3Destination(t3, {
      signIn: () => undefined,
      last: () => last,
      setLast: (receiver) => {
        last = receiver;
      },
    });
    const rows = async (typed: string) =>
      destination.rows(typed, about, (receiver) => picked.push(receiver));
    return { destination, rows, picked };
  };

  it('knows when a thread was named but not picked', () => {
    const { destination } = setUp();
    expect(destination.unfinished('memo @t3 Right')).toContain('sign in');
    expect(destination.unfinished('me@t3.example')).toBeNull();
  });

  it('keeps `@t3` in the text while signed out', async () => {
    const { rows } = setUp();
    expect(await rows('t')).toMatchObject([{ name: '@t3', fill: 't3 ' }]);
    expect(await rows('t3 build')).toMatchObject([{ fill: 't3 ' }]);
    expect(await rows('other')).toEqual([]);
  });

  it('sends to the thread that was picked, and offers it again', async () => {
    await t3.signInAt(address, approve());
    const { destination, rows, picked } = setUp();
    const found = await rows('t3 dev build');
    expect(state.registration).toBe('Test Comments in Obsidian');
    expect(state.client).toBe('test-comments');
    expect(found[0]?.name).toBe('Build on dev');
    expect(found.at(-1)?.name).toBe('The link to Server has expired');
    found[0]?.pick?.();
    const receiver = picked[0];
    if (!receiver) throw new Error('nothing picked');
    expect(receiver).toMatchObject({ key: 'dev/dev-1', detail: 'Dev' });
    expect((await rows(''))[0]).toMatchObject({ detail: 'Build on dev · Dev' });

    const request = destination.prepare([
      {
        about,
        quote: 'q',
        body: 'Why?',
        author: 'T',
        earlier: [],
      },
    ]);
    expect(request.body).toMatch(/Why\?\n\nTo read it: `cat x.md`\.$/);
    const send = { id: 'id-1', key: receiver.key, request };
    expect(await destination.deliver(send)).toEqual({
      sent: true,
      ref: 'run-2',
    });
    expect(state.calls.at(-1)?.[1]).toMatchObject({
      environmentId: 'dev',
      threadId: 'dev-1',
      clientRequestId: 'id-1',
    });
    // Without a response, only the user can check whether it arrived.
    expect(destination.risk).toContain('send it twice');
  });
});

describe('what became of a message', () => {
  beforeEach(() => t3.signInAt(address, approve()));
  const key = 'dev/mcp:launch:1';
  let destination: T3Destination;
  beforeEach(() => {
    destination = new T3Destination(t3, {
      signIn: () => {},
      last: () => null,
      setLast: () => {},
    });
  });

  const seen = async (status: string, more = {}) => {
    const timedOut = ['queued', 'running'].includes(status);
    Object.assign(turn, { status, timedOut, active: 'run-1', asks: 0 }, more);
    const { state: at, words } = (await destination.follow('run-2', key)) ?? {};
    return [at, words];
  };

  it('follows the turn it was given, until that ends', async () => {
    expect(await seen('queued')).toEqual(['seen', 'Waiting in T3']);
    expect(state.calls.at(-1)).toEqual([
      't3_thread_wait',
      {
        environmentId: 'dev',
        threadId: 'mcp:launch:1',
        runId: 'run-2',
        timeoutMs: 1,
      },
    ]);
    expect(await seen('running')).toEqual(['seen', 'Working on it']);
    expect(await seen('running', { asks: 1 })).toEqual([
      'seen',
      'Needs your answer',
    ]);
    // The question belongs to another turn.
    expect(await seen('running', { asks: 1, active: 'run-9' })).toEqual([
      'seen',
      'Working on it',
    ]);
    expect(await seen('completed')).toEqual(['done', 'Answered']);
    expect(await seen('failed')).toEqual(['done', 'Failed in T3']);
    expect(await seen('interrupted')).toEqual(['done', 'Stopped in T3']);
  });

  it('says nothing when it cannot tell', async () => {
    for (const status of ['idle', 'waiting', 'something new', 'toString'])
      expect(await seen(status)).toEqual([undefined, undefined]);
    // The turn it was pushed into ended without reading it: T3 queues it again.
    const unread = { timedOut: true };
    expect(await seen('completed', unread)).toEqual([undefined, undefined]);
    state.refuse = 'Thread was not found.';
    await expect(destination.follow('run-2', key)).rejects.toThrow();
  });

  it('opens the thread, signed in or not', async () => {
    await t3.signOut();
    expect(destination.open(key).href).toBe(
      'https://app.t3.codes/threads/dev/mcp%3Alaunch%3A1',
    );
  });
});

describe('threads', () => {
  beforeEach(() => t3.signInAt(address, approve()));

  it('lists those of every reachable Mac that take messages', async () => {
    const { threads: found, missing } = await t3.threads();
    expect(found.map(({ threadId, mac }) => [threadId, mac])).toEqual([
      ['here-1', 'this Mac'],
      ['dev-1', 'Dev'],
      ['here-2', 'this Mac'],
      ['dev-2', 'Dev'],
    ]);
    expect(missing).toEqual([{ name: 'Server', hasExpired: true }]);
    expect(matching(found, 'dev build')).toHaveLength(1);
  });

  it('sends once, queued, with the ID that makes a repeat harmless', async () => {
    const thread = { environmentId: 'dev', threadId: 'dev-1' };
    expect(await t3.send(thread, 'Hello', 'id-1')).toBe('run-2');
    expect(state.calls.at(-1)).toEqual([
      't3_thread_send',
      { ...thread, message: 'Hello', mode: 'queue', clientRequestId: 'id-1' },
    ]);
    // After the reply was lost, the user moved the message to another turn.
    turn.delivery = 'steered';
    const again = await t3.send(thread, 'Hello', 'id-1');
    turn.delivery = 'queued';
    expect(again).toBeUndefined();
  });

  it('knows a refusal from a missing answer', async () => {
    const thread = { environmentId: 'here', threadId: 'here-1' };
    state.refuse = 'It runs above this caller’s limit.';
    await expect(t3.send(thread, 'x', 'i')).rejects.toMatchObject({
      message: 'It runs above this caller’s limit.',
      unsure: false,
    });
    state.refuse = '';
    state.drop = true;
    await expect(t3.send(thread, 'x', 'i')).rejects.toMatchObject({
      unsure: true,
    });
  });

  it('is not sure when a linked Mac lost the answer', async () => {
    state.refuse =
      'The connection to the linked environment dropped before its reply arrived. The call may still have run there.';
    await expect(
      t3.send({ environmentId: 'dev', threadId: 'dev-1' }, 'x', 'i'),
    ).rejects.toMatchObject({ unsure: true });
  });

  it('starts again after a session that did not start, or no T3', async () => {
    state.broken.add('/mcp');
    const thread = { environmentId: 'here', threadId: 'here-1' };
    await expect(t3.send(thread, 'x', 'i')).rejects.toMatchObject({
      unsure: false,
    });
    state.broken.clear();
    await t3.send(thread, 'x', 'i');
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await expect(t3.send(thread, 'x', 'i')).rejects.toMatchObject({
      message: expect.stringContaining('Is it running'),
      unsure: false,
    });
  });

  it('asks to sign in again when T3 ended the sign-in', async () => {
    state.tokens.clear();
    await expect(t3.threads()).rejects.toThrow('Sign in to T3');
    expect([t3.signedIn, t3.hasExpired]).toEqual([null, true]);
    expect(secret).not.toContain('token-1');
    await t3.signOut();
    expect(t3.hasExpired).toBe(false);
  });

  it('keeps a new sign-in when a late answer refuses the old one', async () => {
    const old = state.tokens;
    const held = Promise.withResolvers<void>();
    const real = postHere(2000);
    const late = new T3({
      client,
      http: async (request) => {
        const result = await real(request);
        if (request.url.endsWith('/mcp') && result.status === 401)
          await held.promise;
        return result;
      },
      secrets: {
        read: () => secret,
        write: (value) => {
          secret = value;
        },
      },
    });
    old.clear();
    const listing = late.threads().catch(() => undefined);
    await new Promise((done) => setTimeout(done, 100));
    await late.signInAt(address, approve());
    held.resolve();
    await listing;
    expect(late.signedIn).not.toBeNull();
  });
});
