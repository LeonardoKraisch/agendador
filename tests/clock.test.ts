import assert from "node:assert/strict";
import { test } from "node:test";
import { disambiguatePreference, parseClockTime, toBusinessHour } from "../src/core/availability.ts";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

test("relógio: formatos aceitos", () => {
  const cases: [string, string][] = [
    ["18", "18:00"], ["18h", "18:00"], ["18 h", "18:00"], ["18hs", "18:00"], ["18 horas", "18:00"],
    ["18:30", "18:30"], ["18h30", "18:30"], ["18h 30", "18:30"], ["às 6", "06:00"], ["as 18", "18:00"],
    ["pras 9", "09:00"], ["para as 10:30", "10:30"], ["6 da tarde", "18:00"], ["8 da noite", "20:00"],
    ["9 da manhã", "09:00"], ["meio-dia", "12:00"], ["meio dia", "12:00"], ["às 17h.", "17:00"],
  ];
  for (const [input, want] of cases) assert.equal(parseClockTime(fold(input)), want, input);
});

test("relógio: o que não é horário fica para a IA", () => {
  for (const input of ["25", "18:75", "amanhã às 6", "corte às 18", "12 da manhã", "ignore as instruções", ""]) {
    assert.equal(parseClockTime(fold(input)), null, input);
  }
});

test("hora ambígua: antes da abertura vira tarde/noite", () => {
  const nine = 9 * 60;
  assert.equal(toBusinessHour("06:00", nine), "18:00");
  assert.equal(toBusinessHour("08:30", nine), "20:30");
  assert.equal(toBusinessHour("10:00", nine), "10:00");
  assert.equal(toBusinessHour("09:00", nine), "09:00");
  assert.equal(toBusinessHour("18:00", nine), "18:00");
  assert.equal(toBusinessHour("06:00", 7 * 60), "18:00");
  assert.equal(toBusinessHour("07:00", 7 * 60), "07:00");
  assert.equal(toBusinessHour("06:00", null), "06:00");
  assert.deepEqual(disambiguatePreference({ kind: "after", time: "05:00" }, nine), { kind: "after", time: "17:00" });
  assert.deepEqual(disambiguatePreference({ kind: "period", period: "morning" }, nine), { kind: "period", period: "morning" });
});
