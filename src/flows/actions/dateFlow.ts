// src/flows/dateFlow.ts

import { db } from "@/config/index.ts";
import { sessions } from "@/database/schema.ts";
import { eq } from "drizzle-orm";
import { sendWhatsAppMessage } from "@/services/evolutionService.ts";
import { getAvailableSlots } from "@/services/calendarService.ts";

// Função auxiliar para pegar os próximos 7 dias
function getNext7Days() {
  const days = [];
  const now = new Date();
  for (let i = 1; i <= 7; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    days.push(d);
  }
  return days;
}

// Lida com a escolha "1 - Hoje" ou "2 - Outro dia"

export async function handleAwaitingDateType(
  phoneId: string,
  text: string,
  cleanNumber: string,
  stateData: any,
) {
  if (text === "1") {
    await sendWhatsAppMessage(phoneId, "Buscando horários para hoje... ⏳");

    const dateHoje = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
    }).format(new Date());
    const slots = await getAvailableSlots(
      dateHoje,
      stateData.service.durationInMinutes,
    );

    if (!slots || slots.length === 0) {
      // 👇 A sua nova mensagem brilhante de UX 👇
      await sendWhatsAppMessage(
        phoneId,
        "Não tenho mais horários livres para hoje. 😕\n\nDigite *2* para escolher outro dia ou *3* pra cancelar.",
      );
      return;
    }

    let menuSlots = "Horários livres para *Hoje*:\n\n";
    slots.forEach((h: string, i: number) => (menuSlots += `${i + 1} - ${h}\n`));
    menuSlots += "\nEscolha o número do horário desejado:";

    await sendWhatsAppMessage(phoneId, menuSlots);

    await db
      .update(sessions)
      .set({
        step: "AWAITING_SLOT",
        data: {
          ...stateData,
          availableSlots: slots,
          date: dateHoje,
          dateFormatted: "Hoje",
        },
        updatedAt: new Date(),
      })
      .where(eq(sessions.phone, cleanNumber));
  } else if (text === "2") {
    const nextDays = getNext7Days(); // Usa a função auxiliar que já está no arquivo
    let menuDias = "Escolha um dos próximos dias:\n\n";

    const availableDates = nextDays.map((d) => {
      const iso = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Sao_Paulo",
      }).format(d);
      const brFormat = new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        day: "2-digit",
        month: "2-digit",
      }).format(d);
      const weekday = new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        weekday: "short",
      }).format(d);
      return { iso, label: `${brFormat} (${weekday})` };
    });

    availableDates.forEach((d, i) => (menuDias += `${i + 1} - ${d.label}\n`));
    menuDias += "\nDigite o número do dia desejado:";

    await sendWhatsAppMessage(phoneId, menuDias);

    await db
      .update(sessions)
      .set({
        step: "AWAITING_SPECIFIC_DATE",
        data: { ...stateData, availableDates },
        updatedAt: new Date(),
      })
      .where(eq(sessions.phone, cleanNumber));
  } else if (text === "3") {
    // 👇 A nova ação caso ele desista 👇
    await sendWhatsAppMessage(
      phoneId,
      "Sem problemas! Atendimento cancelado. Quando quiser agendar, é só mandar um 'Oi'.",
    );
    await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
  } else {
    // Atualizamos o fallback também
    await sendWhatsAppMessage(
      phoneId,
      "Opção inválida. Digite 1 para Hoje, 2 para Outro dia ou 3 para cancelar.",
    );
  }
}

// Lida com o número de 1 a 7 que o cliente escolheu
export async function handleAwaitingSpecificDate(
  phoneId: string,
  text: string,
  cleanNumber: string,
  stateData: any,
) {
  const chosenIdx = parseInt(text) - 1;
  const availableDates = stateData.availableDates;

  if (isNaN(chosenIdx) || chosenIdx < 0 || chosenIdx >= availableDates.length) {
    await sendWhatsAppMessage(
      phoneId,
      "Opção inválida. Escolha um número correspondente ao dia na lista.",
    );
    return;
  }

  const chosenDateObj = availableDates[chosenIdx];
  await sendWhatsAppMessage(
    phoneId,
    `Buscando horários para o dia ${chosenDateObj.label}... ⏳`,
  );

  // Busca as vagas passando a data ISO do dia escolhido
  const slots = await getAvailableSlots(
    chosenDateObj.iso,
    stateData.service.durationInMinutes,
  );

  if (!slots || slots.length === 0) {
    // Volta um passo atrás na máquina de estados!
    await sendWhatsAppMessage(
      phoneId,
      `Poxa, não temos horários livres para o dia ${chosenDateObj.label}. 😕\n\nDigite *2* para ver a lista de dias novamente, ou *0* para reiniciar o atendimento.`,
    );

    // Devolve o cliente para a etapa de escolher o tipo de data
    await db
      .update(sessions)
      .set({
        step: "AWAITING_DATE_TYPE",
        updatedAt: new Date(),
      })
      .where(eq(sessions.phone, cleanNumber));
    return;
  }

  let menuSlots = `Horários livres para *${chosenDateObj.label}*:\n\n`;
  slots.forEach((h: string, i: number) => (menuSlots += `${i + 1} - ${h}\n`));
  menuSlots += "\nEscolha o número do horário desejado:";

  await sendWhatsAppMessage(phoneId, menuSlots);

  // Vai para a escolha do horário
  await db
    .update(sessions)
    .set({
      step: "AWAITING_SLOT",
      data: {
        ...stateData,
        availableSlots: slots,
        date: chosenDateObj.iso,
        dateFormatted: chosenDateObj.label,
      },
      updatedAt: new Date(),
    })
    .where(eq(sessions.phone, cleanNumber));
}
