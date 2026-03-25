// src/flows/cancelFlow.ts

import { db } from "@/config/index.ts";
import { sessions } from "@/database/schema.ts";
import { eq } from "drizzle-orm";
import { sendWhatsAppMessage } from "@/services/evolutionService.ts";
import { deleteAppointment } from "@/services/calendarService.ts";

export async function handleAwaitingCancel(
  phoneId: string,
  text: string,
  cleanNumber: string,
  stateData: any,
) {
  const choiceIdx = parseInt(text) - 1;
  const myAppointments = stateData.myAppointments; // A lista que guardamos na mochila

  if (!myAppointments || myAppointments.length === 0) {
    await sendWhatsAppMessage(
      phoneId,
      "Ops, não encontrei a sua lista de agendamentos. Mande um 'Oi' para recomeçar.",
    );
    await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
    return;
  }

  if (
    !isNaN(choiceIdx) &&
    choiceIdx >= 0 &&
    choiceIdx < myAppointments.length
  ) {
    const eventToDelete = myAppointments[choiceIdx];

    await sendWhatsAppMessage(phoneId, "⏳ Cancelando o seu agendamento...");

    try {
      await deleteAppointment(eventToDelete.id);

      // Pega a data do evento para formatar a mensagem de sucesso
      const eventDate = new Date(
        eventToDelete.start.dateTime || eventToDelete.start.date,
      );
      const formattedDate = new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(eventDate);

      await sendWhatsAppMessage(
        phoneId,
        `✅ Tudo certo! Seu agendamento do dia *${formattedDate}* foi cancelado.`,
      );
    } catch (error) {
      console.error("❌ Erro ao deletar evento:", error);
      await sendWhatsAppMessage(
        phoneId,
        "Tive um problema ao tentar cancelar no sistema. Por favor, tente novamente mais tarde.",
      );
    }

    await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
  } else {
    await sendWhatsAppMessage(
      phoneId,
      "Opção inválida. Digite o número correspondente ao agendamento que deseja cancelar.",
    );
  }
}
