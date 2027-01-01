import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  isValidTelegramSecret,
  isValidWhatsAppSignature,
  parseTelegram,
  parseWhatsApp,
  type Inbound,
  type Sender,
} from "./channels.js";
import type { Config } from "./config.js";
import { Inbox, type Channel } from "./inbox.js";
import { matchRule, type Rule } from "./rules.js";

const MAX_BODY = 1_000_000;

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function passwordOk(req: IncomingMessage, password: string): boolean {
  if (!password) return false;
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Basic ")) return false;
  const given = Buffer.from(Buffer.from(header.slice(6), "base64").toString("utf8"));
  const expected = Buffer.from(`admin:${password}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function renderInbox(inbox: Inbox): string {
  const rows = inbox
    .list()
    .map(
      (m) => `<li class="${m.channel} ${m.direction}">
  <span class="tag">${m.channel === "whatsapp" ? "WhatsApp" : "Telegram"}</span>
  <b>${escapeHtml(m.direction === "auto" ? "Auto-reply to " + m.name : m.name)}</b>
  <time>${m.at.toISOString().replace("T", " ").slice(0, 16)}</time>
  <p>${escapeHtml(m.text)}</p>
</li>`,
    )
    .join("\n");
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="10">
<title>Inbox</title>
<style>
body{font:15px/1.4 system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 1rem;color:#222}
ul{list-style:none;padding:0}li{border-bottom:1px solid #eee;padding:.6rem 0}
.tag{font-size:12px;padding:1px 6px;border-radius:4px;color:#fff;margin-right:.4rem}
.whatsapp .tag{background:#1f9d55}.telegram .tag{background:#2a8bd8}
.auto{opacity:.65}time{color:#888;font-size:12px;margin-left:.4rem}p{margin:.2rem 0 0}
</style>
<h1>Inbox</h1>
<ul>${rows || "<li>No messages yet.</li>"}</ul>`;
}

export function createApp(config: Config, sender: Sender, rules: Rule[], inbox = new Inbox()): { server: Server; inbox: Inbox } {
  /**
   * Handles one delivery. Returns false if an auto-reply failed and the platform should retry.
   * A message only counts as handled once its reply is sent, so a failed send is retried
   * instead of being skipped as a duplicate.
   */
  async function handle(channel: Channel, messages: Inbound[]): Promise<boolean> {
    let allOk = true;
    for (const m of messages) {
      const claim = inbox.claim(m.key);
      if (!claim) continue; // already answered, or another request has it right now
      if (!claim.stored) {
        inbox.add({ channel, chatId: m.chatId, name: m.name, text: m.text, direction: "in" });
        inbox.markStored(m.key);
      }
      const rule = matchRule(rules, m.text);
      if (!rule) {
        inbox.markDone(m.key);
        continue;
      }
      try {
        await sender.send(channel, m.chatId, rule.reply);
        inbox.add({ channel, chatId: m.chatId, name: m.name, text: rule.reply, direction: "auto" });
        inbox.markDone(m.key);
      } catch (err) {
        console.error(`auto-reply failed on ${channel}:`, err);
        if (inbox.markFailed(m.key)) allOk = false;
      }
    }
    return allOk;
  }

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    if (path === "/health") return void res.writeHead(200).end("ok");

    if (path === "/inbox" || path === "/api/messages") {
      if (!passwordOk(req, config.inboxPassword)) {
        return void res.writeHead(401, { "WWW-Authenticate": 'Basic realm="inbox"' }).end("sign in required");
      }
      if (path === "/api/messages") {
        return void res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(inbox.list()));
      }
      return void res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(renderInbox(inbox));
    }

    if (path === "/webhook/whatsapp" && config.whatsapp) {
      const wa = config.whatsapp;
      if (req.method === "GET") {
        const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === wa.verifyToken;
        return void (ok ? res.writeHead(200).end(url.searchParams.get("hub.challenge") ?? "") : res.writeHead(403).end());
      }
      if (req.method !== "POST") return void res.writeHead(405).end();
      const raw = await readBody(req).catch(() => null);
      if (!raw) return void res.writeHead(413).end();
      if (!isValidWhatsAppSignature(raw, req.headers["x-hub-signature-256"] as string | undefined, wa.appSecret)) {
        return void res.writeHead(401).end("bad signature");
      }
      let parsed: Inbound[];
      try {
        parsed = parseWhatsApp(JSON.parse(raw.toString("utf8")));
      } catch {
        return void res.writeHead(400).end("bad json");
      }
      // 500 makes Meta deliver it again, so the failed reply gets another try.
      if (!(await handle("whatsapp", parsed))) return void res.writeHead(500).end("reply failed, please retry");
      return void res.writeHead(200).end("ok");
    }

    if (path === "/webhook/telegram" && config.telegram && req.method === "POST") {
      if (!isValidTelegramSecret(req.headers["x-telegram-bot-api-secret-token"] as string | undefined, config.telegram.webhookSecret)) {
        return void res.writeHead(401).end("bad secret");
      }
      const raw = await readBody(req).catch(() => null);
      if (!raw) return void res.writeHead(413).end();
      let parsed: Inbound[];
      try {
        parsed = parseTelegram(JSON.parse(raw.toString("utf8")));
      } catch {
        return void res.writeHead(400).end("bad json");
      }
      // 500 makes Telegram deliver it again, so the failed reply gets another try.
      if (!(await handle("telegram", parsed))) return void res.writeHead(500).end("reply failed, please retry");
      return void res.writeHead(200).end("ok");
    }

    res.writeHead(404).end("not found");
  });

  return { server, inbox };
}
