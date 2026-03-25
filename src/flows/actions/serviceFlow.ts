// src/flows/serviceFlow.ts

import { db } from "@/config/index.ts";
import { services, sessions } from "@/database/schema.ts";
import { eq } from "drizzle-orm";
import { sendWhatsAppMessage } from "@/services/evolutionService.ts";

export async function handleAwaitingService(
  phoneId: string,
  text: string,
  cleanNumber: string,
  sessionData: any,
) {
  const serviceId = parseInt(text);

  if (isNaN(serviceId)) {
    await sendWhatsAppMessage(
      phoneId,
      "Por favor, digite apenas o *número* correspondente ao serviço desejado (ex: 1, 2 ou 3).",
    );
    return; // Aborta a execução para não quebrar o banco
  }

  try {
    const sRecord = await db
      .select()
      .from(services)
      .where(eq(services.id, serviceId));
    const choice = sRecord[0];

    if (!choice) {
      await sendWhatsAppMessage(
        phoneId,
        "Opção inválida. Por favor, digite o número correto do serviço.",
      );
      return;
    }

    // Pede para o cliente escolher a data
    await sendWhatsAppMessage(
      phoneId,
      `Você escolheu *${choice.name}*.\n\nPara quando você deseja agendar?\n1 - Hoje\n2 - Outro dia`,
    );

    // Atualiza para o novo estado AWAITING_DATE_TYPE
    await db
      .update(sessions)
      .set({
        step: "AWAITING_DATE_TYPE",
        data: { ...sessionData, service: choice },
        updatedAt: new Date(),
      })
      .where(eq(sessions.phone, cleanNumber));
  } catch (error) {
    console.error("❌ Erro no ServiceFlow:", error);
    await sendWhatsAppMessage(
      phoneId,
      "Tive um problema técnico. Por favor, mande 'Oi' de novo.",
    );
  }
}
