import type { OutgoingMessage } from "../core/replies.ts";

/**
 * Adaptador do Telegram: traduz updates em mensagens do núcleo e respostas em
 * chamadas da Bot API. Só aceita conversas privadas com texto ou botões.
 */

export type TelegramInput = {
  chatId: number;
  userId: string;
  messageId: string;
  text: string;
  callbackQueryId?: string;
  /** Mensagem do bot que tinha o botão clicado (para tirar o teclado dela). */
  callbackMessageId?: number;
  optionsVersion?: number;
};

type Update = {
  update_id?: number;
  message?: { message_id?: number; text?: unknown; chat?: { id?: number; type?: string }; from?: { id?: number; is_bot?: boolean } };
  callback_query?: {
    id?: string;
    data?: unknown;
    from?: { id?: number; is_bot?: boolean };
    message?: { message_id?: number; chat?: { id?: number; type?: string } };
  };
};

export function parseTelegramUpdate(raw: unknown): TelegramInput | null {
  if (!raw || typeof raw !== "object") return null;
  const u = raw as Update;
  if (typeof u.update_id !== "number") return null;

  const msg = u.message;
  if (msg && typeof msg.text === "string" && msg.chat?.type === "private" && typeof msg.chat.id === "number"
      && typeof msg.from?.id === "number" && !msg.from.is_bot) {
    return { chatId: msg.chat.id, userId: String(msg.from.id), messageId: `u${u.update_id}`, text: msg.text };
  }

  const cb = u.callback_query;
  // callback_data = "<versão>:<opção>"; só dígitos, nada além disso é aceito.
  const data = typeof cb?.data === "string" ? /^(\d{1,9}):(\d{1,2}|\d{2}:\d{2})$/.exec(cb.data) : null;
  if (cb && typeof cb.id === "string" && data
      && cb.message?.chat?.type === "private" && typeof cb.message.chat.id === "number"
      && typeof cb.from?.id === "number" && !cb.from.is_bot) {
    return {
      chatId: cb.message.chat.id,
      userId: String(cb.from.id),
      messageId: `u${u.update_id}`,
      text: data[2]!,
      callbackQueryId: cb.id,
      callbackMessageId: typeof cb.message.message_id === "number" ? cb.message.message_id : undefined,
      optionsVersion: Number(data[1]),
    };
  }
  return null;
}

/** Corpo do sendMessage: texto puro (sem parse_mode) e botões com colunas conforme o tamanho do rótulo. */
export function toSendMessageBody(chatId: number, message: OutgoingMessage, version = 0) {
  const body: Record<string, unknown> = { chat_id: chatId, text: message.text.slice(0, 4000) };
  if (message.options?.length) {
    const buttons = message.options.map((o) => ({ text: o.label.slice(0, 60), callback_data: `${version}:${o.value}` }));
    const rows = [];
    // Horários em três colunas, datas em duas, rótulos longos (serviços) um por linha.
    const longest = Math.max(...message.options.map((o) => o.label.length));
    const perRow = longest <= 6 ? 3 : longest <= 18 ? 2 : 1;
    for (let i = 0; i < buttons.length; i += perRow) rows.push(buttons.slice(i, i + perRow));
    body.reply_markup = { inline_keyboard: rows };
  }
  return body;
}

export async function telegramCall(token: string, method: string, body: unknown): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`telegram_${method}_${res.status}`);
}
