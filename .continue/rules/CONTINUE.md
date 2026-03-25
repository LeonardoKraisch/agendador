# CONTINUE.md - AI Agent Instructions for Barbearia Bot

---

## 🤖 AGENT DIRECTIVES

Before making any changes to this codebase, you MUST:

1. Identify which state in the `sessions` table your change affects.
2. Use the `read_file` tool to examine `src/app.ts` if modifying the webhook flow.
3. Use the `read_file` tool to examine `src/services/calendarService.ts` if modifying time or scheduling logic.
4. Never assume the database schema has changed; rely ONLY on the schema defined in this document.

## 🎯 PROJECT SUMMARY

**Type:** Node.js Express server with persistent state machine  
**Purpose:** WhatsApp bot that schedules haircuts at a barbershop using Google Calendar  
**Main Entry Point:** `src/app.ts` - Contains POST `/webhook` handler  
**Database:** Neon Postgres (via Drizzle ORM)  
**External APIs:** Google Calendar API, Evolution API (WhatsApp)

---

## 📁 FILE STRUCTURE & RESPONSIBILITIES

```
src/
├── app.ts                    # Main webhook handler + state machine logic (EDIT THIS FIRST)
├── index.ts                  # Empty file - do not use
├── config/
│   ├── index.ts             # Initializes DB + Google Calendar clients
│   └── google_credentials.json  # Service account (DO NOT COMMIT)
├── database/
│   ├── schema.ts            # Table definitions: customers, services, sessions
│   └── seed.ts              # Populate initial data
└── services/
    └── calendarService.ts   # Functions: getAvailableSlots(), createBooking()
```

---

## 🔄 STATE MACHINE FLOWCHART

**ONLY 4 VALID STATES EXIST:**

1. **IDLE** → First message or after reset
2. **AWAITING_NAME** → Waiting for customer name
3. **AWAITING_SERVICE** → Waiting for service selection (number 1, 2, 3, etc)
4. **AWAITING_SLOT** → Waiting for time slot selection (number 1, 2, 3, etc)

**Flow Diagram:**

```
Message → Check if reset → IDLE (known customer?)
                             ├─ YES → Ask service
                             └─ NO → Ask name
                      ↓
                   AWAITING_NAME → Save customer → Ask service
                      ↓
                   AWAITING_SERVICE → Validate number → Get slots
                      ↓
                   AWAITING_SLOT → Validate number → Create calendar event → DELETE SESSION
```

---

## 📋 EXACT STEPS WHEN MESSAGE ARRIVES

### STEP 1: Check Message Type (Lines 50-67 in app.ts)

DO reject and return immediately if ANY of these are TRUE:

- `data.event !== "messages.upsert"` (wrong event type)
- `msgData.key.fromMe === true` (message from bot itself)
- `msgData.message?.protocolMessage` exists (system message)
- `phoneId.includes("@lid")` (WhatsApp group broadcast)
- `phoneId.includes("@g.us")` (WhatsApp group message)

### STEP 2: Extract Data (Lines 69-76 in app.ts)

EXTRACT EXACTLY:

- `phoneId = msgData.key.remoteJid` (format: "5511999999999@s.us")
- `cleanNumber = phoneId.split("@")[0]` (format: "5511999999999")
- `text = msgData.message?.conversation || msgData.message?.extendedTextMessage?.text || ""`
- If `text` is empty, return error

### STEP 3: Check for "reset" Command (Lines 78-86 in app.ts)

IF `text.toLowerCase() === "reset"`:

- DELETE row from `sessions` table where `phone = cleanNumber`
- Call `sendWhatsAppMessage(phoneId, "🔄 Conversa reiniciada. Mande um 'Oi' para recomeçar.")`
- RETURN immediately - do not continue

### STEP 4: Load Current State (Lines 88-92 in app.ts)

QUERY database:

```sql
SELECT * FROM sessions WHERE phone = '5511999999999'
```

- If no row exists: `currentState = { step: "IDLE", data: {} }`
- If row exists: `currentState = row` (use data as-is)

### STEP 5: Check for Greeting (Lines 94-97 in app.ts)

IF `text.toLowerCase().trim()` matches ANY of these words:

- "oi", "ola", "olá", "bom dia", "boa tarde", "boa noite"

**THEN FORCE:** `currentState.step = "IDLE"` (restart the flow)

---

## 🎭 STATE HANDLER RULES

### STATE: IDLE

**When:** First message OR after greeting OR after reset

**DO:**

1. Query `SELECT * FROM customers WHERE phone = '5511999999999'`
2. IF customer found:
   - Get all services: `SELECT * FROM services`
   - Format menu: "Qual serviço?\n1 - Corte\n2 - Barba..."
   - Send message: `Fala {name}, bom te ver de novo!\n\n{menu}`
   - INSERT/UPDATE sessions SET step="AWAITING_SERVICE", data={nome: name}
3. IF customer NOT found:
   - Send: `Olá! Sou o assistente da Barbearia. Qual é o seu nome?`
   - INSERT sessions SET step="AWAITING_NAME", data={}

**DON'T:**

- Ask for service before knowing the name
- Skip the database check
- Send empty menu

---

### STATE: AWAITING_NAME

**When:** New customer enters their name

**DO:**

1. Validate `text` is not empty
2. INSERT/UPDATE customers: `{ name: text, phone: cleanNumber }`
3. Get all services: `SELECT * FROM services`
4. Format menu
5. Send: `Prazer, {text}!\n\nQual serviço?\n{menu}`
6. UPDATE sessions: `step="AWAITING_SERVICE", data={nome: text}`

**DON'T:**

- Accept empty names
- Skip database save
- Forget to update session with customer name

---

### STATE: AWAITING_SERVICE

**When:** Customer selects service (they send "1", "2", etc)

**DO:**

1. Parse `serviceId = parseInt(text)`
2. IF `isNaN(serviceId)` → Send "Opção inválida" → return
3. Query service: `SELECT * FROM services WHERE id = serviceId`
4. IF not found → Send "Opção inválida" → return
5. IF found:
   - Send: `Você escolheu *{serviceName}*. Buscando horários... ⏳`
   - Get today's date in "en-CA" timezone (Brazil Sao Paulo)
   - Call `getAvailableSlots(dateHoje, service.durationInMinutes)`
   - IF slots empty → Send "Sem horários para hoje" → return
   - Format slots menu: "1 - 09:00\n2 - 09:30..."
   - UPDATE sessions: `step="AWAITING_SLOT", data={...currentData, service, availableSlots, date}`

**DON'T:**

- Accept non-numeric input
- Proceed if service not found
- Fetch slots for wrong date
- Skip error when no slots available

---

### STATE: AWAITING_SLOT

**When:** Customer selects time slot (they send "1", "2", etc)

**DO:**

1. Parse `idx = parseInt(text) - 1`
2. Get data from session: `stateData = currentState.data`
3. Check if `idx` is valid: `0 <= idx < stateData.availableSlots.length`
4. IF invalid → Send "Escolha um número da lista" → return
5. IF valid:
   - Get slot: `slot = stateData.availableSlots[idx]` (format: "09:30")
   - Send: `⏳ Reservando às {slot}...`
   - Build ISO datetime: `startIso = "{date}T{slot}:00-03:00"` (Brazil timezone)
   - Calculate end time: add `service.durationInMinutes` minutes
   - Build end ISO: `endIso = "{date}T{endHour}:{endMin}:00-03:00"`
   - Call `createBooking(stateData.nome, cleanNumber, startIso, endIso)`
   - IF success: Send `✅ Confirmado para as *{slot}*!`
   - DELETE from sessions WHERE phone = cleanNumber
   - IF error: Send "Erro ao agendar. Tente 'Oi'." + DELETE session

**DON'T:**

- Accept non-numeric input
- Use minutes or hours without proper formatting
- Leave session in database if booking succeeds
- Skip error handling for calendar API failures

---

## 🔍 FUNCTION SPECIFICATIONS

### `sendWhatsAppMessage(remoteJid, text)`

**Location:** `src/app.ts` lines 15-43

**Parameters:**

- `remoteJid`: Format "5511999999999@s.us"
- `text`: Plain string (emojis OK)

**Behavior:**

- IF `cleanNumber === "00000000000"` → Print to console instead of calling API
- ELSE → POST to `http://127.0.0.1:8080/message/sendText/barbearia`
- Headers: `{ apikey: EVOLUTION_API_KEY, Content-Type: application/json }`
- Payload: `{ number: cleanNumber, text, delay: 1200 }`

**Error Handling:**

- Catch network errors and log to console
- Do NOT crash server
- Do NOT retry automatically

---

### `getAvailableSlots(date, durationInMinutes)`

**Location:** `src/services/calendarService.ts` lines 5-68

**Parameters:**

- `date`: Format "2026-03-25" (YYYY-MM-DD)
- `durationInMinutes`: Integer (e.g., 30, 60)

**Returns:**

- Array of strings: `["09:00", "09:30", "10:00"]`
- Empty array if NO slots available

**Key Logic:**

1. Convert date to ISO timestamps with Brazil timezone (-03:00)
2. Query Google Calendar freebusy between 09:00-18:00
3. Mark slots as "busy" if they overlap with calendar events
4. Skip any slot starting within 15 minutes from now
5. Return only available (non-busy) slots
6. All times formatted as HH:mm in Brazil timezone

---

### `createBooking(clientName, clientPhone, startTime, endTime)`

**Location:** `src/services/calendarService.ts` lines 70-120

**Parameters:**

- `clientName`: String (customer name)
- `clientPhone`: String (format: "5511999999999")
- `startTime`: ISO format with timezone "2026-03-25T09:00:00-03:00"
- `endTime`: ISO format with timezone "2026-03-25T09:30:00-03:00"

**Steps:**

1. Upsert customer: INSERT/UPDATE customers table
2. Create Google Calendar event:
   - Title: `💈 Corte: {clientName}`
   - Description: `Agendamento via WhatsApp.\nTelefone: {clientPhone}`
   - Set start/end times with Brazil timezone
   - Add 10-minute popup reminder
3. Return success with eventId OR throw error

**Error Handling:**

- IF Google API fails: Throw error (don't silently fail)
- Customer is still saved in database on error
- Session is deleted on error so user can retry

---

## ✅ DATABASE SCHEMA

### Table: `customers`

```sql
CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
)
```

### Table: `services`

```sql
CREATE TABLE services (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  duration_in_minutes INTEGER NOT NULL
)
```

**Expected rows:** (1, "Corte", 30), (2, "Corte + Barba", 60)

### Table: `sessions`

```sql
CREATE TABLE sessions (
  phone TEXT PRIMARY KEY,
  step TEXT NOT NULL,
  data JSONB,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
)
```

**Valid `step` values:** "IDLE", "AWAITING_NAME", "AWAITING_SERVICE", "AWAITING_SLOT"

---

## 🚨 COMMON ERRORS & HOW TO FIX

| Error             | Cause                            | Fix                                                              |
| ----------------- | -------------------------------- | ---------------------------------------------------------------- |
| "Sem horários"    | No slots in getAvailableSlots    | Check Google Calendar has no all-day events blocking 09:00-18:00 |
| "Erro ao agendar" | Google API failed (quota/auth)   | Check GOOGLE_CALENDAR_ID, credentials.json path, API quota       |
| "Opção inválida"  | User sent text instead of number | Message tells them to choose a number - this is OK               |
| Bot crashes       | Unhandled exception in webhook   | Wrap all DB queries in try/catch                                 |
| Wrong timezone    | Slot times don't match calendar  | All dates MUST use "America/Sao_Paulo" timezone                  |

---

## 🧪 TESTING CHECKLIST

**Before committing ANY change:**

- [ ] Start server: `npm run dev`
- [ ] Send message with virtual number "00000000000@s.us" (logs to console)
- [ ] Test flow: "Oi" → "Seu Nome" → "1" (service) → "1" (slot)
- [ ] Verify customer saved in database: `db.select().from(customers)`
- [ ] Verify session created then deleted after booking
- [ ] Test "reset" command deletes only session, not customer
- [ ] Test invalid input: "abc" for service, "999" for slot
- [ ] Test greeting keywords: "oi", "olá", "bom dia"

---

## 📝 MODIFICATION PATTERNS

### To Add New State:

1. Add new `case "NEW_STATE":` block in switch(currentState.step)
2. Make sure ALL paths update session or DELETE it
3. Add row to checklist above

### To Add New Service:

1. INSERT into services table with name + durationInMinutes
2. Service ID will be auto-assigned
3. No code change needed

### To Add New Greeting:

1. Find line 94 in app.ts: `const saudacoes = [...`
2. Add word to array
3. Test with that word

### To Change Error Message:

1. Search for `sendWhatsAppMessage(phoneId, "...")`
2. Edit the text directly
3. Keep emoji format for consistency

---

## 🚀 NEXT STEPS FOR AI AGENTS

**Priority 1: If Adding Feature**

- Identify which state(s) it affects
- Write SQL query first
- Then add webhook logic
- Test before committing

**Priority 2: If Fixing Bug**

- Find exact line in app.ts
- Check if it's state-dependent
- Use console.log to debug (remember "00000000000" sends to console)
- Verify database state after fix

**Priority 3: If Refactoring**

- DO NOT change state names or order
- DO NOT change database schema without migration
- Keep sendWhatsAppMessage the same (it has special 00000000000 handling)
- Test full flow before committing
