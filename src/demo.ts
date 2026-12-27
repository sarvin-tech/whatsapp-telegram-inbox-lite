import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createApp } from "./app.js";
import { MemorySender, signWhatsApp } from "./channels.js";
import { parseRules } from "./rules.js";

// Runs the inbox with fake credentials and sends a few sample messages
// through the real webhook checks. No WhatsApp or Telegram account needed.
const config = {
  port: Number(process.env.PORT) || 3000,
  inboxPassword: "demo",
  whatsapp: { token: "demo", phoneNumberId: "demo", appSecret: "demo-secret", verifyToken: "demo" },
  telegram: { botToken: "demo", webhookSecret: "demo-secret" },
};
const sender = new MemorySender();
const { server } = createApp(config, sender, parseRules(readFileSync("rules.json", "utf8")));

server.listen(config.port, async () => {
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const wa = (id: string, from: string, name: string, body: string) =>
    JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: from, profile: { name } }], messages: [{ id, from, type: "text", text: { body } }] } }] }] });

  const samples = [
    wa("demo-1", "15550001111", "Ana", "Hi, what are your opening hours?"),
    wa("demo-2", "15550002222", "Ben", "Can I change my order from yesterday?"),
  ];
  for (const body of samples) {
    await fetch(`${base}/webhook/whatsapp`, { method: "POST", body, headers: { "x-hub-signature-256": signWhatsApp(body, "demo-secret") } });
  }
  await fetch(`${base}/webhook/telegram`, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": "demo-secret" },
    body: JSON.stringify({ update_id: 1, message: { text: "How much does it cost?", chat: { id: 4242 }, from: { first_name: "Chen" } } }),
  });

  console.log(`Demo inbox: ${base}/inbox  (user: admin, password: demo)`);
  console.log(`Auto-replies sent: ${sender.sent.length}. Ctrl+C to stop.`);
});
