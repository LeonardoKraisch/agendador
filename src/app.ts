import "dotenv/config";
import express from "express";
// Importando as funções que você já validou no teste anterior
import {
  getAvailableSlots,
  createBooking,
} from "./services/calendarService.ts";

const app = express();
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// 1. Rota de Verificação (Health Check)
app.get("/", (req, res) => {
  res.send("🚀 Servidor do Agente Barbearia Online!");
});

// 2. O Webhook que a Evolution API está tentando acessar
app.post("/webhook", async (req, res) => {
  const data = req.body;

  // Log para você ver a mensagem chegando no terminal
  console.log("📩 Evento recebido da Evolution:", data.event);

  // Se for uma mensagem nova...
  if (data.event === "messages.upsert") {
    const messageText =
      data.data.message.conversation ||
      data.data.message.extendedTextMessage?.text;
    const sender = data.data.key.remoteJid;

    console.log(`💬 Mensagem de ${sender}: ${messageText}`);

    // Exemplo de resposta automática (Lógica Inicial)
    if (
      messageText?.toLowerCase().includes("horário") ||
      messageText?.toLowerCase().includes("agendar")
    ) {
      const hoje = new Date().toISOString().split("T")[0];
      const slots = await getAvailableSlots(hoje, 30);

      console.log("🤖 Busquei no Google Calendar e achei:", slots);
      // TODO: Chamar a Evolution para responder o cliente no WhatsApp
    }
  }

  // SEMPRE responda 200 para a Evolution não ficar tentando reenviar a mesma mensagem
  res.status(200).json({ status: "SUCCESS" });
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`\n✅ Servidor Node.js rodando em http://localhost:${PORT}`);
  console.log(`👉 Agora o erro 'ECONNREFUSED' nos logs do Docker vai parar!`);
});
