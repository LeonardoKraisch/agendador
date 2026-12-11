import type { BusinessProfile } from "./profile.ts";
import { localTime, zonedToUtc } from "./time.ts";

/**
 * Todas as mensagens que o cliente lê saem daqui.
 * A IA nunca escreve texto para o cliente: ela só classifica o pedido.
 * Isso impede que uma injeção de prompt faça o bot sair do assunto.
 */

export type Option = { label: string; value: string };
export type OutgoingMessage = { text: string; options?: Option[] };

export type Reply =
  | { key: "welcome_new" }
  | { key: "invalid_name" }
  | { key: "service_menu"; name?: string }
  | { key: "ask_date"; serviceId: string; dates: string[] }
  | { key: "date_issue"; reason: "invalid" | "past" | "too_far" | "closed" }
  | { key: "no_slots"; date: string }
  | { key: "no_slots_in_period"; date: string }
  | { key: "slot_menu"; date: string; starts: string[]; more?: boolean }
  | { key: "confirm"; serviceId: string; start: string; professionalId: string }
  | { key: "booked"; serviceId: string; start: string; professionalId: string }
  | { key: "slot_taken" }
  | { key: "booking_aborted" }
  | { key: "invalid_option" }
  | { key: "didnt_understand" }
  | { key: "off_topic" }
  | { key: "help" }
  | { key: "reset" }
  | { key: "too_long"; max: number }
  | { key: "no_bookings" }
  | { key: "bookings_list"; bookings: { serviceId: string; start: string; professionalId: string }[] }
  | { key: "cancel_menu"; bookings: { serviceId: string; start: string }[] }
  | { key: "cancelled"; start: string }
  | { key: "cancel_too_late"; hours: number }
  | { key: "unavailable" }
  | { key: "slow_down" }
  | { key: "stale_option" }
  | { key: "time_unavailable"; date: string; time: string }
  | { key: "which_date"; serviceId: string; dates: string[] };

type Fmt = {
  date: (isoDate: string) => string;
  dateTime: (isoInstant: string) => string;
  time: (isoInstant: string) => string;
  /** "HH:MM" local (24 h) no formato de leitura do idioma: "16:30" ou "4:30 PM". */
  clock: (hhmm: string) => string;
  price: (cents: number) => string;
  service: (id: string) => string;
  pro: (id: string) => string;
};

function formatters(p: BusinessProfile): Fmt {
  const dateFmt = new Intl.DateTimeFormat(p.locale, {
    timeZone: p.timezone,
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  });
  const money = new Intl.NumberFormat(p.locale, { style: "currency", currency: p.currency });
  // Inglês lê 12 h ("4:30 PM"); os botões continuam enviando "16:30" por baixo.
  const twelve = p.locale === "en";
  const clock = (hhmm: string) => {
    if (!twelve) return hhmm;
    const [h, m] = hhmm.split(":").map(Number) as [number, number];
    return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  };
  return {
    clock,
    // Meio-dia local evita que a data "escorregue" de dia ao formatar.
    date: (d) => dateFmt.format(zonedToUtc(d, "12:00", p.timezone)),
    dateTime: (i) => `${dateFmt.format(new Date(i))}, ${clock(localTime(new Date(i), p.timezone))}`,
    time: (i) => clock(localTime(new Date(i), p.timezone)),
    price: (c) => money.format(c / 100),
    service: (id) => p.services.find((s) => s.id === id)?.name ?? id,
    pro: (id) => p.professionals.find((x) => x.id === id)?.name ?? id,
  };
}

/**
 * As escolhas vão como opções (botões no web e no Telegram), não como lista numerada no texto.
 * O valor continua sendo o número: quem digitar "2" ainda é atendido, sem passar pela IA.
 */
/** Exemplo do perfil ou, na falta dele, o primeiro serviço + quando. */
const example = (p: BusinessProfile, when: string) =>
  p.exampleRequest ?? `${p.services[0]!.name.toLocaleLowerCase(p.locale)} ${when}`;

const asOptions = (items: string[]): Option[] =>
  items.map((label, i) => ({ label, value: String(i + 1) }));

const pt = (p: BusinessProfile, f: Fmt, r: Reply): OutgoingMessage => {
  const services = p.services.map(
    (s) => `${s.name}, ${s.durationMinutes} min, ${f.price(s.priceCents)}`,
  );
  switch (r.key) {
    case "welcome_new":
      return { text: `Olá! Sou o assistente de agendamentos de ${p.name}. Qual é o seu nome?` };
    case "invalid_name":
      return { text: "Não consegui entender seu nome. Pode escrever só o nome, sem números ou símbolos?" };
    case "service_menu":
      return {
        text: `${r.name ? `Olá, ${r.name}! ` : ""}Qual serviço você quer agendar? Escolha abaixo ou escreva, por exemplo: "${example(p, "amanhã à tarde")}".`,
        options: asOptions(services),
      };
    case "ask_date": {
      const labels = r.dates.map(f.date);
      return {
        text: `${f.service(r.serviceId)}: para qual dia? Escolha abaixo ou escreva a data, por exemplo: "sexta" ou "dia 12".`,
        options: asOptions(labels),
      };
    }
    case "date_issue": {
      const why = {
        invalid: "Essa data não existe.",
        past: "Essa data já passou.",
        too_far: `Só consigo agendar até ${p.rules.maxDaysAhead} dias à frente.`,
        closed: "Não atendemos nesse dia.",
      }[r.reason];
      return { text: why };
    }
    case "no_slots":
      return { text: `Não tenho horários livres em ${f.date(r.date)}. Escolha outro dia:` };
    case "no_slots_in_period":
      return { text: `Nesse período não tenho horários em ${f.date(r.date)}. Estes estão livres no dia:` };
    case "slot_menu": {
      const labels = r.starts.map(f.time);
      // O botão envia o próprio horário: "18:00" não se confunde com a posição na lista.
      return {
        text: `Horários livres em ${f.date(r.date)}. Escolha um${r.more ? " ou escreva outro horário, por exemplo: 18h" : ""}:`,
        options: r.starts.map((iso, i) => ({ label: labels[i]!, value: localTime(new Date(iso), p.timezone) })),
      };
    }
    case "confirm": {
      const s = p.services.find((x) => x.id === r.serviceId);
      return {
        text: `Confirma o agendamento?\n\n${f.service(r.serviceId)} com ${f.pro(r.professionalId)}\n${f.dateTime(r.start)}${s ? `\n${f.price(s.priceCents)}` : ""}`,
        options: [
          { label: "Sim, confirmar", value: "1" },
          { label: "Não", value: "2" },
        ],
      };
    }
    case "booked":
      return {
        text: `Agendado! ${f.service(r.serviceId)} com ${f.pro(r.professionalId)} em ${f.dateTime(r.start)}. Para cancelar, escreva "cancelar".`,
      };
    case "slot_taken":
      return { text: "Esse horário acabou de ser ocupado. Veja os que ainda estão livres:" };
    case "booking_aborted":
      return { text: 'Tudo bem, não agendei. Quando quiser, é só mandar "oi".' };
    case "invalid_option":
      return { text: "Opção inválida. Escolha uma das opções acima." };
    case "didnt_understand":
      return { text: "Não entendi. Pode escolher uma das opções acima?" };
    case "off_topic":
      return { text: `Só consigo ajudar com agendamentos de ${p.name}.` };
    case "help":
      return {
        text: 'Posso agendar, mostrar ou cancelar seus horários. Escreva "agendar", "meus horários" ou "cancelar". Para recomeçar a qualquer momento, envie "0".',
      };
    case "reset":
      return { text: "Atendimento reiniciado." };
    case "too_long":
      return { text: `Mensagem muito longa. Escreva em até ${r.max} caracteres.` };
    case "no_bookings":
      return { text: "Você não tem agendamentos futuros." };
    case "bookings_list":
      return {
        text: `Seus próximos agendamentos:\n\n${r.bookings.map((b) => `• ${f.service(b.serviceId)} com ${f.pro(b.professionalId)}, ${f.dateTime(b.start)}`).join("\n")}`,
      };
    case "cancel_menu": {
      const labels = r.bookings.map((b) => `${f.service(b.serviceId)}, ${f.dateTime(b.start)}`);
      return {
        text: "Qual agendamento você quer cancelar?",
        options: asOptions(labels),
      };
    }
    case "cancelled":
      return { text: `Cancelado: seu horário de ${f.dateTime(r.start)}.` };
    case "cancel_too_late":
      return {
        text: `Cancelamentos só até ${r.hours} h antes do horário. Fale diretamente com ${p.name}.`,
      };
    case "unavailable":
      return { text: "Tive um problema agora. Tente de novo em alguns instantes." };
    case "slow_down":
      return { text: "Muitas mensagens em pouco tempo. Aguarde um minuto e tente de novo." };
    case "stale_option":
      return { text: "Esses botões são de uma mensagem anterior. Use os da última mensagem." };
    case "time_unavailable":
      return { text: `Não tenho ${r.time} livre em ${f.date(r.date)}.` };
    case "which_date":
      return { text: `${f.service(r.serviceId)}: qual destas datas?`, options: asOptions(r.dates.map(f.date)) };
  }
};

const en = (p: BusinessProfile, f: Fmt, r: Reply): OutgoingMessage => {
  const services = p.services.map(
    (s) => `${s.name}, ${s.durationMinutes} min, ${f.price(s.priceCents)}`,
  );
  switch (r.key) {
    case "welcome_new":
      return { text: `Hi! I'm the booking assistant for ${p.name}. What's your name?` };
    case "invalid_name":
      return { text: "I couldn't read your name. Please type just your name, without numbers or symbols." };
    case "service_menu":
      return {
        text: `${r.name ? `Hi, ${r.name}! ` : ""}Which service would you like to book? Pick one below or type something like "${example(p, "tomorrow afternoon")}".`,
        options: asOptions(services),
      };
    case "ask_date": {
      const labels = r.dates.map(f.date);
      return {
        text: `${f.service(r.serviceId)}: which day? Pick one below or type a date, like "Friday" or "the 12th".`,
        options: asOptions(labels),
      };
    }
    case "date_issue": {
      const why = {
        invalid: "That date doesn't exist.",
        past: "That date has already passed.",
        too_far: `I can only book up to ${p.rules.maxDaysAhead} days ahead.`,
        closed: "We're closed that day.",
      }[r.reason];
      return { text: why };
    }
    case "no_slots":
      return { text: `No free times on ${f.date(r.date)}. Pick another day:` };
    case "no_slots_in_period":
      return { text: `Nothing free in that period on ${f.date(r.date)}. These times are open that day:` };
    case "slot_menu": {
      const labels = r.starts.map(f.time);
      return {
        text: `Free times on ${f.date(r.date)}. Pick one${r.more ? " or type another time, like 6pm" : ""}:`,
        options: r.starts.map((iso, i) => ({ label: labels[i]!, value: localTime(new Date(iso), p.timezone) })),
      };
    }
    case "confirm": {
      const s = p.services.find((x) => x.id === r.serviceId);
      return {
        text: `Confirm this booking?\n\n${f.service(r.serviceId)} with ${f.pro(r.professionalId)}\n${f.dateTime(r.start)}${s ? `\n${f.price(s.priceCents)}` : ""}`,
        options: [
          { label: "Yes, confirm", value: "1" },
          { label: "No", value: "2" },
        ],
      };
    }
    case "booked":
      return {
        text: `Booked! ${f.service(r.serviceId)} with ${f.pro(r.professionalId)} on ${f.dateTime(r.start)}. To cancel, type "cancel".`,
      };
    case "slot_taken":
      return { text: "That time was just taken. Here's what's still free:" };
    case "booking_aborted":
      return { text: 'No problem, nothing was booked. Say "hi" whenever you like.' };
    case "invalid_option":
      return { text: "Invalid option. Please pick one of the options above." };
    case "didnt_understand":
      return { text: "I didn't get that. Could you pick one of the options above?" };
    case "off_topic":
      return { text: `I can only help with bookings at ${p.name}.` };
    case "help":
      return {
        text: 'I can book, show or cancel your appointments. Type "book", "my bookings" or "cancel". Send "0" to start over at any time.',
      };
    case "reset":
      return { text: "Starting over." };
    case "too_long":
      return { text: `Message too long. Please keep it under ${r.max} characters.` };
    case "no_bookings":
      return { text: "You have no upcoming bookings." };
    case "bookings_list":
      return {
        text: `Your upcoming bookings:\n\n${r.bookings.map((b) => `• ${f.service(b.serviceId)} with ${f.pro(b.professionalId)}, ${f.dateTime(b.start)}`).join("\n")}`,
      };
    case "cancel_menu": {
      const labels = r.bookings.map((b) => `${f.service(b.serviceId)}, ${f.dateTime(b.start)}`);
      return { text: "Which booking do you want to cancel?", options: asOptions(labels) };
    }
    case "cancelled":
      return { text: `Cancelled: your booking on ${f.dateTime(r.start)}.` };
    case "cancel_too_late":
      return { text: `Cancellations close ${r.hours} h before the time. Please contact ${p.name} directly.` };
    case "unavailable":
      return { text: "Something went wrong. Please try again in a moment." };
    case "slow_down":
      return { text: "Too many messages in a short time. Please wait a minute and try again." };
    case "stale_option":
      return { text: "Those buttons are from an earlier message. Please use the ones in the latest message." };
    case "time_unavailable":
      return { text: `${f.clock(r.time)} isn't free on ${f.date(r.date)}.` };
    case "which_date":
      return { text: `${f.service(r.serviceId)}: which of these dates?`, options: asOptions(r.dates.map(f.date)) };
  }
};

export function render(profile: BusinessProfile, reply: Reply): OutgoingMessage {
  const f = formatters(profile);
  return profile.locale === "en" ? en(profile, f, reply) : pt(profile, f, reply);
}
