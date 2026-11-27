/**
 * Testa o intérprete de IA isoladamente, sem banco nem servidor.
 * Uso: npm run ai:check            (frase padrão)
 *      npm run ai:check -- "texto"  (frase sua)
 * Mostra só o modelo, o tempo e a intenção extraída; nunca imprime chaves.
 */
import { readFileSync } from "node:fs";
import { parseProfile } from "../src/core/profile.ts";
import { validateIntent } from "../src/core/intent.ts";
import { createAiInterpreter } from "../src/infra/ai/interpreter.ts";
import { buildModels, DEFAULT_FALLBACK_MODEL, DEFAULT_PRIMARY_MODEL } from "../src/infra/ai/models.ts";

const e = process.env;
const text = process.argv[2] ?? "quero cortar o cabelo sexta à tarde";
const profile = parseProfile(JSON.parse(readFileSync("profiles/barbearia-centro.json", "utf8")));
const all = buildModels({
  googleApiKey: e.GOOGLE_GENERATIVE_AI_API_KEY || undefined,
  groqApiKey: e.GROQ_API_KEY || undefined,
  primaryModel: e.AI_PRIMARY_MODEL || DEFAULT_PRIMARY_MODEL,
  fallbackModel: e.AI_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL,
});
if (!all.length) throw new Error("Nenhuma chave de IA configurada no .env.local");

const now = new Date();
console.log(`frase: "${text}"\n`);
for (const m of all) {
  const interpreter = createAiInterpreter({
    models: [m],
    timeoutMs: Number(e.AI_TIMEOUT_MS) || 6000,
    log: (event, data) => console.log("  ", event, JSON.stringify(data)),
  });
  const t0 = Date.now();
  try {
    const raw = await interpreter.interpret({ text, profile, now });
    console.log(`OK  ${m.label}  ${Date.now() - t0} ms`);
    console.log("  bruto:   ", JSON.stringify(raw));
    console.log("  validado:", JSON.stringify(validateIntent(raw, profile, now)));
  } catch {
    console.log(`FALHOU  ${m.label}  ${Date.now() - t0} ms`);
  }
  console.log();
}
