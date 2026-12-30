import { readFileSync, readdirSync } from 'node:fs';

import { expect, it } from 'vitest';

const allowed = {
  'main.ts': /^(?:#agents\/|#core\/|#t3\/|obsidian$)/,
  core: /^(?:node:(?:os|fs|path)$|\.\/|obsidian$|@codemirror\/|@lezer\/|entities$)/,
  agents: /^(?:\.\/|#core\/|obsidian$|node:)/,
  t3: /^(?:\.\/|#core\/|obsidian$|node:)/,
};

it.each(Object.entries(allowed))('%s imports only what it may', (part, may) => {
  const folder = new URL('../', import.meta.url);
  const files = part.endsWith('.ts')
    ? [part]
    : readdirSync(new URL(part, folder), { recursive: true }).map(
        (name) => `${part}/${name}`,
      );
  for (const file of files) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    const text = readFileSync(new URL(file, folder), 'utf8');
    for (const [, from = ''] of text.matchAll(
      /(?:\bfrom|\bimport\(?|\brequire\()\s*['"]([^'"\n]+)['"]/g,
    )) {
      expect(from, file).toMatch(may);
      expect(from.split('/'), file).not.toContain('..');
    }
    if (part !== 'agents' && part !== 'main.ts')
      expect(text, file).not.toMatch(/\b(?:claude|codex)\b/i);
    if (part === 'core') expect(text, file).not.toMatch(/\bt3\b/i);
  }
});
