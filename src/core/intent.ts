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
  timePreference: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("any") }),
      z.object({ kind: z.literal("period"), period: z.enum(["morning", "afternoon", "evening"]) }),
      z.object({ kind: z.literal("after"), time: hhmm }),
      z.object({ kind: z.literal("before"), time: hhmm }),
      z.object({ kind: z.literal("at"), time: hhmm }),
    ])
    .nullable(),
  professionalId: z.string().max(64).nullable(),
});
export type RawIntent = z.infer<typeof RawIntentSchema>;

export type Intent = {
  intent: RawIntent["intent"];
  serviceId?: string;
  date?: string;
  dateIssue?: "invalid" | "past" | "too_far" | "closed";
  timePreference?: TimePreference;
  professionalId?: string;
};

/**
 * Confere a saída do modelo contra o perfil real.
 * O modelo pode "alucinar" ou ser manipulado; aqui só sobrevive o que existe.
 */
export function validateIntent(raw: unknown, profile: BusinessProfile, now: Date): Intent | null {
  const parsed = RawIntentSchema.safeParse(raw);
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

  if (r.timePreference) out.timePreference = r.timePreference;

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
