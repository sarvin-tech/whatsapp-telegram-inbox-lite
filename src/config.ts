export interface Config {
  port: number;
  inboxPassword: string;
  whatsapp: { token: string; phoneNumberId: string; appSecret: string; verifyToken: string } | null;
  telegram: { botToken: string; webhookSecret: string } | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const wa = {
    token: env.WHATSAPP_TOKEN ?? "",
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? "",
    appSecret: env.WHATSAPP_APP_SECRET ?? "",
    verifyToken: env.WHATSAPP_VERIFY_TOKEN ?? "",
  };
  const tg = { botToken: env.TELEGRAM_BOT_TOKEN ?? "", webhookSecret: env.TELEGRAM_WEBHOOK_SECRET ?? "" };
  return {
    port: Number(env.PORT) || 3000,
    inboxPassword: env.INBOX_PASSWORD ?? "",
    whatsapp: Object.values(wa).every(Boolean) ? wa : null,
    telegram: Object.values(tg).every(Boolean) ? tg : null,
  };
}
