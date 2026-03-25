// ==========================================
// 1. FUNÇÃO DE ENVIO DE MENSAGEM (V2)
// ==========================================
export async function sendWhatsAppMessage(remoteJid: string, text: string) {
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
