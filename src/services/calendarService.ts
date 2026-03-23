import { calendarClient, authClient } from "../config/index.ts";
import { db } from "../config/index.ts";
import { customers } from "../database/schema.ts";

export async function getAvailableSlots(
  date: string | undefined, // Formato esperado: "YYYY-MM-DD"
  durationInMinutes: number,
) {
  // Ajuste CRÍTICO: Removido o 'Z' e adicionado o offset do Brasil (-03:00)
  // Assim garantimos que 09:00 é 09:00 no fuso correto.
  const timeMin = new Date(`${date}T09:00:00-03:00`).toISOString();
  const timeMax = new Date(`${date}T18:00:00-03:00`).toISOString();

  const response = await calendarClient.freebusy.query({
    auth: authClient,
    requestBody: {
      timeMin,
      timeMax,
      items: [{ id: "primary" }],
    },
  });

  const calendars = response.data.calendars;
  const busyTimes = calendars?.["primary"]?.busy || [];

  const availableSlots: string[] = [];
  let currentSlotStart = new Date(timeMin);
  const endOfDay = new Date(timeMax);

  while (currentSlotStart < endOfDay) {
    const currentSlotEnd = new Date(
      currentSlotStart.getTime() + durationInMinutes * 60000,
    );

    if (currentSlotEnd > endOfDay) break;

    const isBusy = busyTimes.some((busyItem) => {
      if (!busyItem.start || !busyItem.end) return false;

      const busyStart = new Date(busyItem.start);
      const busyEnd = new Date(busyItem.end);

      return currentSlotStart < busyEnd && currentSlotEnd > busyStart;
    });

    if (!isBusy) {
      // Ajuste CRÍTICO: Formatando para o fuso brasileiro
      const formattedTime = currentSlotStart.toLocaleTimeString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        hour: "2-digit",
        minute: "2-digit",
      });
      availableSlots.push(formattedTime);
    }

    currentSlotStart = currentSlotEnd;
  }

  return availableSlots;
}

export async function createBooking(
  clientName: string,
  clientPhone: string,
  startTime: string, // Espera formato ISO (ex: "2026-03-24T14:30:00-03:00")
  endTime: string, // Espera formato ISO (ex: "2026-03-24T15:00:00-03:00")
) {
  // 1. Tratamento seguro do cliente (Upsert: Atualiza se existir, insere se for novo)
  const [customer] = await db
    .insert(customers)
    .values({ name: clientName, phone: clientPhone })
    .onConflictDoUpdate({
      target: customers.phone,
      set: { name: clientName }, // Atualiza o nome caso o cliente tenha mudado
    })
    .returning();

  if (!customer)
    throw new Error("Falha ao registrar cliente no banco de dados.");

  // 2. Inserção real do evento no Google Calendar (Substituindo o TODO)
  try {
    const event = await calendarClient.events.insert({
      auth: authClient,
      calendarId: "primary",
      requestBody: {
        summary: `💈 Corte: ${clientName}`, // O que aparece no título da agenda
        description: `Agendamento via WhatsApp.\nTelefone: ${clientPhone}`,
        start: {
          dateTime: startTime,
          timeZone: "America/Sao_Paulo",
        },
        end: {
          dateTime: endTime,
          timeZone: "America/Sao_Paulo",
        },
        // Opcional: Adicionar um lembrete para o barbeiro 10 min antes
        reminders: {
          useDefault: false,
          overrides: [{ method: "popup", minutes: 10 }],
        },
      },
    });

    return {
      success: true,
      eventId: event.data.id,
      customer: customer,
    };
  } catch (error) {
    console.error("Erro ao criar evento no Google Calendar:", error);
    throw new Error("Falha na integração com a agenda.");
  }
}
