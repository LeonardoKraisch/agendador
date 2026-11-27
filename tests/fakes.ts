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

import type { AppStore, Channel } from "../src/application/handle-incoming.ts";
import type { Customer } from "../src/core/conversation.ts";

export class MemoryStore implements AppStore {
  profiles = new Map<string, BusinessProfile>();
  processed = new Set<string>();
  customers = new Map<string, Customer & { key: string }>();
  conversations = new Map<string, { state: unknown; version: number }>();
  counters = new Map<string, number>();
  private seq = 0;
  async loadProfile(id: string) {
    return this.profiles.get(id) ?? null;
  }
  async markProcessed(b: string, c: Channel, m: string) {
    const k = `${b}|${c}|${m}`;
    if (this.processed.has(k)) return false;
    this.processed.add(k);
    return true;
  }
  async upsertCustomer(b: string, c: Channel, ext: string) {
    const key = `${b}|${c}|${ext}`;
    const found = [...this.customers.values()].find((x) => x.key === key);
    if (found) return { id: found.id, name: found.name };
    const created = { id: `cust${++this.seq}`, name: null, key };
    this.customers.set(created.id, created);
    return { id: created.id, name: null };
  }
  async loadConversation(id: string) {
    return this.conversations.get(id) ?? null;
  }
  async saveConversation(id: string, state: unknown, expected: number | null) {
    const cur = this.conversations.get(id);
    if (expected === null ? cur : !cur || cur.version !== expected) return null;
    const version = (cur?.version ?? -1) + 1;
    this.conversations.set(id, { state, version });
    return version;
  }
  async hit(key: string, ws: Date, limit: number) {
    const k = `${key}|${ws.toISOString()}`;
    const n = (this.counters.get(k) ?? 0) + 1;
    this.counters.set(k, n);
    return n <= limit;
  }
}

/** Liga o nome salvo pelo CustomerPort ao MemoryStore (como o Postgres faria). */
export class StoreCustomers implements CustomerPort {
  private store: MemoryStore;
  constructor(store: MemoryStore) {
    this.store = store;
  }
  async setName(id: string, name: string) {
    const c = this.store.customers.get(id);
    if (c) c.name = name;
  }
}
