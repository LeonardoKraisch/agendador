// src/flows/nameFlow.ts

import { db } from "@/config/index.ts";
import { customers, services, sessions } from "@/database/schema.ts";
import { eq } from "drizzle-orm";
import { sendWhatsAppMessage } from "@/services/evolutionService.ts";

export async function handleAwaitingName(
  phoneId: string,
  text: string,
  cleanNumber: string,
) {
  try {
    // 1. Persistência imediata: Salva o cliente no Neon
    // Usamos upsert para o caso do cliente querer corrigir o nome digitando de novo
    await db
      .insert(customers)
      .values({
        name: text,
        phone: cleanNumber,
      })
      .onConflictDoUpdate({
        target: customers.phone,
        set: { name: text },
      });

    // 2. Busca os serviços disponíveis para o menu
    const allServices = await db.select().from(services);
    const menuServices = allServices
      .map((s) => `${s.id} - ${s.name}`)
      .join("\n");

    // 3. Responde ao cliente
    await sendWhatsAppMessage(
      phoneId,
      `Prazer, ${text}!\n\nQual serviço você quer agendar hoje?\n${menuServices}`,
    );

    // 4. Atualiza a sessão para a próxima etapa (AWAITING_SERVICE)
    // Passamos o nome na "mochila" (data) para facilitar o acesso nas etapas seguintes
    await db
      .update(sessions)
      .set({
        step: "AWAITING_SERVICE",
        data: { nome: text },
        updatedAt: new Date(),
      })
      .where(eq(sessions.phone, cleanNumber));
  } catch (error) {
    console.error("❌ Erro no NameFlow:", error);
    await sendWhatsAppMessage(
      phoneId,
      "Ops, tive um problema ao salvar seu nome. Pode digitar novamente?",
    );
  }
}
