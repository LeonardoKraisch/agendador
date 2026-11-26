import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Agendador: agente de agendamento com IA restrita",
  description:
    "Demo de um agente de agendamento parametrizável. A IA só interpreta o pedido; regras e respostas são do sistema.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
