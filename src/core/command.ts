import { accessSync, constants, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const isRunnable = (file: string): boolean => {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** Obsidian does not see the shell's PATH, so look where Node tools live. */
export function locate(
  name: string,
  configured: string,
  home = homedir(),
  searchPath = process.env['PATH'] ?? '',
): string | null {
  if (configured !== '') return isRunnable(configured) ? configured : null;
  const nvm = path.join(home, '.nvm/versions/node');
  let versions: string[] = [];
  try {
    versions = readdirSync(nvm).toSorted((a, b) =>
      b.localeCompare(a, 'en', { numeric: true }),
    );
  } catch {
    // nvm is not installed.
  }
  const folders = [
    ...searchPath.split(path.delimiter),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...['.local/bin', '.volta/bin', '.npm-global/bin'].map((folder) =>
      path.join(home, folder),
    ),
    ...versions.map((version) => path.join(nvm, version, 'bin')),
  ];
  for (const folder of folders) {
    const file = path.join(folder, name);
    if (folder !== '' && isRunnable(file)) return file;
  }
  return null;
}
