import { handleMessage, parseState, type Customer, type TurnTrace } from "../core/conversation.ts";
import type { BusinessProfile } from "../core/profile.ts";
import type { BookingPort, CustomerPort, InterpreterPort } from "../core/ports.ts";
import { type OutgoingMessage, render } from "../core/replies.ts";

export type Channel = "web" | "telegram";

/** O que a aplicação precisa do armazenamento (Postgres em produção, memória nos testes). */
export interface AppStore {
  loadProfile(businessId: string): Promise<BusinessProfile | null>;
  /** true na primeira vez que a mensagem é vista; false se for repetida. */
  markProcessed(businessId: string, channel: Channel, messageId: string): Promise<boolean>;
  upsertCustomer(businessId: string, channel: Channel, externalId: string): Promise<Customer>;
  loadConversation(customerId: string): Promise<{ state: unknown; version: number } | null>;
  /** Grava se a versão bater e devolve a nova versão; null se outra mensagem gravou antes. */
  saveConversation(customerId: string, state: unknown, expectedVersion: number | null): Promise<number | null>;
  /** Conta um uso na janela; true se ainda está dentro do limite. */
  hit(key: string, windowStart: Date, limit: number): Promise<boolean>;
}

export type Limits = {
  messagesPerMinutePerCustomer: number;
  aiCallsPerDayPerCustomer: number;
  aiCallsPerDayPerBusiness: number;
};

export const DEFAULT_LIMITS: Limits = {
  messagesPerMinutePerCustomer: 20,
  aiCallsPerDayPerCustomer: 30,
  aiCallsPerDayPerBusiness: 1000,
};

export type Deps = {
  store: AppStore;
  bookings: BookingPort;
  customers: CustomerPort;
  interpreter?: InterpreterPort;
  clock: () => Date;
  limits?: Limits;
  log?: (event: string, data: Record<string, unknown>) => void;
};

export type IncomingMessage = {
  businessId: string;
  channel: Channel;
  externalUserId: string;
  messageId: string;
  text: string;
  /**
   * Versão da conversa em que o botão clicado foi enviado (canais com botões persistentes,
   * como o Telegram). Se a conversa já avançou, o clique é de uma mensagem antiga e é recusado.
   */
  optionsVersion?: number;
  /** Pede o rastro da decisão (demonstração do agente por dentro). */
  trace?: boolean;
};

export type IncomingResult =
  /** `version`: versão da conversa depois desta resposta, para carimbar os botões enviados. */
  | { kind: "reply"; messages: OutgoingMessage[]; version?: number; trace?: TurnTrace }
  | { kind: "duplicate" }
  | { kind: "unknown_business" }
  | { kind: "channel_disabled" };

const minuteStart = (d: Date) => new Date(Math.floor(d.getTime() / 60000) * 60000);
const dayStart = (d: Date) => new Date(Math.floor(d.getTime() / 86400000) * 86400000);

/**
 * Teto de custo da IA: antes de cada chamada, conta no limite do cliente e no do negócio.
 * Estourou? O intérprete "some" e o atendimento continua só com menus.
 */
function limitedInterpreter(
  inner: InterpreterPort,
  store: AppStore,
  keys: { customer: string; business: string },
  limits: Limits,
  clock: () => Date,
  log?: Deps["log"],
): InterpreterPort {
  return {
    async interpret(input) {
      const day = dayStart(clock());
      const okCustomer = await store.hit(keys.customer, day, limits.aiCallsPerDayPerCustomer);
      const okBusiness = okCustomer && (await store.hit(keys.business, day, limits.aiCallsPerDayPerBusiness));
      if (!okCustomer || !okBusiness) {
        log?.("ai_limit_reached", { scope: okCustomer ? "business" : "customer" });
        throw new Error("ai_limit_reached");
      }
      return inner.interpret(input);
    },
  };
}

export async function handleIncoming(msg: IncomingMessage, deps: Deps): Promise<IncomingResult> {
  const { store, clock, log } = deps;
  const limits = deps.limits ?? DEFAULT_LIMITS;

  const profile = await store.loadProfile(msg.businessId);
  if (!profile) return { kind: "unknown_business" };
  if (!profile.channels[msg.channel]) return { kind: "channel_disabled" };

  if (!(await store.markProcessed(profile.id, msg.channel, msg.messageId))) {
    return { kind: "duplicate" };
  }

  const now = clock();
  const rateKey = `msg:${profile.id}:${msg.channel}:${msg.externalUserId}`;
  if (!(await store.hit(rateKey, minuteStart(now), limits.messagesPerMinutePerCustomer))) {
    log?.("rate_limited", { businessId: profile.id, channel: msg.channel });
    return { kind: "reply", messages: [render(profile, { key: "slow_down" })] };
  }

  const customer = await store.upsertCustomer(profile.id, msg.channel, msg.externalUserId);
  const saved = await store.loadConversation(customer.id);
  const state = parseState(saved?.state);

  if (msg.optionsVersion !== undefined && msg.optionsVersion !== (saved?.version ?? -1)) {
    log?.("stale_option", { businessId: profile.id, channel: msg.channel });
    return { kind: "reply", messages: [render(profile, { key: "stale_option" })], version: saved?.version };
  }

  const interpreter = deps.interpreter
    ? limitedInterpreter(
        deps.interpreter,
        store,
        { customer: `ai:${customer.id}`, business: `ai:${profile.id}` },
        limits,
        clock,
        log,
      )
    : undefined;

  try {
    const trace: TurnTrace | undefined = msg.trace ? { corrections: [] } : undefined;
    const result = await handleMessage({
      profile,
      ports: { bookings: deps.bookings, customers: deps.customers, interpreter, clock },
      customer,
      state,
      text: msg.text,
      trace,
    });
    const version = await store.saveConversation(customer.id, result.state, saved ? saved.version : null);
    if (version === null) log?.("state_conflict", { customerId: customer.id });
    return { kind: "reply", messages: result.messages, version: version ?? undefined, trace };
  } catch (error) {
    // Nunca expõe detalhes do erro ao cliente.
    log?.("handler_error", { message: error instanceof Error ? error.message : String(error) });
    return { kind: "reply", messages: [render(profile, { key: "unavailable" })] };
  }
}
