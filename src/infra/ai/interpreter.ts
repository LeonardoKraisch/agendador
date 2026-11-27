import { generateText, Output } from "ai";
import type { LabeledModel } from "./models.ts";
import { RawIntentSchema } from "../../core/intent.ts";
import type { InterpreterPort } from "../../core/ports.ts";
import { buildInterpreterPrompt } from "./prompt.ts";

export type InterpreterOptions = {
  /** Modelos em ordem de preferência; o seguinte só é tentado se o anterior falhar. */
  models: LabeledModel[];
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
      for (const { label, model, providerOptions } of opts.models) {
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
            ...(providerOptions ? { providerOptions } : {}),
          });
          return output;
        } catch (error) {
          lastError = error;
          opts.log?.("ai_model_failed", { model: label, ...describeError(error) });
        }
      }
      throw lastError ?? new Error("no_models_configured");
    },
  };
}

/**
 * Resumo do erro para log: tipo, status HTTP e mensagem curta do provedor.
 * Não inclui o texto do cliente nem a resposta do modelo.
 */
export function describeError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { error: "unknown" };
  const e = error as Error & { statusCode?: number; finishReason?: string; cause?: unknown };
  return {
    error: e.name,
    status: e.statusCode,
    finishReason: e.finishReason,
    message: e.message.slice(0, 300),
  };
}
