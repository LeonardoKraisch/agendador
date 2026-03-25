// src/flows/confirmFlow.ts

import { db } from "@/config/index.ts";
import { sessions } from "@/database/schema.ts";
import { eq } from "drizzle-orm";
import { sendWhatsAppMessage } from "@/services/evolutionService.ts";
import { createBooking } from "@/services/calendarService.ts";

export async function handleAwaitingConfirmation(
  phoneId: string,
  text: string,
  cleanNumber: string,
  stateData: any,
) {
  if (text === "1") {
    await sendWhatsAppMessage(
      phoneId,
      "⏳ Registrando seu agendamento na agenda...",
    );

    try {
      const startTimeIso = `${stateData.date}T${stateData.chosenSlot}:00-03:00`;
      const startDate = new Date(startTimeIso);
      const endDate = new Date(
        startDate.getTime() + stateData.service.durationInMinutes * 60000,
      );

      const endHours = String(endDate.getHours()).padStart(2, "0");
      const endMinutes = String(endDate.getMinutes()).padStart(2, "0");
      const endTimeIso = `${stateData.date}T${endHours}:${endMinutes}:00-03:00`;

      const nomeCliente = stateData.nome || "Cliente";

      // Salva no Google Calendar
      await createBooking(nomeCliente, cleanNumber, startTimeIso, endTimeIso);

      await sendWhatsAppMessage(
        phoneId,
        `✅ Sucesso! Seu agendamento de *${stateData.service.name}* está confirmado para *${stateData.dateFormatted}* às *${stateData.chosenSlot}*. Te esperamos lá!`,
      );

      // Limpa a sessão para o cliente poder agendar de novo depois
      await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
    } catch (error) {
      console.error("❌ Erro ao confirmar:", error);
      await sendWhatsAppMessage(
        phoneId,
        "Houve um erro ao salvar na agenda. O horário pode ter sido preenchido por outra pessoa agora pouco. Mande 'Oi' para tentar de novo.",
      );
      await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
    }
  } else if (text === "2") {
    await sendWhatsAppMessage(
      phoneId,
      "Agendamento cancelado. Mande um 'Oi' quando quiser tentar novamente.",
    );
    await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
  } else {
    await sendWhatsAppMessage(
      phoneId,
      "Opção inválida. Digite 1 para confirmar ou 2 para cancelar.",
    );
  }
}
