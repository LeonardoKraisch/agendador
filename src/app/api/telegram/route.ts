import { timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { handleIncoming } from "../../../application/handle-incoming.ts";
import { parseTelegramUpdate, telegramCall, toSendMessageBody } from "../../../channels/telegram.ts";
import { getDeps, log } from "../../../server/container.ts";
import { env } from "../../../server/env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ok = () => NextResponse.json({ ok: true });

function sameSecret(a: string | null, b: string): boolean {
  if (!a) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function POST(req: NextRequest) {
  const e = env();
  if (!e.TELEGRAM_BOT_TOKEN || !e.TELEGRAM_WEBHOOK_SECRET || !e.TELEGRAM_BUSINESS_ID) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  // O Telegram envia o segredo combinado no setWebhook; sem ele, ninguém fala com o bot.
  if (!sameSecret(req.headers.get("x-telegram-bot-api-secret-token"), e.TELEGRAM_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const input = parseTelegramUpdate(await req.json().catch(() => null));
  // Update que não nos interessa: responde 200 para o Telegram não reenviar.
  if (!input) return ok();

  const token = e.TELEGRAM_BOT_TOKEN;
  try {
    if (input.callbackQueryId) {
      await telegramCall(token, "answerCallbackQuery", { callback_query_id: input.callbackQueryId });
      // Tira os botões da mensagem clicada, como o chat web faz com mensagens antigas.
      if (input.callbackMessageId) {
        await telegramCall(token, "editMessageReplyMarkup", {
          chat_id: input.chatId,
          message_id: input.callbackMessageId,
          reply_markup: { inline_keyboard: [] },
        }).catch(() => undefined);
      }
    }
    const result = await handleIncoming(
      {
        businessId: e.TELEGRAM_BUSINESS_ID,
        channel: "telegram",
        externalUserId: input.userId,
        messageId: input.messageId,
        text: input.text,
        optionsVersion: input.optionsVersion,
      },
      getDeps(),
    );
    if (result.kind === "reply") {
      for (const m of result.messages) {
        await telegramCall(token, "sendMessage", toSendMessageBody(input.chatId, m, result.version));
      }
    }
  } catch (error) {
    log("telegram_error", { error: error instanceof Error ? error.message : "unknown" });
  }
  // Sempre 200: a mensagem já foi marcada como processada; reenviar só duplicaria.
  return ok();
}
