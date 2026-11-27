import { neon } from "@neondatabase/serverless";
import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import type { AppStore, Channel } from "../application/handle-incoming.ts";
import type { BusyBlock } from "../core/availability.ts";
import type { Customer } from "../core/conversation.ts";
import { type BookingPort, type BookingSummary, type CustomerPort, SlotTakenError } from "../core/ports.ts";
import { type BusinessProfile, parseProfile } from "../core/profile.ts";
import { addDays, zonedToUtc } from "../core/time.ts";
import * as schema from "./db/schema.ts";

export function createDb(databaseUrl: string) {
  return drizzle(neon(databaseUrl), { schema });
}
export type Db = ReturnType<typeof createDb>;

/** Código de erro do Postgres, mesmo quando embrulhado pelo Drizzle. */
function pgCode(error: unknown): string | undefined {
  let e: unknown = error;
  for (let i = 0; i < 4 && e && typeof e === "object"; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string") return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}
const EXCLUSION_VIOLATION = "23P01";

const rowsOf = (result: unknown): unknown[] =>
  Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);

export class PostgresBookings implements BookingPort {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  async busyBlocks(profile: BusinessProfile, date: string): Promise<BusyBlock[]> {
    const from = zonedToUtc(date, "00:00", profile.timezone);
    const to = zonedToUtc(addDays(date, 1), "00:00", profile.timezone);
    const b = schema.bookings;
    const rows = await this.db
      .select({ professionalId: b.professionalId, start: b.startsAt, end: b.blockedUntil })
      .from(b)
      .where(and(eq(b.businessId, profile.id), eq(b.status, "confirmed"), lt(b.startsAt, to), gt(b.blockedUntil, from)));
    return rows;
  }

  async create(i: Parameters<BookingPort["create"]>[0]): Promise<{ id: string }> {
    const id = crypto.randomUUID();
    try {
      // Uma instrução só: o agendamento e o evento de outbox entram juntos ou nenhum entra.
      await this.db.execute(sql`
        WITH b AS (
          INSERT INTO bookings (id, business_id, customer_id, service_id, professional_id, starts_at, ends_at, blocked_until)
          VALUES (${id}::uuid, ${i.businessId}, ${i.customerId}::uuid, ${i.serviceId}, ${i.professionalId},
                  ${i.start.toISOString()}::timestamptz, ${i.end.toISOString()}::timestamptz, ${i.blockedUntil.toISOString()}::timestamptz)
          RETURNING id, business_id, customer_id, service_id, professional_id, starts_at, ends_at
        )
        INSERT INTO outbox_events (business_id, type, payload)
        SELECT business_id, 'booking.created',
               jsonb_build_object('bookingId', id, 'customerId', customer_id, 'serviceId', service_id,
                                  'professionalId', professional_id, 'startsAt', starts_at, 'endsAt', ends_at)
        FROM b`);
    } catch (error) {
      if (pgCode(error) === EXCLUSION_VIOLATION) throw new SlotTakenError();
      throw error;
    }
    return { id };
  }

  async upcoming(businessId: string, customerId: string, now: Date): Promise<BookingSummary[]> {
    const b = schema.bookings;
    return this.db
      .select({ id: b.id, serviceId: b.serviceId, professionalId: b.professionalId, start: b.startsAt })
      .from(b)
      .where(and(eq(b.businessId, businessId), eq(b.customerId, customerId), eq(b.status, "confirmed"), gt(b.startsAt, now)))
      .orderBy(asc(b.startsAt))
      .limit(20);
  }

  async cancel(businessId: string, customerId: string, bookingId: string): Promise<boolean> {
    // O filtro por business_id + customer_id garante que ninguém cancela o horário de outra pessoa.
    const result = await this.db.execute(sql`
      WITH c AS (
        UPDATE bookings SET status = 'cancelled', cancelled_at = now()
        WHERE id = ${bookingId}::uuid AND business_id = ${businessId}
          AND customer_id = ${customerId}::uuid AND status = 'confirmed'
        RETURNING id, business_id
      )
      INSERT INTO outbox_events (business_id, type, payload)
      SELECT business_id, 'booking.cancelled', jsonb_build_object('bookingId', id) FROM c
      RETURNING id`);
    return rowsOf(result).length > 0;
  }
}

export class PostgresCustomers implements CustomerPort {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }
  async setName(customerId: string, name: string): Promise<void> {
    await this.db.update(schema.customers).set({ name }).where(eq(schema.customers.id, customerId));
  }
}

const PROFILE_TTL_MS = 60_000;

export class PostgresStore implements AppStore {
  private db: Db;
  private cache = new Map<string, { profile: BusinessProfile; at: number }>();
  constructor(db: Db) {
    this.db = db;
  }

  async loadProfile(businessId: string): Promise<BusinessProfile | null> {
    const hit = this.cache.get(businessId);
    if (hit && Date.now() - hit.at < PROFILE_TTL_MS) return hit.profile;
    const [row] = await this.db
      .select({ profile: schema.businesses.profile })
      .from(schema.businesses)
      .where(eq(schema.businesses.id, businessId));
    if (!row) return null;
    const profile = parseProfile(row.profile);
    this.cache.set(businessId, { profile, at: Date.now() });
    return profile;
  }

  async markProcessed(businessId: string, channel: Channel, messageId: string): Promise<boolean> {
    const rows = await this.db
      .insert(schema.processedMessages)
      .values({ businessId, channel, externalMessageId: messageId })
      .onConflictDoNothing()
      .returning({ id: schema.processedMessages.externalMessageId });
    return rows.length > 0;
  }

  async upsertCustomer(businessId: string, channel: Channel, externalId: string): Promise<Customer> {
    const c = schema.customers;
    const [row] = await this.db
      .insert(c)
      .values({ businessId, channel, externalId })
      .onConflictDoUpdate({ target: [c.businessId, c.channel, c.externalId], set: { channel } })
      .returning({ id: c.id, name: c.name });
    if (!row) throw new Error("customer_upsert_failed");
    return { id: row.id, name: row.name };
  }

  async loadConversation(customerId: string) {
    const [row] = await this.db
      .select({ state: schema.conversations.state, version: schema.conversations.version })
      .from(schema.conversations)
      .where(eq(schema.conversations.customerId, customerId));
    return row ?? null;
  }

  async saveConversation(customerId: string, state: unknown, expectedVersion: number | null): Promise<number | null> {
    const t = schema.conversations;
    if (expectedVersion === null) {
      const rows = await this.db
        .insert(t)
        .values({ customerId, state })
        .onConflictDoNothing()
        .returning({ v: t.version });
      return rows[0]?.v ?? null;
    }
    const rows = await this.db
      .update(t)
      .set({ state, version: sql`${t.version} + 1`, updatedAt: new Date() })
      .where(and(eq(t.customerId, customerId), eq(t.version, expectedVersion)))
      .returning({ v: t.version });
    return rows[0]?.v ?? null;
  }

  async hit(key: string, windowStart: Date, limit: number): Promise<boolean> {
    const t = schema.rateCounters;
    const [row] = await this.db
      .insert(t)
      .values({ key, windowStart, count: 1 })
      .onConflictDoUpdate({ target: [t.key, t.windowStart], set: { count: sql`${t.count} + 1` } })
      .returning({ count: t.count });
    return (row?.count ?? Number.POSITIVE_INFINITY) <= limit;
  }
}
