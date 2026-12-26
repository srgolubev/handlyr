# Jobber Schedule and Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replies to Thumbtack leads offer only times free in Jobber, and the owner schedules an agreed job in Jobber with one button.

**Architecture:** `jobberApi.ts` holds sign-in and GraphQL calls, modelled on `thumbtackApi.ts`. Pure `slots.ts` turns calendar items, hours and drive times into free start times; the AI only picks from that list and code checks its reply. `booking.ts` runs the Jobber steps, saving each on the lead so a retry continues.

**Tech Stack:** Next.js 16.1.6, React 19, TypeScript, JSON files through `jsonFile.ts`, Jobber GraphQL, Google Routes API, `node:test` run with `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-26-jobber-schedule-and-booking-design.md`

## Global Constraints

- Only the owner confirms a time. The AI never does.
- The AI gets free start times only: no names, addresses or titles from the calendar. The lead's phone and address fields are never sent to it.
- Google gets addresses or ZIP codes, never names or phones.
- Hours, New York time: Mon-Wed 10:00-18:00, near Forest Hills (ZIP 11375, 11374, 11415) 9:30-18:30; Thu-Sun 9:00-19:00. A visit must fit entirely within them.
- Defaults: parking 15 min, unknown travel 60 min, visit 120 min, notice 180 min, horizon 14 days.
- Jobber (schedule) and Google time out after 3 seconds. Without Jobber, replies work as today, offering no times.
- Thumbtack's sandbox leads never reach Jobber.
- The repository is public: no client data, keys or real addresses, also in tests.
- Admin texts are in Russian, code and comments in English, as in the existing code.
- Nothing is pushed or deployed without the owner's yes. Every commit ends with the Co-Authored-By line from the session.

## Review Focus

1. A time range or "noon" in a reply ("between 4 and 5 PM"): both ends are checked, not skipped. (Task 5)
2. Jobber's sign-in expires while automatic replies run: the reply goes out without times, the lead isn't dropped. (Task 5)
3. Two recent requests from people with the same name: nothing is preselected. (Task 6)
4. An address without a ZIP or city in the chat: the field stays empty and booking is refused until filled. (Task 6)
5. ZIP+4, and the day the clocks change: hours stay right. (Task 3)

## Files

| File in `src/lib/admin/` | Responsibility |
|---|---|
| `jobberApi.ts` | sign-in, tokens, `jobber()` call, errors |
| `schedule.ts` | settings type, defaults, validation (shared with the page) |
| `scheduleStore.ts` | reads and saves the settings |
| `slots.ts` | pure: free start times |
| `travel.ts` | Google Routes, cache, monthly cap |
| `calendar.ts` | Jobber items to `Busy[]`; `freeTimes(lead)` |
| `offer.ts` | pure: checks the times in a reply |
| `bookingForm.ts` | pure: form type, validation, request matching, confirmation text |
| `booking.ts` | the steps in Jobber |

---

### Task 1: Sign in to Jobber

**Files:**
- Create: `src/lib/admin/jobberApi.ts`, `src/app/api/jobber/callback/route.ts`, `src/app/api/admin/jobber/connect/route.ts`, `src/app/admin/settings/JobberSettings.tsx`, `tsconfig.test.json`, `scripts/empty.ts`
- Modify: `package.json`, `.env.example`, `src/app/admin/settings/page.tsx`, `src/app/admin/settings/RulesForm.tsx`
- Test: `src/lib/admin/jobberApi.test.ts`

**Interfaces:**
- Produces: `class JobberError extends Error { status: number }`; `jobberReady(): Promise<boolean>`; `jobber<T>(query: string, variables?: object, timeout?: number): Promise<T>` (default 15,000 ms); `startJobber(): Promise<Response>`; `finishJobber(req: Request): Promise<Response>`

- [ ] **Step 1: Set up tests.** Add dev dependency `tsx`. `tsconfig.test.json` extends `tsconfig.json` and maps `server-only` to `scripts/empty.ts` (`export {}`). Script: `"test": "TSX_TSCONFIG_PATH=tsconfig.test.json node --import tsx --test src/lib/admin/*.test.ts"`.

- [ ] **Step 2: Write the failing tests**, with `ADMIN_DATA_DIR` in a temporary folder and `globalThis.fetch` replaced:

```ts
test('two calls at once refresh the token once', async () => {
  // stored token expired; both calls succeed
  assert.equal(tokenRequests, 1);
  assert.equal(stored().refresh, 'second'); // the rotated token is kept
});
test('a refresh without a new refresh token keeps the old one', async () => assert.equal(stored().refresh, 'first'));
test('GraphQL errors and userErrors become JobberError', async () => {
  await assert.rejects(jobber('query { a }'), JobberError);      // { errors: [...] } with HTTP 200
  await assert.rejects(jobber('mutation { b }'), /Bad address/); // { data: { b: { userErrors: [{ message: 'Bad address' }] } } }
});
test('a call that times out rejects with status 0', async () => assert.equal((await caught()).status, 0));
```

- [ ] **Step 3: Run** `npm test`. Expected: FAIL, module not found.

- [ ] **Step 4: Implement `jobberApi.ts`** after `thumbtackApi.ts`: same token file pattern (`jobber-tokens.json`), state cookie and `locked` refresh.
  - Authorize `https://api.getjobber.com/api/oauth/authorize` with `state` and PKCE S256; token `https://api.getjobber.com/api/oauth/token`, credentials in the form body; API `https://api.getjobber.com/api/graphql` with header `X-JOBBER-GRAPHQL-VERSION` from `JOBBER_API_VERSION`.
  - Keys `JOBBER_CLIENT_ID`, `JOBBER_CLIENT_SECRET`. Redirect `https://handlyr.org/api/jobber/callback`. Cookie `handlyr_jobber_state`, path `/api/jobber`, holds state and verifier.
  - A 401 from the API refreshes once and repeats. `invalid_grant` clears the tokens: "Доступ к Jobber закончился. Войдите в Jobber заново". `THROTTLED`: "Jobber просит подождать. Попробуйте через минуту".
  - Log only status and operation name, never variables or bodies.
  - The callback returns to `/admin/settings?jobber=ok|nokeys|signin|state|denied|failed`.

- [ ] **Step 5: Add the "Jobber" section** to the settings page: connected or not, "Войти в Jobber" / "Войти заново", and a text per result as in `leads/Account.tsx`.

- [ ] **Step 6: Run** `npm test && npm run lint && npm run build`. Expected: all pass.

- [ ] **Step 7: Commit** `Admin: sign in to Jobber`.

### Task 2: Check the live API, read-only (stop point)

The schema below came from unofficial documentation. Later tasks depend on this one.

- [ ] **Step 1: Ask the owner to publish Task 1**, create a draft app at developer.getjobber.com (callback URL above; read clients, requests, jobs, scheduled items, users; write clients and jobs), put the keys and the API version shown there into `.env.local`, restart, and sign in.

- [ ] **Step 2: Check each of these** in the Developer Center's GraphiQL, with the owner signed in. Queries and schema introspection only, no mutations:
  - `scheduledItems(filter: { occursWithin, includeUnassigned: true })` returns visits, tasks, events and assessments, and how to reach each one's address
  - `requests(filter: { createdAt })` gives client name, phones and `source`
  - inputs of `clientCreate`, `clientEdit`, `propertyCreate`, `jobCreate` (with `requestId`), `visitCreate`
  - `user` without an id is the signed-in user
  - the invoicing type and schedule that recent jobs use

- [ ] **Step 3: Write the confirmed names and query cost** into this plan under "Confirmed API", with no client data, and correct Tasks 4 and 7 where they differ. If something is missing, stop and tell the owner what it changes.

- [ ] **Step 4: Commit** `Plan: confirmed Jobber API`.

### Confirmed API

Checked in GraphiQL on 2026-12-26, version `2026-11-26`, queries only.

- `scheduledItems(first, after, filter: { occursWithin: { startAt, endAt }, includeUnassigned })` returns `Visit`, `Task`, `Event`, `Assessment`, `InvoiceReminder` and `QuoteReminder`. The two reminders are all-day notes about money, not time: leave them out. `occursWithin` also returns items that only overlap the range.
- The other four have `property { address { street1 city province postalCode } }` (nullable except on `Visit`) and `isComplete`. Completed items come without asking.
- `startAt` and `endAt` are UTC, and `allDay: Boolean!` sits next to them on the shared interface. An all-day item runs from New York midnight to 23:59:59 of the same New York day.
- `user` without an id is the signed-in user.
- 40 days of calendar with `first: 100` reserve about 1,900 points of 10,000 and use about 660; 500 come back each second.
- `requests(filter: { createdAt: { after } })`: `source` is `Thumbtack` for its leads. The phone is in `client.phones { number normalizedPhoneNumber }`, the latter as `+1` and ten digits; `Request.phone` is empty for them and `property` usually is too.
- `clientCreate(input: { firstName, lastName, phones: [{ number, primary, smsAllowed }] })`, `clientEdit(clientId, input: { phonesToAdd })`, `propertyCreate(clientId, input: { properties: [{ address: { street1, street2, city, province, postalCode, country } }] })`. Results: `client`, `client`, `properties`.
- `jobCreate(input: { propertyId!, requestId, title, instructions, invoicing!, scheduling: { createVisits!, notifyTeam! } })`. Recent jobs use `invoicing: { invoicingType: FIXED_PRICE, invoicingSchedule: ON_COMPLETION }`.
- `visitCreate(jobId, input: { visits: [{ title, instructions, schedule: { startAt: { date!, time, timezone! }, endAt, notifyTeam, teamMemberIdsToAssign } }] })` returns `createdVisits`.
- Every result has `userErrors`.
- Input types, checked by introspection, no mutation run: `ClientCreateInput!`, `ClientEditInput!`, `PropertyCreateInput!`, `JobCreateAttributes!`, `VisitCreateInput!`; ids are `EncodedId!`. `ISO8601Time` looks like `09:00:00.000000000`. `country` is a plain string.
- `request(id)`, `client(id)`, `job(id)`, `clients(filter: { createdAt: { after } })`, `Client.clientProperties`, `Client.jobs`, `Job.visits`, `Job.property`, `Job.request` and `Job.jobberWebUri` (under `https://secure.getjobber.com/`) work as `booking.ts` uses them. Each query took under 0.4 s and reserves up to about 600 points.
- Still open until the live try: whether `visitCreate` accepts our time and country values, and whether Jobber messages the client itself.

### Task 3: Settings and free start times

**Files:**
- Create: `schedule.ts`, `scheduleStore.ts`, `slots.ts`, `src/app/api/admin/schedule/route.ts`, `src/app/admin/settings/ScheduleSettings.tsx`
- Modify: `src/app/admin/settings/page.tsx`, `RulesForm.tsx`
- Test: `src/lib/admin/slots.test.ts`, `src/lib/admin/schedule.test.ts`

**Interfaces:**
- Produces, in `schedule.ts` (minutes; hours counted from midnight): `interface Hours { from: number; to: number }`; `interface Schedule { early: Hours; nearby: Hours; late: Hours; nearbyZips: string[]; parking: number; unknownTravel: number; duration: number; notice: number; horizonDays: number }`; `DEFAULT_SCHEDULE`; `parseSchedule(v: unknown): Schedule | null`
- Produces, in `scheduleStore.ts`: `readSchedule(): Promise<Schedule>`, `saveSchedule(s: Schedule): Promise<Schedule>`
- Produces, in `slots.ts` (times in ms): `interface Busy { start: number; end: number; allDay?: boolean; place?: string }`; `type Drive = (visit: Busy, way: 'from' | 'to') => number` (minutes); `interface Slot { start: number; end: number }`; `nyTime(date: string, minutes: number): number`; `freeSlots(busy: Busy[], s: Schedule, zip: string, now: number, drive: Drive): Slot[]`; `fits(slot: Slot, busy: Busy[], s: Schedule, drive: Drive): 'ok' | 'overlap' | 'travel'`

- [ ] **Step 1: Write the failing tests.** `now` is Saturday 2026-12-26 12:00 in New York; `drive` returns 45; `starts(date, zip, busy)` lists that day's starts as `HH:MM`:

```ts
// Tuesday, a visit 16:00-18:00: 45 min drive + 15 parking, so the last visit ends by 15:00
assert.deepEqual(starts('2026-12-29', '11201', [visit]), ['10:00','10:30','11:00','11:30','12:00','12:30','13:00']);
assert.equal(starts('2026-12-29', '11375-1234', [])[0], '09:30');
assert.equal(starts('2026-12-29', '11375', []).at(-1), '16:30');
assert.equal(starts('2026-12-29', '', [])[0], '10:00');           // unknown ZIP: narrower hours
assert.equal(starts('2026-12-31', '11201', []).at(-1), '17:00');  // Thursday, ends by 19:00
assert.equal(starts('2026-12-26', '11201', [])[0], '15:00');      // three hours' notice
assert.deepEqual(starts('2026-12-29', '11201', [allDay]), []);
assert.equal(starts('2027-01-10', '11201', []).length, 0);        // past 14 days
assert.equal(nyTime('2027-03-14', 540), Date.parse('2027-03-14T13:00:00Z')); // clocks change
assert.equal(fits(slotAt('15:30'), [visit], S, drive), 'overlap');
assert.equal(fits(slotAt('13:30'), [visit], S, drive), 'travel');
assert.equal(parseSchedule({ ...DEFAULT_SCHEDULE, early: { from: 1080, to: 600 } }), null);
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL, modules not found.

- [ ] **Step 3: Implement.** Starts are every 30 minutes from the day's opening. Only the nearest visit before and after on the same New York day limits by travel, each side needing `drive + parking`. `parseSchedule` requires `from < to`, whole minutes within a day, 5-digit ZIPs (at most 50), duration 30-720, horizon 1-60, other values 0-1440. `nyTime`: take the UTC guess, subtract the New York offset found by `Intl.DateTimeFormat`, and repeat once.

- [ ] **Step 4: Add the settings form** "Когда предлагать визиты" with the fields of the spec's table and `PUT /api/admin/schedule` behind `refuse(req)`.

- [ ] **Step 5: Run** `npm test && npm run lint`. Expected: pass. **Commit** `Admin: visit hours and free time calculation`.

### Task 4: Calendar and driving time

**Files:**
- Create: `travel.ts`, `calendar.ts`
- Modify: `.env.example` (`GOOGLE_ROUTES_API_KEY`), `src/app/(site)/privacy/page.tsx`
- Test: `src/lib/admin/travel.test.ts`, `src/lib/admin/calendar.test.ts`

**Interfaces:**
- Consumes: `jobber`, `jobberReady`, `JobberError`; `readSchedule`; `freeSlots`, `Busy`, `Drive`, `Slot`
- Produces: `drivesFor(busy: Busy[], place: string, unknown: number, now: number): Promise<Drive>`; `readBusy(from: number, to: number): Promise<Busy[]>`; `placeOf(lead: Lead): { place: string; zip: string }`; `freeTimes(lead: Lead): Promise<Slot[] | null>`, null when Jobber isn't connected or failed

- [ ] **Step 1: Write the failing tests** with a fake `fetch`:

```ts
assert.equal(drive(visit, 'from'), 41);             // Google said "2430s", rounded up
assert.equal(body.routingPreference, 'TRAFFIC_AWARE_OPTIMAL');
assert.equal(body.trafficModel, 'PESSIMISTIC');
assert.equal(driveWithoutAddress(visit, 'to'), 60);
assert.equal(driveAfterTimeout(visit, 'to'), 60);
assert.equal(requestsForSameZipAgain, 0);           // cached for a day
assert.equal(requestsAfter4500ThisMonth, 0);
assert.equal(requestsForVisitIn8Days, 0);
assert.equal(await freeTimes(leadWhenJobberFails), null);
assert.equal((await readBusy(from, to)).length, 3); // two pages; an item without a time is skipped
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement `travel.ts`**: POST `https://routes.googleapis.com/directions/v2:computeRoutes`, field mask `routes.duration,fallbackInfo` (an answer with `fallbackInfo` may ignore traffic: treat it as unknown), `travelMode: DRIVE`. "from" departs at the visit's end, "to" departs one hour before the visit starts; a departure already past uses now. Cache for 24 hours in memory by both places and departure hour. Count requests per month in `travel-usage.json`; at 4,500 stop asking.

- [ ] **Step 4: Implement `calendar.ts`**: `includeUnassigned: true`, without `InvoiceReminder` and `QuoteReminder`, from New York midnight today to the horizon, 3 seconds in all, up to 5 pages. More pages than that count as a failure, never as free time. Log a failure without details.

- [ ] **Step 5: Update the privacy page**: in the providers list, "Google Maps Platform: driving time to your address or ZIP code".

- [ ] **Step 6: Run** `npm test && npm run lint`. Expected: pass. **Commit** `Admin: read the Jobber calendar and driving time`.

### Task 5: Offer free times in replies

> Changed on 2026-12-26 after review and by the owner's rule: see "1. Free times in replies" in the spec. The code writes the times in place of `{times}`, and automatic replies offer them only for a completely clear job. Where the steps below differ, the spec wins.

**Files:**
- Create: `offer.ts`
- Modify: `draft.ts`, `draftRules.ts`, `autopilot.ts`, `trial.ts`, `src/app/api/admin/leads/[id]/draft/route.ts`, `src/app/admin/leads/LeadList.tsx`, `Chat.tsx`
- Test: `src/lib/admin/offer.test.ts`

**Interfaces:**
- Consumes: `freeTimes(lead)`, `Slot`
- Produces: `slotList(slots: Slot[]): { id: string; label: string }[]` (id `2026-12-29T10:00`, label `Tuesday, December 29, 10:00 AM`); `offerFlaw(reply: string, offers: string[], slots: Slot[] | null, customerText: string): string`, empty when fine
- Changes: `draftReply(lead, rules, model, wish, current, slots: Slot[] | null)` and `decide(lead, rules, model, kind, slots: Slot[] | null)`; both schemas gain `offers: string[]`, and `Decision` keeps it

- [ ] **Step 1: Write the failing tests.** Tuesday 10:00 and 13:00 are free:

```ts
ok('I can come Tuesday at 10 AM or 1 PM.', ['2026-12-29T10:00', '2026-12-29T13:00']);
bad('I can come Tuesday at 11 AM.', []);
bad('I can come Wednesday at 10 AM.', ['2026-12-29T10:00']);        // wrong day for the offer
bad('I can come Tuesday between 4 and 5 PM.', []);                  // both ends of a range
bad('How about Tuesday at noon?', []);
bad('Tuesday at 10 AM works.', ['2026-12-30T10:00']);               // id not on the list
ok('Got it, 5:30 PM. Let me confirm my schedule first.', [], 'Can you do 5:30pm?');
bad('I can come Tuesday at 10 AM.', ['2026-12-29T10:00'], '', null); // no schedule, no offers
ok('My rate is $69 per hour with a 2-hour minimum ($138).', []);
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement `offer.ts`.** At most 3 offers. Every clock time in the reply (`10`, `10:30`, AM/PM, noon, ranges) must be an offered start or appear in the customer's own words. Each offer's weekday, "today" or "tomorrow" must be in the reply. The owner sees: "ИИ назвал время, которого нет среди свободных, ответ не отправлен."

- [ ] **Step 4: Change the prompts.** With slots, the lead JSON gets `free_times` and the `TIME:` paragraph becomes:

```text
TIME: "free_times" lists the only visit start times that are free, in New York time. When a visit is the natural next step, offer up to three of them and return their ids in "offers". If the customer wants a time that isn't listed, offer the nearest listed ones. Never say a time is booked or confirmed: the owner confirms it. When the customer agrees to a time, say you'll confirm it shortly and offer nothing new. If "free_times" is empty, don't offer a time.
```

  Without slots the current paragraph stays, and `offers` must be empty. The existing hand-over rule for agreed times is unchanged.

- [ ] **Step 5: Connect it.** Drafts: read slots before asking; when null while Jobber is connected, the route also returns `noSchedule: true` and the chat says "Расписание Jobber не загрузилось, время в ответе не проверено". A draft with a flaw is shown with that warning, since the owner checks it. Automatic replies: `freeTimes` before `decide`, and again after the second `reread`; a failed check on fresh slots stops the lead with the flaw. If the second read is null and there were offers, stop too. `freeTimes` never throws, so an expired Jobber sign-in means a reply without times. Trial mode reads slots once. The settings tryout passes null.

- [ ] **Step 6: Try it** in `npm run dev` with fake Thumbtack and Jobber answers and invented leads: a draft offering times, a taken slot between the two reads, Jobber down.

- [ ] **Step 7: Run** `npm test && npm run lint && npm run build`. Expected: pass. **Commit** `Admin: offer free Jobber times in replies`. **Stop:** ask the owner before publishing; they check drafts and trial mode before automatic replies.

### Task 6: The booking form

**Files:**
- Create: `bookingForm.ts`, `src/app/api/admin/leads/[id]/booking/draft/route.ts`, `src/app/admin/leads/BookingSheet.tsx`
- Modify: `draft.ts` (`extractBooking`), `Chat.tsx`
- Test: `src/lib/admin/bookingForm.test.ts`

**Interfaces:**
- Consumes: `jobber`, `readBusy`, `drivesFor`, `fits`, `readSchedule`
- Produces: `interface BookingForm { name: string; phone: string; street: string; apt: string; city: string; state: string; zip: string; start: string; end: string; title: string; notes: string; requestId: string; message: string }` (`start`/`end` as `2026-12-29T10:00`, New York; `requestId` empty means a new client); `interface JobberRequest { id: string; clientId: string; name: string; phones: string[]; title: string; createdAt: string }`; `parseBooking(v: unknown): BookingForm | string` (a string says what's wrong); `matchRequests(lead: Lead, all: JobberRequest[]): { list: JobberRequest[]; chosen: string }`; `confirmation(firstName: string, start: string): { en: string; ru: string }`

- [ ] **Step 1: Write the failing tests** with invented people:

```ts
assert.equal(matchRequests(lead, [samePhone, other]).chosen, samePhone.id);
assert.equal(matchRequests(lead, [sameNameWithinHour]).chosen, sameNameWithinHour.id);
assert.equal(matchRequests(lead, [sameNameA, sameNameB]).chosen, ''); // the owner decides
assert.equal(matchRequests(lead, [sameNameMonthEarlier]).chosen, '');
assert.match(parseBooking({ ...form, zip: '' }) as string, /индекс/);
assert.match(parseBooking({ ...form, end: form.start }) as string, /время/);
assert.equal(typeof parseBooking({ ...form, phone: '' }), 'object'); // the phone is optional
assert.equal(confirmation('Alex', '2026-12-29T16:00').en, "Hi Alex, you're confirmed for Tuesday, December 29 at 4 PM. See you then!");
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement.** Phones compare by `normalizePhone`. A name match needs equal names ignoring case and creation within one hour. `extractBooking` asks the model chosen for replies for name, phone, address parts, start, title and notes from the chat, with today's date; anything not said is an empty string. Code then fills empty phone and address from the lead's own fields, and the end from the visit length.

- [ ] **Step 4: Add the draft route**, production only: returns the form, matching requests from 7 days around the lead, and `warning` from `fits` ("Пересекается с другим визитом" / "Мало времени на дорогу"). `POST` with a form only checks the time again.

- [ ] **Step 5: Add the button and sheet** as in the spec, for open and booked leads when Jobber is connected and the lead has no finished booking. Changing the time or address checks it again and rebuilds an untouched confirmation. A partly finished booking shows "Продолжить".

- [ ] **Step 6: Run** `npm test && npm run lint`. Expected: pass. **Commit** `Admin: booking form filled from the chat`.

### Task 7: Schedule in Jobber

**Files:**
- Create: `booking.ts`, `src/lib/admin/report.ts`, `src/app/api/admin/leads/[id]/booking/route.ts`
- Modify: `leads.ts`, `src/app/api/admin/leads/[id]/route.ts` (move its `report` into `report.ts`), `BookingSheet.tsx`, `Chat.tsx`
- Test: `src/lib/admin/booking.test.ts`

**Interfaces:**
- Consumes: `BookingForm`, `parseBooking`, `jobber`, `editLead`, `updateLead`, `sendMessage`
- Produces: `Lead.booking?: Booking` with `interface Booking { at: string; pending?: 'client' | 'property' | 'job' | 'visit'; clientId?: string; address?: string; propertyId?: string; jobId?: string; jobUrl?: string; visitId?: string; start?: string; end?: string; message?: 'sending' | 'sent' | 'unknown' }`; `book(id: string, form: BookingForm): Promise<{ lead: Lead; problem?: string }>`; `reportStatus(env: TtEnv, id: string): Promise<{ lead: Lead; problem?: string }>`

- [ ] **Step 1: Write the failing tests** against a fake Jobber that counts mutations:

```ts
assert.deepEqual(calls, ['clientEdit', 'propertyCreate', 'jobCreate', 'visitCreate', 'status', 'message']);
assert.equal(jobInput.requestId, form.requestId);
assert.deepEqual(callsForNewClient.slice(0, 2), ['clientCreate', 'propertyCreate']);
// visitCreate fails, then a retry
assert.deepEqual(retryCalls, ['visitCreate', 'status', 'message']);
// jobCreate times out but the job exists: it is found, not created again
assert.equal(count('jobCreate'), 1);
// two presses at once
assert.equal(count('jobCreate'), 1);
// Jobber refuses: the customer hears nothing and the status stays
assert.equal(messagesSent, 0); assert.equal(lead.status, 'open');
// emptied message
assert.equal(messagesSentWithEmptyText, 0);
// Thumbtack timed out: the message is not repeated
assert.equal(lead.booking.message, 'unknown'); assert.equal(messagesSentAfterRetry, 1);
```

- [ ] **Step 2: Run** `npm test`. Expected: FAIL.

- [ ] **Step 3: Implement `book`.** One run per lead, guarded through `globalThis` as in `autopilot.ts`. Before each mutation save `pending`, after it save the id. A retry that finds `pending` first looks for what may exist: a client by phone or name created since `at`, a property by street and ZIP, a job of that client created since `at`, a visit on the job. Several matches: stop and ask the owner to look in Jobber. A changed address after a failure makes a new property while there is no job.
  - `clientEdit` only adds a phone the client doesn't have, not as primary.
  - `jobCreate` with `createVisits: false`, `notifyTeam: false`, invoicing as confirmed in Task 2. Then `visitCreate` in `America/New_York`, assigned to the signed-in user.
  - Then `updateLead(... status: 'booked')`, `reportStatus`, and `sendMessage` last. A failure there never undoes the booking; it is returned as `problem`.

- [ ] **Step 4: Show the result** in the chat: visit time and "Открыть в Jobber". Accept `jobUrl` only when it starts with `https://secure.getjobber.com/`.

- [ ] **Step 5: Run** `npm test && npm run lint && npm run build`. Expected: pass. **Commit** `Admin: schedule a job in Jobber`.

- [ ] **Step 6: Stop: try it live with the owner's yes.** On a test client with the owner's own phone, book a visit and check whether Jobber sends that phone anything itself. Tell the owner what came. If Jobber sends its own confirmation, ask which of the two to keep before the first real booking. The owner deletes the test job.
