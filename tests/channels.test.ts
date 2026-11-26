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

test("telegram: botão vira o número da opção", () => {
  const r = parseTelegramUpdate({ update_id: 9, callback_query: { id: "cb1", data: "2", from: { id: 5 }, message: { chat: { id: 5, type: "private" } } } });
  assert.deepEqual(r, { chatId: 5, userId: "5", messageId: "u9", text: "2", callbackQueryId: "cb1" });
});

test("telegram: resposta em texto puro com botões em linhas de 2", () => {
  const body = toSendMessageBody(1, { text: "Escolha", options: [{ label: "A", value: "1" }, { label: "B", value: "2" }, { label: "C", value: "3" }] });
  assert.equal(body.parse_mode, undefined);
  assert.deepEqual((body.reply_markup as { inline_keyboard: unknown[][] }).inline_keyboard.map((r) => r.length), [2, 1]);
});
