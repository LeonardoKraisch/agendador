import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";
import type { Deps } from "../application/handle-incoming.ts";
import { createAiInterpreter } from "../infra/ai/interpreter.ts";
import { createDb, PostgresBookings, PostgresCustomers, PostgresStore } from "../infra/postgres.ts";
import { env } from "./env.ts";

/** Log estruturado, sem texto de cliente nem dados pessoais. */
export const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ event, ...data }));

let deps: Deps | undefined;

/** Monta as dependências uma vez por instância (reaproveitadas entre requisições). */
export function getDeps(): Deps {
  if (deps) return deps;
  const e = env();
  const db = createDb(e.DATABASE_URL);

  const models: LanguageModel[] = [];
  if (e.GOOGLE_GENERATIVE_AI_API_KEY) {
    models.push(createGoogleGenerativeAI({ apiKey: e.GOOGLE_GENERATIVE_AI_API_KEY })(e.AI_PRIMARY_MODEL));
  }
  if (e.GROQ_API_KEY) {
    models.push(createGroq({ apiKey: e.GROQ_API_KEY })(e.AI_FALLBACK_MODEL));
  }

  deps = {
    store: new PostgresStore(db),
    bookings: new PostgresBookings(db),
    customers: new PostgresCustomers(db),
    // Sem chave de IA configurada, o agente funciona só com menus.
    interpreter: models.length ? createAiInterpreter({ models, timeoutMs: e.AI_TIMEOUT_MS, log }) : undefined,
    clock: () => new Date(),
    log,
  };
  return deps;
}
