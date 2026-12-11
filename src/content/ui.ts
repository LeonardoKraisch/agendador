/** Textos da interface do chat, nos dois idiomas. O inglês tem o tipo do português. */

export const LANGS = ["pt", "en"] as const;
export type Lang = (typeof LANGS)[number];
export const isLang = (x: string): x is Lang => (LANGS as readonly string[]).includes(x);

const pt = {
  htmlLang: "pt-BR",
  title: "Agendador: agente de agendamento com IA restrita",
  description: "Demo de um agente de agendamento parametrizável. A IA só interpreta o pedido; regras e respostas são do sistema.",
  intro:
    "O mesmo agente atende negócios diferentes, configurados só por um perfil. A IA apenas interpreta o pedido; horários, regras e todas as respostas vêm do sistema.",
  note: "Demonstração: os agendamentos não são reais.",
  other: { label: "English", href: "/en", lang: "en" },
  demos: [
    { id: "barbearia-centro", name: "Barbearia Centro", hint: 'Tente: "corte amanhã depois das 17h"' },
    { id: "clinica-movimento", name: "Clínica Movimento", hint: 'Tente: "avaliação na sexta de manhã"' },
  ],
  chat: {
    label: "Chat de agendamento",
    tabs: "Negócio de exemplo",
    options: "Opções",
    typing: "digitando…",
    message: "Mensagem",
    send: "Enviar",
    rateLimited: "Muitas mensagens. Aguarde um minuto.",
    offline: "Não consegui falar com o servidor. Tente de novo.",
  },
};

export type UiText = typeof pt;

const en: UiText = {
  htmlLang: "en",
  title: "Agendador: a scheduling agent with constrained AI",
  description: "Demo of a configurable scheduling agent. The AI only interprets the request; rules and replies come from the system.",
  intro:
    "One agent serves different businesses, each described only by a profile. The AI just interprets the request; times, rules and every reply come from the system.",
  note: "Demo: bookings are not real.",
  other: { label: "Português", href: "/pt", lang: "pt-BR" },
  demos: [
    { id: "downtown-barbers", name: "Downtown Barbers", hint: 'Try: "haircut tomorrow after 5pm"' },
    { id: "barbearia-centro", name: "Barbearia Centro (PT)", hint: 'Tente: "corte amanhã depois das 17h"' },
  ],
  chat: {
    label: "Scheduling chat",
    tabs: "Sample business",
    options: "Options",
    typing: "typing…",
    message: "Message",
    send: "Send",
    rateLimited: "Too many messages. Please wait a minute.",
    offline: "Couldn't reach the server. Please try again.",
  },
};

export const ui: Record<Lang, UiText> = { pt, en };
