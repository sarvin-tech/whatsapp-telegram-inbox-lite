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
/**
 * Where a platform message is in its handling:
 * - "processing": a request is working on it right now
 * - "pending": stored in the list, but its auto-reply has not gone out yet (a retry should try again)
 * - "done": stored and answered (or nothing to answer), so a retry is a duplicate
 */
export type HandlingState = "processing" | "pending" | "done";

/** How many times one message's auto-reply is tried before we give up and stop asking for retries. */
export const MAX_REPLY_ATTEMPTS = 3;

/**
 * One list for both channels, newest first. Kept in memory and capped,
 * so a restart clears it.
 */
export class Inbox {
  private items: Message[] = [];
  private handled = new Map<string, { state: HandlingState; attempts: number; stored: boolean }>();

  constructor(private limit = 500) {}

  /**
   * Claims a platform message id for this request. Returns null if another request is handling it
   * or it is already done (a webhook retry), otherwise whether it was stored by an earlier try.
   */
  claim(key: string): { stored: boolean; attempts: number } | null {
    const cur = this.handled.get(key);
    if (cur && cur.state !== "pending") return null;
    const entry = { state: "processing" as const, attempts: cur?.attempts ?? 0, stored: cur?.stored ?? false };
    this.handled.delete(key); // re-insert so the newest keys sit at the end
    this.handled.set(key, entry);
    this.trim();
    return { stored: entry.stored, attempts: entry.attempts };
  }

  /** Records that the incoming message itself is in the list, so a retry does not add it twice. */
  markStored(key: string): void {
    const cur = this.handled.get(key);
    if (cur) cur.stored = true;
  }

  /** The message is stored and its reply (if any) went out. Only now is a retry a true duplicate. */
  markDone(key: string): void {
    const cur = this.handled.get(key);
    if (cur) cur.state = "done";
  }

  /**
   * The reply failed. Returns true if the platform should retry (we answer non-200),
   * false once MAX_REPLY_ATTEMPTS is reached and the message is marked done.
   */
  markFailed(key: string): boolean {
    const cur = this.handled.get(key);
    if (!cur) return false;
    cur.attempts += 1;
    if (cur.attempts >= MAX_REPLY_ATTEMPTS) {
      cur.state = "done";
      return false;
    }
    cur.state = "pending";
    return true;
  }

  stateOf(key: string): HandlingState | undefined {
    return this.handled.get(key)?.state;
  }

  private trim(): void {
    if (this.handled.size <= this.limit * 4) return;
    for (const [k, v] of this.handled) {
      if (this.handled.size <= this.limit * 2) break;
      if (v.state === "done") this.handled.delete(k);
    }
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
