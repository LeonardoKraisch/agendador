import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { handleMessage, type ConversationState } from "../src/core/conversation.ts";
import { parseProfile } from "../src/core/profile.ts";
import { extractDateEn, extractDateOptionsEn, extractTimePreferenceEn, parseClockTimeEn } from "../src/core/rules-en.ts";
import { interpretByRules } from "../src/core/rules.ts";
import { zonedToUtc } from "../src/core/time.ts";
import { MemoryBookings, MemoryCustomers } from "./fakes.ts";

const shop = parseProfile(JSON.parse(readFileSync(new URL("../profiles/downtown-barbers.json", import.meta.url), "utf8")));
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const WED = "2026-12-09";

test("en: dates", () => {
  const cases: [string, string, string | null][] = [
    ["tomorrow", WED, "2026-12-10"], ["the day after tomorrow", WED, "2026-12-11"], ["yesterday", WED, "2026-12-08"],
    ["today", WED, WED], ["tonight", WED, WED], ["12/24", WED, "2026-12-24"], ["on christmas", WED, "2026-12-25"],
    ["christmas eve", WED, "2026-12-24"], ["dec 24", WED, "2026-12-24"], ["december 24th", WED, "2026-12-24"],
    ["the 5th of january", WED, "2027-01-05"], ["the 15th", WED, "2026-12-15"], ["the 5th", "2026-12-28", "2027-01-05"],
    ["in 3 days", WED, "2026-12-12"], ["in three days", WED, "2026-12-12"], ["friday", WED, "2026-12-11"],
    ["wednesday", WED, "2026-12-16"], ["tuesday next week", WED, "2026-12-15"], ["new year's day", WED, "2027-01-01"],
    ["no date here", WED, null],
  ];
  for (const [t, today, want] of cases) assert.equal(extractDateEn(fold(t), today), want, t);
});

test("en: \"next friday\" is ambiguous and becomes two options", () => {
  assert.deepEqual(extractDateOptionsEn(fold("next friday"), WED), ["2026-12-11", "2026-12-18"]);
  assert.equal(extractDateOptionsEn(fold("friday next week"), WED), null);
  assert.equal(extractDateOptionsEn(fold("friday"), WED), null);
});

test("en: clock times", () => {
  const cases: [string, string | null][] = [
    ["3pm", "15:00"], ["3 pm", "15:00"], ["3:30pm", "15:30"], ["3:30 p.m.", "15:30"], ["15:00", "15:00"],
    ["at 3", "03:00"], ["at three", "03:00"], ["noon", "12:00"], ["4 in the afternoon", "16:00"], ["8 in the morning", "08:00"],
    ["half past four", "04:30"], ["quarter to five", "04:45"], ["a quarter past 3", "03:15"], ["9am", "09:00"], ["6 o'clock", "06:00"],
    ["12am", null], ["25", null], ["haircut at 3", null],
  ];
  for (const [t, want] of cases) assert.equal(parseClockTimeEn(fold(t)), want, t);
});

test("en: time preferences", () => {
  assert.deepEqual(extractTimePreferenceEn(fold("tomorrow at 3pm")), { kind: "at", time: "15:00" });
  assert.deepEqual(extractTimePreferenceEn(fold("after 5")), { kind: "after", time: "05:00" });
  assert.deepEqual(extractTimePreferenceEn(fold("before 10am")), { kind: "before", time: "10:00" });
  assert.deepEqual(extractTimePreferenceEn(fold("quarter to five")), { kind: "at", time: "04:45" });
  assert.deepEqual(extractTimePreferenceEn(fold("after lunch")), { kind: "after", time: "13:00" });
  assert.deepEqual(extractTimePreferenceEn(fold("late afternoon")), { kind: "after", time: "16:00" });
  assert.deepEqual(extractTimePreferenceEn(fold("in the morning")), { kind: "period", period: "morning" });
  assert.deepEqual(extractTimePreferenceEn(fold("any time")), { kind: "any" });
  assert.equal(extractTimePreferenceEn(fold("in 3 days")), null);
});

test("en: full request without AI, by the shop's language", () => {
  const now = zonedToUtc(WED, "10:00", shop.timezone);
  assert.deepEqual(interpretByRules(fold("haircut tomorrow at 3pm"), shop, now), {
    intent: "book", serviceId: "haircut", date: "2026-12-10", timePreference: { kind: "at", time: "15:00" },
  });
  assert.equal(interpretByRules(fold("haircut and beard friday"), shop, now)?.serviceId, "haircut-beard");
  assert.equal(interpretByRules(fold("beard on christmas"), shop, now)?.dateIssue, "closed");
  assert.deepEqual(interpretByRules(fold("beard next friday"), shop, now)?.dateOptions, ["2026-12-11", "2026-12-18"]);
});

test("en: a whole conversation in English, no AI", async () => {
  const now = zonedToUtc(WED, "10:00", shop.timezone);
  const bookings = new MemoryBookings();
  let state: ConversationState = { step: "idle" };
  const customer = { id: "c1", name: null as string | null };
  const send = async (text: string) => {
    const r = await handleMessage({ profile: shop, ports: { bookings, customers: new MemoryCustomers(), clock: () => now }, customer, state, text });
    state = r.state;
    return r.messages.map((m) => m.text).join("\n");
  };
  assert.match(await send("/start"), /What's your name/);
  assert.match(await send("Jane"), /Hi, Jane! Which service/);
  customer.name = "Jane";
  assert.match(await send("haircut tomorrow at 3pm"), /Confirm this booking\?[\s\S]*Haircut with Mike[\s\S]*\$35\.00/);
  assert.match(await send("no, something later"), /Free times/);
  assert.match(await send("4:30 pm"), /Confirm this booking\?[\s\S]*4:30 PM/);
  assert.match(await send("sure, go ahead"), /Booked!/);
  assert.equal(bookings.rows.length, 1);
});

test("en: time buttons read 12-hour but send 24-hour", async () => {
  const now = zonedToUtc(WED, "10:00", shop.timezone);
  const r = await handleMessage({
    profile: shop,
    ports: { bookings: new MemoryBookings(), customers: new MemoryCustomers(), clock: () => now },
    customer: { id: "c1", name: "Jane" },
    state: { step: "idle" },
    text: "haircut tomorrow afternoon",
  });
  const opts = r.messages.flatMap((m) => m.options ?? []);
  assert.deepEqual(opts[0], { label: "1:00 PM", value: "13:00" });
  assert.ok(opts.some((o) => o.label === "4:30 PM" && o.value === "16:30"));
});
