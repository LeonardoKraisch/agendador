import type { BusyBlock } from "../src/core/availability.ts";
import type { BusinessProfile } from "../src/core/profile.ts";
import {
  type BookingPort,
  type BookingSummary,
  type CustomerPort,
  type InterpreterPort,
  SlotTakenError,
} from "../src/core/ports.ts";
import { zonedToUtc, addDays } from "../src/core/time.ts";

type Row = BookingSummary & { businessId: string; customerId: string; end: Date; blockedUntil: Date; cancelled: boolean };

/** Banco em memória que imita a restrição anti-sobreposição do Postgres. */
export class MemoryBookings implements BookingPort {
  rows: Row[] = [];
  private seq = 0;
  async busyBlocks(profile: BusinessProfile, date: string): Promise<BusyBlock[]> {
    const from = zonedToUtc(date, "00:00", profile.timezone);
    const to = zonedToUtc(addDays(date, 1), "00:00", profile.timezone);
    return this.rows
      .filter((r) => !r.cancelled && r.businessId === profile.id && r.start < to && r.blockedUntil > from)
      .map((r) => ({ professionalId: r.professionalId, start: r.start, end: r.blockedUntil }));
  }
  async create(i: Parameters<BookingPort["create"]>[0]) {
    const clash = this.rows.some(
      (r) =>
        !r.cancelled &&
        r.businessId === i.businessId &&
        r.professionalId === i.professionalId &&
        r.start < i.blockedUntil &&
        i.start < r.blockedUntil,
    );
    if (clash) throw new SlotTakenError();
    const id = `b${++this.seq}`;
    this.rows.push({ ...i, id, cancelled: false });
    return { id };
  }
  async upcoming(businessId: string, customerId: string, now: Date) {
    return this.rows
      .filter((r) => !r.cancelled && r.businessId === businessId && r.customerId === customerId && r.start > now)
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  }
  async cancel(businessId: string, customerId: string, bookingId: string) {
    const r = this.rows.find((x) => x.id === bookingId && x.businessId === businessId && x.customerId === customerId && !x.cancelled);
    if (!r) return false;
    r.cancelled = true;
    return true;
  }
}

export class MemoryCustomers implements CustomerPort {
  names = new Map<string, string>();
  async setName(id: string, name: string) {
    this.names.set(id, name);
  }
}

/** Intérprete falso: devolve o que o teste mandar, para simular IA boa, ruim ou manipulada. */
export class ScriptedInterpreter implements InterpreterPort {
  calls: string[] = [];
  private answer: (text: string) => unknown;
  constructor(answer: (text: string) => unknown) {
    this.answer = answer;
  }
  async interpret({ text }: { text: string }) {
    this.calls.push(text);
    return this.answer(text);
  }
}
