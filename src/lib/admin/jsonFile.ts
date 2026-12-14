import 'server-only';
import { chmod, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DIR = process.env.ADMIN_DATA_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), 'data');

// Shared through globalThis: pages and API routes may each load their own copy
// of this module, and two separate queues would overwrite each other's changes.
const shared = globalThis as typeof globalThis & { __adminFileQueues?: Map<string, Promise<unknown>> };
const queues = (shared.__adminFileQueues ??= new Map());

/** A small JSON file in the private data folder. One owner, one server process. */
export function jsonFile<T>(name: string, empty: () => T) {
  const file = path.join(DIR, name);

  async function read(): Promise<T> {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return empty();
      throw e; // A damaged file must not look like an empty list and get overwritten.
    }
  }

  async function write(value: T): Promise<void> {
    await mkdir(DIR, { recursive: true, mode: 0o700 });
    await copyFile(file, `${file}.bak`).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, file);
  }

  /** Serializes read-modify-write so two changes at once can't lose each other. */
  function locked<R>(fn: () => Promise<R>): Promise<R> {
    const run = (queues.get(file) ?? Promise.resolve()).then(fn, fn);
    queues.set(file, run.catch(() => undefined));
    return run;
  }

  return { read, write, locked };
}
