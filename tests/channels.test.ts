import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTelegramUpdate, toSendMessageBody } from "../src/channels/telegram.ts";
import { newSession, readSession } from "../src/server/web-session.ts";

const SECRET = "x".repeat(40);

test("sessão web: cookie autêntico é aceito", async () => {
  const s = await newSession(SECRET);
  assert.equal(await readSession(s.cookie, SECRET), s.id);
});

test("sessão web: id trocado ou assinatura falsa são recusados", async () => {
  const s = await newSession(SECRET);
  const other = crypto.randomUUID();
  assert.equal(await readSession(`${other}.${s.cookie.split(".")[1]}`, SECRET), null);
  assert.equal(await readSession(`${s.id}.forjada`, SECRET), null);
  assert.equal(await readSession(s.cookie, "y".repeat(40)), null);
  assert.equal(await readSession(undefined, SECRET), null);
});

test("telegram: mensagem privada de texto vira entrada", () => {
  const r = parseTelegramUpdate({ update_id: 7, message: { message_id: 1, text: "oi", chat: { id: 42, type: "private" }, from: { id: 99, is_bot: false } } });
  assert.deepEqual(r, { chatId: 42, userId: "99", messageId: "u7", text: "oi" });
});

test("telegram: grupos, bots, mídia e botões estranhos são ignorados", () => {
  assert.equal(parseTelegramUpdate({ update_id: 1, message: { text: "oi", chat: { id: 1, type: "group" }, from: { id: 2 } } }), null);
  assert.equal(parseTelegramUpdate({ update_id: 1, message: { text: "oi", chat: { id: 1, type: "private" }, from: { id: 2, is_bot: true } } }), null);
  assert.equal(parseTelegramUpdate({ update_id: 1, message: { photo: [], chat: { id: 1, type: "private" }, from: { id: 2 } } }), null);
  assert.equal(parseTelegramUpdate({ update_id: 1, callback_query: { id: "c", data: "drop table", from: { id: 2 }, message: { chat: { id: 1, type: "private" } } } }), null);
  assert.equal(parseTelegramUpdate("lixo"), null);
});

test("telegram: botão traz a versão da conversa e o número da opção", () => {
  const cb = (data: string) => ({ update_id: 9, callback_query: { id: "cb1", data, from: { id: 5 }, message: { message_id: 77, chat: { id: 5, type: "private" } } } });
  assert.deepEqual(parseTelegramUpdate(cb("3:2")), {
    chatId: 5, userId: "5", messageId: "u9", text: "2", callbackQueryId: "cb1", callbackMessageId: 77, optionsVersion: 3,
  });
  // Sem versão, com sobra ou com outro formato: recusado.
  for (const bad of ["2", "3:2:1", "x:2", "3:abc", "3:999"]) assert.equal(parseTelegramUpdate(cb(bad)), null, bad);
});

test("telegram: botões enviados carregam a versão", () => {
  const body = toSendMessageBody(1, { text: "Escolha", options: [{ label: "09:00", value: "1" }] }, 4);
  assert.deepEqual((body.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]![0]!.callback_data, "4:1");
});

test("telegram: texto puro e colunas conforme o tamanho do rótulo", () => {
  const rows = (labels: string[]) =>
    (toSendMessageBody(1, { text: "Escolha", options: labels.map((label, i) => ({ label, value: String(i + 1) })) })
      .reply_markup as { inline_keyboard: unknown[][] }).inline_keyboard.map((r) => r.length);
  assert.equal(toSendMessageBody(1, { text: "x" }).parse_mode, undefined);
  assert.deepEqual(rows(["09:00", "09:30", "10:00", "10:30"]), [3, 1]);
  assert.deepEqual(rows(["sex., 27/11", "sáb., 28/11", "ter., 01/12"]), [2, 1]);
  assert.deepEqual(rows(["Corte, 30 min, R$ 45,00", "Barba, 30 min, R$ 35,00"]), [1, 1]);
});
