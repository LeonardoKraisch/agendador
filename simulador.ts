// simulador.ts
const mensagem = process.argv.slice(2).join(" ") || "Oi";

const body = {
  event: "messages.upsert",
  data: {
    key: {
      remoteJid: "00000000000@s.whatsapp.net", // O nosso número falso combinado
      fromMe: false,
    },
    message: {
      conversation: mensagem,
    },
  },
};

fetch("http://localhost:3000/webhook", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
})
  .then(() => console.log(`\nVocê digitou no simulador: "${mensagem}"`))
  .catch((err) => console.error("Erro ao simular:", err));
