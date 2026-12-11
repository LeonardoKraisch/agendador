import { z } from "zod";
import {
  computeSlots,
  disambiguatePreference,
  filterByPreference,
  openingMinute,
  toBusinessHour,
  upcomingOpenDates,
  type TimePreference,
} from "./availability.ts";
import { type Intent, validateIntent } from "./intent.ts";
import { type BusinessProfile, findService, toMinutes } from "./profile.ts";
import { type Ports, SlotTakenError } from "./ports.ts";
import { type OutgoingMessage, type Reply, render } from "./replies.ts";
import { interpretByRules, lexiconFor } from "./rules.ts";
import { localDate, localTime } from "./time.ts";

export const MAX_INPUT_CHARS = 500;
const MAX_SLOTS_SHOWN = 12;
const DATES_SHOWN = 7;

const timePref = z.custom<TimePreference>((v) => typeof v === "object" && v !== null && "kind" in v);

/** Estado da conversa, validado ao ler do banco: um estado corrompido volta para "idle". */
export const ConversationStateSchema = z.discriminatedUnion("step", [
  z.object({ step: z.literal("idle") }),
  z.object({ step: z.literal("awaiting_name") }),
  z.object({
    step: z.literal("awaiting_service"),
    date: z.string().optional(),
    /** Data ambígua ainda por decidir (escolhida depois do serviço). */
    dateOptions: z.array(z.string()).max(2).optional(),
    timePreference: timePref.optional(),
  }),
  z.object({
    step: z.literal("awaiting_date"),
    serviceId: z.string(),
    professionalId: z.string().optional(),
    timePreference: timePref.optional(),
    dates: z.array(z.string()).max(DATES_SHOWN),
  }),
  z.object({
    step: z.literal("awaiting_slot"),
    serviceId: z.string(),
    date: z.string(),
    professionalId: z.string().optional(),
    slots: z
      .array(z.object({ start: z.string(), professionalId: z.string() }))
      .max(MAX_SLOTS_SHOWN),
  }),
  z.object({
    step: z.literal("awaiting_confirmation"),
    serviceId: z.string(),
    date: z.string(),
    start: z.string(),
    professionalId: z.string(),
  }),
  z.object({
    step: z.literal("awaiting_cancel_choice"),
    bookings: z
      .array(z.object({ id: z.string(), start: z.string(), serviceId: z.string() }))
      .max(20),
  }),
]);
export type ConversationState = z.infer<typeof ConversationStateSchema>;

export function parseState(raw: unknown): ConversationState {
  const r = ConversationStateSchema.safeParse(raw);
  return r.success ? r.data : { step: "idle" };
}

export type Customer = { id: string; name: string | null };

/**
 * Rastro de uma mensagem, para a demonstração "por dentro" do agente. Só descreve o que
 * aconteceu; nunca muda a decisão. Contém a frase do próprio visitante e as leituras,
 * nunca o prompt nem dados de outros clientes.
 */
export type TurnTrace = {
  /** "fixed": comando, botão ou horário lido por regra fixa, sem IA. "interpreted": passou por IA + regras. */
  path?: "fixed" | "interpreted";
  rules?: Intent | null;
  /** Saída crua do modelo (antes da validação), ou o motivo da falha. */
  ai?: unknown;
  aiError?: string;
  /** Leitura validada da IA (o que sobreviveu ao contrato e ao catálogo). */
  aiValidated?: Intent | null;
  final?: Intent | null;
  /** Onde as regras discordaram da IA, em palavras. */
  corrections: string[];
};
export type TurnResult = { state: ConversationState; messages: OutgoingMessage[] };

/** Normaliza para comparar comandos: minúsculas e sem acentos. */
const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();

const RESET = new Set(["0", "menu", "reiniciar", "recomecar", "reset", "/start", "start", "restart", "start over"]);
const CANCEL = new Set(["cancelar", "/cancelar", "cancel", "/cancel"]);
const YES = new Set(["1", "sim", "s", "confirmar", "confirmo", "yes", "y", "ok", "sure", "yep", "yeah", "confirm"]);
const NO = new Set(["2", "nao", "n", "no", "nope"]);

/**
 * Resposta à confirmação, lida por regra: "pode confirmar", "fechado", "sim por favor" → sim;
 * "não, prefiro mais tarde" → mais tarde. Negação sempre vence ("não pode" não é sim).
 */
function confirmationAnswer(cmd: string): "yes" | "no" | "later" | "earlier" | null {
  if (YES.has(cmd)) return "yes";
  const negative = /^(nao|n|no|nope|melhor nao)\b/.test(cmd) || /\b(nao|not|don'?t)\b/.test(cmd);
  if (/\b(mais tarde|later)\b/.test(cmd)) return "later";
  if (/\b(mais cedo|earlier)\b/.test(cmd)) return "earlier";
  if (NO.has(cmd) || negative) return "no";
  // "Ok, mas às 16h" não é um sim: com número ou ressalva, vai para a leitura completa.
  if (/^(sim|pode|confirm|ok|okay|beleza|blz|fechado|isso|claro|perfeito|certo|bora|show|yes|sure|yeah|yep|go ahead|sounds good|please|book it)\b/.test(cmd)
      && !/\d|\b(mas|porem|outr[oa]|dia|hora|horario|but|other|another|different|day|time)\b/.test(cmd)) return "yes";
  return null;
}

/** "15:00" + 1 → "15:01" (para "depois do horário proposto"). */
const addMinutes = (hhmm: string, n: number) => {
  const total = toMinutes(hhmm) + n;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};
const MY_BOOKINGS = new Set(["meus horarios", "meus agendamentos", "my bookings", "my appointments", "/agendamentos", "/bookings"]);
const HELP = new Set(["ajuda", "help", "/help", "/ajuda"]);

/** Nome: letras (com acento), espaço, apóstrofo e hífen; 2 a 60 caracteres. */
export function sanitizeName(text: string): string | null {
  const n = text.replace(/\s+/g, " ").trim();
  if (n.length < 2 || n.length > 60) return null;
  if (!/^[\p{L}][\p{L}' -]*$/u.test(n)) return null;
  return n
    .split(" ")
    .map((w) => (w ? w[0]!.toLocaleUpperCase() + w.slice(1) : w))
    .join(" ");
}

const pickIndex = (text: string, length: number): number | null => {
  if (!/^\d{1,2}$/.test(text)) return null;
  const i = Number(text) - 1;
  return i >= 0 && i < length ? i : null;
};

/**
 * Processa uma mensagem do cliente.
 * Determinístico nas escolhas numeradas; a IA só entra para texto livre,
 * e o que ela devolve passa por validateIntent antes de qualquer uso.
 */
export async function handleMessage(params: {
  profile: BusinessProfile;
  ports: Ports;
  customer: Customer;
  state: ConversationState;
  text: string;
  /** Opcional: preenchido com o rastro desta mensagem (demonstração). */
  trace?: TurnTrace;
}): Promise<TurnResult> {
  const { profile, ports, customer } = params;
  const trace = params.trace;
  if (trace) trace.path = "fixed";
  let state = params.state;
  const now = ports.clock();
  const out: Reply[] = [];
  const say = (r: Reply) => out.push(r);
  const done = (next: ConversationState): TurnResult => ({
    state: next,
    messages: out.map((r) => render(profile, r)),
  });

  const text = params.text.replace(/\s+/g, " ").trim();
  if (text.length === 0) return done(state);
  if (text.length > MAX_INPUT_CHARS) {
    say({ key: "too_long", max: MAX_INPUT_CHARS });
    return done(state);
  }
  const cmd = fold(text);

  // ---------- helpers que encadeiam etapas ----------

  const serviceMenu = (extra?: { date?: string; dateOptions?: string[]; timePreference?: TimePreference }) => {
    say({ key: "service_menu", name: customer.name ?? undefined });
    return done({ step: "awaiting_service", ...extra });
  };

  const askDate = (serviceId: string, extra?: { professionalId?: string; timePreference?: TimePreference }) => {
    const dates = upcomingOpenDates(profile, now, DATES_SHOWN);
    say({ key: "ask_date", serviceId, dates });
    return done({ step: "awaiting_date", serviceId, dates, ...extra });
  };

  /** Pergunta qual das datas possíveis o cliente quis dizer. */
  const chooseDate = (
    serviceId: string,
    dates: string[],
    extra?: { professionalId?: string; timePreference?: TimePreference },
  ) => {
    say({ key: "which_date", serviceId, dates });
    return done({ step: "awaiting_date", serviceId, dates, ...extra });
  };

  const showSlots = async (
    serviceId: string,
    date: string,
    opts: { professionalId?: string; timePreference?: TimePreference } = {},
  ): Promise<TurnResult> => {
    const busy = await ports.bookings.busyBlocks(profile, date);
    const all = computeSlots({ profile, serviceId, date, busy, now, professionalId: opts.professionalId });
    if (all.length === 0) {
      say({ key: "no_slots", date });
      return askDate(serviceId, opts);
    }
    let shown = all;
    if (opts.timePreference) {
      const pref = disambiguatePreference(opts.timePreference, openingMinute(profile, date));
      const filtered = filterByPreference(all, pref, profile.timezone, localTime);
      if (pref.kind === "at" && filtered.length === 1) {
        // Pediu um horário exato e ele está livre: vai direto para a confirmação.
        const slot = filtered[0]!;
        const professionalId = opts.professionalId ?? slot.professionalIds[0]!;
        say({ key: "confirm", serviceId, start: slot.start.toISOString(), professionalId });
        return done({ step: "awaiting_confirmation", serviceId, date, start: slot.start.toISOString(), professionalId });
      }
      if (filtered.length > 0) shown = filtered;
      else if (pref.kind === "at") {
        // Horário exato indisponível: mostra os mais próximos (até 1h30 antes ou depois).
        const target = toMinutes(pref.time);
        const near = all.filter((x) => Math.abs(toMinutes(localTime(x.start, profile.timezone)) - target) <= 90);
        say({ key: "time_unavailable", date, time: pref.time });
        if (near.length > 0) shown = near;
      } else say({ key: "no_slots_in_period", date });
    }
    const more = shown.length > MAX_SLOTS_SHOWN;
    shown = shown.slice(0, MAX_SLOTS_SHOWN);
    const slots = shown.map((s) => ({
      start: s.start.toISOString(),
      // Sem preferência de profissional: o primeiro disponível naquele horário.
      professionalId: opts.professionalId ?? s.professionalIds[0]!,
    }));
    say({ key: "slot_menu", date, starts: slots.map((s) => s.start), more });
    return done({ step: "awaiting_slot", serviceId, date, professionalId: opts.professionalId, slots });
  };

  const startCancel = async (): Promise<TurnResult> => {
    const list = await ports.bookings.upcoming(profile.id, customer.id, now);
    if (list.length === 0) {
      say({ key: "no_bookings" });
      return done({ step: "idle" });
    }
    const bookings = list.slice(0, 20).map((b) => ({
      id: b.id,
      start: b.start.toISOString(),
      serviceId: b.serviceId,
    }));
    say({ key: "cancel_menu", bookings });
    return done({ step: "awaiting_cancel_choice", bookings });
  };

  const listBookings = async (): Promise<TurnResult> => {
    const list = await ports.bookings.upcoming(profile.id, customer.id, now);
    if (list.length === 0) say({ key: "no_bookings" });
    else
      say({
        key: "bookings_list",
        bookings: list.map((b) => ({
          serviceId: b.serviceId,
          start: b.start.toISOString(),
          professionalId: b.professionalId,
        })),
      });
    return done({ step: "idle" });
  };

  /** Chama a IA, se houver, e valida a saída. Qualquer falha vira null. */
  /**
   * IA + regras. As regras só leem padrões inequívocos ("amanhã", "24/12", "às 15h",
   * nomes de serviço). Elas assumem se a IA falhar e completam o que a IA deixar em branco.
   */
  const interpret = async (): Promise<Intent | null> => {
    const final = await combine();
    if (trace) trace.final = final;
    return final;
  };

  const combine = async (): Promise<Intent | null> => {
    const rules = interpretByRules(cmd, profile, now);
    // "Às 6" numa barbearia que abre às 9h já vira 18h aqui, para o rastro e a comparação
    // com a IA mostrarem o valor final (e não 06:00 corrigido depois).
    if (rules?.timePreference) {
      const day = rules.date ?? localDate(now, profile.timezone);
      rules.timePreference = disambiguatePreference(rules.timePreference, openingMinute(profile, day));
    }
    let ai: Intent | null = null;
    if (trace) {
      trace.path = "interpreted";
      trace.rules = rules;
    }
    if (ports.interpreter) {
      try {
        const raw = await ports.interpreter.interpret({ text, profile, now });
        ai = validateIntent(raw, profile, now);
        if (trace) {
          trace.ai = raw;
          trace.aiValidated = ai;
          if (!ai) trace.corrections.push("ai_output_rejected");
        }
      } catch (error) {
        ai = null;
        if (trace) trace.aiError = error instanceof Error ? error.message.slice(0, 80) : "unknown";
      }
    } else if (trace) trace.aiError = "no_model";
    if (!ai) {
      if (trace && rules) trace.corrections.push("rules_only");
      return rules;
    }
    if (!rules) return ai;
    // Pedido de serviço lido como conversa ("corte ontem" → off_topic): vale a leitura de agendamento.
    if ((ai.intent === "off_topic" || ai.intent === "greeting") && rules.serviceId) {
      trace?.corrections.push(`intent:${ai.intent}→book`);
      return rules;
    }
    if (ai.intent !== "book") return ai;
    const merged: Intent = { ...ai };
    merged.serviceId ??= rules.serviceId;
    merged.professionalId ??= rules.professionalId;
    // Data escrita de forma explícita ("sexta", "amanhã", "24/12") é calculada, não adivinhada:
    // a regra vence a IA (modelos às vezes erram o dia da semana).
    if (rules.date || rules.dateIssue || rules.dateOptions) {
      if (trace) {
        const said = ai.date ?? ai.dateIssue ?? "—";
        const now_ = rules.dateOptions ? rules.dateOptions.join("|") : (rules.date ?? rules.dateIssue ?? "—");
        if (said !== now_) trace.corrections.push(`date:${said}→${now_}`);
      }
      delete merged.date;
      delete merged.dateIssue;
      if (rules.date) merged.date = rules.date;
      if (rules.dateIssue) merged.dateIssue = rules.dateIssue;
      // Data ambígua: em vez de a IA escolher uma das leituras, o cliente escolhe.
      if (rules.dateOptions) merged.dateOptions = rules.dateOptions;
    }
    // Hora com número ("às 15h", "depois das 3") também; períodos ("de manhã") ficam com a IA.
    const clock = rules.timePreference && rules.timePreference.kind !== "period" && rules.timePreference.kind !== "any";
    if (clock) {
      // Compara tipo e hora: "depois das 15h" → "às 15h" também é correção.
      const show = (p?: TimePreference) => (p ? ("time" in p ? `${p.kind} ${p.time}` : p.kind) : undefined);
      const a = show(ai.timePreference);
      const r = show(rules.timePreference);
      if (trace && a !== r) trace.corrections.push(`time:${a ?? "—"}→${r}`);
      merged.timePreference = rules.timePreference;
    }
    else merged.timePreference ??= rules.timePreference;
    return merged;
  };

  /** Aplica uma intenção já validada, aproveitando o que o estado atual já sabe. */
  const applyIntent = async (
    intent: Intent | null,
    base: { serviceId?: string; date?: string; timePreference?: TimePreference; professionalId?: string },
    fallback: () => TurnResult | Promise<TurnResult>,
  ): Promise<TurnResult> => {
    if (!intent) {
      say({ key: "didnt_understand" });
      return fallback();
    }
    switch (intent.intent) {
      case "off_topic":
        say({ key: "off_topic" });
        return fallback();
      case "greeting":
      case "help":
        if (intent.intent === "help") say({ key: "help" });
        return serviceMenu();
      case "my_bookings":
        return listBookings();
      case "cancel":
        return startCancel();
      case "book": {
        const serviceId = intent.serviceId ?? base.serviceId;
        const timePreference = intent.timePreference ?? base.timePreference;
        const professionalId = intent.professionalId ?? base.professionalId;
        if (intent.dateIssue) say({ key: "date_issue", reason: intent.dateIssue });
        const dateOptions = intent.dateOptions;
        const date = intent.dateIssue || dateOptions ? undefined : (intent.date ?? base.date);
        if (!serviceId) return serviceMenu({ date, dateOptions, timePreference });
        if (dateOptions) return chooseDate(serviceId, dateOptions, { professionalId, timePreference });
        if (!date) return askDate(serviceId, { professionalId, timePreference });
        return showSlots(serviceId, date, { professionalId, timePreference });
      }
    }
  };

  // ---------- comandos globais ----------

  if (RESET.has(cmd)) {
    if (!customer.name) {
      say({ key: "welcome_new" });
      return done({ step: "awaiting_name" });
    }
    if (cmd !== "/start") say({ key: "reset" });
    return serviceMenu();
  }
  if (HELP.has(cmd)) {
    say({ key: "help" });
    return done(state);
  }
  if (state.step !== "awaiting_confirmation" && CANCEL.has(cmd)) return startCancel();
  if (MY_BOOKINGS.has(cmd)) return listBookings();

  // Cliente novo: o nome vem antes de tudo.
  if (!customer.name && state.step !== "awaiting_name") {
    say({ key: "welcome_new" });
    return done({ step: "awaiting_name" });
  }

  // ---------- etapas ----------

  switch (state.step) {
    case "idle": {
      const idx = pickIndex(cmd, profile.services.length);
      if (idx !== null) return askDate(profile.services[idx]!.id);
      const intent = await interpret();
      if (!intent) return serviceMenu();
      return applyIntent(intent, {}, () => serviceMenu());
    }

    case "awaiting_name": {
      const name = sanitizeName(text);
      if (!name) {
        say({ key: "invalid_name" });
        return done(state);
      }
      await ports.customers.setName(customer.id, name);
      customer.name = name;
      return serviceMenu();
    }

    case "awaiting_service": {
      const idx = pickIndex(cmd, profile.services.length);
      if (idx !== null) {
        const serviceId = profile.services[idx]!.id;
        if (state.dateOptions?.length) return chooseDate(serviceId, state.dateOptions, { timePreference: state.timePreference });
        if (state.date) return showSlots(serviceId, state.date, { timePreference: state.timePreference });
        return askDate(serviceId, { timePreference: state.timePreference });
      }
      const s = state;
      const intent = await interpret();
      // Escolheu o serviço por texto e havia data ambígua pendente: pergunta qual.
      if (intent?.intent === "book" && intent.serviceId && s.dateOptions?.length && !intent.date && !intent.dateOptions) {
        intent.dateOptions = s.dateOptions;
      }
      return applyIntent(intent, { date: s.date, timePreference: s.timePreference }, () =>
        serviceMenu({ date: s.date, dateOptions: s.dateOptions, timePreference: s.timePreference }),
      );
    }

    case "awaiting_date": {
      const s = state;
      const idx = pickIndex(cmd, s.dates.length);
      if (idx !== null) {
        return showSlots(s.serviceId, s.dates[idx]!, {
          professionalId: s.professionalId,
          timePreference: s.timePreference,
        });
      }
      return applyIntent(
        await interpret(),
        { serviceId: s.serviceId, timePreference: s.timePreference, professionalId: s.professionalId },
        // Repete a mesma pergunta: se eram as duas datas de "sexta que vem", continuam as duas.
        () =>
          s.dates.length === 2
            ? chooseDate(s.serviceId, s.dates, { professionalId: s.professionalId, timePreference: s.timePreference })
            : askDate(s.serviceId, { professionalId: s.professionalId, timePreference: s.timePreference }),
      );
    }

    case "awaiting_slot": {
      const s = state;
      // Horário escrito ("18", "às 6", "18h30") ou valor do botão ("18:00"): regra fixa, sem IA.
      // Número solto aqui é sempre hora: a lista não mostra posições.
      const written = lexiconFor(profile).clock(cmd);
      let slot: { start: string; professionalId: string } | undefined;
      if (written) {
        const wanted = toBusinessHour(written, openingMinute(profile, s.date));
        const at = (iso: string) => localTime(new Date(iso), profile.timezone) === wanted;
        slot = s.slots.find((x) => at(x.start));
        if (!slot) {
          // A lista mostra só os primeiros horários; o digitado pode estar livre mais tarde no dia.
          const busy = await ports.bookings.busyBlocks(profile, s.date);
          const free = computeSlots({ profile, serviceId: s.serviceId, date: s.date, busy, now, professionalId: s.professionalId })
            .find((x) => at(x.start.toISOString()));
          if (free) slot = { start: free.start.toISOString(), professionalId: s.professionalId ?? free.professionalIds[0]! };
        }
        if (!slot) {
          say({ key: "time_unavailable", date: s.date, time: wanted });
          say({ key: "slot_menu", date: s.date, starts: s.slots.map((x) => x.start) });
          return done(s);
        }
      }
      if (slot) {
        say({ key: "confirm", serviceId: s.serviceId, start: slot.start, professionalId: slot.professionalId });
        return done({
          step: "awaiting_confirmation",
          serviceId: s.serviceId,
          date: s.date,
          start: slot.start,
          professionalId: slot.professionalId,
        });
      }
      return applyIntent(
        await interpret(),
        { serviceId: s.serviceId, date: s.date, professionalId: s.professionalId },
        () => {
          say({ key: "slot_menu", date: s.date, starts: s.slots.map((x) => x.start) });
          return done(s);
        },
      );
    }

    case "awaiting_confirmation": {
      const s = state;
      const answer = confirmationAnswer(cmd);
      if (answer === "yes") {
        const service = findService(profile, s.serviceId);
        if (!service) return serviceMenu();
        const start = new Date(s.start);
        const end = new Date(start.getTime() + service.durationMinutes * 60000);
        const blockedUntil = new Date(end.getTime() + service.bufferMinutes * 60000);
        // O horário pode ter passado da antecedência mínima enquanto o cliente decidia.
        if (start.getTime() < now.getTime() + profile.rules.minNoticeMinutes * 60000) {
          say({ key: "slot_taken" });
          return showSlots(s.serviceId, s.date, { professionalId: s.professionalId });
        }
        try {
          await ports.bookings.create({
            businessId: profile.id,
            customerId: customer.id,
            serviceId: s.serviceId,
            professionalId: s.professionalId,
            start,
            end,
            blockedUntil,
          });
        } catch (e) {
          if (e instanceof SlotTakenError) {
            say({ key: "slot_taken" });
            return showSlots(s.serviceId, s.date);
          }
          throw e;
        }
        say({ key: "booked", serviceId: s.serviceId, start: s.start, professionalId: s.professionalId });
        return done({ step: "idle" });
      }
      const proposed = localTime(new Date(s.start), profile.timezone);
      if (answer === "later" || answer === "earlier") {
        // "Não, prefiro mais tarde": volta aos horários do mesmo dia, depois/antes do proposto.
        const timePreference: TimePreference =
          answer === "later" ? { kind: "after", time: addMinutes(proposed, 1) } : { kind: "before", time: proposed };
        return showSlots(s.serviceId, s.date, { timePreference });
      }
      if (answer === "no" && NO.has(cmd)) {
        say({ key: "booking_aborted" });
        return done({ step: "idle" });
      }
      if (CANCEL.has(cmd)) {
        say({ key: "booking_aborted" });
        return done({ step: "idle" });
      }
      // Outra coisa ("na verdade às 16h", "e na sexta?", "quais são meus horários?"): IA + regras,
      // mantendo serviço e dia da proposta como base.
      const intent = await interpret();
      if (intent?.intent === "book" && (intent.date || intent.timePreference || intent.serviceId || intent.professionalId)) {
        return applyIntent(intent, { serviceId: s.serviceId, date: s.date, professionalId: undefined }, () => done(s));
      }
      if (intent?.intent === "my_bookings" || intent?.intent === "cancel") {
        if (intent.intent === "my_bookings") await listBookings();
        else say({ key: "booking_aborted" });
        if (intent.intent === "cancel") return done({ step: "idle" });
      } else if (answer === "no") {
        say({ key: "booking_aborted" });
        return done({ step: "idle" });
      } else if (intent?.intent === "off_topic") {
        // Fora do assunto no meio da confirmação: avisa e repete a pergunta, sem mudar nada.
        say({ key: "off_topic" });
      }
      say({ key: "confirm", serviceId: s.serviceId, start: s.start, professionalId: s.professionalId });
      return done(s);
    }

    case "awaiting_cancel_choice": {
      const s = state;
      const idx = pickIndex(cmd, s.bookings.length);
      if (idx === null) {
        say({ key: "invalid_option" });
        say({ key: "cancel_menu", bookings: s.bookings });
        return done(s);
      }
      const b = s.bookings[idx]!;
      const hoursLeft = (new Date(b.start).getTime() - now.getTime()) / 3600000;
      if (hoursLeft < profile.rules.cancelUntilHoursBefore) {
        say({ key: "cancel_too_late", hours: profile.rules.cancelUntilHoursBefore });
        return done({ step: "idle" });
      }
      const ok = await ports.bookings.cancel(profile.id, customer.id, b.id);
      say(ok ? { key: "cancelled", start: b.start } : { key: "no_bookings" });
      return done({ step: "idle" });
    }
  }
}
