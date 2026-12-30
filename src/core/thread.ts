import { linesAt, placeOf } from './anchor.ts';
import type { Anchor, Place } from './anchor.ts';
import type { About, Answer, Receiver, Request } from './destination.ts';
import { isPage, placeOnPage } from './html.ts';

export const COLORS = ['yellow', 'green', 'blue', 'pink'] as const;
export type Color = (typeof COLORS)[number];

/**
 * One send to one receiver. It has a file of its own, because it may cover
 * several comments, on several notes. A retry reuses its ID.
 */
export interface Send extends Receiver {
  version: 1;
  id: string;
  /**
   * A batch is `prepared` before its comments name it. Editing a prepared
   * or refused send marks it `withdrawn` so it cannot leave. Collected
   * comments then wait again. A single refusal can still be edited.
   */
  state: 'prepared' | 'sending' | 'sent' | 'failed' | 'withdrawn';
  at: string;
  /** How many comments it carries, when there are several. */
  count?: number;
  /** Why it failed, in words for the reader. */
  reason?: string;
  /** It failed without an answer, so it may have arrived. */
  unsure?: boolean;
  request: Request;
  /** Name of the file beside it with the picture that goes along. */
  picture?: string;
  /** How the destination knows the message. */
  ref?: string;
  answer?: Answer;
  /** The user has seen this answer. */
  isRead?: boolean;
}

export interface Suggestion {
  old: string;
  /** Null means delete the passage. */
  new: string | null;
}

export interface Message {
  suggestion?: Suggestion;
  /** The last edit, to recognize a draft already saved. */
  submission?: string;
  id: string;
  author: string;
  body: string;
  createdAt: string;
  /** ID of the send that carries it. */
  send?: string;
  /** Where to send this comment when the user sends the batch. */
  waiting?: Waiting;
}

export interface Waiting {
  receiver: Receiver;
  about: About;
  /** Reattaching the thread must leave the queued passage unchanged. */
  moved?: Anchor;
}

/** A passage with its comments. Without comments it is only a highlight. */
export interface Thread {
  id: string;
  /** Null for a comment on the whole note. */
  anchor: Anchor | null;
  /** Its position after an edit or reattachment to new text. */
  moved?: Anchor;
  color: Color;
  createdAt: string;
  resolvedAt: string | null;
  messages: Message[];
}

/** Whether a thread's passage was found in the note as it is now. */
export type Found = 'yes' | 'changed' | 'uncertain' | 'no' | 'note is gone';

export const canAttach = (found: Found): boolean =>
  found === 'no' || found === 'uncertain';

export function placeIn(
  note: string,
  { anchor, moved }: Pick<Thread, 'anchor' | 'moved'>,
  text: string,
): Place | null {
  if (anchor && isPage(note)) return placeOnPage(moved ?? anchor, text);
  return anchor && placeOf({ anchor, ...(moved && { moved }) }, text);
}

export function foundIn(
  note: string,
  thread: Pick<Thread, 'anchor' | 'moved'>,
  text: string | undefined,
): Found {
  if (text === undefined || !thread.anchor) return 'yes';
  const place = placeIn(note, thread, text);
  if (!place) return 'no';
  if (place.changed) return 'changed';
  if (!/\.md$/i.test(note)) return 'yes';
  // The last recorded position or the original one.
  const words = text.slice(place.from, place.to);
  const isSure = [thread.moved, thread.anchor].some(
    (one) => one?.quote === words && linesAt(one, text) !== null,
  );
  return isSure ? 'yes' : 'uncertain';
}

export interface NoteFile {
  version: 1;
  note: string;
  threads: Thread[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** It becomes part of a file name. */
const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{1,64}$/.test(value);

const hasStrings = (value: Record<string, unknown>, ...keys: string[]) =>
  keys.every((key) => typeof value[key] === 'string');

export const isSuggestion = (value: unknown): value is Suggestion =>
  isObject(value) &&
  typeof value['old'] === 'string' &&
  (value['new'] === null || typeof value['new'] === 'string');

const isMessage = (value: unknown): boolean =>
  isObject(value) &&
  hasStrings(value, 'id', 'author', 'body', 'createdAt') &&
  (value['suggestion'] === undefined || isSuggestion(value['suggestion'])) &&
  (value['send'] === undefined || isId(value['send'])) &&
  (value['waiting'] === undefined || isWaiting(value['waiting']));

const isWaiting = (value: unknown): boolean =>
  isObject(value) &&
  (value['moved'] === undefined || isAnchor(value['moved'])) &&
  isObject(value['receiver']) &&
  hasStrings(value['receiver'], 'to', 'key', 'name') &&
  isObject(value['about']) &&
  hasStrings(value['about'], 'note', 'place') &&
  Array.isArray(value['about']['lines']);

const isAnchor = (value: unknown): boolean =>
  isObject(value) && hasStrings(value, 'shown', 'quote', 'prefix', 'suffix');

const isThread = (value: unknown): boolean =>
  isObject(value) &&
  hasStrings(value, 'id', 'color', 'createdAt') &&
  (value['anchor'] === null || isAnchor(value['anchor'])) &&
  (value['moved'] === undefined || isAnchor(value['moved'])) &&
  Array.isArray(value['messages']) &&
  value['messages'].every(isMessage);

/** Throws on anything it does not understand, so that it is never written over. */
export function parseNoteFile(text: string): NoteFile {
  const value: unknown = JSON.parse(text);
  if (
    !isObject(value) ||
    value['version'] !== 1 ||
    typeof value['note'] !== 'string' ||
    !Array.isArray(value['threads']) ||
    !value['threads'].every(isThread)
  )
    throw new Error('It is not a comment file this version can read.');
  // Fields it does not know are kept: the parsed value is what is written back.
  return value as unknown as NoteFile;
}

const isChange = (value: unknown): boolean =>
  isObject(value) &&
  hasStrings(value, 'old', 'new') &&
  (value.undo === undefined ||
    (isObject(value.undo) && hasStrings(value.undo, 'prefix', 'suffix')));

const isAnswer = (value: unknown): boolean =>
  isObject(value) &&
  (value.state === 'done' || value.state === 'seen') &&
  ['at', 'text', 'words'].every(
    (key) => value[key] === undefined || typeof value[key] === 'string',
  ) &&
  (value.isUrgent === undefined || typeof value.isUrgent === 'boolean') &&
  (value.changes === undefined ||
    (Array.isArray(value.changes) && value.changes.every(isChange)));

/** `id` is the one its file is named after. */
export function parseSend(text: string, id: string): Send {
  const value: unknown = JSON.parse(text);
  if (
    !isObject(value) ||
    value['version'] !== 1 ||
    !isId(id) ||
    value['id'] !== id ||
    !hasStrings(value, 'to', 'key', 'name', 'state', 'at') ||
    (value.answer !== undefined && !isAnswer(value.answer)) ||
    !isObject(value['request']) ||
    !hasStrings(value['request'], 'body') ||
    // That file is shown and sent: never another one.
    ![undefined, `${id}.png`, `${id}.jpg`].includes(
      value['picture'] as string | undefined,
    )
  )
    throw new Error('It is not a send this version can read.');
  return value as unknown as Send;
}
