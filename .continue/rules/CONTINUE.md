# 💈 Barbearia Bot - Documentação Técnica e Fluxos

Este documento detalha a arquitetura modular, o esquema de banco de dados e a máquina de estados do Bot de Agendamento via WhatsApp.

---

## 🏗️ Arquitetura Modular (Pasta `src/`)

O projeto foi refatorado para seguir o princípio de responsabilidade única:

- **`app.ts`**: Porta de entrada (Webhook). Filtra mensagens antigas, grupos e mensagens do próprio bot.
- **`flows/stateHandler.ts`**: O "Maestro". Identifica o estado do usuário no banco e direciona para o arquivo de fluxo correto.
- **`flows/*.ts`**: Cada arquivo (ex: `dateFlow.ts`, `slotFlow.ts`) cuida de uma etapa específica da conversa.
- **`services/evolutionService.ts`**: Responsável apenas por enviar mensagens via API Evolution.
- **`services/calendarService.ts`**: Responsável por toda a comunicação com o Google Calendar.

---

## 🔄 Máquina de Estados (State Machine)

O bot utiliza a tabela `sessions` no Postgres para persistir onde o usuário parou.

| Estado                           | Descrição                            | Próximo Passo                               |
| :------------------------------- | :----------------------------------- | :------------------------------------------ |
| **IDLE**                         | Início ou após "Oi"                  | `AWAITING_NAME` ou `AWAITING_SERVICE`       |
| **AWAITING_NAME**                | Cadastro de novo cliente             | `AWAITING_SERVICE`                          |
| **AWAITING_SERVICE**             | Escolha do serviço (Corte, Barba...) | `AWAITING_DATE_TYPE`                        |
| **AWAITING_DATE_TYPE**           | Escolha entre "Hoje" ou "Outro dia"  | `AWAITING_SLOT` ou `AWAITING_SPECIFIC_DATE` |
| **AWAITING_SPECIFIC_DATE**       | Escolha de um dos próximos 7 dias    | `AWAITING_SLOT`                             |
| **AWAITING_SLOT**                | Escolha do horário disponível        | `AWAITING_CONFIRMATION`                     |
| **AWAITING_CONFIRMATION**        | Confirmação final (Sim/Não)          | **Finalizado (Sessão Deletada)**            |
| **AWAITING_CANCEL_CONFIRMATION** | Escolha de qual agendamento deletar  | **Finalizado (Sessão Deletada)**            |

---

## 🛠️ Comandos Globais (UX)

- **`0` ou `reset`**: Reseta a sessão do usuário em qualquer momento, permitindo recomeçar do "Oi".
- **`cancelar`**: Gatilho global que busca agendamentos futuros do número e entra no fluxo de cancelamento.

---

## 🛡️ Regras de Segurança e Negócio

1. **Trava de Mensagens Antigas**: O bot ignora mensagens com `timestamp` superior a 120 segundos para evitar loops em reinicializações.
2. **Margem de Segurança**: O bot não oferece horários que comecem em menos de 15 minutos a partir do horário atual.
3. **Fuso Horário**: Todas as operações de data utilizam obrigatoriamente `America/Sao_Paulo`.
4. **Persistência Precoce**: O nome do cliente é salvo na tabela `customers` assim que ele o digita, evitando que ele tenha que se identificar novamente se a sessão expirar.

---

## 🗄️ Esquema do Banco de Dados (Drizzle/Postgres)

### `customers`

- `id`: Serial (PK)
- `name`: Text
- `phone`: Text (Unique)

### `services`

- `id`: Serial (PK)
- `name`: Text
- `duration_in_minutes`: Integer

### `sessions`

- `phone`: Text (PK)
- `step`: Text
- `data`: JSONB (Armazena temporariamente: nome, serviço escolhido, data e slots disponíveis)

---

## 📝 Notas para o Desenvolvedor (Agente IA)

- Ao modificar o **`calendarService.ts`**, sempre passe o objeto `auth` nas chamadas `list` e `delete`.
- Nunca reative comandos de sistema como `ls` ou `exec`.
- Para testar sem gastar créditos de WhatsApp, use o número `00000000000` (o log sairá no console).
