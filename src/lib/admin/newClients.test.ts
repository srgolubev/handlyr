import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultMessage, type Contact, type Status } from './contacts';
import { checkText, newClients, workOf, type JobRecord, type JobberClient } from './newClients';

const gid = (n: number) => Buffer.from(`gid://Jobber/Client/${n}`).toString('base64');
const phone = (number: string, primary = false) => ({ number, normalizedPhoneNumber: `+1${number.replace(/\D/g, '')}`, primary });
const client = (n: number, name: string, ...phones: JobberClient['phones']): JobberClient => ({ id: gid(n), name, phones });
const alex = client(1, 'Alex Sample', phone('(212) 555-0101', true));

/** A closed job of $100 on a New York day. */
const job = (c: JobberClient | null, day: string, change: Partial<JobRecord> = {}): JobRecord => ({
  id: `${c?.id}-${day}`, title: 'TV mounting', startAt: `${day}T15:00:00Z`, createdAt: '2026-11-11T14:00:00Z',
  completedAt: `${day}T18:00:00Z`, jobStatus: 'archived', total: 100, client: c, ...change,
});
const open = { jobStatus: 'active', completedAt: null };
const contact = (name: string, change: Partial<Contact> = {}): Contact =>
  ({ id: 'by-hand', name, phone: '', chatUrl: '', job: '', date: '', message: 'Hi', note: '', status: 'sent', sentAt: '', ...change });
const add = (jobs: JobRecord[], list: Contact[] = [], relays: string[] = []) => newClients(jobs, list, new Set(relays)).added;
const names = (jobs: JobRecord[], list?: Contact[], relays?: string[]) => add(jobs, list, relays).map((c) => c.name);

test('a new client gets a full entry', () => {
  assert.deepEqual(add([job(alex, '2027-01-05', { title: 'Shelf installation — Alex Sample' })]), [{
    id: 'jobber-1', name: 'Alex Sample', phone: '2125550101', chatUrl: '', job: 'Shelf installation', date: '2027-01-05',
    message: defaultMessage('Alex Sample', 'shelf installation'), note: '', status: 'ready', sentAt: '',
  }]);
});

test('a job must be closed', () => {
  assert.deepEqual(names([job(alex, '2027-01-05', open)]), []);
  assert.deepEqual(names([job(alex, '2027-01-05', { jobStatus: 'requires_invoicing' })]), []);
  assert.deepEqual(names([job(alex, '2027-01-05', { completedAt: null })]), []);
  assert.deepEqual(names([job(null, '2027-01-05')]), []);
});

test('the list starts on January 1, 2027 in New York', () => {
  assert.deepEqual(names([job(alex, '', { startAt: '2027-01-01T04:59:00Z' })]), []);
  const [first] = add([job(alex, '', { startAt: '2027-01-01T05:00:00Z' })]);
  assert.equal(first.date, '2027-01-01');
});

test('an old job closed late adds nobody, and neither does the next job', () => {
  const late = job(alex, '2026-12-31', { completedAt: '2027-01-04T15:00:00Z' });
  assert.deepEqual(names([late]), []);
  assert.deepEqual(names([late, job(alex, '2027-01-10')]), []);
});

test('the day is the start, else the closing, else the creation', () => {
  assert.equal(add([job(alex, '', { startAt: null, completedAt: '2027-01-08T02:00:00Z' })])[0].date, '2027-01-07');
  // An open job without a start counts from its creation.
  assert.deepEqual(names([job(alex, '', { ...open, startAt: null }), job(alex, '2027-01-08')]), []);
});

test('a returning client is not added, whatever the order and state of the jobs', () => {
  assert.deepEqual(names([job(alex, '2027-01-05'), job(alex, '2026-10-05')]), []);
  assert.deepEqual(names([job(alex, '2026-10-05', open), job(alex, '2027-01-05')]), []);
  assert.deepEqual(names([job(alex, '2027-01-02', open), job(alex, '2027-01-05')]), []);
});

test('a second Jobber card of the same person is the same person', () => {
  const old = client(1, 'Alex Sample', phone('8385550101', true));
  const again = client(2, ' alex  SAMPLE', phone('8385550102', true));
  assert.deepEqual(names([job(old, '2026-10-05'), job(again, '2027-01-05')]), []);
  // By phone, through a third card.
  const other = client(3, 'A. Sample', phone('2125550101'));
  const both = client(4, 'Alex Sample', phone('(212) 555-0101'));
  assert.deepEqual(names([job(old, '2026-10-05'), job(other, '2027-01-05'), job(both, '2027-01-06', open)]), []);
});

test('a number of Thumbtack or a first name alone joins nobody', () => {
  const one = client(1, 'Alex', phone('3475550101'));
  const two = client(2, 'Robin', phone('3475550101'));
  assert.deepEqual(names([job(one, '2026-10-05'), job(two, '2027-01-05')], [], ['3475550101']), ['Robin']);
  const three = client(3, 'Robin', phone('2125550103'));
  assert.deepEqual(names([job(three, '2026-10-05'), job(two, '2027-01-05')]), ['Robin']);
});

test('an earlier job with total 0 does not make a client old', () => {
  const [added] = add([job(alex, '2026-12-20', { total: 0, title: 'Estimate' }), job(alex, '2027-01-05')]);
  assert.deepEqual([added.date, added.status, added.job], ['2027-01-05', 'check', 'TV mounting']);
  // The paid work is still ahead.
  assert.deepEqual(names([job(alex, '2027-01-02', { total: 0 }), job(alex, '2027-01-05', open)]), []);
});

test('a new client with an earlier job for $0 is checked', () => {
  const note = 'Раньше была работа с суммой 0. Проверьте, не повторный ли это клиент.';
  const noteAfter = (earlier: JobRecord) => add([earlier, job(alex, '2027-01-05')]).map((c) => [c.status, c.note, c.date]);
  assert.deepEqual(noteAfter(job(alex, '2026-12-20', { total: 0 })), [['check', note, '2027-01-05']]);
  assert.deepEqual(noteAfter(job(alex, '2027-01-02', { ...open, total: 0 })), [['check', note, '2027-01-05']]);
  assert.deepEqual(noteAfter(job(alex, '2027-01-06', { total: 0 })), [['ready', '', '2027-01-05']]);
});

test('a card with a like name and earlier work is named, not taken for the same person', () => {
  const noteWith = (earlier: string, name: string, change: Partial<JobRecord> = {}) =>
    add([job(client(1, earlier, phone('2125550101')), '2026-10-05', change), job(client(2, name, phone('2125550102')), '2027-01-05')]).map((c) => [c.status, c.note]);
  const like = (name: string) => [['check', `В Jobber есть похожий клиент с более ранней работой: ${name}. Проверьте, не повторный ли это клиент.`]];
  assert.deepEqual(noteWith('Alex', 'Alex Sample'), like('Alex'));
  assert.deepEqual(noteWith('Alex Sample', 'alex'), like('Alex Sample'));
  assert.deepEqual(noteWith('Alex S.', 'Alex Sample', open), like('Alex S'));
  assert.deepEqual(noteWith('Alex Sample', 'ALEX S'), like('Alex Sample'));
  assert.deepEqual(noteWith('Alex S.', 'Alex S'), like('Alex S'));
  assert.deepEqual(noteWith('Alex T.', 'Alex Sample'), [['ready', '']]);
  assert.deepEqual(noteWith('Alex Other', 'Alex Sample'), [['ready', '']]);
  // The same full name, dots aside, is the same person.
  assert.deepEqual(noteWith('Alex J. Sample', 'Alex J Sample'), []);
  // Only earlier work matters, and a shared phone still makes one person.
  const later = add([job(alex, '2027-01-05'), job(client(2, 'Alex S.', phone('2125550102')), '2027-01-06', open)]);
  assert.deepEqual(later.map((c) => c.status), ['ready']);
  assert.deepEqual(names([job(client(3, 'Alex S.', phone('2125550101')), '2026-10-05'), job(alex, '2027-01-05')]), []);
});

test('a job without a visit date, created before the list starts, is checked', () => {
  const noteFor = (change: Partial<JobRecord>) => add([job(alex, '2027-01-05', change)]).map((c) => [c.status, c.note, c.date]);
  const note = 'В Jobber нет даты визита. Проверьте, что работа была в этом году.';
  assert.deepEqual(noteFor({ startAt: null, createdAt: '2027-01-01T04:59:00Z' }), [['check', note, '2027-01-05']]);
  assert.deepEqual(noteFor({ startAt: null, createdAt: '2027-01-01T05:00:00Z' }), [['ready', '', '2027-01-05']]);
  assert.deepEqual(noteFor({}), [['ready', '', '2027-01-05']]);
});

const undatedNote = 'В Jobber есть более ранняя работа без даты визита. Проверьте, не повторный ли это клиент.';
const undated = (c: JobberClient, change: Partial<JobRecord> = {}) =>
  job(c, '2027-01-08', { startAt: null, createdAt: '2026-12-20T15:00:00Z', ...change });

test('another job without a visit date, created before the list starts, is checked', () => {
  const notes = (...jobs: JobRecord[]) => add(jobs).map((c) => [c.status, c.note, c.date]);
  const first = job(alex, '2027-01-05');
  assert.deepEqual(notes(first, undated(alex)), [['check', undatedNote, '2027-01-05']]);
  assert.deepEqual(notes(first, undated(alex, { total: 0 })), [['check', undatedNote, '2027-01-05']]);
  assert.deepEqual(notes(first, undated(alex, { createdAt: '2027-01-02T15:00:00Z' })), [['ready', '', '2027-01-05']]);
  // The first job has a note of its own, for itself only.
  const own = 'В Jobber нет даты визита. Проверьте, что работа была в этом году.';
  assert.deepEqual(notes(undated(alex)), [['check', own, '2027-01-08']]);
  // A like card, closed later than this job.
  const [added] = add([first, undated(client(2, 'Alex S.', phone('2125550102')), { completedAt: '2027-01-09T15:00:00Z' })]);
  assert.match(added.note, /^В Jobber есть похожий клиент с более ранней работой: Alex S\. /);
});

test('a middle name makes a like name, not another person', () => {
  const other = (name: string) => client(2, name, phone('2125550102'));
  for (const [one, two] of [['Alex J. Sample', 'Alex Sample'], ['Alex Sample', 'Alex Jamie Sample'], ['Alex J Sample', 'Alex K Sample']]) {
    const mine = client(1, one, phone('2125550101'));
    assert.deepEqual(noteOf(mine, {}, [contact(two)]), ['check', `Похоже на запись в списке: ${two}. Проверьте, не один ли это человек.`]);
    const [added] = add([job(other(two), '2026-10-05'), job(mine, '2027-01-05')]);
    assert.deepEqual([added.status, added.note], ['check', `В Jobber есть похожий клиент с более ранней работой: ${two}. Проверьте, не повторный ли это клиент.`]);
  }
});

test('like names are looked for under every card of the person', () => {
  const jobs = [job(alex, '2027-01-05'), job(client(2, 'Jamie Third', phone('2125550101')), '2027-01-06')];
  const [listed] = add(jobs, [contact('Jamie T.')]);
  assert.deepEqual([listed.status, listed.note], ['check', 'Похоже на запись в списке: Jamie T. Проверьте, не один ли это человек.']);
  const [known] = add([...jobs, job(client(3, 'Jamie', phone('2125550103')), '2026-10-05')]);
  assert.match(known.note, /^В Jobber есть похожий клиент с более ранней работой: Jamie\. /);
});

test('the useful part of a title becomes the job', () => {
  const titles: [string, string, string][] = [
    ['Handyman visit - Shelf installation', 'Shelf installation', 'shelf installation'],
    ['1024 — Door repair', 'Door repair', 'door repair'],
    ['Alex Sample – Install two rods', 'Install two rods', ''],
    ['Alex S. - Door repair - Alex Sample', 'Door repair', 'door repair'],
    ['Handyman - Alex Sample', '', ''], ['Labor — visit', '', ''], ['- Alex Sample', '', ''],
    ['2 - 4 shelves', '2 - 4 shelves', '2 - 4 shelves'], ['2 - 4 shelves - Alex Sample', '2 - 4 shelves', '2 - 4 shelves'],
    ['Сборка шкафа — Alex Sample', 'Сборка шкафа', ''], ['Shelf 2 - Alex Sample', 'Shelf 2', 'shelf 2'],
    ['Handyman', 'Handyman', ''], ['Door repair - back yard', 'Door repair', 'door repair'],
  ];
  for (const [title, expected, work] of titles) {
    const [added] = add([job(alex, '2027-01-05', { title })]);
    assert.deepEqual([added.job, added.message], [expected, defaultMessage('Alex Sample', work)], title);
  }
});

test('a computer job shows in any part of the title', () => {
  for (const title of ['Repair - laptop', 'Alex Sample - Laptop repair', 'Door repair — Computer Solutions']) {
    assert.deepEqual(noteOf(alex, { title }), ['check', 'Работа по компьютерам, а текст от Handlyr.'], title);
  }
});

test('two first jobs of one person give one entry', () => {
  const twin = client(2, 'Alex Sample', phone('2125550102'));
  const added = add([job(alex, '2027-01-05'), job(twin, '2027-01-05'), job(alex, '2027-01-06')]);
  assert.deepEqual(added.map((c) => [c.id, c.date]), [['jobber-1', '2027-01-05']]);
  assert.deepEqual(names([job(alex, '2027-01-05', open), job(alex, '2027-01-05')]), ['Alex Sample']);
});

test('who is in the list already is not added, in any status', () => {
  const jobs = [job(alex, '2027-01-05')];
  for (const status of ['ready', 'check', 'later', 'sent', 'reviewed', 'skipped'] as Status[]) {
    assert.deepEqual(names(jobs, [contact('Somebody Else', { phone: '2125550101', status })]), []);
    assert.deepEqual(names(jobs, [contact('Somebody Else', { phone: '+1 212-555-0101', status })]), []);
    assert.deepEqual(names(jobs, [contact('ALEX sample', { status })]), []);
    assert.deepEqual(names(jobs, [contact('Renamed', { id: 'jobber-1', status })]), []);
  }
  // Under another card's id or Thumbtack number.
  const second = client(2, 'Alex Sample', phone('8385550102'));
  const both = [...jobs, job(second, '2027-01-07')];
  assert.deepEqual(names(both, [contact('Renamed', { id: 'jobber-2' })]), []);
  assert.deepEqual(names(both, [contact('Renamed', { phone: '8385550102' })]), []);
  assert.deepEqual(names(jobs, [contact('Robin Other', { phone: '2125550109' })]), ['Alex Sample']);
});

test('the phone is their own: the primary one, else another, never that of Thumbtack', () => {
  const phoneOf = (c: JobberClient) => add([job(c, '2027-01-05')], [], ['3475550199'])[0].phone;
  assert.equal(phoneOf(client(1, 'Alex Sample', phone('2125550101'), phone('2125550102', true))), '2125550102');
  assert.equal(phoneOf(client(1, 'Alex Sample', phone('3475550199', true), phone('8385550101'), phone('2125550102'))), '2125550102');
  assert.equal(phoneOf(client(1, 'Alex Sample', { number: '(212) 555-0103', normalizedPhoneNumber: null, primary: true })), '2125550103');
  // From the person's other card.
  const relay = client(1, 'Alex Sample', phone('8385550101', true));
  assert.equal(add([job(relay, '2027-01-05'), job(client(2, 'Alex Sample', phone('2125550104')), '2027-01-06')])[0].phone, '2125550104');
});

const noteOf = (c: JobberClient, change: Partial<JobRecord> = {}, list: Contact[] = []) => {
  const [{ status, note }] = add([job(c, '2027-01-05', change)], list);
  return [status, note];
};

test('without their own number, or for $0, the owner checks', () => {
  const onlyRelay = 'В Jobber нет номера клиента, только номер Thumbtack.';
  assert.deepEqual(noteOf(client(1, 'Alex Sample', phone('8385550101', true))), ['check', onlyRelay]);
  assert.deepEqual(add([job(client(1, 'Alex Sample', phone('8385550101')), '2027-01-05')])[0].phone, '');
  assert.deepEqual(noteOf(client(1, 'Alex Sample')), ['check', 'В Jobber нет номера клиента.']);
  assert.deepEqual(noteOf(alex, { total: 0 }), ['check', 'В Jobber сумма 0. Проверьте, был ли визит.']);
});

test('a namesake known by the first name only is checked', () => {
  const note = 'Похоже на запись в списке: Alex. Проверьте, не один ли это человек.';
  assert.deepEqual(noteOf(alex, {}, [contact('Alex', { phone: '2125550109' })]), ['check', note]);
  assert.deepEqual(noteOf(client(1, 'alex', phone('2125550101')), {}, [contact('Alex Other')]), ['check', note.replace('Alex.', 'Alex Other.')]);
  assert.deepEqual(noteOf(alex, {}, [contact('Alex Other')]), ['ready', '']);
  for (const [name, other] of [['Alex Sample', 'Alex S'], ['Alex S.', 'alex sample'], ['Alex S.', 'Alex S']]) {
    assert.deepEqual(noteOf(client(1, name, phone('2125550101')), {}, [contact(other)]), ['check', note.replace('Alex.', `${other}.`)]);
  }
  assert.deepEqual(noteOf(alex, {}, [contact('Alex T.')]), ['ready', '']);
  // Both come from Jobber at once.
  const added = add([job(alex, '2027-01-05'), job(client(2, 'Alex', phone('2125550102')), '2027-01-06')]);
  assert.deepEqual(added.map((c) => c.status), ['ready', 'check']);
});

test('a computer job is checked, and several reasons are all named', () => {
  const computer = 'Работа по компьютерам, а текст от Handlyr.';
  for (const title of ['Laptop repair', 'PC repair', 'Wi-Fi setup', 'Computer repair']) assert.deepEqual(noteOf(alex, { title }), ['check', computer]);
  assert.deepEqual(noteOf(alex, { title: 'Computer desk assembly' }), ['ready', '']);
  assert.deepEqual(noteOf(client(1, 'Alex Sample'), { title: 'Laptop repair', total: 0 }),
    ['check', `В Jobber сумма 0. Проверьте, был ли визит. В Jobber нет номера клиента. ${computer}`]);
});

test('the title goes into the message only when it reads as a thing', () => {
  const works: [string | null, string][] = [
    [null, ''], ['', ''], ['  ', ''], ['Handyman', ''], ['Handyman Visit', ''], ['General handyman labor', ''], ['handyman services', ''],
    ['Install two rods', ''], ['Installing a door', ''], ['Building IKEA bed', ''], ['Mounting TV', ''], ['Hanging pictures', ''], ['Сборка шкафа', ''],
    ['Shelf installation', 'shelf installation'], ['TV mounting', 'TV mounting'], ['TVs mounting', 'TVs mounting'], ['IKEA bed assembly', 'IKEA bed assembly'],
    ['PC repair', 'PC repair'], ['Ceiling fan replacement', 'ceiling fan replacement'], ['String lights installation', 'string lights installation'], ['Handyman visit – Alex Sample', ''],
    ['Door repair — Alex Sample', 'door repair'], ['Drop-off of a desk.', 'drop-off of a desk'],
    ['Door repair - Alex Sample', 'door repair'], ['A shelf installation', ''], ['The door', ''], ['My bed assembly', ''], ['Their sofa', ''],
    ['Small handyman jobs', ''], ['Labor for two hours', ''], ['Second visit', ''], ['Alex Sample', ''], ['alex', ''], ['Alex S.', ''],
    ['Theater seat repair', 'theater seat repair'],
  ];
  for (const [title, work] of works) {
    const [added] = add([job(alex, '2027-01-05', { title })]);
    assert.equal(added.message, defaultMessage('Alex Sample', work), String(title));
  }
  assert.equal(workOf('Door repair'), 'door repair');
  assert.equal(add([job(alex, '2027-01-05', { title: 'Install two rods – Alex Sample' })])[0].job, 'Install two rods');
  assert.equal(add([job(alex, '2027-01-05', { title: null })])[0].job, '');
});

test('what the list would refuse is cut or left out', () => {
  assert.equal(add([job(alex, '2027-01-05', { title: 'x'.repeat(900) })])[0].job.length, 300);
  assert.deepEqual(names([job(client(1, ' ', phone('2125550101')), '2027-01-05'), job(client(2, 'Robin Other', phone('2125550102')), '2027-01-05')]), ['Robin Other']);
  assert.equal(add([job(client(1, 'Alex Sample', phone('0115550101')), '2027-01-05')])[0].phone, '');
});

test('many reasons and a long name still fit the note', () => {
  const long = `Alex ${'x'.repeat(114)}`;
  const jobs = [job(client(1, `${long}a`), '2026-10-05'), job(client(2, 'Alex'), '2027-01-02', { total: 0 }),
    job(client(2, 'Alex'), '2027-01-05', { startAt: null, title: 'Laptop repair' })];
  const [added] = add(jobs, [contact(long)]);
  assert.equal(added.status, 'check');
  assert.ok(added.note.length <= 500);
});

test('entries that fail validation are counted', () => {
  const { added, refused } = newClients([job(client(1, '', phone('2125550101')), '2027-01-05'), job(client(2, 'Robin Other'), '2027-01-05')], [], new Set());
  assert.deepEqual([added.length, refused], [1, 1]);
});

test('the line on the page', () => {
  const now = Date.parse('2027-01-05T19:30:00Z');
  const good = { checkedAt: '2027-01-05T19:05:00Z', closed: 180, added: 2 };
  assert.equal(checkText(good, now), 'Из Jobber: проверено сегодня в 14:05, закрытых работ 180, добавлено 2.');
  assert.equal(checkText({ ...good, added: 0, last: { at: '2027-01-04T19:05:00Z', added: 3 } }, now),
    'Из Jobber: проверено сегодня в 14:05, закрытых работ 180, добавлено 0. До этого добавлено 3: вчера в 14:05.');
  assert.equal(checkText({ ...good, error: 'Jobber не отвечает. Попробуйте ещё раз' }, now),
    'Не удалось проверить Jobber: Jobber не отвечает. Попробуйте ещё раз. Последняя проверка: сегодня в 14:05.');
  assert.equal(checkText({ error: 'Ошибка на сайте' }, now), 'Не удалось проверить Jobber: Ошибка на сайте.');
  assert.equal(checkText({ ...good, checkedAt: '2027-01-02T05:05:00Z' }, now), 'Из Jobber: проверено 2 января в 00:05, закрытых работ 180, добавлено 2.');
  assert.equal(checkText({}, now), '');
});
