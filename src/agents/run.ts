import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Change, Outcome } from '#core/destination.ts';

export type Agent = 'claude' | 'codex';

const schema = JSON.stringify({
  type: 'object',
  properties: {
    answer: { type: 'string' },
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: { old: { type: 'string' }, new: { type: 'string' } },
        required: ['old', 'new'],
        additionalProperties: false,
      },
    },
  },
  required: ['answer', 'edits'],
  additionalProperties: false,
});

const claude = [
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
];

const codex = (file: string) => [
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
  file,
  '-',
];

// Never inherit the keys Obsidian has for other programs.
function environment(command: string) {
  const { HOME, USER, LOGNAME, SHELL, TMPDIR, LANG, PATH } = process.env;
  const folders = [
    path.dirname(command),
    ...(PATH ?? '').split(path.delimiter),
    '/usr/bin',
    '/bin',
  ];
  return {
    HOME,
    USER,
    LOGNAME,
    SHELL,
    TMPDIR,
    LANG,
    PATH: folders
      .filter((folder) => path.isAbsolute(folder))
      .join(path.delimiter),
  };
}

const failed = (reason: string): Outcome => ({ sent: false, reason });
const unreadable = 'Could not read the answer.';

function refusal(agent: Agent, diagnostic: string): Outcome {
  if (
    /unknown (?:option|flag)|unexpected argument|unrecognized (?:option|argument)|invalid value .*--|unsupported option/i.test(
      diagnostic,
    )
  )
    return failed(`The ${agent} command is too old. Update it and try again.`);
  if (
    /not (?:logged|signed) in|login|sign in|unauthenticated|authentication|api key|unauthorized|401/i.test(
      diagnostic,
    )
  )
    return failed(`Sign in to ${agent} first.`);
  return failed(`The ${agent} command could not answer. Try again.`);
}

function answer(agent: Agent, stdout: string, allow: boolean): Outcome {
  try {
    let result;
    if (agent === 'claude') {
      // A startup message can come before the JSON.
      const last = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
      if (last.is_error) return refusal(agent, stdout);
      result = last.structured_output;
    } else {
      let message;
      for (const line of stdout.trim().split('\n')) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        // An `error` alone may be a connection that it found again.
        if (event.type === 'turn.failed') return refusal(agent, line);
        if (
          event.type === 'item.completed' &&
          event.item?.type === 'agent_message'
        )
          message = event.item.text;
      }
      result = JSON.parse(message);
    }
    if (
      typeof result?.answer !== 'string' ||
      !result.answer.trim() ||
      !Array.isArray(result.edits)
    )
      return failed(unreadable);
    const changes: Change[] = [];
    if (allow)
      for (const edit of result.edits) {
        if (typeof edit?.old !== 'string' || typeof edit.new !== 'string')
          return failed(unreadable);
        changes.push({ old: edit.old, new: edit.new });
      }
    return {
      sent: true,
      answer: {
        state: 'done',
        text: result.answer,
        at: new Date().toISOString(),
        ...(changes.length && { changes }),
      },
    };
  } catch {
    return failed(unreadable);
  }
}

export async function run(
  agent: Agent,
  command: string,
  cwd: string,
  body: string,
  allow: boolean,
  signal?: AbortSignal,
): Promise<Outcome> {
  let folder: string | undefined;
  try {
    if (signal?.aborted) return failed('Stopped.');
    let args = claude;
    let executable = command;
    if (agent === 'codex') {
      // Through a symlink the command cannot start its own sandbox.
      executable = realpathSync(command);
      folder = mkdtempSync(path.join(tmpdir(), 'comment-'));
      const file = path.join(folder, 'answer.json');
      writeFileSync(file, schema);
      args = codex(file);
    }
    return await new Promise<Outcome>((resolve, reject) => {
      const child = spawn(executable, args, {
        cwd,
        env: environment(command),
        detached: true,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => {
        stdout += chunk;
      });
      child.stderr.setEncoding('utf8').on('data', (chunk) => {
        stderr += chunk;
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(body);
      let stopped = '';
      const stop = (reason: string) => {
        stopped = reason;
        if (!child.pid) return;
        try {
          // The command leads a new process group, including its tools.
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // Already finished.
        }
      };
      const abort = () => stop('Stopped.');
      const timer = setTimeout(
        () => stop('No answer after ten minutes.'),
        600_000,
      );
      signal?.addEventListener('abort', abort);
      child.once('error', reject);
      child.once('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (stopped) resolve(failed(stopped));
        else if (code !== 0) resolve(refusal(agent, stderr + stdout));
        else resolve(answer(agent, stdout, allow));
      });
    });
  } catch {
    return failed(`Could not start ${agent}. Check its path in settings.`);
  } finally {
    if (folder) rmSync(folder, { recursive: true, force: true });
  }
}
