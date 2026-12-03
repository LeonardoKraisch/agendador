import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { generateText, LanguageModel } from "ai";

export type ModelConfig = {
  googleApiKey?: string;
  groqApiKey?: string;
  /**
   * Fila de modelos em ordem de preferência, "provedor:modelo" separados por vírgula.
   * Ex.: "groq:openai/gpt-oss-20b,google:gemini-3.5-flash-lite". O seguinte só é tentado
   * se o anterior falhar; provedor sem chave configurada fica de fora.
   */
  models: string;
};

/** Opções por provedor, repassadas como `providerOptions` do AI SDK. */
export type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]["providerOptions"]>;

export type LabeledModel = { label: string; model: LanguageModel; providerOptions?: ProviderOptions };

// Groq primeiro: no plano grátis, foi o mais rápido (~0,5 s) e o mais estável na avaliação.
// Ele erra mais datas, mas datas e horas explícitas são calculadas pelas regras do núcleo.
export const DEFAULT_MODELS = "groq:openai/gpt-oss-20b,google:gemini-3.5-flash-lite";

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

/** Modelos em ordem de preferência; entradas sem chave ou com provedor desconhecido ficam de fora. */
export function buildModels(c: ModelConfig): LabeledModel[] {
  const google = c.googleApiKey ? createGoogleGenerativeAI({ apiKey: c.googleApiKey }) : undefined;
  const groq = c.groqApiKey ? createGroq({ apiKey: c.groqApiKey }) : undefined;
  const out: LabeledModel[] = [];
  for (const entry of c.models.split(",").map((x) => x.trim()).filter(Boolean)) {
    const sep = entry.indexOf(":");
    const provider = entry.slice(0, sep);
    const id = entry.slice(sep + 1);
    if (sep < 1 || !id) continue;
    if (provider === "google" && google) {
      out.push({ label: entry, model: google(id), providerOptions: googleOptions(id) });
    } else if (provider === "groq" && groq) {
      out.push({ label: entry, model: groq(id), providerOptions: groqOptions(id) });
    }
  }
  return out;
}
