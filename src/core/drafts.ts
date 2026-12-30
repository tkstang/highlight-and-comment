import type { Receiver } from './destination.ts';
import { isSuggestion } from './thread.ts';
import type { Suggestion } from './thread.ts';

export interface Draft {
  suggestion?: Suggestion;
  text: string;
  /** The comment when editing began, even if the field is drawn again. */
  original?: string;
  /**
   * Keep the pasted picture in memory for this session. Null means the
   * user removed the comment's original picture.
   */
  picture?: Blob | null | undefined;
  /** The draft came back after a restart without its pasted picture. */
  missingPicture?: true;
  receiver: Receiver | null;
  /** The user chose the recipient instead of taking the default. */
  isPicked: boolean;
  /** The original default. Keep the choice while this stays the same. */
  start: string;
}

/** Where drafts outlast a restart. What was written there comes back as is. */
export interface Shelf {
  read(): unknown;
  write(value: unknown): void;
  /** Did the comment make it to disk before the app closed? */
  linked?(id: string): boolean | undefined;
}

// During submission the key is the submission ID and place is the old key.
type Kept = Draft & { at: number; place?: string };

const DAY = 24 * 60 * 60_000;
/** Drafts expire a week after the last edit. */
const LIFETIME = 7 * DAY;
const isOld = ({ at }: Kept): boolean => at < Date.now() - LIFETIME;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isReceiver = (value: unknown): boolean =>
  isObject(value) &&
  ['to', 'key', 'name'].every((name) => typeof value[name] === 'string');

/** Invalid draft data could send a comment to the wrong recipient. */
const isKept = (value: unknown): value is Kept =>
  isObject(value) &&
  (value['suggestion'] === undefined || isSuggestion(value['suggestion'])) &&
  typeof value['text'] === 'string' &&
  typeof value['start'] === 'string' &&
  typeof value['at'] === 'number' &&
  typeof value['isPicked'] === 'boolean' &&
  (value['picture'] === undefined || value['picture'] === null) &&
  (value['missingPicture'] === undefined || value['missingPicture'] === true) &&
  (value['receiver'] === null || isReceiver(value['receiver']));

const hasWords = (draft: Draft): boolean =>
  !!(draft.text.trim() || draft.suggestion || draft.missingPicture);

const sameWords = (one: Draft | undefined, other: Draft): boolean =>
  one?.text === other.text &&
  one.suggestion?.old === other.suggestion?.old &&
  one.suggestion?.new === other.suggestion?.new;

const isSame = (one: Receiver | null, other: Receiver | null): boolean =>
  one?.to === other?.to && one?.key === other?.key;

/**
 * Restore a draft with the current default recipient, `usual`. If that
 * differs from the saved recipient and no explicit choice still applies,
 * keep the comment here until the user chooses again.
 */
export function resumed(
  saved: Draft,
  usual: Receiver | null,
  start: string,
): Draft {
  if (saved.isPicked && saved.start === start) return { ...saved };
  const isUsual = isSame(saved.receiver, usual);
  return {
    ...saved,
    receiver: isUsual ? usual : null,
    isPicked: !isUsual,
    start,
  };
}

/** Unfinished comments keyed by where they were written. */
export class Drafts {
  readonly #shelf: Shelf;
  readonly #active = new Set<string>();
  readonly #drafts: Map<string, Kept>;

  constructor(shelf: Shelf) {
    this.#shelf = shelf;
    let kept: unknown;
    try {
      kept = shelf.read();
    } catch {
      // Without them everything else still works.
    }
    const all = Object.entries(isObject(kept) ? kept : {});
    this.#drafts = new Map(
      all.filter(
        (entry): entry is [string, Kept] =>
          isKept(entry[1]) && hasWords(entry[1]) && !isOld(entry[1]),
      ),
    );
    if (this.#drafts.size < all.length) this.#keep();
  }

  get(key: string): Draft | undefined {
    const draft = this.#drafts.get(key);
    if (draft && isOld(draft)) this.delete(key);
    if (this.#drafts.has(key)) return this.#drafts.get(key);
    // Another field at the same place starts empty while the save runs. After
    // a restart, recover an interrupted save only if no newer draft is open.
    for (const [id, { place }] of this.#drafts) {
      if (place !== key || this.#active.has(id)) continue;
      const found = this.#recover(id);
      if (found) return found;
    }
    return undefined;
  }

  /** Puts a submission back at its place, unless its comment was saved. */
  #recover(id: string): Draft | undefined {
    const kept = this.#drafts.get(id);
    if (kept?.place === undefined) return undefined;
    const { place, ...pending } = kept;
    const linked = this.#shelf.linked ? this.#shelf.linked(id) : false;
    if (linked === undefined) return undefined; // Still loading the comments.
    this.#drafts.delete(id);
    const isWanted = !isOld(pending) && !linked;
    if (isWanted) this.#drafts.set(place, pending);
    this.#keep();
    return isWanted ? pending : undefined;
  }

  /** Keep the words separately until their comment names this submission. */
  begin(key: string, draft: Draft): string {
    const id = crypto.randomUUID();
    this.#active.add(id);
    if (sameWords(this.#drafts.get(key), draft)) this.#drafts.delete(key);
    this.#drafts.set(id, { ...draft, place: key, at: Date.now() });
    this.#keep();
    return id;
  }

  finish(id: string, saved: boolean): void {
    this.#active.delete(id);
    if (saved) this.delete(id);
    else {
      // Its own words, not others that wait for the same place.
      const place = this.#drafts.get(id)?.place;
      if (place !== undefined && !this.#drafts.has(place)) this.#recover(id);
    }
  }

  /**
   * As `move`, but nothing is open at `from`, and something may be at `to`:
   * what comes there waits until nothing else is written.
   */
  follow(from: string, to: string): void {
    if (from === to) return;
    let isChanged = false;
    for (const [key, draft] of this.#drafts) {
      const { place = key } = draft;
      if (!place.startsWith(from)) continue;
      this.#drafts.delete(key);
      this.#drafts.set(draft.place === undefined ? crypto.randomUUID() : key, {
        ...draft,
        place: to + place.slice(from.length),
      });
      isChanged = true;
    }
    if (isChanged) this.#keep();
  }

  /**
   * Move drafts whose keys start with `from` to the matching keys under
   * `to`. Preserve any draft already there like an interrupted save so
   * an open field at `from` cannot overwrite it. Restore it when the
   * destination is empty again.
   */
  move(from: string, to: string): void {
    const all = [...this.#drafts];
    let isChanged = false;
    for (const [key, draft] of all) {
      if (!key.startsWith(to)) continue;
      this.#drafts.delete(key);
      this.#drafts.set(crypto.randomUUID(), { ...draft, place: key });
      isChanged = true;
    }
    for (const [key, draft] of all) {
      const { place } = draft;
      if (!(place ?? key).startsWith(from)) continue;
      const next = to + (place ?? key).slice(from.length);
      if (place === undefined) {
        this.#drafts.delete(key);
        this.#drafts.set(next, draft);
      } else this.#drafts.set(key, { ...draft, place: next });
      isChanged = true;
    }
    if (isChanged) this.#keep();
  }

  set(key: string, draft: Draft): void {
    // Looking at it again is no change.
    const old = this.#drafts.get(key);
    if (
      old &&
      sameWords(old, draft) &&
      old.picture === draft.picture &&
      old.missingPicture === draft.missingPicture &&
      old.original === draft.original &&
      old.isPicked === draft.isPicked &&
      old.start === draft.start &&
      isSame(old.receiver, draft.receiver)
    )
      return;
    // Only writing makes it younger, not another receiver.
    const at = old && sameWords(old, draft) ? old.at : Date.now();
    this.#drafts.set(key, { ...draft, at });
    this.#keep();
  }

  delete(key: string): void {
    if (this.#drafts.delete(key)) this.#keep();
  }

  /** On close, discard recipient choices for empty drafts. */
  closed(): void {
    for (const [key, draft] of this.#drafts)
      if (!hasWords(draft) && !draft.picture) this.delete(key);
  }

  #keep(): void {
    try {
      const kept = [...this.#drafts].map(([key, { picture, ...draft }]) => {
        // A pasted replacement lasts only until restart. The decision to
        // remove the original picture lasts as long as the edit.
        if (picture) draft.missingPicture = true;
        const removed =
          picture === null || (picture && draft.original !== undefined);
        return [key, removed ? { ...draft, picture: null } : draft] as const;
      });
      this.#shelf.write(Object.fromEntries(kept));
    } catch {
      // Out of space. Writing and sending still work in this session.
    }
  }
}
