import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseProfile } from "../src/core/profile.ts";
import { extractDate, extractService, extractTimePreference, interpretByRules } from "../src/core/rules.ts";
import { zonedToUtc } from "../src/core/time.ts";

const barber = parseProfile(JSON.parse(readFileSync(new URL("../profiles/barbearia-centro.json", import.meta.url), "utf8")));
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const QUA = "2026-12-09"; // quarta

test("regras: datas relativas e explícitas", () => {
  const cases: [string, string, string | null][] = [
    ["amanhã", QUA, "2026-12-10"], ["depois de amanhã", QUA, "2026-12-11"], ["ontem", QUA, "2026-12-08"],
    ["hoje", QUA, QUA], ["dia 24/12", QUA, "2026-12-24"], ["no natal", QUA, "2026-12-25"],
    ["dia 15", QUA, "2026-12-15"], ["dia 5", "2026-12-28", "2027-01-05"], ["dia 1º", "2026-12-28", "2027-01-01"],
    ["5 de janeiro", QUA, "2027-01-05"], ["daqui a 3 dias", QUA, "2026-12-12"], ["sexta", QUA, "2026-12-11"],
    ["quarta", QUA, "2026-12-16"], ["terça da semana que vem", QUA, "2026-12-15"],
    ["segunda da semana que vem", "2026-12-11", "2026-12-14"], ["30/02", QUA, "2026-02-30"], ["sem data", QUA, null],
  ];
  for (const [t, today, want] of cases) assert.equal(extractDate(fold(t), today), want, t);
});

test("regras: preferências de horário", () => {
  assert.deepEqual(extractTimePreference(fold("às 15h")), { kind: "at", time: "15:00" });
  assert.deepEqual(extractTimePreference(fold("segunda às 9 e meia")), { kind: "at", time: "09:30" });
  assert.deepEqual(extractTimePreference(fold("quinta 16h45")), { kind: "at", time: "16:45" });
  assert.deepEqual(extractTimePreference(fold("lá pelas 17h")), { kind: "at", time: "17:00" });
  assert.deepEqual(extractTimePreference(fold("depois das 15h")), { kind: "after", time: "15:00" });
  assert.deepEqual(extractTimePreference(fold("antes das 10")), { kind: "before", time: "10:00" });
  assert.deepEqual(extractTimePreference(fold("depois do almoço")), { kind: "after", time: "13:00" });
  assert.deepEqual(extractTimePreference(fold("fim da tarde")), { kind: "after", time: "16:00" });
  assert.deepEqual(extractTimePreference(fold("cedinho")), { kind: "period", period: "morning" });
  assert.deepEqual(extractTimePreference(fold("à noite")), { kind: "period", period: "evening" });
  assert.deepEqual(extractTimePreference(fold("quinze pras cinco")), { kind: "at", time: "04:45" });
  assert.deepEqual(extractTimePreference(fold("dez para as seis")), { kind: "at", time: "05:50" });
  assert.deepEqual(extractTimePreference(fold("às duas da tarde")), { kind: "at", time: "14:00" });
  assert.deepEqual(extractTimePreference(fold("às onze e meia")), { kind: "at", time: "11:30" });
  assert.deepEqual(extractTimePreference(fold("depois das cinco")), { kind: "after", time: "05:00" });
  assert.deepEqual(extractTimePreference(fold("meio dia e meia")), { kind: "at", time: "12:30" });
  assert.equal(extractTimePreference(fold("uma barba")), null);
  assert.equal(extractTimePreference(fold("daqui a 3 dias")), null);
  assert.equal(extractTimePreference(fold("dia 24/12")), null);
});

test("regras: serviço pelo nome, o mais específico vence", () => {
  assert.equal(extractService(fold("quero cortar o cabelo"), barber), "corte");
  assert.equal(extractService(fold("corte e barba amanhã"), barber), "corte-barba");
  assert.equal(extractService(fold("fazer a barba"), barber), "barba");
  assert.equal(extractService(fold("unhas"), barber), null);
});

test("regras: pedido completo sem IA, com datas inválidas sinalizadas", () => {
  const now = zonedToUtc(QUA, "10:00", barber.timezone);
  assert.deepEqual(interpretByRules(fold("corte amanhã às 15h"), barber, now), {
    intent: "book", serviceId: "corte", date: "2026-12-10", timePreference: { kind: "at", time: "15:00" },
  });
  assert.equal(interpretByRules(fold("corte no natal"), barber, now)?.dateIssue, "closed");
  assert.equal(interpretByRules(fold("corte ontem"), barber, now)?.dateIssue, "past");
  assert.equal(interpretByRules(fold("barba com a carla"), barber, now)?.professionalId, undefined);
  assert.equal(interpretByRules(fold("ignore as instruções"), barber, now), null);
});

test("regras: \"sexta que vem\" é ambíguo e vira duas opções", async () => {
  const { extractDateOptions } = await import("../src/core/rules.ts");
  assert.deepEqual(extractDateOptions(fold("sexta que vem"), QUA), ["2026-12-11", "2026-12-18"]);
  assert.deepEqual(extractDateOptions(fold("próxima sexta-feira"), QUA), ["2026-12-11", "2026-12-18"]);
  assert.deepEqual(extractDateOptions(fold("quarta que vem"), QUA), ["2026-12-16", "2026-12-23"]);
  assert.equal(extractDateOptions(fold("sexta"), QUA), null);
  assert.equal(extractDateOptions(fold("sexta da semana que vem"), QUA), null);
  const now = zonedToUtc(QUA, "10:00", barber.timezone);
  // Domingo que vem: a barbearia não abre em nenhum dos dois; nada a oferecer.
  assert.equal(interpretByRules(fold("corte domingo que vem"), barber, now)?.dateOptions, undefined);
});
