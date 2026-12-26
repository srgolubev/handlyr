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
