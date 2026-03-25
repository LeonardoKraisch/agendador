import "dotenv/config";
import express from "express";
import { handleState } from "./flows/stateHandler.ts";

const app = express();
app.use(express.json({ limit: "50mb" }));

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
      return res.sendStatus(200);
    }

    // ==========================================
    // 🚨 2. A TRAVA DO TEMPO (NOVO) 🚨
    // ==========================================
    const currentTimestamp = Math.floor(Date.now() / 1000); // Hora de agora em segundos
    const msgTimestamp = msgData.messageTimestamp; // Hora da mensagem em segundos

    // Se a mensagem for mais velha que 2 minutos (120 segundos), ele ignora.
    if (msgTimestamp && currentTimestamp - msgTimestamp > 120) {
      console.log(
        `⏳ Ignorando histórico de mensagens de: ${phoneId.split("@")[0]}`,
      );
      return res.status(200).json({ status: "IGNORED_OLD_MESSAGE" });
    }

    const text =
      msgData.message?.conversation ||
      msgData.message?.extendedTextMessage?.text ||
      "";

    // Passa a responsabilidade para o StateHandler
    handleState(phoneId, text).catch(console.error);
  }
  res.status(200).json({ status: "SUCCESS" });
});

app.listen(3000, () => console.log(`🚀 Bot Barbearia Modular na porta 3000`));
