import { checkDate, parseClockTime, type TimePreference } from "./availability.ts";
import type { Intent } from "./intent.ts";
import type { BusinessProfile } from "./profile.ts";
import { EN_RULES } from "./rules-en.ts";
import { addDays, isValidIsoDate, localDate, weekdayOf } from "./time.ts";

/**
 * Intérprete por regras: entende o essencial sem IA.
 *
 * Serve de rede de segurança em dois casos:
 * - todos os modelos falharam (cota, sobrecarga, rede): o pedido não se perde;
 * - a IA deixou em branco algo que dá para ler com certeza (uma data "24/12", "amanhã").
 *
 * Só reconhece padrões inequívocos; na dúvida, não preenche. Recebe o texto já
 * normalizado (minúsculo e sem acento).
 */

const MONTHS: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7,
  agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};
const WEEKDAYS: Record<string, number> = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6,
};
export const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export const pad = (n: number) => String(n).padStart(2, "0");

/** Dia/mês sem ano: o próximo a partir de hoje (24/12 em janeiro é do ano seguinte). */
export function nextOccurrence(today: string, month: number, day: number): string | null {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const d = `${y}-${pad(month)}-${pad(day)}`;
    if (isValidIsoDate(d) && d >= today) return d;
  }
  // Data inexistente (30/02): devolve assim mesmo para o núcleo dizer que não existe.
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** "dia 5": este mês se ainda não passou, senão o próximo. */
export function dayOfMonth(today: string, day: number): string | null {
  if (day < 1 || day > 31) return null;
  const [y, m] = today.split("-").map(Number) as [number, number];
  const here = `${y}-${pad(m)}-${pad(day)}`;
  if (isValidIsoDate(here) && here >= today) return here;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const next = `${ny}-${pad(nm)}-${pad(day)}`;
  return isValidIsoDate(next) ? next : null;
}

export function extractDate(t: string, today: string): string | null {
  if (/\bdepois de amanha\b/.test(t)) return addDays(today, 2);
  if (/\bamanha\b/.test(t)) return addDays(today, 1);
  if (/\bontem\b/.test(t)) return addDays(today, -1);
  if (/\bhoje\b/.test(t)) return today;
  if (/\bnatal\b/.test(t) && !/\bvespera\b/.test(t)) return nextOccurrence(today, 12, 25);
  if (/\bvespera de natal\b/.test(t)) return nextOccurrence(today, 12, 24);
  if (/\b(ano novo|reveillon)\b/.test(t)) return nextOccurrence(today, 1, 1);

  const inDays = /\bdaqui a (\d{1,2}) dias?\b/.exec(t);
  if (inDays) return addDays(today, Number(inDays[1]));

  const dm = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(t);
  if (dm) {
    const [d, m] = [Number(dm[1]), Number(dm[2])];
    if (m < 1 || m > 12) return null;
    if (dm[3]) {
      const y = dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3]);
      return `${y}-${pad(m)}-${pad(d)}`;
    }
    return nextOccurrence(today, m, d);
  }

  const named = new RegExp(`\\b(\\d{1,2})(?:o|º)? de (${Object.keys(MONTHS).join("|")})\\b`).exec(t);
  if (named) return nextOccurrence(today, MONTHS[named[2]!]!, Number(named[1]));

  const dia = /\bdia (\d{1,2})(?:o|º)?\b/.exec(t);
  if (dia) return dayOfMonth(today, Number(dia[1]));

  const wd = new RegExp(`\\b(${Object.keys(WEEKDAYS).join("|")})(?:-feira)?\\b`).exec(t);
  if (wd) {
    const target = WEEKDAYS[wd[1]!]!;
    const current = WEEKDAY_KEYS.indexOf(weekdayOf(today));
    // Dia da semana solto: o próximo (hoje não conta: "sexta" numa sexta é a da semana seguinte).
    let delta = (target - current + 7) % 7 || 7;
    if (/\bsemana que vem\b|\bproxima semana\b/.test(t)) {
      // "terça da semana que vem": a terça da semana que começa na próxima segunda.
      const toNextMonday = (1 - current + 7) % 7 || 7;
      delta = toNextMonday + ((target + 6) % 7);
    }
    return addDays(today, delta);
  }
  return null;
}

const HOUR_WORDS: Record<string, number> = {
  uma: 1, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
};
const MINUTE_WORDS: Record<string, number> = { cinco: 5, dez: 10, quinze: 15, vinte: 20, "vinte e cinco": 25 };

/**
 * Horas por extenso viram números: "quinze pras cinco" → "as 4:45" (a regra de expediente
 * transforma em 16:45 se o lugar ainda não abriu às 4h45); "às duas da tarde" → "as 2 da tarde".
 */
function numeralizeClock(t: string): string {
  const hourAlt = Object.keys(HOUR_WORDS).join("|");
  const minAlt = Object.keys(MINUTE_WORDS).sort((a, b) => b.length - a.length).join("|");
  return t
    .replace(new RegExp(String.raw`\b(${minAlt}) (?:pras?|para as|para a) (${hourAlt}|\d{1,2})\b`), (_, m: string, h: string) => {
      const hour = (HOUR_WORDS[h] ?? Number(h)) - 1;
      const min = 60 - MINUTE_WORDS[m]!;
      return `as ${hour === 0 ? 12 : hour}:${String(min).padStart(2, "0")}`;
    })
    .replace(/\bmeio[ -]?dia e meia\b/, "as 12:30")
    .replace(new RegExp(String.raw`\b(as|a|das|pelas|pras?|para as) (${hourAlt})\b`, "g"), (_, p: string, h: string) => `${p} ${HOUR_WORDS[h]}`);
}

export function extractTimePreference(raw: string): TimePreference | null {
  const t = numeralizeClock(raw);
  const clock = String.raw`(\d{1,2}(?:\s*(?::|h)\s*\d{2})?(?:\s+e\s+meia)?(?:\s*(?:h|hs|hrs?|horas?))?(?:\s+(?:da|de)\s+(?:manha|tarde|noite))?)`;
  const after = new RegExp(String.raw`\b(?:depois|apos|a partir)\s+(?:d[ao]s?|de)\s+` + clock).exec(t);
  if (after) {
    const time = parseClockTime(after[1]!.trim());
    if (time) return { kind: "after", time };
  }
  const before = new RegExp(String.raw`\bantes\s+(?:d[ao]s?|de)\s+` + clock).exec(t);
  if (before) {
    const time = parseClockTime(before[1]!.trim());
    if (time) return { kind: "before", time };
  }
  const at = new RegExp(String.raw`\b(?:as|pras?|para as|la pelas|por volta das)\s+` + clock).exec(t)
    ?? new RegExp(String.raw`\b(\d{1,2}\s*(?::|h)\s*\d{2}|\d{1,2}\s*(?:h|hs|hrs?|horas?))\b`).exec(t);
  if (at) {
    const time = parseClockTime(at[1]!.trim());
    if (time) return { kind: "at", time };
  }
  if (/\bmeio[ -]?dia\b/.test(t)) return { kind: "at", time: "12:00" };
  if (/\bdepois do almoco\b/.test(t)) return { kind: "after", time: "13:00" };
  if (/\bfim da tarde\b|\bfinal da tarde\b/.test(t)) return { kind: "after", time: "16:00" };
  if (/\b(de manha|pela manha|cedo|cedinho)\b/.test(t)) return { kind: "period", period: "morning" };
  if (/\b(a tarde|de tarde|pela tarde)\b/.test(t)) return { kind: "period", period: "afternoon" };
  if (/\b(a noite|de noite|pela noite)\b/.test(t)) return { kind: "period", period: "evening" };
  if (/\bqualquer (hora|horario)\b/.test(t)) return { kind: "any" };
  return null;
}

/** Radical de 4 letras de cada palavra relevante do nome: "Corte e barba" → [cort, barb]. */
const stems = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4)
    .map((w) => w.slice(0, 4));

/** O serviço cujo nome casa com mais radicais no texto; empate ou nenhum = null. */
export function extractService(t: string, profile: BusinessProfile): string | null {
  const words = t.split(/[^a-z0-9]+/).filter(Boolean);
  let best: { id: string; score: number } | null = null;
  let tie = false;
  for (const s of profile.services) {
    const st = stems(s.name);
    if (st.length === 0 || !st.every((x) => words.some((w) => w.startsWith(x)))) continue;
    if (!best || st.length > best.score) {
      best = { id: s.id, score: st.length };
      tie = false;
    } else if (st.length === best.score) tie = true;
  }
  return best && !tie ? best.id : null;
}

export function extractProfessional(t: string, profile: BusinessProfile): string | null {
  const found = profile.professionals.filter((p) => stems(p.name).some((x) => new RegExp(`\\b${x}`).test(t)));
  return found.length === 1 ? found[0]!.id : null;
}

/**
 * "Sexta que vem" / "próxima sexta" dividem opiniões: a desta semana ou a da seguinte?
 * Devolve as duas para o cliente escolher. "Sexta" sozinha e "sexta da semana que vem"
 * não são ambíguas e ficam com extractDate.
 */
export function extractDateOptions(t: string, today: string): [string, string] | null {
  if (/\bsemana que vem\b|\bproxima semana\b/.test(t)) return null;
  const names = Object.keys(WEEKDAYS).join("|");
  const m =
    new RegExp(`\\b(${names})(?:-feira)? (?:que vem|que vira)\\b`).exec(t) ??
    new RegExp(`\\bproxim[ao] (${names})(?:-feira)?\\b`).exec(t);
  if (!m) return null;
  const target = WEEKDAYS[m[1]!]!;
  const current = WEEKDAY_KEYS.indexOf(weekdayOf(today));
  const first = addDays(today, (target - current + 7) % 7 || 7);
  return [first, addDays(first, 7)];
}

/** Leitura por regras; null quando não há nada de agendamento reconhecível. */
/** Léxico de datas e horas por idioma do negócio. */
export type RuleLexicon = {
  date: (t: string, today: string) => string | null;
  dateOptions: (t: string, today: string) => [string, string] | null;
  time: (t: string) => TimePreference | null;
  clock: (t: string) => string | null;
};

export const PT_RULES: RuleLexicon = {
  date: extractDate,
  dateOptions: extractDateOptions,
  time: extractTimePreference,
  clock: parseClockTime,
};

// Resolvido na chamada (não no carregamento): rules-en.ts também importa deste arquivo.
export const lexiconFor = (profile: BusinessProfile): RuleLexicon => (profile.locale === "en" ? EN_RULES : PT_RULES);

export function interpretByRules(t: string, profile: BusinessProfile, now: Date): Intent | null {
  const lex = lexiconFor(profile);
  const today = localDate(now, profile.timezone);
  const serviceId = extractService(t, profile);
  const options = lex.dateOptions(t, today)?.filter((d) => checkDate(profile, d, now).ok);
  const date = options?.length ? null : lex.date(t, today);
  const timePreference = lex.time(t);
  if (!serviceId && !date && !timePreference && !options?.length) return null;

  const intent: Intent = { intent: "book" };
  if (serviceId) intent.serviceId = serviceId;
  if (timePreference) intent.timePreference = timePreference;
  const professionalId = extractProfessional(t, profile);
  if (professionalId) {
    const service = serviceId ? profile.services.find((s) => s.id === serviceId) : undefined;
    if (!service || service.professionalIds.includes(professionalId)) intent.professionalId = professionalId;
  }
  if (options?.length === 1) intent.date = options[0]!;
  else if (options?.length) intent.dateOptions = options;
  if (date) {
    if (!isValidIsoDate(date)) intent.dateIssue = "invalid";
    else {
      const check = checkDate(profile, date, now);
      if (check.ok) intent.date = date;
      else intent.dateIssue = check.reason;
    }
  }
  return intent;
}
