import { z } from "zod";

/**
 * Perfil do negócio: tudo o que muda de um cliente para outro.
 * Nenhuma regra de negócio fica fixa no código; ela vem daqui.
 */

const slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "use letras minúsculas, números e hífen");

const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use o formato HH:MM");

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "use o formato AAAA-MM-DD");

export const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

const interval = z
  .object({ open: time, close: time })
  .refine((i) => toMinutes(i.open) < toMinutes(i.close), {
    message: "o horário de abertura precisa ser antes do fechamento",
  });

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Horários por dia da semana. Lista vazia = fechado. */
const weeklyHours = z.object({
  sun: z.array(interval).default([]),
  mon: z.array(interval).default([]),
  tue: z.array(interval).default([]),
  wed: z.array(interval).default([]),
  thu: z.array(interval).default([]),
  fri: z.array(interval).default([]),
  sat: z.array(interval).default([]),
});

const professional = z.object({
  id: slug,
  name: z.string().min(1).max(60),
  /** Se ausente, o profissional segue o horário do negócio. */
  hours: weeklyHours.optional(),
});

const service = z.object({
  id: slug,
  name: z.string().min(1).max(60),
  durationMinutes: z.number().int().min(5).max(8 * 60),
  /** Tempo bloqueado depois do atendimento (limpeza, preparo). */
  bufferMinutes: z.number().int().min(0).max(120).default(0),
  priceCents: z.number().int().min(0),
  professionalIds: z.array(slug).min(1),
});

export const BusinessProfileSchema = z
  .object({
    id: slug,
    name: z.string().min(1).max(80),
    /** Fuso IANA, ex.: America/Sao_Paulo */
    timezone: z.string().min(1),
    locale: z.enum(["pt-BR", "en"]),
    currency: z.string().length(3).default("BRL"),
    /** Exemplo de pedido em texto livre mostrado ao cliente, ex.: "corte amanhã à tarde". */
    exampleRequest: z.string().min(3).max(60).optional(),
    hours: weeklyHours,
    closedDates: z.array(isoDate).default([]),
    slotStepMinutes: z.number().int().min(5).max(120).default(30),
    services: z.array(service).min(1).max(50),
    professionals: z.array(professional).min(1).max(50),
    rules: z.object({
      minNoticeMinutes: z.number().int().min(0).max(7 * 24 * 60).default(60),
      maxDaysAhead: z.number().int().min(1).max(180).default(30),
      cancelUntilHoursBefore: z.number().int().min(0).max(168).default(2),
    }),
    channels: z
      .object({ web: z.boolean().default(true), telegram: z.boolean().default(false) })
      .default({ web: true, telegram: false }),
  })
  .superRefine((p, ctx) => {
    // O fuso precisa existir de verdade.
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: p.timezone });
    } catch {
      ctx.addIssue({ code: "custom", path: ["timezone"], message: "fuso horário inválido" });
    }
    const unique = (ids: string[], path: string) => {
      const seen = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) ctx.addIssue({ code: "custom", path: [path], message: `id repetido: ${id}` });
        seen.add(id);
      }
    };
    unique(p.services.map((s) => s.id), "services");
    unique(p.professionals.map((s) => s.id), "professionals");
    const pros = new Set(p.professionals.map((x) => x.id));
    p.services.forEach((s, i) =>
      s.professionalIds.forEach((pid) => {
        if (!pros.has(pid)) {
          ctx.addIssue({
            code: "custom",
            path: ["services", i, "professionalIds"],
            message: `profissional inexistente: ${pid}`,
          });
        }
      }),
    );
  });

export type BusinessProfile = z.infer<typeof BusinessProfileSchema>;
export type Service = BusinessProfile["services"][number];
export type Professional = BusinessProfile["professionals"][number];
export type Interval = { open: string; close: string };

/** Valida um perfil vindo de arquivo ou banco. Lança erro legível se inválido. */
export function parseProfile(input: unknown): BusinessProfile {
  const result = BusinessProfileSchema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`)
      .join("; ");
    throw new Error(`Perfil de negócio inválido: ${details}`);
  }
  return result.data;
}

export function findService(profile: BusinessProfile, id: string): Service | undefined {
  return profile.services.find((s) => s.id === id);
}
