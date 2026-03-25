import {
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  jsonb,
} from "drizzle-orm/pg-core";

export const customers = pgTable("customers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  // Adicionado .unique() para garantir que um mesmo número de WhatsApp não seja duplicado
  phone: text("phone").notNull().unique(),
  // Opcional, mas muito recomendado para métricas depois:
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const services = pgTable("services", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  durationInMinutes: integer("duration_in_minutes").notNull(),
});

export const sessions = pgTable("sessions", {
  phone: text("phone").primaryKey(),
  step: text("step").notNull(),
  data: jsonb("data"), // A nossa "mochila" que viaja entre as etapas
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
