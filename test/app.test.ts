import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { MemorySender, isBsuid, signWhatsApp, whatsAppTextPayload } from "../src/channels.js";
import { Inbox, type Message } from "../src/inbox.js";

const config = {
  port: 0,
  inboxPassword: "pw",
  whatsapp: { token: "t", phoneNumberId: "p", appSecret: "wa-secret", verifyToken: "verify-me" },
  telegram: { botToken: "b", webhookSecret: "tg-secret" },
};
const rules = [{ keywords: ["hours"], reply: "We're open 9 to 18." }];
const auth = { authorization: "Basic " + Buffer.from("admin:pw").toString("base64") };

async function start() {
  const sender = new MemorySender();
  const { server } = createApp(config, sender, rules);
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { sender, base, close: () => new Promise((r) => server.close(r)) };
}

const waBody = (id: string, text: string) =>
  JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: "155", profile: { name: "Ana" } }], messages: [{ id, from: "155", type: "text", text: { body: text } }] } }] }] });

const tgBody = (id: number, text: string) => JSON.stringify({ update_id: id, message: { text, chat: { id: 42 }, from: { first_name: "Chen" } } });

test("WhatsApp verify challenge", async () => {
  const app = await start();
  try {
    const ok = await fetch(`${app.base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=abc`);
    assert.equal(await ok.text(), "abc");
    assert.equal((await fetch(`${app.base}/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=no&hub.challenge=abc`)).status, 403);
  } finally {
    await app.close();
  }
});

test("unsigned or wrongly signed calls are refused on both channels", async () => {
  const app = await start();
  try {
    const body = waBody("m1", "hours?");
    assert.equal((await fetch(`${app.base}/webhook/whatsapp`, { method: "POST", body })).status, 401);
    assert.equal((await fetch(`${app.base}/webhook/whatsapp`, { method: "POST", body, headers: { "x-hub-signature-256": signWhatsApp(body, "wrong") } })).status, 401);
    assert.equal((await fetch(`${app.base}/webhook/telegram`, { method: "POST", body: tgBody(1, "hours") })).status, 401);
    assert.equal((await fetch(`${app.base}/webhook/telegram`, { method: "POST", body: tgBody(1, "hours"), headers: { "x-telegram-bot-api-secret-token": "nope" } })).status, 401);
    assert.equal(app.sender.sent.length, 0);
  } finally {
    await app.close();
  }
});

test("messages from both channels land in one list, with auto-replies, once each", async () => {
  const app = await start();
  try {
    const wa = waBody("m1", "What are your hours?");
    const waHeaders = { "x-hub-signature-256": signWhatsApp(wa, "wa-secret") };
    assert.equal((await fetch(`${app.base}/webhook/whatsapp`, { method: "POST", body: wa, headers: waHeaders })).status, 200);
    await fetch(`${app.base}/webhook/whatsapp`, { method: "POST", body: wa, headers: waHeaders }); // Meta retry
    const tg = { "x-telegram-bot-api-secret-token": "tg-secret" };
    assert.equal((await fetch(`${app.base}/webhook/telegram`, { method: "POST", body: tgBody(5, "hello there"), headers: tg })).status, 200);

    assert.deepEqual(app.sender.sent, [{ channel: "whatsapp", chatId: "155", text: "We're open 9 to 18." }]);

    assert.equal((await fetch(`${app.base}/api/messages`)).status, 401);
    const list = (await (await fetch(`${app.base}/api/messages`, { headers: auth })).json()) as Message[];
    assert.deepEqual(
      list.map((m) => [m.channel, m.direction, m.name, m.text]),
      [
        ["telegram", "in", "Chen", "hello there"],
        ["whatsapp", "auto", "Ana", "We're open 9 to 18."],
        ["whatsapp", "in", "Ana", "What are your hours?"],
      ],
    );
  } finally {
    await app.close();
  }
});

test("inbox page needs the password and escapes message text", async () => {
  const app = await start();
  try {
    await fetch(`${app.base}/webhook/telegram`, {
      method: "POST",
      body: tgBody(9, "<script>alert(1)</script>"),
      headers: { "x-telegram-bot-api-secret-token": "tg-secret" },
    });
    assert.equal((await fetch(`${app.base}/inbox`)).status, 401);
    const html = await (await fetch(`${app.base}/inbox`, { headers: auth })).text();
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(!html.includes("<script>alert"));
  } finally {
    await app.close();
  }
});

test("a channel that is not configured has no webhook", async () => {
  const sender = new MemorySender();
  const { server } = createApp({ ...config, telegram: null }, sender, rules);
  await new Promise<void>((r) => server.listen(0, r));
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    assert.equal((await fetch(`${base}/webhook/telegram`, { method: "POST", body: tgBody(1, "hours") })).status, 404);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("WhatsApp customers with a username (only a BSUID, no phone) land in the inbox and get replies via `recipient`", async () => {
  const BSUID = "US.13491208655302741918";
  const app = await start();
  try {
    // Meta's 2026 shape: `from`/`wa_id` omitted, `from_user_id`/`user_id` carry the business-scoped user ID.
    const wa = JSON.stringify({ entry: [{ changes: [{ value: {
      contacts: [{ user_id: BSUID, profile: { name: "Sheena", username: "realsheena" } }],
      messages: [{ id: "bsuid-1", from_user_id: BSUID, type: "text", text: { body: "What are your hours?" } }],
    } }] }] });
    const headers = { "x-hub-signature-256": signWhatsApp(wa, "wa-secret") };
    assert.equal((await fetch(`${app.base}/webhook/whatsapp`, { method: "POST", body: wa, headers })).status, 200);
    assert.deepEqual(app.sender.sent, [{ channel: "whatsapp", chatId: BSUID, text: "We're open 9 to 18." }]);
    const list = (await (await fetch(`${app.base}/api/messages`, { headers: auth })).json()) as Message[];
    assert.deepEqual(list.map((m) => [m.direction, m.name]), [["auto", "Sheena"], ["in", "Sheena"]]);
  } finally {
    await app.close();
  }
  const p = whatsAppTextPayload(BSUID, "hi");
  assert.equal(p.recipient, BSUID);
  assert.ok(!("to" in p));
  assert.equal(whatsAppTextPayload("155", "hi").to, "155");
  assert.ok(!("recipient" in whatsAppTextPayload("155", "hi")));
  assert.ok(isBsuid(BSUID) && !isBsuid("155"));
});

test("a failed auto-reply is retried on the platform's next delivery, not skipped as a duplicate", async () => {
  // Fails the first send, then works: like a short outage at Meta or Telegram.
  let failures = 1;
  const sent: string[] = [];
  const sender = {
    async send(_channel: string, chatId: string, text: string) {
      if (failures-- > 0) throw new Error("send failed: 503");
      sent.push(`${chatId}:${text}`);
    },
  };
  const { server, inbox } = createApp(config, sender, rules);
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const errors = console.error;
  console.error = () => {};
  try {
    const wa = waBody("retry-1", "What are your hours?");
    const headers = { "x-hub-signature-256": signWhatsApp(wa, "wa-secret") };
    // First delivery: the send fails, so we answer 500 and Meta will try again.
    assert.equal((await fetch(`${base}/webhook/whatsapp`, { method: "POST", body: wa, headers })).status, 500);
    assert.equal(inbox.stateOf("wa:retry-1"), "pending");
    assert.deepEqual(sent, []);
    // Meta's retry: the reply goes out now, and the customer's message is not listed twice.
    assert.equal((await fetch(`${base}/webhook/whatsapp`, { method: "POST", body: wa, headers })).status, 200);
    assert.deepEqual(sent, ["155:We're open 9 to 18."]);
    assert.equal(inbox.stateOf("wa:retry-1"), "done");
    // Any later retry is a real duplicate: no second reply.
    assert.equal((await fetch(`${base}/webhook/whatsapp`, { method: "POST", body: wa, headers })).status, 200);
    assert.equal(sent.length, 1);
    assert.deepEqual(inbox.list().map((m) => m.direction), ["auto", "in"]);
  } finally {
    console.error = errors;
    await new Promise((r) => server.close(r));
  }
});

test("a reply that keeps failing stops asking for retries after a few tries (Telegram)", async () => {
  const sender = {
    async send() {
      throw new Error("send failed: 500");
    },
  };
  const { server, inbox } = createApp(config, sender, rules);
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const errors = console.error;
  console.error = () => {};
  try {
    const post = () =>
      fetch(`${base}/webhook/telegram`, { method: "POST", body: tgBody(77, "hours?"), headers: { "x-telegram-bot-api-secret-token": "tg-secret" } });
    assert.equal((await post()).status, 500);
    assert.equal((await post()).status, 500);
    assert.equal((await post()).status, 200); // third failure: give up so the update queue is not blocked
    assert.equal((await post()).status, 200);
    assert.equal(inbox.stateOf("tg:77"), "done");
    assert.deepEqual(inbox.list().map((m) => m.direction), ["in"]);
  } finally {
    console.error = errors;
    await new Promise((r) => server.close(r));
  }
});

test("Inbox.claim lets only one request work on a message at a time", () => {
  const inbox = new Inbox();
  assert.deepEqual(inbox.claim("k"), { stored: false, attempts: 0 });
  assert.equal(inbox.claim("k"), null); // a parallel retry while the first is still sending
  inbox.markStored("k");
  assert.equal(inbox.markFailed("k"), true);
  assert.deepEqual(inbox.claim("k"), { stored: true, attempts: 1 });
  inbox.markDone("k");
  assert.equal(inbox.claim("k"), null);
});
