import { sql } from "drizzle-orm";
import {
  bigserial,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Schema multi-negócio desde o início: toda linha pertence a um negócio,
 * e toda consulta de cliente filtra por business_id + customer_id.
 * A restrição anti-sobreposição (EXCLUDE) está na migração SQL,
 * porque o Drizzle não a declara.
 */

export const businesses = pgTable("businesses", {
  id: text("id").primaryKey(),
  profile: jsonb("profile").notNull(), // validado por parseProfile ao ler
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: text("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(), // 'web' | 'telegram'
    externalId: text("external_id").notNull(), // id do usuário no canal
    name: text("name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("customers_identity_uq").on(t.businessId, t.channel, t.externalId),
    check("customers_channel_ck", sql`${t.channel} in ('web', 'telegram')`),
  ],
);

export const conversations = pgTable("conversations", {
  customerId: uuid("customer_id").primaryKey().references(() => customers.id, { onDelete: "cascade" }),
  state: jsonb("state").notNull(),
  // Concorrência otimista: duas mensagens simultâneas não sobrescrevem o estado uma da outra.
  version: integer("version").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey(),
    businessId: text("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    serviceId: text("service_id").notNull(),
    professionalId: text("professional_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    blockedUntil: timestamp("blocked_until", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("confirmed"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [
    check("bookings_status_ck", sql`${t.status} in ('confirmed', 'cancelled')`),
    check("bookings_time_ck", sql`${t.startsAt} < ${t.endsAt} and ${t.endsAt} <= ${t.blockedUntil}`),
    index("bookings_customer_idx").on(t.businessId, t.customerId, t.startsAt),
    index("bookings_day_idx").on(t.businessId, t.startsAt),
  ],
);

/** Idempotência: cada mensagem de canal é processada uma única vez. */
export const processedMessages = pgTable(
  "processed_messages",
  {
    businessId: text("business_id").notNull(),
    channel: text("channel").notNull(),
    externalMessageId: text("external_message_id").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.businessId, t.channel, t.externalMessageId] })],
);

/**
 * Outbox: eventos de domínio gravados na mesma instrução do agendamento.
 * Um trabalhador futuro os entrega (ex.: Google Agenda) sem travar o atendimento.
 */
export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    businessId: text("business_id").notNull(),
    type: text("type").notNull(), // 'booking.created' | 'booking.cancelled'
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
  },
  (t) => [index("outbox_pending_idx").on(t.createdAt).where(sql`${t.processedAt} is null`)],
);

/** Contadores por janela de tempo (limite de mensagens e de chamadas à IA). */
export const rateCounters = pgTable(
  "rate_counters",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
