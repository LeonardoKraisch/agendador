import { db } from "../config/index.ts";
import { sessions } from "../database/schema.ts";
import { eq } from "drizzle-orm";
import { handleIdle } from "./actions/idleFlow.ts";
import { handleAwaitingName } from "./actions/nameFlow.ts";
import { handleAwaitingService } from "./actions/serviceFlow.ts";
import { handleAwaitingSlot } from "./actions/slotFlow.ts";
import { handleAwaitingCancel } from "./actions/cancelFlow.ts";
import {
  handleAwaitingDateType,
  handleAwaitingSpecificDate,
} from "./actions/dateFlow.ts";
import { handleAwaitingConfirmation } from "./actions/confirmFlow.ts";
import { getUserAppointments } from "../services/calendarService.ts";
import { sendWhatsAppMessage } from "@/services/evolutionService.ts";

// E dentro do seu switch, adicione estes blocos:

export async function handleState(phoneId: string, text: string) {
  const cleanNumber = phoneId.split("@")[0] as string;

  // 1. Busca ou Cria Sessão no Neon
  const sessionRecord = await db
    .select()
    .from(sessions)
    .where(eq(sessions.phone, cleanNumber));
  let currentState = sessionRecord[0] || { step: "IDLE", data: {} };

  // 2. Válvula de Escape (Saudações resetam para IDLE)
  const saudacoes = ["oi", "ola", "olá", "bom dia", "boa tarde", "boa noite"];
  if (saudacoes.includes(text.toLowerCase().trim())) {
    currentState.step = "IDLE";
  }

  if (text.toLowerCase() === "cancelar") {
    await sendWhatsAppMessage(phoneId, "Buscando seus agendamentos... ⏳");
    const appointments = await getUserAppointments(cleanNumber);

    if (appointments.length === 0) {
      await sendWhatsAppMessage(
        phoneId,
        "Você não possui agendamentos futuros para cancelar.",
      );
      await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
      return;
    }

    let msg = "Qual agendamento você deseja cancelar?\n\n";
    appointments.forEach((evt: any, i: number) => {
      const date = new Date(evt.start.dateTime || evt.start.date);
      const formatted = new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
      msg += `${i + 1} - ${evt.summary} (${formatted})\n`;
    });
    msg += "\nDigite o número do agendamento:";

    await sendWhatsAppMessage(phoneId, msg);

    await db
      .insert(sessions)
      .values({
        phone: cleanNumber,
        step: "AWAITING_CANCEL_CONFIRMATION",
        data: { myAppointments: appointments },
      })
      .onConflictDoUpdate({
        target: sessions.phone,
        set: {
          step: "AWAITING_CANCEL_CONFIRMATION",
          data: { myAppointments: appointments },
          updatedAt: new Date(),
        },
      });

    return; // Para a execução aqui
  }

  // 💡 NOVO GATILHO GLOBAL: Voltar ao Início / Reiniciar
  if (text === "0" || text.toLowerCase() === "reset") {
    await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
    await sendWhatsAppMessage(
      phoneId,
      "🔄 Atendimento reiniciado.\n\nPara começarmos de novo, é só mandar um *Oi*.",
    );
    return; // Para tudo e espera o novo Oi
  }

  // 3. Roteador de Fluxos
  switch (currentState.step) {
    case "IDLE":
      await handleIdle(phoneId, cleanNumber);
      break;
    case "AWAITING_NAME":
      await handleAwaitingName(phoneId, text, cleanNumber);
      break;
    case "AWAITING_SERVICE":
      await handleAwaitingService(
        phoneId,
        text,
        cleanNumber,
        currentState.data,
      );
      break;
    case "AWAITING_SLOT":
      await handleAwaitingSlot(phoneId, text, cleanNumber, currentState.data);
      break;
    case "AWAITING_CANCEL_CONFIRMATION":
      await handleAwaitingCancel(phoneId, text, cleanNumber, currentState.data);
      break;
    case "AWAITING_DATE_TYPE":
      await handleAwaitingDateType(
        phoneId,
        text,
        cleanNumber,
        currentState.data,
      );
      break;
    case "AWAITING_SPECIFIC_DATE":
      await handleAwaitingSpecificDate(
        phoneId,
        text,
        cleanNumber,
        currentState.data,
      );
      break;
    case "AWAITING_CONFIRMATION":
      await handleAwaitingConfirmation(
        phoneId,
        text,
        cleanNumber,
        currentState.data,
      );
      break;

    default:
      // Caso caia em um estado desconhecido
      await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
      break;
  }
}
