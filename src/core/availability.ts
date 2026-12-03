import { type BusinessProfile, type Interval, findService, toMinutes } from "./profile.ts";
import { addDays, daysBetween, localDate, weekdayOf, zonedToUtc } from "./time.ts";

/** Período ocupado de um profissional (já inclui o intervalo pós-atendimento). */
export type BusyBlock = { professionalId: string; start: Date; end: Date };

export type Slot = {
  start: Date;
  end: Date; // fim do atendimento
  blockedUntil: Date; // fim + intervalo pós-atendimento
  professionalIds: string[]; // quem pode atender neste horário
};

export type DateCheck =
  | { ok: true }
  | { ok: false; reason: "past" | "too_far" | "closed" };

/** A data pode receber agendamentos, segundo as regras do perfil? */
export function checkDate(profile: BusinessProfile, date: string, now: Date): DateCheck {
  const today = localDate(now, profile.timezone);
  const diff = daysBetween(today, date);
  if (diff < 0) return { ok: false, reason: "past" };
  if (diff > profile.rules.maxDaysAhead) return { ok: false, reason: "too_far" };
  if (profile.closedDates.includes(date)) return { ok: false, reason: "closed" };
  const weekday = weekdayOf(date);
  const anyoneWorks = profile.professionals.some(
    (p) => (p.hours ?? profile.hours)[weekday].length > 0,
  );
  if (!anyoneWorks) return { ok: false, reason: "closed" };
  return { ok: true };
}

/** Próximas datas abertas a partir de hoje (inclusive), até o limite do perfil. */
export function upcomingOpenDates(profile: BusinessProfile, now: Date, count: number): string[] {
  const today = localDate(now, profile.timezone);
  const result: string[] = [];
  for (let i = 0; i <= profile.rules.maxDaysAhead && result.length < count; i++) {
    const d = addDays(today, i);
    if (checkDate(profile, d, now).ok) result.push(d);
  }
  return result;
}

const overlaps = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) =>
  aStart < bEnd && bStart < aEnd;

/**
 * Horários livres para um serviço numa data.
 * Função pura: recebe os bloqueios já existentes, não acessa banco.
 */
export function computeSlots(params: {
  profile: BusinessProfile;
  serviceId: string;
  date: string;
  busy: BusyBlock[];
  now: Date;
  professionalId?: string;
}): Slot[] {
  const { profile, serviceId, date, busy, now, professionalId } = params;
  const service = findService(profile, serviceId);
  if (!service) return [];
  if (!checkDate(profile, date, now).ok) return [];

  const earliest = new Date(now.getTime() + profile.rules.minNoticeMinutes * 60000);
  const weekday = weekdayOf(date);
  const step = profile.slotStepMinutes;
  const byStart = new Map<number, Slot>();

  const eligible = profile.professionals.filter(
    (p) => service.professionalIds.includes(p.id) && (!professionalId || p.id === professionalId),
  );

  for (const pro of eligible) {
    const intervals: Interval[] = (pro.hours ?? profile.hours)[weekday];
    const proBusy = busy.filter((b) => b.professionalId === pro.id);

    for (const iv of intervals) {
      const open = toMinutes(iv.open);
      const close = toMinutes(iv.close);
      // O atendimento precisa caber no expediente; o intervalo pós-atendimento também.
      for (let m = open; m + service.durationMinutes + service.bufferMinutes <= close; m += step) {
        const hhmm = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        const start = zonedToUtc(date, hhmm, profile.timezone);
        if (start < earliest) continue;
        const end = new Date(start.getTime() + service.durationMinutes * 60000);
        const blockedUntil = new Date(end.getTime() + service.bufferMinutes * 60000);
        if (proBusy.some((b) => overlaps(start, blockedUntil, b.start, b.end))) continue;

        const existing = byStart.get(start.getTime());
        if (existing) existing.professionalIds.push(pro.id);
        else byStart.set(start.getTime(), { start, end, blockedUntil, professionalIds: [pro.id] });
      }
    }
  }

  return [...byStart.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
}

export type TimePreference =
  | { kind: "any" }
  | { kind: "period"; period: "morning" | "afternoon" | "evening" }
  | { kind: "after"; time: string }
  | { kind: "before"; time: string }
  | { kind: "at"; time: string };

/** Filtra horários pela preferência do cliente ("de manhã", "depois das 15h"...). */
export function filterByPreference(
  slots: Slot[],
  pref: TimePreference,
  timeZone: string,
  toLocalTime: (d: Date, tz: string) => string,
): Slot[] {
  if (pref.kind === "any") return slots;
  return slots.filter((s) => {
    const m = toMinutes(toLocalTime(s.start, timeZone));
    switch (pref.kind) {
      case "period":
        if (pref.period === "morning") return m < 12 * 60;
        if (pref.period === "afternoon") return m >= 12 * 60 && m < 18 * 60;
        return m >= 18 * 60;
      case "after":
        return m >= toMinutes(pref.time);
      case "before":
        return m < toMinutes(pref.time);
      case "at":
        return m === toMinutes(pref.time);
    }
  });
}

/** Minuto (local) em que o primeiro profissional começa a atender na data; null se fechado. */
export function openingMinute(profile: BusinessProfile, date: string): number | null {
  const weekday = weekdayOf(date);
  let first: number | null = null;
  for (const p of profile.professionals) {
    for (const i of (p.hours ?? profile.hours)[weekday]) {
      const m = toMinutes(i.open);
      if (first === null || m < first) first = m;
    }
  }
  return first;
}

/**
 * "às 6" num lugar que abre às 9 só pode ser 18h. Horas de 1 a 11 anteriores à abertura
 * do dia viram tarde/noite (+12h). Quem disse "6 da manhã" já chega aqui como 06:00 e,
 * se o lugar estiver fechado, simplesmente não encontra horário.
 */
export function toBusinessHour(hhmm: string, opening: number | null): string {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  if (opening === null || h < 1 || h > 11 || h * 60 + m >= opening) return hhmm;
  return `${String(h + 12).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function disambiguatePreference(pref: TimePreference, opening: number | null): TimePreference {
  if (pref.kind === "at" || pref.kind === "after" || pref.kind === "before") {
    return { ...pref, time: toBusinessHour(pref.time, opening) };
  }
  return pref;
}

/**
 * Lê um horário escrito pelo cliente, sem IA: "18", "18h", "18:30", "18h30", "às 6",
 * "6 da tarde", "meio dia". Recebe o texto já normalizado (minúsculo, sem acento).
 * Devolve "HH:MM" ou null. "da tarde"/"da noite" somam 12h; a ambiguidade restante
 * ("às 6") é resolvida depois pelo horário de abertura.
 */
export function parseClockTime(folded: string): string | null {
  const t = folded.replace(/[.!?]+$/, "").trim();
  if (/^(?:(?:as|a|pras?|para as)\s+)?meio[ -]?dia$/.test(t)) return "12:00";
  const m =
    /^(?:(?:as|a|pras?|para as)\s+)?(\d{1,2})(?:\s*(?::|h)\s*(\d{2}))?(\s+e\s+meia)?\s*(?:h|hs|hrs?|horas?)?(?:\s+(?:da|de)\s+(manha|tarde|noite))?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : m[3] ? 30 : 0;
  if (h > 23 || min > 59) return null;
  if ((m[4] === "tarde" || m[4] === "noite") && h >= 1 && h <= 11) h += 12;
  if (m[4] === "manha" && h === 12) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
