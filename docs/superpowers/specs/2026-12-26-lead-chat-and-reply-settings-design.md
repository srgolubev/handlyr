# Lead chat and reply settings (stage 1)

Approved from a mockup on 2026-12-26. Goal: the owner answers Thumbtack leads from `/admin/leads` in Russian, without a separate paid service.

## What it does
- A lead opens as its own screen: the request on top, the conversation by day below. The open lead is in the address, so the phone's back button returns to the same place in the list.
- Every message, the customer's and ours, has a Russian translation under the English text. It can be switched off. Each text is translated once and stored with the lead.
- The owner writes or dictates in Russian; Claude writes the English reply and shows a back-translation. Only the owner's button sends.
- Reply settings per business: how to reply, prices, what is not offered, how to decline, facts. The previous version can be restored. Without the main instruction Claude doesn't write for that business.
- A computer job on the Handlyr profile, or a lead with no known business, asks whose rules to use.

## Constraints
- The phone and address fields are never sent to Claude. Customer text is data, not instructions.
- No client data in the repository. Settings live in the private `data` folder as `reply-settings.json`.

## Approaches considered
- A chat inside the list card (as before): simplest, but cramped on a phone.
- A separate route per lead: clean, but reloads the list and loses drafts.
- **Chosen:** a full screen inside the same page with the lead in the address. Drafts, search and scroll position stay.

## Later stages, each agreed separately
2. Test on an invented lead, notifications, dry run. 3. Automatic replies and follow-ups, off by default, with stop rules. 4. Statistics and export.

## Stage 2, agreed on 2026-12-26 without notifications
- **Tryout** on the settings page: the owner writes as an invented customer and sees Claude's reply by the rules in the fields, saved or not. Nothing is stored or sent.
- **Trial mode**, a switch per business, off by default. For a new lead that comes by webhook, Claude's first reply is stored with the lead and shown in the chat as not sent. It runs after the webhook's response, once per lead, and skips leads older than an hour. Replies already sent by others are not shown to Claude.

## Model choice, agreed on 2026-12-26
- The owner picks one model for replies and one for translations, for both businesses. Claude (API key) is the default. ChatGPT models appear after signing in with a ChatGPT plan.
- The chosen model is the only one asked. If it fails, the admin shows why and does not switch to another.
- Sign-in follows OpenAI's [open-source flow](https://developers.openai.com/siwc/token-sharing-open-source). OpenAI only returns to `127.0.0.1`, so the owner copies that address into the settings page. The code in it works once and only with the secret kept on the server.
- Differs from OpenAI's VM guide, which signs in on a laptop and copies the credentials over SSH: pasting the address needs no terminal, and the server keeps its own host ID.
- Tokens live in `data/chatgpt.json`. They are refreshed one at a time and removed on sign-out or when OpenAI ends the session.
- Trial mode, and automatic replies later, stay on Claude: OpenAI doesn't say a plan may be used without the owner at the screen.

## Stage 3: automatic replies

Off by default, switched on per business in the settings. Switching on requires filled rules, a Claude key, the Thumbtack sign-in and the owner's confirmation that the other auto-reply service is off for that business.

- Only leads created after the switch, less than an hour old, from the live Thumbtack account. The sandbox never gets automatic replies.
- At most 2 replies and 2 reminders per customer. Reminders come 2 hours after our last message and 24 hours after the first reminder, between 8 AM and 10 PM New York time. At most 40 automatic messages a day in all.
- Before writing and again before sending, the chat is read from Thumbtack. Any message from the business that isn't ours, a changed status, "answered" or a booked slot ends it.
- Claude decides: send, keep silent, or send and hand over. The code also refuses prices that aren't in the settings, phone numbers, emails and links.
- "Sending" is saved before the message leaves. After a timeout or a restart in the middle nothing is repeated: the lead goes to the owner.
- State lives with the lead (`auto`), a timer in the single server process checks it every 15 seconds. Always Claude, not the ChatGPT plan.
- Once stopped for a customer, it never starts again for them.
- Trial mode uses the same decision, so it shows what would be sent.

## Look: a messenger

- `AdminShell` is the frame: sections at the bottom on a phone, on the left on a computer. The page itself doesn't scroll, its panes do.
- On a phone the list and the chat are separate screens, on a computer they are side by side. The open chat stays in the address.
- The request is the customer's first message. Service notes are small and centred. Rare actions live in a bottom sheet (`Sheet`).
- Photos open in a new tab: the admin's security policy doesn't load pictures from other sites.
- Phone number detection is off on the chats page, because Safari's links broke React's start.

## Reply ideas

Asked for on 2026-12-26 with a screenshot of another app. They replace the single draft that used to appear in the field.

- When the customer is waiting for an answer, the open chat shows three different replies (fewer when the customer said goodbye) above the field, each with its direction and a Russian translation. One request to the model chosen for replies gives all of them.
- A tapped card goes into the field, where it can be edited. Only the owner's button sends. "Другие варианты" asks for different ones.
- New ones come by themselves after each new customer message. Hiding them is remembered on the device; then they come only on a tap. They also can be asked for while waiting for the customer.
- The owner's own words are never replaced: with an edited text in the field the cards don't open.
- The same rules and checks as for a draft. Ideas aren't stored.

## Natural replies

The owner, 2026-12-26: replies that repeat the job, furniture models and the like look artificial. The fixed rules now tell the AI not to say the request back, for both businesses, in drafts, ideas and automatic replies, even where the settings ask to acknowledge every task.

## Today and tomorrow

Asked for on 2026-12-26. In offered times the code writes "today" and "tomorrow" by New York time, other days with their date. Reply ideas are made anew after midnight.

## Reminders after the owner's messages

Asked for on 2027-01-02. Before, any message from the owner ended the automatic replies and the reminders with them.

- Once the owner writes to a customer whose lead came while automatic replies were on, the AI no longer answers there, it only reminds: 2 hours after the owner's message, then 24 hours after the first reminder, by the same hours and limits (2 per customer in all).
- It keeps silent when the owner's message needs no answer. Nothing is handed over then.
- "Остановить ИИ в этом чате", a changed status and a booked visit still end it. Stopped by that button, it never comes back.
- Reminders and questions are written to be easy to answer: one specific question, never "just checking in".
