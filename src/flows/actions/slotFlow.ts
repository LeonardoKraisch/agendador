// src/flows/slotFlow.ts

import { db } from "@/config/index.ts";
import { sessions } from "@/database/schema.ts";
import { eq } from "drizzle-orm";
import { sendWhatsAppMessage } from "@/services/evolutionService.ts";

export async function handleAwaitingSlot(
  phoneId: string,
  text: string,
  cleanNumber: string,
  stateData: any,
) {
  const chosenIndex = parseInt(text) - 1;

  if (!stateData || !stateData.availableSlots) return;

  if (
    isNaN(chosenIndex) ||
    chosenIndex < 0 ||
    chosenIndex >= stateData.availableSlots.length
  ) {
    await sendWhatsAppMessage(
      phoneId,
      "Opção inválida. Digite o número correspondente ao horário.",
    );
    return;
  }

  const chosenSlot = stateData.availableSlots[chosenIndex];

  // Pergunta final de Confirmação
  const msg = `Deseja confirmar o agendamento de *${stateData.service.name}* para o dia *${stateData.dateFormatted}* às *${chosenSlot}*?\n\n1 - Sim, confirmar!\n2 - Não, cancelar`;
  await sendWhatsAppMessage(phoneId, msg);

  // Vai para o estado final de confirmação
  await db
    .update(sessions)
    .set({
      step: "AWAITING_CONFIRMATION",
      data: { ...stateData, chosenSlot },
      updatedAt: new Date(),
    })
    .where(eq(sessions.phone, cleanNumber));
}
