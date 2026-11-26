import { Chat } from "../components/chat.tsx";

const DEMOS = [
  { id: "barbearia-centro", name: "Barbearia Centro", hint: 'Tente: "corte amanhã depois das 17h"' },
  { id: "clinica-movimento", name: "Clínica Movimento", hint: 'Tente: "avaliação na sexta de manhã"' },
];

export default function Page() {
  return (
    <main className="page">
      <header className="intro">
        <h1>Agendador</h1>
        <p>
          O mesmo agente atende negócios diferentes, configurados só por um perfil. A IA apenas
          interpreta o pedido; horários, regras e todas as respostas vêm do sistema.
        </p>
        <p className="demo-note">Demonstração: os agendamentos não são reais.</p>
      </header>
      <Chat demos={DEMOS} />
    </main>
  );
}
