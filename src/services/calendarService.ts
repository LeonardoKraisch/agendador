import { calendarClient, authClient } from "../config";
import { db } from "../config";
import { customers, services } from "../database/schema";

export async function getAvailableSlots(
  date: string, // Formato esperado: "YYYY-MM-DD"
  durationInMinutes: number,
) {
  // Define o horário comercial: 09:00 às 18:00
  const timeMin = new Date(`${date}T09:00:00Z`).toISOString();
  const timeMax = new Date(`${date}T18:00:00Z`).toISOString();

  // 1. Correção do erro da API do Google (resource -> requestBody)
  const response = await calendarClient.freebusy.query({
    auth: authClient,
    requestBody: {
      timeMin,
      timeMax,
      items: [{ id: "primary" }],
    },
  });

  // 2. Correção do erro de TypeScript (Optional Chaining)
  const calendars = response.data.calendars;
  const busyTimes = calendars?.["primary"]?.busy || [];

  // 3. A Lógica que a IA pulou (Cálculo de Slots Livres)
  const availableSlots: string[] = [];
  let currentSlotStart = new Date(timeMin);
  const endOfDay = new Date(timeMax);

  while (currentSlotStart < endOfDay) {
    // Calcula o fim deste slot específico
    const currentSlotEnd = new Date(
      currentSlotStart.getTime() + durationInMinutes * 60000,
    );

    // Se o fim do slot passar das 18:00, paramos a busca
    if (currentSlotEnd > endOfDay) break;

    // Verifica se ESTE slot bate de frente com ALGUM horário ocupado no Google
    const isBusy = busyTimes.some((busyItem) => {
      // O Google pode retornar undefined, garantimos que temos as strings
      if (!busyItem.start || !busyItem.end) return false;

      const busyStart = new Date(busyItem.start);
      const busyEnd = new Date(busyItem.end);

      // Regra de sobreposição de tempo
      return currentSlotStart < busyEnd && currentSlotEnd > busyStart;
    });

    // Se não está ocupado, adicionamos à lista de horários disponíveis
    if (!isBusy) {
      // Formatando para devolver apenas a hora (ex: "09:00") para o WhatsApp ler fácil
      const formattedTime = currentSlotStart.toLocaleTimeString("pt-BR", {
        timeZone: "UTC", // Ajuste para "America/Sao_Paulo" depois, se necessário
        hour: "2-digit",
        minute: "2-digit",
      });
      availableSlots.push(formattedTime);
    }

    // Avança para o próximo bloco de horário
    // Se quiser colocar 10 min de limpeza, mude para: (durationInMinutes + 10) * 60000
    currentSlotStart = currentSlotEnd;
  }

  return availableSlots;
}

export async function createBooking(
  clientName: string,
  clientPhone: string,
  startTime: string,
  endTime: string,
) {
  const newClient = await db
    .insert(customers)
    .values({ name: clientName, phone: clientPhone })
    .returning();
  if (!newClient) throw new Error("Failed to insert customer");

  const newService = await db
    .insert(services)
    .values({ name: "Barber Service", durationInMinutes: 60 })
    .returning();
  if (!newService) throw new Error("Failed to insert service");

  // TODO: Insert event in calendar
}
