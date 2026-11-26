import type { BusyBlock } from "./availability.ts";
import type { BusinessProfile } from "./profile.ts";

/**
 * Portas: o que o núcleo precisa do mundo externo, sem saber como é feito.
 * Postgres implementa hoje; Google Agenda pode ser plugado depois sem mudar o núcleo.
 */

export class SlotTakenError extends Error {
  constructor() {
    super("slot_taken");
    this.name = "SlotTakenError";
  }
}

export type BookingSummary = {
  id: string;
  serviceId: string;
  professionalId: string;
  start: Date;
};

export interface BookingPort {
  /** Bloqueios de todos os profissionais que tocam a data local informada. */
  busyBlocks(profile: BusinessProfile, date: string): Promise<BusyBlock[]>;
  /** Cria o agendamento. Lança SlotTakenError se o horário foi ocupado no meio-tempo. */
  create(input: {
    businessId: string;
    customerId: string;
    serviceId: string;
    professionalId: string;
    start: Date;
    end: Date;
    blockedUntil: Date;
  }): Promise<{ id: string }>;
  /** Agendamentos futuros DESTE cliente, neste negócio. */
  upcoming(businessId: string, customerId: string, now: Date): Promise<BookingSummary[]>;
  /** Cancela só se o agendamento for deste cliente. Retorna false se não for. */
  cancel(businessId: string, customerId: string, bookingId: string): Promise<boolean>;
}

export interface CustomerPort {
  setName(customerId: string, name: string): Promise<void>;
}

/**
 * Intérprete de linguagem natural. Recebe só a frase e o catálogo;
 * devolve um objeto bruto que o núcleo valida (intent.ts). Nunca texto ao cliente.
 */
export interface InterpreterPort {
  interpret(input: { text: string; profile: BusinessProfile; now: Date }): Promise<unknown>;
}

export type Ports = {
  bookings: BookingPort;
  customers: CustomerPort;
  interpreter?: InterpreterPort;
  clock: () => Date;
};
