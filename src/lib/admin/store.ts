import 'server-only';
import { randomUUID } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Contact, ContactInput } from './contacts';

// One JSON file is enough here: one owner, one server process, ~100 clients.
const DIR = process.env.ADMIN_DATA_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), 'data');
const FILE = path.join(DIR, 'contacts.json');

export async function readContacts(): Promise<Contact[]> {
  try {
    return JSON.parse(await readFile(FILE, 'utf8')) as Contact[];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e; // A damaged file must not look like an empty list and get overwritten.
  }
}

async function writeContacts(list: Contact[]): Promise<void> {
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  await copyFile(FILE, `${FILE}.bak`).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
  });
  const tmp = `${FILE}.tmp`;
  await writeFile(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, FILE);
}

// Serialize read-modify-write so two quick taps can't lose each other's change.
let queue: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export function addContact(input: ContactInput): Promise<Contact> {
  return locked(async () => {
    const list = await readContacts();
    const contact: Contact = { ...input, id: randomUUID(), sentAt: input.status === 'sent' ? today() : '' };
    await writeContacts([contact, ...list]);
    return contact;
  });
}

export function updateContact(id: string, fields: Partial<ContactInput>): Promise<Contact | null> {
  return locked(async () => {
    const list = await readContacts();
    const i = list.findIndex((c) => c.id === id);
    if (i < 0) return null;
    const next = { ...list[i], ...fields };
    if (fields.status === 'sent' && list[i].status !== 'sent') next.sentAt = today();
    if (fields.status && !['sent', 'reviewed'].includes(fields.status)) next.sentAt = '';
    list[i] = next;
    await writeContacts(list);
    return next;
  });
}

/** Adds clients that aren't in the list yet. Never touches existing ones, so re-importing is safe. */
export function importContacts(incoming: Contact[]): Promise<number> {
  return locked(async () => {
    const list = await readContacts();
    const known = new Set(list.map((c) => c.id));
    const fresh = incoming.filter((c) => !known.has(c.id) && known.add(c.id));
    if (fresh.length) await writeContacts([...list, ...fresh]);
    return fresh.length;
  });
}
