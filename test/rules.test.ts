import { test } from "node:test";
import assert from "node:assert/strict";
import { matchRule, parseRules } from "../src/rules.js";
import { parseTelegram, parseWhatsApp } from "../src/channels.js";
import { readFileSync } from "node:fs";

const rules = parseRules(JSON.stringify([
  { keywords: ["hours", "open"], reply: "9-18" },
  { keywords: ["fiyat"], reply: "Fiyatlar sitede." },
]));

test("keywords match whole words, any case", () => {
  assert.equal(matchRule(rules, "What are your HOURS?")?.reply, "9-18");
  assert.equal(matchRule(rules, "Are you open today")?.reply, "9-18");
  assert.equal(matchRule(rules, "I reopened my account"), null);
  assert.equal(matchRule(rules, "Fiyat nedir?")?.reply, "Fiyatlar sitede.");
  assert.equal(matchRule(rules, "thanks"), null);
});

test("bad rules files are rejected", () => {
  assert.throws(() => parseRules("{}"));
  assert.throws(() => parseRules('[{"keywords":"x","reply":"y"}]'));
});

test("the sample rules.json is valid", () => {
  assert.ok(parseRules(readFileSync("rules.json", "utf8")).length > 0);
});

test("WhatsApp payload parsing keeps text messages and contact names", () => {
  const msgs = parseWhatsApp({
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: "155", profile: { name: "Ana" } }],
      messages: [
        { id: "m1", from: "155", type: "text", text: { body: "hi" } },
        { id: "m2", from: "155", type: "image", image: {} },
      ],
    } }] }],
  });
  assert.deepEqual(msgs, [{ key: "wa:m1", chatId: "155", name: "Ana", text: "hi" }]);
  assert.deepEqual(parseWhatsApp({ entry: [{ changes: [{ value: { statuses: [{}] } }] }] }), []);
});

test("Telegram update parsing", () => {
  assert.deepEqual(parseTelegram({ update_id: 7, message: { text: "hey", chat: { id: 9 }, from: { first_name: "Chen" } } }), [
    { key: "tg:7", chatId: "9", name: "Chen", text: "hey" },
  ]);
  assert.deepEqual(parseTelegram({ update_id: 8, edited_message: {} }), []);
  assert.deepEqual(parseTelegram({ update_id: 9, message: { sticker: {}, chat: { id: 9 } } }), []);
});
