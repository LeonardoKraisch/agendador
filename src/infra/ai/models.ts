import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { generateText, LanguageModel } from "ai";

export type ModelConfig = {
  googleApiKey?: string;
  groqApiKey?: string;
  primaryModel: string;
  fallbackModel: string;
};

/** Opções por provedor, repassadas como `providerOptions` do AI SDK. */
export type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]["providerOptions"]>;

export type LabeledModel = { label: string; model: LanguageModel; providerOptions?: ProviderOptions };

export const DEFAULT_PRIMARY_MODEL = "gemini-3.8-flash";
export const DEFAULT_FALLBACK_MODEL = "openai/gpt-oss-20b";

/**
 * Classificar uma frase não precisa de "raciocínio": desligá-lo reduz latência e custo
 * e evita que o pensamento consuma o limite de tokens de saída.
 * O ajuste depende da geração do modelo (Gemini 3+ usa nível; 2.5 usa orçamento).
 */
function googleOptions(modelId: string): ProviderOptions | undefined {
  const major = Number(/^gemini-(\d+)/.exec(modelId)?.[1] ?? 0);
  // "low" é o menor nível aceito por todos os Gemini 3+ ("minimal" é recusado em alguns, como o 3.8 Flash).
  if (major >= 3) return { google: { thinkingConfig: { thinkingLevel: "low" } } };
  if (/^gemini-2\.5-flash/.test(modelId)) return { google: { thinkingConfig: { thinkingBudget: 0 } } };
  return undefined;
}

function groqOptions(modelId: string): ProviderOptions | undefined {
  return /gpt-oss/.test(modelId) ? { groq: { reasoningEffort: "low" } } : undefined;
}

/** Modelos em ordem de preferência; só entram os que têm chave configurada. */
export function buildModels(c: ModelConfig): LabeledModel[] {
  const out: LabeledModel[] = [];
  if (c.googleApiKey) {
    out.push({
      label: `google:${c.primaryModel}`,
      model: createGoogleGenerativeAI({ apiKey: c.googleApiKey })(c.primaryModel),
      providerOptions: googleOptions(c.primaryModel),
    });
  }
  if (c.groqApiKey) {
    out.push({
      label: `groq:${c.fallbackModel}`,
      model: createGroq({ apiKey: c.groqApiKey })(c.fallbackModel),
      providerOptions: groqOptions(c.fallbackModel),
    });
  }
  return out;
}
