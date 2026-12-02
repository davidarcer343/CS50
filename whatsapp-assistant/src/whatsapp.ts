import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config.ts";
import { db, getKV, setKV } from "./db.ts";

const API = `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`;
const MAX_LEN = 4000; // WhatsApp admite 4096 caracteres por mensaje de texto
// La ventana de servicio de WhatsApp dura 24 h desde tu último mensaje; dejamos margen.
const WINDOW_MS = 23.5 * 60 * 60 * 1000;

async function callApi(payload: Record<string, unknown>): Promise<void> {
  if (config.WHATSAPP_DRY_RUN) {
    console.log("[whatsapp:dry-run]", JSON.stringify(payload, null, 2));
    return;
  }
  const res = await fetch(API, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
  });
  if (!res.ok) {
    throw new Error(`WhatsApp API ${res.status}: ${await res.text()}`);
  }
}

/** Parte un texto largo en trozos que WhatsApp acepte, cortando por párrafos o líneas. */
export function splitMessage(text: string, max = MAX_LEN): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max);
    if (cut < max * 0.5) cut = rest.lastIndexOf("\n", max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(" ", max);
    if (cut <= 0) cut = max;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

async function sendTextNow(text: string): Promise<void> {
  for (const body of splitMessage(text)) {
    await callApi({ to: config.OWNER_WHATSAPP, type: "text", text: { body, preview_url: false } });
  }
}

async function sendTemplate(): Promise<void> {
  await callApi({
    to: config.OWNER_WHATSAPP,
    type: "template",
    template: { name: config.WHATSAPP_TEMPLATE_NAME, language: { code: config.WHATSAPP_TEMPLATE_LANG } },
  });
}

export function recordInbound(): void {
  setKV("last_inbound_at", String(Date.now()));
}

function windowOpen(): boolean {
  const last = Number(getKV("last_inbound_at") ?? 0);
  return Date.now() - last < WINDOW_MS;
}

/**
 * Envía un mensaje iniciado por el bot (resumen, alerta).
 * Si la ventana de 24 h está cerrada, WhatsApp solo permite plantillas aprobadas:
 * guardamos el texto y mandamos la plantilla; en cuanto respondas, se entrega todo.
 */
export async function notify(text: string): Promise<void> {
  if (windowOpen()) {
    await sendTextNow(text);
    return;
  }
  const pending = (db.prepare("SELECT COUNT(*) AS n FROM outbox").get() as { n: number }).n;
  db.prepare("INSERT INTO outbox (text) VALUES (?)").run(text);
  if (pending === 0) await sendTemplate(); // un solo aviso aunque se acumulen varios mensajes
}

/** Respuesta a un mensaje tuyo: la ventana siempre está abierta. */
export async function reply(text: string): Promise<void> {
  await sendTextNow(text);
}

/** Entrega lo que quedó en cola mientras la ventana estaba cerrada. */
export async function flushOutbox(): Promise<void> {
  const rows = db.prepare("SELECT id, text FROM outbox ORDER BY id").all() as { id: number; text: string }[];
  for (const row of rows) {
    await sendTextNow(row.text);
    db.prepare("DELETE FROM outbox WHERE id = ?").run(row.id);
  }
}

/** Marca el mensaje como leído y muestra "escribiendo…" mientras el bot piensa. */
export async function markReadAndTyping(messageId: string): Promise<void> {
  try {
    await callApi({ status: "read", message_id: messageId, typing_indicator: { type: "text" } });
  } catch (err) {
    console.warn("No se pudo mostrar el indicador de escritura:", (err as Error).message);
  }
}

export function verifySignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", config.WHATSAPP_APP_SECRET).update(rawBody).digest();
  const received = Buffer.from(signatureHeader.slice("sha256=".length), "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export type InboundMessage = { id: string; from: string; text: string | null; type: string };

type WebhookBody = {
  entry?: {
    changes?: {
      value?: {
        messages?: {
          id: string;
          from: string;
          type: string;
          text?: { body: string };
          button?: { text: string };
          interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
        }[];
      };
    }[];
  }[];
};

export function parseWebhook(body: WebhookBody): InboundMessage[] {
  const out: InboundMessage[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        const text =
          m.text?.body ??
          m.button?.text ??
          m.interactive?.button_reply?.title ??
          m.interactive?.list_reply?.title ??
          null;
        out.push({ id: m.id, from: m.from, text, type: m.type });
      }
    }
  }
  return out;
}
