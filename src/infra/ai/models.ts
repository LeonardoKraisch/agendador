import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { generateText, LanguageModel } from "ai";

export type ModelConfig = {
  googleApiKey?: string;
  groqApiKey?: string;
  /** Um ou mais modelos Google, separados por vírgula, em ordem de preferência. */
  primaryModel: string;
  /** Um ou mais modelos Groq, separados por vírgula, tentados depois dos Google. */
  fallbackModel: string;
};

/** Opções por provedor, repassadas como `providerOptions` do AI SDK. */
export type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]["providerOptions"]>;

export type LabeledModel = { label: string; model: LanguageModel; providerOptions?: ProviderOptions };

// Flash-Lite primeiro: classificar intenção não exige modelo maior, e ele é mais rápido
// e tem cota gratuita maior. O segundo só entra se o primeiro falhar (503, 429, timeout).
export const DEFAULT_PRIMARY_MODEL = "gemini-3.5-flash-lite,gemini-3.8-flash";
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

const ids = (list: string) => list.split(",").map((s) => s.trim()).filter(Boolean);

/** Modelos em ordem de preferência; só entram os provedores que têm chave configurada. */
export function buildModels(c: ModelConfig): LabeledModel[] {
  const out: LabeledModel[] = [];
  if (c.googleApiKey) {
    const google = createGoogleGenerativeAI({ apiKey: c.googleApiKey });
    for (const id of ids(c.primaryModel)) {
      out.push({ label: `google:${id}`, model: google(id), providerOptions: googleOptions(id) });
    }
  }
  if (c.groqApiKey) {
    const groq = createGroq({ apiKey: c.groqApiKey });
    for (const id of ids(c.fallbackModel)) {
      out.push({ label: `groq:${id}`, model: groq(id), providerOptions: groqOptions(id) });
    }
  }
  return out;
}
