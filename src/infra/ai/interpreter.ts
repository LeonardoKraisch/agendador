import { generateText, type LanguageModel, Output } from "ai";
import { RawIntentSchema } from "../../core/intent.ts";
import type { InterpreterPort } from "../../core/ports.ts";
import { buildInterpreterPrompt } from "./prompt.ts";

export type InterpreterOptions = {
  /** Modelos em ordem de preferência; o seguinte só é tentado se o anterior falhar. */
  models: LanguageModel[];
  timeoutMs?: number;
  log?: (event: string, data: Record<string, unknown>) => void;
};

/**
 * Intérprete com saída estruturada. Sem ferramentas, sem histórico, temperatura 0,
 * resposta curta e tempo máximo. Devolve só o objeto; quem valida é o núcleo.
 */
export function createAiInterpreter(opts: InterpreterOptions): InterpreterPort {
  const timeoutMs = opts.timeoutMs ?? 6000;
  return {
    async interpret({ text, profile, now }) {
      const { system, prompt } = buildInterpreterPrompt(profile, now, text);
      let lastError: unknown;
      for (const [index, model] of opts.models.entries()) {
        try {
          const { output } = await generateText({
            model,
            system,
            prompt,
            output: Output.object({ schema: RawIntentSchema, name: "intent" }),
            temperature: 0,
            maxOutputTokens: 200,
            maxRetries: 0,
            abortSignal: AbortSignal.timeout(timeoutMs),
          });
          return output;
        } catch (error) {
          lastError = error;
          opts.log?.("ai_model_failed", {
            index,
            error: error instanceof Error ? error.name : "unknown",
          });
        }
      }
      throw lastError ?? new Error("no_models_configured");
    },
  };
}
