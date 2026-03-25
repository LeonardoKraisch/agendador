import "dotenv/config";
import express from "express";
import {
  getAvailableSlots,
  createBooking,
} from "./services/calendarService.ts";
import { db } from "./config/index.ts";
import { customers, services, sessions } from "./database/schema.ts"; // Adicionado services e sessions
import { eq } from "drizzle-orm";

const app = express();
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// ==========================================
// 1. FUNÇÃO DE ENVIO DE MENSAGEM (V2)
// ==========================================
async function sendWhatsAppMessage(remoteJid: string, text: string) {
  try {
    const cleanNumber = remoteJid.split("@")[0];
    if (cleanNumber === "00000000000") {
      console.log(
        `\n📱 [CELULAR SIMULADO RECEBEU]:\n${text}\n-------------------------`,
      );
      return;
    }

    const key = process.env.EVOLUTION_API_KEY as string;
    const response = await fetch(
      "http://127.0.0.1:8080/message/sendText/barbearia",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: key },
        body: JSON.stringify({ number: cleanNumber, text: text, delay: 1200 }),
      },
    );

    if (!response.ok) {
      const error = await response.json();
      console.error(`\n❌ Erro Evolution:`, JSON.stringify(error, null, 2));
    }
  } catch (error) {
    console.error("\n❌ Erro de rede Evolution:", error);
  }
}

// ==========================================
// 2. MÁQUINA DE ESTADOS (Persistente no Neon)
// ==========================================
app.post("/webhook", async (req, res) => {
  const data = req.body;

  if (data.event === "messages.upsert") {
    const msgData = data.data;
    const phoneId = msgData.key.remoteJid;

    if (
      msgData.key.fromMe ||
      msgData.message?.protocolMessage ||
      phoneId.includes("@lid") ||
      phoneId.includes("@g.us")
    ) {
      return res.status(200).json({ status: "IGNORED" });
    }

    const text =
      msgData.message?.conversation ||
      msgData.message?.extendedTextMessage?.text ||
      "";
    const cleanNumber = phoneId.split("@")[0];

    // Reset agora limpa apenas a sessão (mantém o cadastro do cliente)
    if (text.toLowerCase() === "reset") {
      await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
      await sendWhatsAppMessage(
        phoneId,
        "🔄 Conversa reiniciada. Mande um 'Oi' para recomeçar.",
      );
      return res.status(200).json({ status: "SUCCESS" });
    }

    // 🔍 BUSCA ESTADO DA SESSÃO NO BANCO
    const sessionRecord = await db
      .select()
      .from(sessions)
      .where(eq(sessions.phone, cleanNumber));
    const currentState = sessionRecord[0] || { step: "IDLE", data: {} };

    // 💡 VÁLVULA DE ESCAPE: Se o usuário quiser começar de novo com uma saudação
    const saudacoes = ["oi", "ola", "olá", "bom dia", "boa tarde", "boa noite"];
    if (saudacoes.includes(text.toLowerCase().trim())) {
      currentState.step = "IDLE"; // Força o início do fluxo
    }

    console.log(
      `\n[${cleanNumber}] Estado: ${currentState.step} | Mensagem: ${text}`,
    );

    switch (currentState.step) {
      case "IDLE":
        try {
          const dbResult = await db
            .select()
            .from(customers)
            .where(eq(customers.phone, cleanNumber));
          const isKnownUser = dbResult[0];

          // Busca serviços dinamicamente do banco
          const allServices = await db.select().from(services);
          const menuServices = allServices
            .map((s) => `${s.id} - ${s.name}`)
            .join("\n");

          if (isKnownUser) {
            await sendWhatsAppMessage(
              phoneId,
              `Fala ${isKnownUser.name}, bom te ver de novo!\n\nQual serviço você quer agendar?\n${menuServices}`,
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
        } catch (e) {
          console.error(e);
        }
        break;

      case "AWAITING_NAME":
        try {
          // 1. SALVAMENTO IMEDIATO NO POSTGRES (NEON)
          // Usamos o upsert para garantir que, se ele mudar de ideia sobre o nome, a gente atualize.
          await db
            .insert(customers)
            .values({ name: text, phone: cleanNumber })
            .onConflictDoUpdate({
              target: customers.phone,
              set: { name: text },
            });

          // 2. BUSCA OS SERVIÇOS PARA MOSTRAR O MENU
          const allServices = await db.select().from(services);
          const menuServices = allServices
            .map((s) => `${s.id} - ${s.name}`)
            .join("\n");

          await sendWhatsAppMessage(
            phoneId,
            `Prazer, ${text}!\n\nQual serviço você quer agendar hoje?\n${menuServices}`,
          );

          // 3. ATUALIZA A SESSÃO PARA A PRÓXIMA ETAPA
          await db
            .update(sessions)
            .set({
              step: "AWAITING_SERVICE",
              data: { nome: text }, // Mantemos o nome na mochila por conveniência
              updatedAt: new Date(),
            })
            .where(eq(sessions.phone, cleanNumber));
        } catch (error) {
          console.error("Erro ao salvar cliente no AWAITING_NAME:", error);
          await sendWhatsAppMessage(
            phoneId,
            "Ops, tive um problema ao salvar seu nome. Pode repetir?",
          );
        }
        break;

      case "AWAITING_SERVICE":
        const serviceId = parseInt(text);
        const sRecord = await db
          .select()
          .from(services)
          .where(eq(services.id, serviceId));
        const choice = sRecord[0];

        if (choice) {
          await sendWhatsAppMessage(
            phoneId,
            `Você escolheu *${choice.name}*. Buscando horários... ⏳`,
          );

          const dateHoje = new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/Sao_Paulo",
          }).format(new Date());
          const slots = await getAvailableSlots(
            dateHoje,
            choice.durationInMinutes,
          );

          if (!slots?.length) {
            await sendWhatsAppMessage(
              phoneId,
              "Sem horários para hoje. 😕 Digite *reset*.",
            );
            return res.status(200).send();
          }

          let menuSlots =
            "Horários livres hoje:\n\n" +
            slots.map((h, i) => `${i + 1} - ${h}`).join("\n") +
            "\n\nEscolha o número:";
          await sendWhatsAppMessage(phoneId, menuSlots);

          await db
            .update(sessions)
            .set({
              step: "AWAITING_SLOT",
              data: {
                ...(currentState.data as object),
                service: choice,
                availableSlots: slots,
                date: dateHoje,
              },
              updatedAt: new Date(),
            })
            .where(eq(sessions.phone, cleanNumber));
        } else {
          await sendWhatsAppMessage(phoneId, "Opção inválida.");
        }
        break;

      case "AWAITING_SLOT":
        const stateData = currentState.data as any;
        const idx = parseInt(text) - 1;

        if (
          stateData?.availableSlots &&
          idx >= 0 &&
          idx < stateData.availableSlots.length
        ) {
          const slot = stateData.availableSlots[idx];
          await sendWhatsAppMessage(phoneId, `⏳ Reservando às ${slot}...`);

          try {
            const startIso = `${stateData.date}T${slot}:00-03:00`;
            const end = new Date(
              new Date(startIso).getTime() +
                stateData.service.durationInMinutes * 60000,
            );
            const endIso = `${stateData.date}T${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}:00-03:00`;

            await createBooking(stateData.nome, cleanNumber, startIso, endIso);

            await sendWhatsAppMessage(
              phoneId,
              `✅ Confirmado para as *${slot}*!`,
            );
            await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
          } catch (e) {
            await sendWhatsAppMessage(phoneId, "Erro ao agendar. Tente 'Oi'.");
            await db.delete(sessions).where(eq(sessions.phone, cleanNumber));
          }
        } else {
          await sendWhatsAppMessage(phoneId, "Escolha um número da lista.");
        }
        break;
    }
  }
  res.status(200).json({ status: "SUCCESS" });
});

app.listen(3000, () =>
  console.log(`\n🤖 Bot Barbearia Persistente na 3000...\n`),
);
