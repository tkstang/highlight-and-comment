import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { run } from './run.ts';

let dir: string;
beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'question-')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true });
});

const body = 'Two lines\n--help';
const result = { answer: 'Here', edits: [{ old: 'then', new: 'now' }] };

function fake(script: string) {
  writeFileSync(
    path.join(dir, 'real'),
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const index = args.indexOf('--output-schema');
if (index >= 0) args[index+1] = fs.readFileSync(args[index+1], 'utf8');
fs.appendFileSync('calls',JSON.stringify({
  invoked:process.argv[1], args, body:fs.readFileSync(0,'utf8'),
  // macOS adds the text encoding even to a process started with an empty environment.
  clean:!!process.env.PATH && Object.keys(process.env).every(name => (process.platform === 'darwin' && name === '__CF_USER_TEXT_ENCODING') || ['HOME','USER','LOGNAME','SHELL','TMPDIR','LANG','PATH'].includes(name)),
})+'\\n');
const say = value => console.log(JSON.stringify(value));
const result = ${JSON.stringify(result)};
${script}`,
    { mode: 0o755 },
  );
  const file = path.join(dir, 'link');
  symlinkSync(path.join(dir, 'real'), file);
  return file;
}

const calls = () =>
  readFileSync(path.join(dir, 'calls'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

it.each(['claude', 'codex'] as const)(
  'limits %s, passes only the question on stdin and reads its final answer',
  async (agent) => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'stand-in');
    vi.stubEnv('OTHER_APP', 'stand-in');
    const command = fake(
      agent === 'claude'
        ? `console.log('Starting'); console.error('Another line'); say({structured_output: result});`
        : `const message = text => say({type:'item.completed', item:{type:'agent_message',text}});
       message('Looking now');
       say({type:'error',message:'Reconnecting... 1/5'});
       message(JSON.stringify(result));
       say({type:'turn.completed'});`,
    );
    const reply = await run(agent, command, dir, body, true);
    expect(reply).toMatchObject({
      sent: true,
      answer: { text: 'Here', changes: result.edits },
    });
    const [call] = calls();
    expect(call).toMatchObject({
      body,
      clean: true,
      invoked: agent === 'codex' ? path.join(dir, 'real') : command,
    });
    const schema = call.args.at(agent === 'codex' ? -2 : -1);
    expect(call.args).toEqual(
      agent === 'claude'
        ? [
            '-p',
            '--restricted',
            '--safe-mode',
            '--strict-mcp-config',
            '--tools',
            'Read,Glob,Grep',
            '--no-session-persistence',
            '--output-format',
            'json',
            '--json-schema',
            schema,
          ]
        : [
            'exec',
            '--json',
            '--ephemeral',
            '--skip-git-repo-check',
            '--ignore-user-config',
            '--ignore-rules',
            '--no-read-memories',
            '--no-subagents',
            '--web-search',
            'disabled',
            '-c',
            'approval_policy="never"',
            '-c',
            'project_doc_max_bytes=0',
            '-c',
            'default_permissions="notes"',
            '-c',
            'permissions.notes.filesystem={":minimal"="read",":workspace_roots"="read"}',
            '-c',
            'permissions.notes.network.enabled=false',
            '--output-schema',
            schema,
            '-',
          ],
    );
    expect(JSON.parse(schema)).toMatchObject({
      required: ['answer', 'edits'],
      properties: { edits: { items: { required: ['old', 'new'] } } },
    });
  },
);

it.each(['claude', 'codex'] as const)(
  'never retries an old %s command or shows its output',
  async (agent) => {
    const command = fake(
      `console.error('unknown option: private'); process.exitCode = 1;`,
    );
    const reply = await run(agent, command, dir, body, true);
    expect(reply).toMatchObject({
      sent: false,
      reason: expect.stringMatching(/too old/),
    });
    expect(JSON.stringify(reply)).not.toContain('private');
    expect(calls()).toHaveLength(1);
  },
);

it('discards even a readable proposal if the command failed', async () => {
  const command = fake(
    `say({structured_output:result}); console.error('not signed in'); process.exitCode = 1;`,
  );
  expect(await run('claude', command, dir, body, true)).toMatchObject({
    sent: false,
    reason: expect.stringMatching(/Sign in/),
  });
  expect(calls()).toHaveLength(1);
});

it('rejects a malformed answer even after a valid message', async () => {
  const command =
    fake(`for (const value of [result, {...result, edits:[{old:'a',new:5}]}])
    say({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(value)}});`);
  expect(await run('codex', command, dir, body, true)).toMatchObject({
    sent: false,
  });
});

it.each(['stop', 'timeout'])(
  'ends the command and its child on %s',
  async (action) => {
    const command =
      fake(`const worker = require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)']);
    fs.writeFileSync('worker',String(worker.pid));
    say({structured_output:result});`);
    const controller = new AbortController();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const reply = run('claude', command, dir, body, true, controller.signal);
    const pid = await vi.waitFor(() =>
      Number(readFileSync(path.join(dir, 'worker'), 'utf8')),
    );
    if (action === 'stop') controller.abort();
    else vi.advanceTimersByTime(600_000);
    vi.useRealTimers();
    expect(await reply).toMatchObject({
      sent: false,
      reason: expect.stringMatching(
        action === 'stop' ? /Stopped/ : /ten minutes/,
      ),
    });
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(/ESRCH/));
  },
);
