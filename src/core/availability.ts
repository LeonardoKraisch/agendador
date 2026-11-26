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
