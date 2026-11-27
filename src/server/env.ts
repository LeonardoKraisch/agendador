import { z } from "zod";
import { DEFAULT_FALLBACK_MODEL, DEFAULT_PRIMARY_MODEL } from "../infra/ai/models.ts";

/** Configuração validada na inicialização: falta ou erro = falha rápida e clara. */
const EnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  /** Segredo para assinar o cookie de sessão do chat web (mínimo 32 caracteres). */
  SESSION_SECRET: z.string().min(32),
  /** Negócios que o chat web público pode atender (lista separada por vírgula). */
  WEB_BUSINESS_IDS: z.string().default("barbearia-centro,clinica-movimento"),

  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  AI_PRIMARY_MODEL: z.string().default(DEFAULT_PRIMARY_MODEL),
  AI_FALLBACK_MODEL: z.string().default(DEFAULT_FALLBACK_MODEL),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(20000).default(6000),

  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().min(24).optional(),
  TELEGRAM_BUSINESS_ID: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;
export function env(): Env {
  if (!cached) {
    // Variável vazia ("") conta como não definida: evita que um placeholder
    // em branco no .env quebre validações como min(24) ou o default.
    const defined = Object.fromEntries(
      Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ""),
    );
    const parsed = EnvSchema.safeParse(defined);
    if (!parsed.success) {
      // Só os nomes das variáveis com problema; nunca os valores.
      const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Configuração inválida: ${names}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export const webBusinessIds = (e: Env) =>
  e.WEB_BUSINESS_IDS.split(",").map((s) => s.trim()).filter(Boolean);
