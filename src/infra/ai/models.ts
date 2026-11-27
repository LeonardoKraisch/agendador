import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

export type ModelConfig = {
  googleApiKey?: string;
  groqApiKey?: string;
  primaryModel: string;
  fallbackModel: string;
};

/** Modelos em ordem de preferência; só entram os que têm chave configurada. */
export function buildModels(c: ModelConfig): { label: string; model: LanguageModel }[] {
  const out: { label: string; model: LanguageModel }[] = [];
  if (c.googleApiKey) {
    out.push({ label: `google:${c.primaryModel}`, model: createGoogleGenerativeAI({ apiKey: c.googleApiKey })(c.primaryModel) });
  }
  if (c.groqApiKey) {
    out.push({ label: `groq:${c.fallbackModel}`, model: createGroq({ apiKey: c.groqApiKey })(c.fallbackModel) });
  }
  return out;
}
