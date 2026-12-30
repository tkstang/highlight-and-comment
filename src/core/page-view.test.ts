import type { TFile, Vault } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';

import { pathBeside, withFiles } from './page-view.ts';
import { framed } from './page.ts';

vi.mock('obsidian', () => ({
  Component: Object,
  FileView: Object,
  arrayBufferToBase64: (data: ArrayBuffer) =>
    Buffer.from(data).toString('base64'),
}));

/** Knows its files by their exact path, like Obsidian. */
function vaultWith(files: Record<string, string>) {
  const asked: string[] = [];
  const vault = {
    getFileByPath: (path: string) => {
      asked.push(path);
      const extension = path.split('.').at(-1);
      return path in files ? { path, extension } : null;
    },
    cachedRead: async ({ path }: TFile) => files[path],
    readBinary: async ({ path }: TFile) => Buffer.from(files[path] ?? ''),
  };
  return { vault: vault as unknown as Vault, asked };
}

describe('pathBeside', () => {
  it('stays in the folder of the page and below', () => {
    expect(pathBeside('a/b/page.html', './img/x%20y.png?v=1#z')).toBe(
      'a/b/img/x y.png',
    );
    expect(pathBeside('page.html', 'x.css')).toBe('x.css');
    for (const link of [
      '../x.png',
      'img/../../x.png',
      '%2e%2e/x.png',
      '..%2fx.png',
      '%2e%2e%5cx.png',
      '/x.png',
      '//web.example/x.png',
      'https://web.example/x.png',
      'app://local/x.png',
      'C:\\x.png',
      'a//x.png',
      '%',
      '',
      '#x',
    ])
      expect(pathBeside('a/b/page.html', link), link).toBeNull();
  });
});

describe('withFiles', () => {
  it('puts in pictures and styles from the folder, and nothing else', async () => {
    const { vault } = vaultWith({
      'a/x.png': 'PNG',
      'a/b&c.png': 'PNG',
      'a/s.css': 'p{content:"</STYLE><script>"}',
      'a/notes.md': 'secret',
      'x.png': 'other',
    });
    const page = [
      `<IMG alt="1 > 0" src=x.png>`,
      `<img alt='Write src="x.png"' src="b&amp;c.png" data-mc="9">`,
      `<img src="../x.png">`,
      `<img src="notes.md">`,
      `<link media='print"' rel="stylesheet preconnect" href="s.css">`,
      `<link rel="icon DNS-Prefetch" href="//web.invalid">`,
      `<link rel="PreConnect" href="https://web.invalid">`,
      `<link rel="icon" href="s.css">`,
      `<meta http-equiv="Refresh" content="0;url=https://web.example">`,
    ].join('|');
    expect((await withFiles(vault, 'a/page.html', page)).split('|')).toEqual([
      `<IMG data-mc="0" src="data:image/png;base64,UE5H" alt="1 > 0" src=x.png>`,
      `<img data-mc="1" src="data:image/png;base64,UE5H" alt='Write src="x.png"' src="b&amp;c.png" data-mc="9">`,
      `<img data-mc="2" src="../x.png">`,
      `<img data-mc="3" src="notes.md">`,
      `<style media="print&quot;">p{content:"<\\/STYLE><script>"}</style>`,
      '',
      '',
      `<link data-mc="7" rel="icon" href="s.css">`,
      '',
    ]);
  });
});

describe('framed', () => {
  const page = framed(
    '"></iframe><script>evil()</script>&quot;',
    'key',
    'once',
  );

  it('keeps whatever the page says inside the inner frame', () => {
    const [, inner = '', rest] =
      /<iframe sandbox="allow-scripts" srcdoc="([^"]*)"><\/iframe>(.*)$/s.exec(
        page,
      ) ?? [];
    expect(rest).toBe('');
    expect(inner).toContain('&quot;></iframe><script>evil()');
    expect(inner).toContain('&amp;quot;');
    expect(page.match(/<iframe/g)).toHaveLength(1);
  });

  it('lets run only what has the word of this one time', () => {
    const rules = page.match(/content="([^"]*)"/g) ?? [];
    const [outer = ''] = rules;
    for (const rule of [
      "default-src 'none'",
      "script-src 'nonce-once'",
      "frame-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
    ])
      expect(outer).toContain(rule);
    expect(outer).not.toMatch(/unsafe-eval|https?:|blob:|\*/);
    expect(outer).not.toContain("script-src 'unsafe-inline'");
    // The same rules for the page, before anything of it.
    const at = (text: string) => page.indexOf(text);
    expect(page).toContain(`content=&quot;${outer.slice(9, -1)}&quot;`);
    expect(at('content=&quot;')).toBeLessThan(at('evil()'));
  });
});
