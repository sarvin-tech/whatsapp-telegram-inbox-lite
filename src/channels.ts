import { createHmac, timingSafeEqual } from "node:crypto";
import type { Channel } from "./inbox.js";

export interface Inbound {
  key: string; // unique per platform message
  chatId: string;
  name: string;
  text: string;
}

export interface Sender {
  send(channel: Channel, chatId: string, text: string): Promise<void>;
}

// ---- WhatsApp ----------------------------------------------------------

export function signWhatsApp(raw: Buffer | string, secret: string): string {
  return "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
}

export function isValidWhatsAppSignature(raw: Buffer, header: string | undefined, secret: string): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type WaValue = {
  contacts?: { wa_id?: string; user_id?: string; profile?: { name?: string; username?: string } }[];
  messages?: { id?: string; from?: string; from_user_id?: string; type?: string; text?: { body?: string } }[];
};

/**
 * WhatsApp business-scoped user ID (BSUID), e.g. "US.13491208655302741918". Customers who adopted a
 * WhatsApp username (2026) may arrive with only this id: `from`/`wa_id` are omitted, `from_user_id`/`user_id` are sent.
 */
export function isBsuid(id: string): boolean {
  return /^[A-Z]{2}\.[A-Za-z0-9.]{1,140}$/.test(id);
}

/** Cloud API body for a text message: a phone number goes in `to`, a BSUID in `recipient` (with `to` omitted). */
export function whatsAppTextPayload(chatId: string, text: string): Record<string, unknown> {
  const target = isBsuid(chatId) ? { recipient: chatId } : { to: chatId };
  return { messaging_product: "whatsapp", recipient_type: "individual", ...target, type: "text", text: { body: text } };
}

export function parseWhatsApp(payload: unknown): Inbound[] {
  const out: Inbound[] = [];
  for (const entry of ((payload as { entry?: unknown[] })?.entry ?? []) as { changes?: { value?: WaValue }[] }[]) {
    for (const { value } of entry.changes ?? []) {
      const contacts = value?.contacts ?? [];
      for (const m of value?.messages ?? []) {
        const chatId = m.from || m.from_user_id; // phone when shared, otherwise the BSUID
        if (m.type !== "text" || !m.id || !chatId || typeof m.text?.body !== "string") continue;
        const c = contacts.find((x) => (m.from && x.wa_id === m.from) || (m.from_user_id && x.user_id === m.from_user_id));
        const name = c?.profile?.name ?? (c?.profile?.username ? `@${c.profile.username}` : chatId);
        out.push({ key: `wa:${m.id}`, chatId, name, text: m.text.body });
      }
    }
  }
  return out;
}

// ---- Telegram ----------------------------------------------------------

export function isValidTelegramSecret(header: string | undefined, secret: string): boolean {
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

type TgUpdate = {
  update_id?: number;
  message?: { text?: string; chat?: { id?: number }; from?: { first_name?: string; last_name?: string; username?: string } };
};

export function parseTelegram(update: unknown): Inbound[] {
  const u = update as TgUpdate;
  const m = u?.message;
  if (typeof u?.update_id !== "number" || typeof m?.text !== "string" || typeof m.chat?.id !== "number") return [];
  const name = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || m.from?.username || String(m.chat.id);
  return [{ key: `tg:${u.update_id}`, chatId: String(m.chat.id), name, text: m.text }];
}

// ---- Sending -----------------------------------------------------------

export class ApiSender implements Sender {
  constructor(
    private wa: { token: string; phoneNumberId: string } | null,
    private tg: { botToken: string } | null,
  ) {}

  async send(channel: Channel, chatId: string, text: string): Promise<void> {
    let res: Response;
    if (channel === "whatsapp" && this.wa) {
      res = await fetch(`https://graph.facebook.com/v21.0/${this.wa.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.wa.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(whatsAppTextPayload(chatId, text)),
      });
    } else if (channel === "telegram" && this.tg) {
      res = await fetch(`https://api.telegram.org/bot${this.tg.botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
    } else {
      throw new Error(`${channel} is not configured`);
    }
    if (!res.ok) throw new Error(`${channel} send failed: ${res.status}`);
  }
}

export class MemorySender implements Sender {
  sent: { channel: Channel; chatId: string; text: string }[] = [];
  async send(channel: Channel, chatId: string, text: string): Promise<void> {
    this.sent.push({ channel, chatId, text });
  }
}
