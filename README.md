# whatsapp-telegram-inbox-lite

> Need replies, broadcasts and a real team inbox? **Pro version:** [Twofold](https://sarvinbh.gumroad.com/l/twofold).

Customers write to you on WhatsApp and on Telegram. This small server puts both into one list you can open in the browser, and answers the common questions ("what are your hours?") on its own with keyword rules.

Official APIs only (WhatsApp Cloud API and Telegram Bot API), TypeScript, no database and no runtime dependencies.

## What's inside

- `POST /webhook/whatsapp` with Meta's `X-Hub-Signature-256` check (HMAC-SHA256 of the raw body) and the `GET` verify challenge
- `POST /webhook/telegram` with the `X-Telegram-Bot-Api-Secret-Token` check
- One list for both channels, newest first: `/inbox` (HTML, refreshes every 10 seconds) and `/api/messages` (JSON), both behind a password
- Keyword auto-replies from `rules.json`, matched as whole words in any case, replied on the same channel
- BSUID-ready (WhatsApp usernames, 2026): messages from customers whose phone number is hidden (only `from_user_id` is sent) are accepted and answered via Meta's `recipient` field
- Webhook retries are recognised, so nobody gets the same auto-reply twice; a message only counts as handled after its reply is sent, so a failed send is retried (up to 3 tries)
- Message text is escaped on the page
- `npm run demo` runs everything locally with sample messages, no accounts needed

## Quick start

Needs Node.js 20 or newer.

```bash
npm install
npm test       # build + run the tests
npm run demo   # then open http://localhost:3000/inbox  (admin / demo)
```

## Auto-reply rules

Edit `rules.json`. The first rule with a matching word wins; messages that match nothing just wait in the inbox.

```json
[
  { "keywords": ["hours", "open"], "reply": "We're open Monday to Friday, 9:00 to 18:00." }
]
```

## Connect the real channels

Copy `.env.example` to `.env`, set `INBOX_PASSWORD`, and fill in one or both channels. A channel with missing values stays off.

**WhatsApp:** create an app in the [Meta developer dashboard](https://developers.facebook.com/), add WhatsApp, and point the webhook to `https://your-host/webhook/whatsapp` with your verify token. Subscribe to `messages`.

**Telegram:** create a bot with [@BotFather](https://t.me/BotFather), then register the webhook with your secret:

```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d url=https://your-host/webhook/telegram \
  -d secret_token=<TELEGRAM_WEBHOOK_SECRET>
```

Then:

```bash
npm run build
node --env-file=.env dist/src/server.js
```

## Limits (on purpose)

- Messages live in memory (the latest 500). A restart clears them.
- Read-only list: you can't answer from the browser yet.
- Text messages only. No contacts, tags, search or unread counts.
- No broadcasts or opt-in lists.
- No handling of WhatsApp's 24-hour customer service window.
- One shared password.

## Pro version

Watch a [45-second video of Twofold](https://youtu.be/9CbS7XiT8ao).

**Twofold** is the full team inbox this repo is a small taste of:

- Reply to customers from the browser, with sent / delivered / read / failed status per message
- WhatsApp's 24-hour rule built in, with approved templates after the window closes
- Opt-in lists (START / STOP) and paced broadcasts with a result for every recipient
- Contacts with tags, search, unread counts, open / closed conversations
- SQLite storage, a browser simulator with two phones, and a full test suite

Twofold: https://sarvinbh.gumroad.com/l/twofold

Want the booking bot too? The **WhatsApp Business Kits Bundle** has Twofold and the WhatsApp Booking Starter Kit in one download for $49: https://sarvinbh.gumroad.com/l/whatsapp-business-kits-bundle

> **New Year offer:** code `NEWYEAR2027` takes 30% off every kit and the bundle until 7 January 2027 (23:59, UTC+3).

Free booking bot to start with: https://github.com/sarvin-tech/whatsapp-booking-bot-lite · More kits: https://sarvinbehyad.com/kits/

## License

MIT. See [LICENSE](LICENSE).
