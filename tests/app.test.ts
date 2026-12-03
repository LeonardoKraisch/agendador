import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleIncoming, type Deps, type IncomingMessage } from "../src/application/handle-incoming.ts";
import { parseProfile } from "../src/core/profile.ts";
import { MemoryBookings, MemoryStore, ScriptedInterpreter, StoreCustomers } from "./fakes.ts";

const barber = parseProfile(JSON.parse(readFileSync(new URL("../profiles/barbearia-centro.json", import.meta.url), "utf8")));
const NOW = new Date("2026-11-26T12:00:00Z");

function setup(opts: { interpreter?: ScriptedInterpreter; limits?: Deps["limits"] } = {}) {
  const store = new MemoryStore();
  store.profiles.set(barber.id, barber);
  const logs: string[] = [];
  const deps: Deps = {
    store,
    bookings: new MemoryBookings(),
    customers: new StoreCustomers(store),
    interpreter: opts.interpreter,
    clock: () => NOW,
    limits: opts.limits,
    log: (e) => logs.push(e),
  };
  let n = 0;
  const send = async (text: string, extra: Partial<IncomingMessage> = {}) =>
    handleIncoming(
      { businessId: barber.id, channel: "web", externalUserId: "u1", messageId: `m${++n}`, text, ...extra },
      deps,
    );
  const textOf = (r: Awaited<ReturnType<typeof send>>) =>
    r.kind === "reply" ? r.messages.map((m) => m.text).join("\n") : r.kind;
  return { store, deps, send, textOf, logs };
}

test("conversa persiste entre mensagens", async () => {
  const s = setup();
  assert.match(s.textOf(await s.send("oi")), /seu nome/);
  assert.match(s.textOf(await s.send("Bia")), /Olá, Bia!/);
  assert.match(s.textOf(await s.send("1")), /para qual dia/);
});

test("mensagem repetida (reenvio do canal) é ignorada", async () => {
  const s = setup();
  await s.send("oi", { messageId: "same" });
  assert.equal((await s.send("oi", { messageId: "same" })).kind, "duplicate");
});

test("negócio inexistente e canal desligado são recusados", async () => {
  const s = setup();
  assert.equal((await s.send("oi", { businessId: "nao-existe" })).kind, "unknown_business");
  s.store.profiles.set(barber.id, { ...barber, channels: { web: true, telegram: false } });
  assert.equal((await s.send("oi", { channel: "telegram" })).kind, "channel_disabled");
});

test("limite de mensagens por minuto", async () => {
  const s = setup({ limits: { messagesPerMinutePerCustomer: 3, aiCallsPerDayPerCustomer: 30, aiCallsPerDayPerBusiness: 1000 } });
  for (let i = 0; i < 3; i++) await s.send("oi");
  assert.match(s.textOf(await s.send("oi")), /Muitas mensagens/);
  assert.ok(s.logs.includes("rate_limited"));
});

test("teto diário da IA: depois do limite, só regras e menus", async () => {
  const ai = new ScriptedInterpreter(() => ({
    intent: "book", serviceId: "corte", date: "2026-11-27", timePreference: null, professionalId: null,
  }));
  const s = setup({ interpreter: ai, limits: { messagesPerMinutePerCustomer: 100, aiCallsPerDayPerCustomer: 2, aiCallsPerDayPerBusiness: 1000 } });
  await s.send("oi");
  await s.send("Bia");
  assert.match(s.textOf(await s.send("corte amanhã")), /Horários livres/);
  await s.send("0");
  assert.match(s.textOf(await s.send("corte amanhã")), /Horários livres/);
  await s.send("0");
  // Sem cota de IA, as regras ainda entendem o pedido simples…
  const third = s.textOf(await s.send("corte amanhã"));
  assert.equal(ai.calls.length, 2);
  assert.match(third, /Horários livres/);
  assert.ok(s.logs.includes("ai_limit_reached"));
  await s.send("0");
  // …e o que as regras não entendem volta para o menu.
  assert.match(s.textOf(await s.send("aquele de sempre")), /Qual serviço você quer agendar/);
  assert.equal(ai.calls.length, 2);
});

test("erro interno não vaza detalhes ao cliente", async () => {
  const s = setup();
  s.deps.bookings.busyBlocks = async () => {
    throw new Error("connection to db-prod.internal:5432 refused, password=hunter2");
  };
  await s.send("oi");
  await s.send("Bia");
  await s.send("1");
  const out = s.textOf(await s.send("1"));
  assert.match(out, /Tive um problema/);
  assert.ok(!out.includes("hunter2") && !out.includes("5432"));
  assert.ok(s.logs.includes("handler_error"));
});

test("clientes de canais diferentes são pessoas diferentes", async () => {
  const s = setup();
  await s.send("oi");
  await s.send("Bia");
  assert.match(s.textOf(await s.send("oi", { channel: "telegram" })), /seu nome/);
});

test("botão de mensagem antiga (Telegram) é recusado sem mudar a conversa", async () => {
  const s = setup();
  await s.send("oi");
  const menu = await s.send("Bia");
  assert.equal(menu.kind, "reply");
  const v = menu.kind === "reply" ? menu.version! : -1;
  // Clique válido: versão atual.
  assert.match(s.textOf(await s.send("1", { optionsVersion: v })), /para qual dia/);
  // Clique de novo no mesmo menu antigo: recusado, conversa segue no passo das datas.
  assert.match(s.textOf(await s.send("2", { optionsVersion: v })), /mensagem anterior/);
  assert.ok(s.logs.includes("stale_option"));
  assert.match(s.textOf(await s.send("1")), /Horários livres/);
});
