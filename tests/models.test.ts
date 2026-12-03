import assert from "node:assert/strict";
import { test } from "node:test";
import { buildModels, DEFAULT_MODELS } from "../src/infra/ai/models.ts";

const labels = (c: Parameters<typeof buildModels>[0]) => buildModels(c).map((m) => m.label);

test("modelos: a fila segue a ordem configurada, entre provedores", () => {
  assert.deepEqual(
    labels({ googleApiKey: "k", groqApiKey: "k", models: "groq:openai/gpt-oss-20b, google:gemini-3.5-flash-lite,google:gemini-3.8-flash" }),
    ["groq:openai/gpt-oss-20b", "google:gemini-3.5-flash-lite", "google:gemini-3.8-flash"],
  );
  assert.deepEqual(labels({ googleApiKey: "k", groqApiKey: "k", models: DEFAULT_MODELS })[0], "groq:openai/gpt-oss-20b");
});

test("modelos: sem chave ou com provedor desconhecido, fica de fora", () => {
  assert.deepEqual(labels({ googleApiKey: "k", models: "groq:openai/gpt-oss-20b,google:gemini-3.5-flash-lite" }), ["google:gemini-3.5-flash-lite"]);
  assert.deepEqual(labels({ googleApiKey: "k", groqApiKey: "k", models: "openai:gpt-5,gemini-sem-prefixo,:x,groq:" }), []);
  assert.deepEqual(labels({ models: DEFAULT_MODELS }), []);
});

test("modelos: raciocínio mínimo aceito por geração", () => {
  const [g3, g25, oss] = buildModels({ googleApiKey: "k", groqApiKey: "k", models: "google:gemini-3.8-flash,google:gemini-2.5-flash,groq:openai/gpt-oss-20b" });
  assert.deepEqual(g3!.providerOptions, { google: { thinkingConfig: { thinkingLevel: "low" } } });
  assert.deepEqual(g25!.providerOptions, { google: { thinkingConfig: { thinkingBudget: 0 } } });
  assert.deepEqual(oss!.providerOptions, { groq: { reasoningEffort: "low" } });
});
