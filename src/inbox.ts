export type Channel = "whatsapp" | "telegram";

export interface Message {
  channel: Channel;
  chatId: string; // WhatsApp phone number or Telegram chat id
  name: string;
  text: string;
  direction: "in" | "auto";
  at: Date;
}

/**
 * One list for both channels, newest first. Kept in memory and capped,
 * so a restart clears it.
 */
export class Inbox {
  private items: Message[] = [];
  private seen = new Set<string>();

  constructor(private limit = 500) {}

  /** Returns false if this platform message id was already stored (webhook retry). */
  markSeen(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > this.limit * 4) this.seen = new Set([...this.seen].slice(-this.limit * 2));
    return true;
  }

  forget(key: string): void {
    this.seen.delete(key);
  }

  add(m: Omit<Message, "at"> & { at?: Date }): Message {
    const msg = { ...m, at: m.at ?? new Date() };
    this.items.unshift(msg);
    if (this.items.length > this.limit) this.items.length = this.limit;
    return msg;
  }

  list(): Message[] {
    return [...this.items];
  }
}
