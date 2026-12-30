import type { Picture } from './picture.ts';
import { parseNoteFile, parseSend } from './thread.ts';
import type { NoteFile, Send, Thread } from './thread.ts';

/** The part of Obsidian's file access the store needs. */
export interface Files {
  /** `isExact`: only with these capitals in its name, on any volume. */
  exists(path: string, isExact?: boolean): Promise<boolean>;
  read(path: string): Promise<string>;
  /** Creates or replaces the file, and creates its folders. */
  write(path: string, text: string): Promise<void>;
  readPicture(path: string): Promise<ArrayBuffer>;
  /** Creates its folders too. */
  writePicture(path: string, data: ArrayBuffer): Promise<void>;
  /** To show it, and for programs outside Obsidian. */
  pictureAt(path: string): { url: string; path: string };
  /** Reads, changes and writes in one step. */
  process(path: string, change: (text: string) => string): Promise<unknown>;
  rename(from: string, to: string): Promise<void>;
  /** Every file below the folder. */
  list(folder: string): Promise<string[]>;
}

/** Notes that have another path now: one, or all below a folder ("x/"). */
export interface Move {
  from: string;
  to: string;
}

/** The path of today, or null for a note that did not move. */
export const afterMove = ({ from, to }: Move, note: string): string | null =>
  note === from || (from.endsWith('/') && note.startsWith(from))
    ? to + note.slice(from.length)
    : null;

const SUFFIX = '.json';

const print = (value: NoteFile | Send): string =>
  `${JSON.stringify(value, null, 2)}\n`;

/**
 * Comments in one JSON file for each note, and one for each send. The files
 * are the truth; the maps are what was last read from them.
 */
export class CommentStore {
  /** By the path that each note has today. */
  readonly notes = new Map<string, NoteFile>();
  /** What each file holds. A note that moved can have several. */
  readonly #held = new Map<string, NoteFile>();
  #moves: readonly Move[] = [];
  readonly sends = new Map<string, Send>();
  /** Files that could not be read, with the reason. They are never written. */
  readonly unreadable = new Map<string, string>();
  readonly #folder: string;
  readonly #sendsAt: string;
  readonly #files: Files;
  /** Tells whoever shows the comments. */
  readonly changed: () => void;
  #loaded = false;
  #queue: Promise<unknown> = Promise.resolve();

  /** `folder` holds all files. It must be one that Obsidian shows. */
  constructor(folder: string, files: Files, changed: () => void) {
    this.#folder = folder;
    this.#sendsAt = `${folder}/_sent/`;
    this.#files = files;
    this.changed = changed;
  }

  fileOf(note: string): string {
    return `${this.#folder}/${note}${SUFFIX}`;
  }

  /** The note as it is called today, whatever its file is named after. */
  #noteOf(path: string): string {
    return this.#today(path.slice(this.#folder.length + 1, -SUFFIX.length));
  }

  #today(note: string): string {
    for (const move of this.#moves) {
      const to = afterMove(move, note);
      if (to !== null) return to;
    }
    return note;
  }

  #filesOn(note: string): string[] {
    const own = this.fileOf(note);
    if (this.#moves.length === 0) return this.#held.has(own) ? [own] : [];
    return [...this.#held.keys()].filter((path) => this.#noteOf(path) === note);
  }

  /** Shows on the note what all of its files hold. */
  #show(note: string): void {
    const files = this.#filesOn(note).flatMap(
      (path) => this.#held.get(path) ?? [],
    );
    const [first] = files;
    if (!first) this.notes.delete(note);
    else if (files.length === 1) this.notes.set(note, first);
    else
      this.notes.set(note, {
        ...first,
        threads: files.flatMap(({ threads }) => threads),
      });
  }

  #hold(path: string, file: NoteFile | undefined): void {
    if (file) this.#held.set(path, file);
    else this.#held.delete(path);
    this.#show(this.#noteOf(path));
  }

  /**
   * Notes were moved outside Obsidian. Their comment files stay where they
   * are, so there is nothing to break off or to lose. Only what comes is
   * written at the new path.
   */
  follow(moves: readonly Move[]): Promise<void> {
    return this.#run(async () => {
      this.#moves = moves;
      this.notes.clear();
      for (const path of this.#held.keys()) this.#show(this.#noteOf(path));
      this.changed();
    });
  }

  isOurs(path: string): boolean {
    return path.startsWith(`${this.#folder}/`) && path.endsWith(SUFFIX);
  }

  threads(note: string): readonly Thread[] {
    return this.notes.get(note)?.threads ?? [];
  }

  /** Only a linked comment counts. Its request may have been saved first. */
  linked(id: string): boolean | undefined {
    if (!this.#loaded) return undefined;
    for (const { threads } of this.notes.values())
      for (const thread of threads)
        if (
          thread.messages.some(
            (message) => message.id === id || message.submission === id,
          )
        )
          return true;
    return false;
  }

  find(id: string): { note: string; thread: Thread } | null {
    for (const [note, { threads }] of this.notes) {
      const thread = threads.find((entry) => entry.id === id);
      if (thread) return { note, thread };
    }
    return null;
  }

  /** One change at a time, so none is made on an old state. */
  #run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  load(): Promise<void> {
    return this.#run(async () => {
      for (const path of await this.#files.list(this.#folder))
        if (this.isOurs(path)) await this.#read(path);
      this.#loaded = true;
      this.changed();
    });
  }

  /**
   * A file was made, changed or removed, here or outside the plugin. `isExact`:
   * it was renamed, and must not be found under other capitals.
   */
  reload(path: string, isExact = false): Promise<void> {
    return this.#run(async () => {
      const before = this.#state(path);
      await this.#read(path, isExact);
      if (this.#state(path) !== before) this.changed();
    });
  }

  #state(path: string): string {
    return JSON.stringify([
      this.unreadable.get(path),
      path.startsWith(this.#sendsAt)
        ? this.sends.get(path.slice(this.#sendsAt.length, -SUFFIX.length))
        : this.notes.get(this.#noteOf(path)),
    ]);
  }

  /** Replaces what is known in one go: others may look while it reads. */
  async #read(path: string, isExact = false): Promise<void> {
    const isSend = path.startsWith(this.#sendsAt);
    const id = path.slice(this.#sendsAt.length, -SUFFIX.length);
    let send: Send | undefined;
    let note: NoteFile | undefined;
    let problem: string | undefined;
    try {
      if (await this.#files.exists(path, isExact)) {
        const text = await this.#files.read(path);
        if (isSend) send = parseSend(text, id);
        else note = parseNoteFile(text);
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    if (problem === undefined) this.unreadable.delete(path);
    else this.unreadable.set(path, problem);
    if (send) this.sends.set(id, send);
    else if (isSend) this.sends.delete(id);
    if (!isSend) this.#hold(path, note);
  }

  /** Threads are added to the file of the path that the note has today. */
  update(note: string, change: (threads: Thread[]) => void): Promise<void> {
    return this.#change(() => this.fileOf(this.#today(note)), change);
  }

  /**
   * Reads the file again, changes it and writes it in one step. `find` says
   * which one only when it is its turn.
   */
  #change(
    find: () => string,
    change: (threads: Thread[]) => void,
  ): Promise<void> {
    return this.#run(() => this.#write(find(), change));
  }

  async #write(
    path: string,
    change: (threads: Thread[]) => void,
  ): Promise<void> {
    let next: NoteFile = {
      version: 1,
      note: this.#noteOf(path),
      threads: [],
    };
    if (await this.#files.exists(path)) {
      await this.#files.process(path, (text) => {
        next = parseNoteFile(text); // If it throws, nothing is written.
        change(next.threads);
        return print(next);
      });
    } else {
      change(next.threads);
      await this.#files.write(path, print(next));
    }
    this.#hold(path, next);
    this.changed();
  }

  /** Changes the file that holds the thread. */
  #changeWith(
    id: string,
    change: (threads: Thread[], at: number, path: string) => void,
  ): Promise<void> {
    const gone = new Error('This thread no longer exists.');
    const isIt = (entry: Thread) => entry.id === id;
    let path = '';
    return this.#change(
      () => {
        for (const [file, { threads }] of this.#held)
          if (threads.some(isIt)) return (path = file);
        throw gone;
      },
      (threads) => {
        const at = threads.findIndex(isIt);
        if (at < 0) throw gone;
        change(threads, at, path);
      },
    );
  }

  updateThread(id: string, change: (thread: Thread) => void): Promise<void> {
    return this.#changeWith(id, (threads, at) => {
      const thread = threads[at];
      if (thread) change(thread);
    });
  }

  /** What it returns puts the thread back into the file it was in. */
  async remove(id: string): Promise<() => Promise<void>> {
    let removed: Thread[] = [];
    let path = '';
    await this.#changeWith(id, (threads, at, file) => {
      removed = threads.splice(at, 1);
      path = file;
    });
    return () =>
      this.#change(
        () => path,
        (threads) => threads.push(...removed),
      );
  }

  /** Changes threads of the note in each of its files. */
  updateAll(note: string, change: (threads: Thread[]) => void): Promise<void> {
    return this.#run(async () => {
      for (const path of this.#filesOn(note)) await this.#write(path, change);
    });
  }

  saveSend(send: Send): Promise<void> {
    return this.#run(async () => {
      await this.#files.write(
        `${this.#sendsAt}${send.id}${SUFFIX}`,
        print(send),
      );
      this.sends.set(send.id, send);
      this.changed();
    });
  }

  /** The picture of a send lies beside it, and is what a repeat sends. */
  savePicture(name: string, { data }: Picture): Promise<void> {
    return this.#files.writePicture(`${this.#sendsAt}${name}`, data);
  }

  /** Null when it is gone. */
  async readPicture(name: string): Promise<Picture | null> {
    const type = name.endsWith('.png') ? 'png' : 'jpg';
    return this.#files.readPicture(`${this.#sendsAt}${name}`).then(
      (data) => ({ type, data }),
      () => null,
    );
  }

  pictureAt(name: string): { url: string; path: string } {
    return this.#files.pictureAt(`${this.#sendsAt}${name}`);
  }

  readSend(id: string): Promise<void> {
    return this.reload(`${this.#sendsAt}${id}${SUFFIX}`);
  }

  /** Reads the send again, changes it and writes it in one step. */
  updateSend(id: string, change: (send: Send) => Send): Promise<void> {
    return this.#run(async () => {
      const path = `${this.#sendsAt}${id}${SUFFIX}`;
      let next: Send | undefined;
      await this.#files.process(path, (text) => {
        next = change(parseSend(text, id));
        return print(next);
      });
      if (next) this.sends.set(id, next);
      this.changed();
    });
  }

  /** The note moved in Obsidian; its comments follow, unless some are there. */
  move(from: string, to: string): Promise<void> {
    return this.#run(async () => {
      if (this.#filesOn(to).length > 0) return;
      const all = this.#filesOn(from).map((source) => ({
        source,
        target: this.#fileBeside(source, to),
      }));
      for (const { source, target } of all) {
        // Where a volume ignores case, the file itself may be what is there.
        const isItself =
          source.toLowerCase() === target.toLowerCase() &&
          target.startsWith(source.slice(0, source.lastIndexOf('/') + 1)) &&
          (await this.#files.exists(source, true)) &&
          !(await this.#files.exists(target, true));
        if (!isItself && (await this.#files.exists(target))) return;
      }
      for (const { source, target } of all) {
        // Two of them can only come together outside their folders.
        if (this.#held.has(target)) continue;
        await this.#files.rename(source, target);
        await this.#files.process(target, (text) =>
          print({ ...parseNoteFile(text), note: to }),
        );
        this.#hold(source, undefined);
        await this.#read(target);
        this.changed();
      }
    });
  }

  /** A file under a former folder stays below it, beside the newer one. */
  #fileBeside(source: string, to: string): string {
    const name = source.slice(this.#folder.length + 1, -SUFFIX.length);
    const move = this.#moves.find((one) => afterMove(one, name) !== null);
    return move?.from.endsWith('/') && to.startsWith(move.to)
      ? this.fileOf(move.from + to.slice(move.to.length))
      : this.fileOf(to);
  }
}
