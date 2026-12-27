import { readFileSync } from "node:fs";
import { createApp } from "./app.js";
import { ApiSender } from "./channels.js";
import { loadConfig } from "./config.js";
import { parseRules } from "./rules.js";

const config = loadConfig();
if (!config.whatsapp && !config.telegram) {
  console.error("Neither WhatsApp nor Telegram is configured. Copy .env.example to .env and fill in at least one.");
  process.exit(1);
}
if (!config.inboxPassword) console.warn("INBOX_PASSWORD is empty, so /inbox stays locked.");

const rules = parseRules(readFileSync(process.env.RULES_FILE ?? "rules.json", "utf8"));
const { server } = createApp(config, new ApiSender(config.whatsapp, config.telegram), rules);
server.listen(config.port, () => {
  console.log(`Inbox on http://localhost:${config.port}/inbox`);
  if (config.whatsapp) console.log("WhatsApp webhook: /webhook/whatsapp");
  if (config.telegram) console.log("Telegram webhook: /webhook/telegram");
});
