import assert from "node:assert/strict";
import { test } from "node:test";
import { buildModels } from "../src/infra/ai/models.ts";

test("modelos: lista por vírgula, Google antes de Groq, só com chave", () => {
  const labels = (c: Parameters<typeof buildModels>[0]) => buildModels(c).map((m) => m.label);
  assert.deepEqual(
    labels({ googleApiKey: "k", groqApiKey: "k", primaryModel: "gemini-3.8-flash, gemini-3.5-flash-lite", fallbackModel: "openai/gpt-oss-20b" }),
    ["google:gemini-3.8-flash", "google:gemini-3.5-flash-lite", "groq:openai/gpt-oss-20b"],
  );
  assert.deepEqual(labels({ primaryModel: "gemini-3.8-flash", fallbackModel: "x" }), []);
});

test("modelos: raciocínio mínimo aceito por geração", () => {
  const [g3, g25] = buildModels({ googleApiKey: "k", primaryModel: "gemini-3.8-flash,gemini-2.5-flash", fallbackModel: "" });
  assert.deepEqual(g3!.providerOptions, { google: { thinkingConfig: { thinkingLevel: "low" } } });
  assert.deepEqual(g25!.providerOptions, { google: { thinkingConfig: { thinkingBudget: 0 } } });
});
