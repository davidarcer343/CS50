import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.ts";

export const client = new Anthropic(config.ANTHROPIC_API_KEY ? { apiKey: config.ANTHROPIC_API_KEY } : {});

// Modelos que admiten el reintento automático en otro modelo cuando un filtro de seguridad
// rechaza la petición. Haiku 5.5 no lo admite: con él no se envía el parámetro.
const FALLBACK_MODELS = new Set([
  "claude-fable-5-2",
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
]);

/** Parámetros comunes de cada llamada: modelo y, si el modelo lo admite, reintento ante rechazos. */
export function modelParams(model: string) {
  if (!FALLBACK_MODELS.has(model)) return { model };
  return {
    model,
    betas: ["server-side-fallback-2026-07-01"] as Anthropic.Beta.AnthropicBeta[],
    fallbacks: "default" as const,
  };
}

export function nowInTz(): string {
  return new Date().toLocaleString("es-CO", {
    timeZone: config.TIMEZONE,
    dateStyle: "full",
    timeStyle: "short",
  });
}

export function todayISO(): string {
  // en-CA da formato YYYY-MM-DD
  return new Date().toLocaleDateString("en-CA", { timeZone: config.TIMEZONE });
}

export function ownerContextBlock(): string {
  return config.OWNER_CONTEXT ? `\n\nContexto sobre el usuario:\n${config.OWNER_CONTEXT}` : "";
}

export function textOf(message: Anthropic.Beta.BetaMessage): string {
  if (message.stop_reason === "refusal") {
    return "No pude procesar esa solicitud. Intenta reformularla.";
  }
  return message.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}
