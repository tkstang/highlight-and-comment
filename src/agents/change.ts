import { MarkdownView } from 'obsidian';
import type { App, Editor } from 'obsidian';

import { changesActive } from '#core/active.ts';
import { makeAnchor, placeOf } from '#core/anchor.ts';
import type { Anchor } from '#core/anchor.ts';
import type { Change } from '#core/destination.ts';
import { passageText } from '#core/project.ts';
import type { Thread } from '#core/thread.ts';

interface Replacement {
  change: Change;
  from: number;
  to: number;
  text: string;
}

function unique(text: string, part: string): number {
  const at = text.indexOf(part);
  return at === text.lastIndexOf(part) ? at : -1;
}

/** Where `middle` stands between the neighbours of a change that was made. */
function between(text: string, { undo }: Change, middle: string): number {
  if (!undo) return -1;
  const { prefix, suffix } = undo;
  const passage = prefix + middle + suffix;
  const at = unique(text, passage);
  // Where there was no neighbour, the edge of the note was the neighbour.
  if (
    at < 0 ||
    (!prefix && at !== 0) ||
    (!suffix && at + passage.length !== text.length)
  )
    return -1;
  return at + prefix.length;
}

const undoAt = (text: string, change: Change) =>
  between(text, change, change.new);

function remember(text: string, from: number, change: Change) {
  const to = from + change.new.length;
  let size = 24;
  do {
    change.undo = {
      prefix: text.slice(Math.max(0, from - size), from),
      suffix: text.slice(to, to + size),
    };
    size *= 2;
  } while (undoAt(text, change) < 0);
}

function replacements(
  text: string,
  changes: Change[],
  index?: number,
): Replacement[] {
  const found: Replacement[] = [];
  changes.forEach((change, i) => {
    if (index !== undefined && i !== index) return;
    if (change.undo) {
      if (index === undefined) return;
      const from = undoAt(text, change);
      if (from >= 0)
        found.push({
          change,
          from,
          to: from + change.new.length,
          text: change.old,
        });
      return;
    }
    const from = unique(text, change.old);
    if (change.old && from >= 0 && change.old !== change.new)
      found.push({
        change,
        from,
        to: from + change.old.length,
        text: change.new,
      });
  });
  if (index !== undefined) return found;
  const made = changes.flatMap((change) => {
    const { length } = change.new;
    if (!change.undo || length === 0) return [];
    const at = undoAt(text, change);
    if (at >= 0) return [{ from: at, to: at + length }];
    // An edit beside the passage leaves any matching text as a candidate.
    const places: { from: number; to: number }[] = [];
    for (let from = text.indexOf(change.new); from >= 0;) {
      places.push({ from, to: from + length });
      from = text.indexOf(change.new, from + 1);
    }
    return places;
  });
  // Reject both sides of every overlap, including nested matches, and what
  // would change the text of one that was made before.
  return found
    .filter(
      (one) =>
        ![...found, ...made].some(
          (other) =>
            one !== other && one.from < other.to && other.from < one.to,
        ) && !changesActive(text, apply(text, [one])),
    )
    .toSorted((a, b) => a.from - b.from);
}

function apply(text: string, edits: Replacement[]): string {
  let result = '';
  let start = 0;
  for (const edit of edits) {
    result += text.slice(start, edit.from) + edit.text;
    start = edit.to;
  }
  return result + text.slice(start);
}

/** Where an edge of the passage is afterwards. A change over it belongs to it. */
function carried(at: number, edits: Replacement[], isEnd: boolean): number {
  let shift = 0;
  for (const { from, to, text } of edits) {
    if (from >= at) break;
    if (to > at) return from + shift + (isEnd ? text.length : 0);
    shift += text.length - (to - from);
  }
  return at + shift;
}

function inEditor(editor: Editor, edits: Replacement[]) {
  const { left, top } = editor.getScrollInfo();
  // With no explicit selection the editor carries every cursor along.
  editor.transaction(
    {
      changes: edits.map(({ from, to, text }) => ({
        from: editor.offsetToPos(from),
        to: editor.offsetToPos(to),
        text,
      })),
    },
    'comment',
  );
  editor.scrollTo(left, top);
}

export const markdown = (note: string) => /\.md$/i.test(note);

export async function changeNote(
  app: App,
  enabled: () => boolean,
  note: string,
  thread: Thread,
  changes: Change[],
  index?: number,
): Promise<{ moved?: Anchor; reason?: string }> {
  if (!enabled())
    return { reason: '“Agents may change notes” is set to answer only.' };
  const file = app.vault.getFileByPath(note);
  if (!file || !markdown(note))
    return { reason: 'This note is missing or is not Markdown.' };
  const editors = () =>
    app.workspace
      .getLeavesOfType('markdown')
      .flatMap(({ view }) =>
        view instanceof MarkdownView &&
        view.file?.path === note &&
        view.getMode() === 'source'
          ? [view.editor]
          : [],
      );
  const open = editors();
  const editor = open[0];
  const result: { moved?: Anchor; reason?: string } = {};
  const update = (text: string) => {
    if (
      !enabled() ||
      file.path !== note ||
      (!editor && editors().length) ||
      open.some((other) => other.getValue() !== text)
    ) {
      result.reason = 'Check the open copies of this note and try again.';
      return text;
    }
    const edits = replacements(text, changes, index);
    if (!edits.length) {
      if (index === undefined) return text;
      const chosen = changes[index];
      if (chosen?.undo) {
        // The user already undid it. Otherwise it may still be there.
        const isGone = between(text, chosen, chosen.old) >= 0;
        if (isGone) delete chosen.undo;
        result.reason = isGone
          ? 'It is already undone in the note.'
          : 'The note has changed. Copy the old text from the comment.';
      } else
        result.reason = 'The old text must appear exactly once in this note.';
      return text;
    }
    const next = apply(text, edits);
    // Each is harmless by itself. Together they may make a picture.
    if (index === undefined && changesActive(text, next)) return text;
    if (editor) inEditor(editor, edits);

    const place =
      thread.anchor && placeOf({ ...thread, anchor: thread.anchor }, text);
    // Undoing one change can move the neighbours of a second one.
    for (const change of changes) {
      const at = undoAt(text, change);
      if (at < 0 || edits.some((e) => e.change === change)) continue;
      const shift = edits
        .filter((e) => e.to <= at)
        .reduce((n, e) => n + e.text.length - (e.to - e.from), 0);
      if (next.startsWith(change.new, at + shift))
        remember(next, at + shift, change);
    }
    let shift = 0;
    for (const edit of edits) {
      const start = edit.from + shift;
      if (edit.change.undo) delete edit.change.undo;
      else remember(next, start, edit.change);
      shift += edit.text.length - (edit.to - edit.from);
    }
    if (place && edits.some((e) => e.from < place.to && place.from < e.to)) {
      const from = carried(place.from, edits, false);
      const to = carried(place.to, edits, true);
      const passage = next.slice(from, to);
      if (passage.trim())
        result.moved = makeAnchor(next, from, to, passageText(passage));
    }
    return next;
  };
  if (editor) update(editor.getValue());
  else await app.vault.process(file, update);
  return result;
}
