import { z } from "zod";
import { type BusinessProfile, findService } from "./profile.ts";
import { checkDate, type TimePreference } from "./availability.ts";
import { isValidIsoDate } from "./time.ts";

/**
 * Contrato da IA. O modelo SÓ pode devolver este objeto; ele nunca escreve
 * mensagens para o cliente. Qualquer coisa fora do formato é descartada.
 */
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const RawIntentSchema = z.object({
  intent: z.enum(["book", "cancel", "my_bookings", "greeting", "help", "off_topic"]),
  serviceId: z.string().max(64).nullable(),
  date: z.string().max(10).nullable(),
  /**
   * Objeto plano (sem união aninhada): é o formato que todos os provedores aceitam em modo
   * estrito (o Groq recusa anyOf dentro de anyOf). As combinações válidas são conferidas em
   * validateIntent: "period" exige period; "after", "before" e "at" exigem time.
   */
  timePreference: z
    .object({
      kind: z.enum(["any", "period", "after", "before", "at"]),
      period: z.enum(["morning", "afternoon", "evening"]).nullable(),
      time: z.string().max(5).nullable(),
    })
    .nullable(),
  professionalId: z.string().max(64).nullable(),
});
export type RawIntent = z.infer<typeof RawIntentSchema>;

export type Intent = {
  intent: RawIntent["intent"];
  serviceId?: string;
  date?: string;
  dateIssue?: "invalid" | "past" | "too_far" | "closed";
  /** Data ambígua ("sexta que vem"): as leituras possíveis, para o cliente escolher. */
  dateOptions?: string[];
  timePreference?: TimePreference;
  professionalId?: string;
};

/**
 * Confere a saída do modelo contra o perfil real.
 * O modelo pode "alucinar" ou ser manipulado; aqui só sobrevive o que existe.
 */
/** Campos ausentes viram null (modelos e testes às vezes omitem period/time). */
function normalize(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const r = raw as Record<string, unknown>;
  const tp = r.timePreference;
  if (!tp || typeof tp !== "object") return raw;
  const t = tp as Record<string, unknown>;
  return { ...r, timePreference: { ...t, period: t.period ?? null, time: t.time ?? null } };
}

function toPreference(tp: NonNullable<RawIntent["timePreference"]>): TimePreference | undefined {
  switch (tp.kind) {
    case "any":
      return { kind: "any" };
    case "period":
      return tp.period ? { kind: "period", period: tp.period } : undefined;
    default:
      return tp.time && hhmm.safeParse(tp.time).success ? { kind: tp.kind, time: tp.time } : undefined;
  }
}

export function validateIntent(raw: unknown, profile: BusinessProfile, now: Date): Intent | null {
  const parsed = RawIntentSchema.safeParse(normalize(raw));
  if (!parsed.success) return null;
  const r = parsed.data;
  const out: Intent = { intent: r.intent };

  if (r.serviceId && findService(profile, r.serviceId)) out.serviceId = r.serviceId;

  if (r.professionalId) {
    const pro = profile.professionals.find((p) => p.id === r.professionalId);
    const service = out.serviceId ? findService(profile, out.serviceId) : undefined;
    // Profissional só vale se existir e fizer o serviço escolhido (quando houver).
    if (pro && (!service || service.professionalIds.includes(pro.id))) out.professionalId = pro.id;
  }

  if (r.date) {
    if (!isValidIsoDate(r.date)) out.dateIssue = "invalid";
    else {
      const check = checkDate(profile, r.date, now);
      if (check.ok) out.date = r.date;
      else out.dateIssue = check.reason;
    }
  }

  if (r.timePreference) {
    // Combinação impossível ("at" sem hora, "25:99"): a saída inteira é descartada.
    const pref = toPreference(r.timePreference);
    if (!pref) return null;
    out.timePreference = pref;
  }

  // Intenções que não são de agendamento não carregam dados de agendamento.
  if (out.intent !== "book") {
    delete out.serviceId;
    delete out.date;
    delete out.timePreference;
    delete out.professionalId;
    delete out.dateIssue;
  }
  return out;
}
