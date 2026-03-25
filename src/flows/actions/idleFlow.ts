import { db } from "@/config/index.ts";
import { customers, services, sessions } from "@/database/schema.ts";
import { eq } from "drizzle-orm";
import { sendWhatsAppMessage } from "@/services/evolutionService.ts";

export async function handleIdle(phoneId: string, cleanNumber: string) {
  const dbResult = await db
    .select()
    .from(customers)
    .where(eq(customers.phone, cleanNumber));
  const isKnownUser = dbResult[0];

  const allServices = await db.select().from(services);
  const menuServices = allServices.map((s) => `${s.id} - ${s.name}`).join("\n");

  if (isKnownUser) {
    await sendWhatsAppMessage(
      phoneId,
      `Fala ${isKnownUser.name}!\n\nQual serviço você quer?\n${menuServices}`,
    );
    await db
      .insert(sessions)
      .values({
        phone: cleanNumber,
        step: "AWAITING_SERVICE",
        data: { nome: isKnownUser.name },
      })
      .onConflictDoUpdate({
        target: sessions.phone,
        set: {
          step: "AWAITING_SERVICE",
          data: { nome: isKnownUser.name },
          updatedAt: new Date(),
        },
      });
  } else {
    await sendWhatsAppMessage(
      phoneId,
      "Olá! Sou o assistente da Barbearia. Qual é o seu nome?",
    );
    await db
      .insert(sessions)
      .values({
        phone: cleanNumber,
        step: "AWAITING_NAME",
        data: {},
      })
      .onConflictDoUpdate({
        target: sessions.phone,
        set: { step: "AWAITING_NAME", data: {}, updatedAt: new Date() },
      });
  }
}
