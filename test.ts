import { getAvailableSlots } from "./src/services/calendarService.ts";
import { db } from "./src/config/index.ts";
import { services } from "./src/database/schema.ts";

async function runTest() {
  console.log("🚀 Iniciando teste de integração...");

  try {
    // 1. Teste do Banco de Dados (Neon)
    console.log("--- Testando Neon (Drizzle) ---");
    // Insere um serviço de teste apenas para ver se o banco responde
    const [testService] = await db
      .insert(services)
      .values({
        name: "Corte de Teste",
        durationInMinutes: 30,
      })
      .returning();
    if (!testService) {
      throw new Error("Falha ao inserir serviço de teste no banco de dados.");
    } else {
      console.log("✅ Banco conectado! Serviço criado ID:", testService.id);
    }

    // 2. Teste do Google Calendar
    console.log("\n--- Testando Google Calendar ---");
    const hoje = new Date().toISOString().split("T")[0]; // Pega a data de hoje (YYYY-MM-DD)
    console.log(`Buscando horários para: ${hoje}`);

    const slots = await getAvailableSlots(hoje, 30);

    if (slots.length > 0) {
      console.log("✅ Google Calendar conectado! Horários livres encontrados:");
      console.log(slots.join(" | "));
    } else {
      console.log(
        "⚠️ Conectado ao Google, mas nenhum horário livre foi retornado (verifique se a agenda está vazia no horário comercial).",
      );
    }
  } catch (error) {
    console.error("❌ Ocorreu um erro no teste:");
    console.error(error);
  }
}

runTest();
