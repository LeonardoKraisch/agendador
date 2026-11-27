/**
 * Registra o webhook do bot no Telegram, com o segredo que a rota confere.
 * Uso: npm run telegram:webhook -- https://seu-app.vercel.app
 * Lê TELEGRAM_BOT_TOKEN e TELEGRAM_WEBHOOK_SECRET do .env.local; não imprime nenhum dos dois.
 */
const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: secret } = process.env;
const base = process.argv[2] ?? process.env.PUBLIC_URL;
if (!token || !secret) throw new Error("Defina TELEGRAM_BOT_TOKEN e TELEGRAM_WEBHOOK_SECRET no .env.local");
if (!base || !/^https:\/\/[^/\s]+/.test(base)) throw new Error("Informe a URL pública: npm run telegram:webhook -- https://seu-app.vercel.app");

const api = (method: string, body?: unknown) =>
  fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.json() as Promise<{ ok: boolean; description?: string; result?: Record<string, unknown> }>);

const url = `${base.replace(/\/$/, "")}/api/telegram`;
const set = await api("setWebhook", {
  url,
  secret_token: secret,
  allowed_updates: ["message", "callback_query"],
  drop_pending_updates: true,
});
console.log("setWebhook:", set.ok ? "ok" : set.description);

// Confere o que o Telegram registrou (sem o segredo, que ele não devolve).
const info = await api("getWebhookInfo");
const r = info.result ?? {};
console.log("url:", r.url, "| pendentes:", r.pending_update_count, "| último erro:", r.last_error_message ?? "nenhum");

export {};
