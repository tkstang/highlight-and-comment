// The plugin folder in dist/ can be copied straight into a vault's plugins folder.
import { copyFileSync, readFileSync, rmSync } from 'node:fs';

import { build } from 'esbuild';

import manifest from './manifest.json' with { type: 'json' };

const folder = `dist/${manifest.id}`;
rmSync(folder, { recursive: true, force: true });
await build({
  entryPoints: ['src/main.ts'],
  outfile: `${folder}/main.js`,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  // Obsidian brings these. Its editor would not know a second copy.
  external: ['obsidian', 'electron', '@codemirror/*', 'node:*'],
  // Obsidian installs only main.js, manifest.json and styles.css.
  banner: { js: `/*!\n${readFileSync('THIRD_PARTY_NOTICES.md', 'utf8')}*/` },
  legalComments: 'inline',
  logLevel: 'warning',
});
for (const file of ['manifest.json', 'styles.css', 'THIRD_PARTY_NOTICES.md'])
  copyFileSync(file, `${folder}/${file}`);
