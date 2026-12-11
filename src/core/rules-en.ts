import type { TimePreference } from "./availability.ts";
import { dayOfMonth, nextOccurrence, pad, type RuleLexicon, WEEKDAY_KEYS } from "./rules.ts";
import { addDays, weekdayOf } from "./time.ts";

/**
 * Regras em inglês, com a mesma filosofia das de português: só padrões inequívocos.
 * Datas no formato americano (mês/dia). Recebem o texto já em minúsculas e sem acentos.
 */

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8,
  september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const WEEKDAYS: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};
const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const num = (x: string) => NUMBER_WORDS[x] ?? Number(x);
const wordAlt = Object.keys(NUMBER_WORDS).join("|");
const weekdayAlt = Object.keys(WEEKDAYS).join("|");
const monthAlt = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const NEXT_WEEK = /\bnext week\b|\bthe week after\b/;

function upcomingWeekday(today: string, target: number): string {
  const current = WEEKDAY_KEYS.indexOf(weekdayOf(today));
  return addDays(today, (target - current + 7) % 7 || 7);
}

export function extractDateEn(t: string, today: string): string | null {
  if (/\bday after tomorrow\b/.test(t)) return addDays(today, 2);
  if (/\btomorrow\b/.test(t)) return addDays(today, 1);
  if (/\byesterday\b/.test(t)) return addDays(today, -1);
  if (/\b(today|tonight)\b/.test(t)) return today;
  if (/\bchristmas eve\b/.test(t)) return nextOccurrence(today, 12, 24);
  if (/\b(christmas|xmas)\b/.test(t)) return nextOccurrence(today, 12, 25);
  if (/\bnew year'?s?( day)?\b/.test(t)) return nextOccurrence(today, 1, 1);

  const inDays = new RegExp(String.raw`\bin (\d{1,2}|${wordAlt}) days?\b`).exec(t);
  if (inDays) return addDays(today, num(inDays[1]!));

  // Formato americano: mês/dia(/ano).
  const md = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(t);
  if (md) {
    const [m, d] = [Number(md[1]), Number(md[2])];
    if (m < 1 || m > 12) return null;
    if (md[3]) {
      const y = md[3].length === 2 ? 2000 + Number(md[3]) : Number(md[3]);
      return `${y}-${pad(m)}-${pad(d)}`;
    }
    return nextOccurrence(today, m, d);
  }

  const monthDay = new RegExp(String.raw`\b(${monthAlt})\.? (\d{1,2})(?:st|nd|rd|th)?\b`).exec(t);
  if (monthDay) return nextOccurrence(today, MONTHS[monthDay[1]!]!, Number(monthDay[2]));
  const dayMonth = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)? of (${monthAlt})\b`).exec(t);
  if (dayMonth) return nextOccurrence(today, MONTHS[dayMonth[2]!]!, Number(dayMonth[1]));

  const ordinal = /\bthe (\d{1,2})(?:st|nd|rd|th)\b/.exec(t);
  if (ordinal) return dayOfMonth(today, Number(ordinal[1]));

  const wd = new RegExp(String.raw`\b(${weekdayAlt})\b`).exec(t);
  if (wd) {
    const target = WEEKDAYS[wd[1]!]!;
    if (NEXT_WEEK.test(t)) {
      // "Tuesday next week": a terça da semana que começa na próxima segunda.
      const current = WEEKDAY_KEYS.indexOf(weekdayOf(today));
      const toNextMonday = (1 - current + 7) % 7 || 7;
      return addDays(today, toNextMonday + ((target + 6) % 7));
    }
    return upcomingWeekday(today, target);
  }
  return null;
}

/** "Next Friday" divide opiniões (a desta semana ou a da seguinte): o cliente escolhe. */
export function extractDateOptionsEn(t: string, today: string): [string, string] | null {
  if (NEXT_WEEK.test(t)) return null;
  const m = new RegExp(String.raw`\bnext (${weekdayAlt})\b`).exec(t);
  if (!m) return null;
  const first = upcomingWeekday(today, WEEKDAYS[m[1]!]!);
  return [first, addDays(first, 7)];
}

/** "half past four" → "4:30"; "quarter to five" → "4:45"; "at three" → "at 3". */
function numeralize(t: string): string {
  const n = String.raw`(\d{1,2}|${wordAlt})`;
  return t
    .replace(new RegExp(String.raw`\bhalf past ${n}\b`), (_, h: string) => `${num(h)}:30`)
    .replace(new RegExp(String.raw`\b(?:a )?quarter past ${n}\b`), (_, h: string) => `${num(h)}:15`)
    .replace(new RegExp(String.raw`\b(?:a )?quarter (?:to|of) ${n}\b`), (_, h: string) => {
      const hour = num(h) - 1;
      return `${hour === 0 ? 12 : hour}:45`;
    })
    .replace(new RegExp(String.raw`\b(at|around|about|after|before|by|for) (${wordAlt})\b`, "g"), (_, p: string, h: string) => `${p} ${num(h)}`);
}

/**
 * Horário escrito em inglês: "3pm", "3:30 pm", "15:00", "at 3", "noon",
 * "4 in the afternoon". Devolve "HH:MM" ou null.
 */
export function parseClockTimeEn(raw: string): string | null {
  const t = numeralize(raw.replace(/[.!?]+$/, "").trim());
  if (/^(?:(?:at|around|about|for)\s+)?(?:noon|midday|12 noon)$/.test(t)) return "12:00";
  const m =
    /^(?:(?:at|around|about|for)\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.?m\.?|p\.?m\.?)?(?:\s*o'?clock)?(?:\s+(?:in the\s+)?(morning|afternoon|evening)|\s+(?:at\s+)?(night))?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  const mer = m[3]?.replace(/\./g, "");
  const part = m[4] ?? m[5];
  if (mer === "am") {
    if (h === 12) return null; // meia-noite
    if (h > 12) return null;
  }
  if ((mer === "pm" || part === "afternoon" || part === "evening" || part === "night") && h >= 1 && h <= 11) h += 12;
  if (part === "morning" && h === 12) return null;
  return `${pad(h)}:${pad(min)}`;
}

export function extractTimePreferenceEn(raw: string): TimePreference | null {
  const t = numeralize(raw);
  const clock = String.raw`(\d{1,2}(?::\d{2})?(?:\s*(?:am|pm|a\.?m\.?|p\.?m\.?))?(?:\s*o'?clock)?(?:\s+in the (?:morning|afternoon|evening))?)`;
  const pick = (re: RegExp, kind: "after" | "before" | "at"): TimePreference | null => {
    const m = re.exec(t);
    const time = m ? parseClockTimeEn(m[1]!.trim()) : null;
    return time ? { kind, time } : null;
  };
  return (
    pick(new RegExp(String.raw`\b(?:after|later than|from)\s+` + clock), "after") ??
    pick(new RegExp(String.raw`\b(?:before|earlier than|by)\s+` + clock), "before") ??
    pick(new RegExp(String.raw`\b(?:at|around|about|for)\s+` + clock), "at") ??
    pick(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.?m\.?|p\.?m\.?)|\d{1,2}:\d{2})\b/, "at") ??
    (/\b(noon|midday)\b/.test(t) ? { kind: "at", time: "12:00" } : null) ??
    (/\bafter lunch\b/.test(t) ? { kind: "after", time: "13:00" } : null) ??
    (/\b(late afternoon|end of the day)\b/.test(t) ? { kind: "after", time: "16:00" } : null) ??
    (/\b(morning|early)\b/.test(t) ? { kind: "period", period: "morning" } : null) ??
    (/\bafternoon\b/.test(t) ? { kind: "period", period: "afternoon" } : null) ??
    (/\b(evening|tonight)\b/.test(t) ? { kind: "period", period: "evening" } : null) ??
    (/\bany ?time\b/.test(t) ? { kind: "any" } : null)
  );
}

export const EN_RULES: RuleLexicon = {
  date: extractDateEn,
  dateOptions: extractDateOptionsEn,
  time: extractTimePreferenceEn,
  clock: parseClockTimeEn,
};
