import { hostname } from 'node:os';

import { FileSystemAdapter } from 'obsidian';
import type { DataAdapter, Vault } from 'obsidian';

import type { Files } from './store.ts';

/** How to find the note from outside Obsidian. */
export function vaultOf(vault: Vault, note: string) {
  const { adapter } = vault;
  return {
    name: vault.getName(),
    host: hostname(),
    path: adapter instanceof FileSystemAdapter ? adapter.getFullPath(note) : '',
  };
}

/** The store's file access, on Obsidian's own. */
export function filesOn(adapter: DataAdapter): Files {
  const folderFor = async (path: string): Promise<void> => {
    const parts = path.split('/').slice(0, -1);
    for (let depth = 1; depth <= parts.length; depth++) {
      const folder = parts.slice(0, depth).join('/');
      if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
    }
  };
  const list = async (folder: string): Promise<string[]> => {
    if (!(await adapter.exists(folder))) return [];
    const { files, folders } = await adapter.list(folder);
    const below = await Promise.all(folders.map(list));
    return [...files, ...below.flat()];
  };
  return {
    exists: (path, isExact) => adapter.exists(path, isExact),
    read: (path) => adapter.read(path),
    write: async (path, text) => {
      await folderFor(path);
      await adapter.write(path, text);
    },
    readPicture: (path) => adapter.readBinary(path),
    writePicture: async (path, data) => {
      await folderFor(path);
      await adapter.writeBinary(path, data);
    },
    pictureAt: (path) => ({
      url: adapter.getResourcePath(path),
      // On a Mac it always is one.
      path: (adapter as FileSystemAdapter).getFullPath(path),
    }),
    process: (path, change) => adapter.process(path, change),
    rename: async (from, to) => {
      await folderFor(to);
      await adapter.rename(from, to);
    },
    list,
  };
}
