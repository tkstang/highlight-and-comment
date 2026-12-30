export type Format = 'bold' | 'italic' | 'code' | 'link' | 'list';

/** What to put in place of `from` to `to`, and what is selected afterwards. */
export interface Change {
  from: number;
  to: number;
  insert: string;
  select: [number, number];
}

const lengthAt = (text: string, mark: string, isEnd: boolean): number => {
  const run = isEnd
    ? new RegExp(`\\${mark}*$`).exec(text)
    : new RegExp(`^\\${mark}*`).exec(text);
  return run?.[0].length ?? 0;
};

/** Puts Markdown around the selected text, or takes it away again. */
export function formatted(
  text: string,
  from: number,
  to: number,
  format: Format,
): Change {
  const selected = text.slice(from, to);
  if (format === 'list') {
    const start = text.lastIndexOf('\n', from - 1) + 1;
    const next = text.indexOf('\n', to);
    const end = next < 0 ? text.length : next;
    const lines = text.slice(start, end).split('\n');
    const isList = lines.every((line) => line.startsWith('- '));
    const insert = lines
      .map((line) => (isList ? line.slice(2) : `- ${line}`))
      .join('\n');
    const at = start + insert.length;
    return {
      from: start,
      to: end,
      insert,
      select: from === to ? [at, at] : [start, at],
    };
  }
  if (format === 'link') {
    const isAddress = /^https?:\/\/\S+$/.test(selected);
    const insert = isAddress ? `[](${selected})` : `[${selected}]()`;
    const at = from + (isAddress || selected === '' ? 1 : insert.length - 1);
    return { from, to, insert, select: [at, at] };
  }
  const mark = { bold: '**', italic: '*', code: '`' }[format];
  const sign = mark.charAt(0);
  const around = Math.min(
    lengthAt(text.slice(0, from), sign, true),
    lengthAt(text.slice(to), sign, false),
  );
  // Three stars are both: bold and italic.
  const isOn = format === 'bold' ? around >= 2 : around % 2 === 1;
  const size = mark.length;
  return isOn
    ? {
        from: from - size,
        to: to + size,
        insert: selected,
        select: [from - size, to - size],
      }
    : {
        from,
        to,
        insert: mark + selected + mark,
        select: [from + size, to + size],
      };
}
