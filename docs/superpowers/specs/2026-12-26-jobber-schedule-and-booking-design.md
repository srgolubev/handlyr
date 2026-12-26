# Jobber: free times in replies, and booking with one button

Status: approved by the owner on 2026-12-26. Nothing is built yet.

## Why
The owner answers Thumbtack leads in `/admin/leads`, but the schedule is in Jobber. Replies can't offer a visit time, and every agreed job is typed into Jobber again by hand.

## Decided by the owner
- Automatic replies see the Jobber schedule and offer free times.
- **Only the owner confirms a time, with a button.** The AI never does.
- The owner drives to customers. Travel time counts traffic for that day and hour, plus time to park.
- When address, phone and time are agreed, one button schedules the job in Jobber.
- Thumbtack leads keep arriving in Jobber as requests through Jobber's own integration.

## 1. Free times in replies
- Jobber is read right before a reply is written: visits, assessments, tasks and events, including unassigned ones.
- Our code, not the AI, works out the free start times. The AI gets only that list: no names, addresses or titles from the calendar.
- Works for drafts and automatic replies, for both businesses, since one person does the work.
- The AI offers up to three start times from the list, when a visit is the natural next step. If the customer asks for a time that isn't free, it offers the nearest free ones.
- Automatic replies (the first two) offer a time only when the job is completely clear and nothing needs asking. Otherwise they ask, and name no time. After those two replies, times are offered only in drafts. Automatic reminders never offer a time. (Owner's rule, 2026-12-26.)
- The AI never writes an offered time itself: it returns ids from the list and puts `{times}` where they belong, and the code writes them out. Any other day or time in the text must be the customer's own, and an automatic reply must then say that it still needs confirming.
- When the customer agrees, the AI says the owner will confirm, and hands the lead over, as it does now.
- Before an automatic reply with offered times leaves, the code reads Jobber again. If one of them isn't free any more, it isn't sent and the lead goes to the owner.
- If Jobber doesn't answer within 3 seconds, replies work as today, without offering times.

Settings, one set for both businesses, editable in the admin. The hours are the owner's, the other defaults are the builder's proposal:

| Setting | Default |
|---|---|
| Monday to Wednesday | 10 AM to 6 PM |
| Monday to Wednesday, customer near Forest Hills | 9:30 AM to 6:30 PM |
| Thursday to Sunday | 9 AM to 7 PM |
| ZIP codes near Forest Hills (builder's proposal) | 11375, 11374 (Rego Park), 11415 (Kew Gardens) |
| Added to each drive for parking | 15 minutes |
| Travel when it can't be calculated | 1 hour |
| Length of a new visit | 2 hours |
| Earliest offer | 3 hours from now |
| Latest offer | 14 days from now |

Times are New York time. Without a ZIP code the narrower hours apply. The later hour is the end of work: a visit must fit entirely within the hours. The drive before the first visit and after the last one doesn't count.

### Travel time
- Google Routes API, driving, with the pessimistic traffic forecast for the hour of departure.
- Two drives are checked for a start time: from the previous visit that day to the lead, and from the lead to the next visit. If either doesn't fit with the parking time, the start time isn't offered.
- The lead's place is the full address when known, otherwise the ZIP code. A ZIP is only an area, hence the pessimistic forecast.
- With no visit before or after it that day, a start time isn't limited by travel on that side.
- Each visit in the next 7 days needs two calculations, later visits use the 1-hour default. The requests run at the same time. Results are kept for a day, and leads from the same ZIP share them.
- After 4,500 requests in a month the 1-hour default applies until the next month, so it stays free.
- When Google doesn't answer within 3 seconds, or a visit has no address, the 1-hour default applies.
- Google gets the visit's address and the lead's address or ZIP, never names or phones. The privacy page must mention this before launch.
- Free up to 5,000 requests a month, then $10 per 1,000. The owner turns on the Routes API in Google Cloud. The key stays on the server and is limited to it.

An all-day item blocks its day. Completed visits still block their time.

## 2. The button
"Запланировать в Jobber" is in the chat of an open or booked lead. It opens a form:

    Запланировать в Jobber
    Клиент     [first and last name]
    Телефон    [real number from the chat, else Thumbtack's]
    Адрес      [street] [apt] [city] [state] [ZIP]
    Когда      [date] [start] - [end]
    Работа     [short title]
    Заметки    [details, agreed price]
    Заявка     [the matching Jobber request]
    Сообщение клиенту  [confirmation in English + Russian]
    [ Запланировать и подтвердить ]

- The AI fills the form from the chat; the owner can change everything. A missing field stays empty, never guessed. Name, address, date and time are required.
- The drive is calculated again from the exact address. An overlap, or too little time to drive, shows a warning. The owner may continue.
- One press: Jobber job with one visit, then the status "booked" here and in Thumbtack, then the confirmation message. An emptied message isn't sent. Nothing goes to the customer unless the job was created.
- Afterwards the chat shows the visit time and a link to the job, and the button is gone. Changes and cancellations are made in Jobber.

### Matching the Jobber request
Requests seen in Jobber carry no Thumbtack lead number. Match by phone, or by name with a creation time close to the lead's. One clear match is preselected. With several or none, the owner picks one or "new client". The job is created from the chosen request, so its client is reused. A real phone number is added to the client; the existing one stays.

### No duplicates
The result of each step (address, job, visit) is saved with the lead at once. A retry continues from the failed step. After a timeout, Jobber is checked for the job before another is created. A second press while one is running does nothing.

## Connection
- A draft app in the owner's Jobber developer account. Jobber's docs allow long-term use on one's own account without review.
- Sign-in from the admin, like Thumbtack. Keys are in the server's `.env.local`, tokens in the private `data` folder, refreshed one at a time because a refresh token may work only once.
- Permissions: read the schedule and requests; read and write clients and jobs. Nothing for invoices or payments.
- Thumbtack's sandbox leads never reach Jobber.

## Approaches
**Reading the schedule**
- **Chosen: ask Jobber before each reply.** Always current, nothing to keep in sync. Costs a second or two.
- A local copy updated by Jobber webhooks: faster, but a missed event means offering a taken time.
- Through a synced Google calendar: another service in between, with a delay.

**Travel time**
- **Chosen: Google Routes with traffic.** Fits New York, where the same drive varies a lot by hour.
- A fixed gap: simpler, but blocks good times nearby and allows bad ones far away. Kept as the fallback.

**What the button creates**
- **Chosen: a job with a visit, from the Thumbtack request.** This is how requests are already converted in this account.
- An assessment on the request: meant for a visit to estimate, and would need converting later.

## Not included
AI confirming times, moving or cancelling visits, quotes, invoices, prices as Jobber line items, planning the order of visits, notifications to the owner.

## Risks
- **Jobber is only as complete as the owner keeps it.** Some visits are entered after they start; until then the time looks free. That is why the owner confirms.
- **Visit end times in Jobber are often estimates.** A job that runs over breaks even an exact drive time.
- **Jobber may message the customer itself** when a visit is created. Unknown. Checked on a test client before the first real booking.
- The schema was read from unofficial documentation. The first step of the build is to check it against the live API, read-only.

## Order
1. Connection, and a read-only check of the live API.
2. Free times with travel, first in drafts and trial mode, then in automatic replies.
3. The button, tried on a test client first.

Each step is published only after the owner's yes. The code builds on `origin/main` (0cdb800, with the messenger look).
