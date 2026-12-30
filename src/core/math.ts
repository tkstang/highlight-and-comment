// Finds formulas in a Markdown note.
import { parser } from '@lezer/markdown';

function escaped(text: string, at: number): boolean {
  let start = at;
  while (text[start - 1] === '\\') start--;
  return (at - start) % 2 === 1;
}

/** The first close, or the line break or end of input that stopped the search. */
function closing(text: string, from: number, token: string): number {
  const single = token === '$';
  for (let i = from; i < text.length;) {
    if (single && text[i] === '\n') return i;
    if (!text.startsWith(token, i)) {
      i++;
      continue;
    }
    if (
      !escaped(text, i) &&
      (!single ||
        (/\S/.test(text.charAt(i - 1)) && !/[$0-9]/.test(text.charAt(i + 1))))
    )
      return i;
    i += token.length;
  }
  return text.length;
}

export function formulas(text: string) {
  const spans: { from: number; to: number }[] = [];
  if (!text.includes('$') && !text.includes('\\')) return spans;

  // Only the opening token has to be outside code.
  const code = new Uint8Array(text.length);
  parser.parse(text).iterate({
    enter({ name, from, to }): boolean | void {
      if (
        name === 'InlineCode' ||
        name === 'FencedCode' ||
        name === 'CodeBlock'
      ) {
        code.fill(1, from, to);
        return false;
      }
    },
  });

  const searched = new Map<string, number>();
  for (let at = 0; at < text.length;) {
    const char = text[at];
    if (
      code[at] ||
      (char !== '$' && char !== '\\' && char !== '`') ||
      escaped(text, at)
    ) {
      at++;
      continue;
    }
    if (char === '`') {
      let end = at + 1;
      while (text[end] === '`') end++;
      const next = text.indexOf(text.slice(at, end), end);
      at = next < 0 ? text.length : next + end - at;
      continue;
    }
    let token: string;
    if (char === '$') token = text[at + 1] === '$' ? '$$' : '$';
    else if (text[at + 1] === '(') token = '\\)';
    else if (text[at + 1] === '[') token = '\\]';
    else {
      at++;
      continue;
    }
    const start = at;
    at += token.length;
    if (token === '$' && /\s/.test(text.charAt(at))) continue;
    // A failed search rules out later openers of this kind up to the same boundary.
    if (at <= (searched.get(token) ?? 0)) continue;
    const end = closing(text, at, token);
    if (end === text.length || text[end] === '\n') {
      searched.set(token, end);
      continue;
    }
    const source = text.slice(at, end);
    if (source.trim() === '') continue;
    at = end + token.length;
    spans.push({ from: start, to: at });
  }
  return spans;
}
