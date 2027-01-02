import 'server-only';
import { randomUUID } from 'node:crypto';
import type { Contact, ContactInput } from './contacts';
import { jsonFile } from './jsonFile';

// One JSON file is enough here: one owner, one server process, ~100 clients.
const { read, write: writeContacts, locked } = jsonFile<Contact[]>('contacts.json', () => []);
export const readContacts = read;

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

/** Puts new clients on top. `pick` sees the list as it is at the moment of writing. */
export function addMissing(pick: (list: Contact[]) => Contact[]): Promise<number> {
  return locked(async () => {
    const list = await readContacts();
    const fresh = pick(list);
    if (fresh.length) await writeContacts([...fresh, ...list]);
    return fresh.length;
  });
}
