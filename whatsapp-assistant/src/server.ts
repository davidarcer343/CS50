import express from "express";
import cron from "node-cron";
import { chat, clearHistory } from "./assistant.ts";
import { config } from "./config.ts";
import { markSeen } from "./db.ts";
import { buildDigest } from "./digest.ts";
import { formatTask, listTasks } from "./tasks.ts";
import { checkNewEmail } from "./triage.ts";
import {
  flushOutbox,
  markReadAndTyping,
  notify,
  parseWebhook,
  recordInbound,
  reply,
  verifySignature,
  type InboundMessage,
} from "./whatsapp.ts";

const HELP = `🤖 *Tu asistente*
Escríbeme lo que necesites, por ejemplo:
• _¿Me respondió Laura sobre el contrato?_
• _¿Qué correos importantes tengo sin leer?_
• _Recuérdame pagar la tarjeta el viernes_
• _Ya hice el #3_

Atajos:
• *resumen*: el resumen del día ahora mismo
• *pendientes*: tu lista de pendientes
• *olvida*: borro la memoria de esta conversación
• *ayuda*: este mensaje`;

// Atiende un mensaje a la vez para que el historial no se mezcle.
let queue: Promise<void> = Promise.resolve();
function enqueue(job: () => Promise<void>): void {
  queue = queue.then(job).catch((err) => console.error("Error procesando tarea:", err));
}

async function handleMessage(msg: InboundMessage): Promise<void> {
  recordInbound();
  await markReadAndTyping(msg.id);
  await flushOutbox(); // entrega lo que quedó en cola mientras la ventana de 24 h estaba cerrada

  if (!msg.text) {
    await reply("Por ahora solo entiendo mensajes de texto. 🙏");
    return;
  }

  const command = msg.text.trim().toLowerCase();
  try {
    if (["ayuda", "help", "/ayuda", "/start"].includes(command)) {
      await reply(HELP);
    } else if (["resumen", "/resumen"].includes(command)) {
      await reply(await buildDigest());
    } else if (["pendientes", "/pendientes"].includes(command)) {
      const tasks = listTasks("open");
      await reply(tasks.length ? `📋 *Pendientes*\n${tasks.map(formatTask).join("\n")}` : "No tienes pendientes. 🎉");
    } else if (["olvida", "/olvida", "reiniciar"].includes(command)) {
      clearHistory();
      await reply("Listo, empecé una conversación nueva.");
    } else {
      await reply(await chat(msg.text));
    }
  } catch (err) {
    console.error("Error respondiendo:", err);
    await reply("Tuve un problema procesando eso. Intenta de nuevo en un momento.");
  }
}

const app = express();

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// Verificación del webhook que hace Meta al configurarlo
app.get("/webhook", (req, res) => {
  const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = req.query;
  if (mode === "subscribe" && token === config.WHATSAPP_VERIFY_TOKEN) {
    res.status(200).send(String(challenge));
  } else {
    res.sendStatus(403);
  }
});

app.post("/webhook", express.raw({ type: "application/json", limit: "1mb" }), (req, res) => {
  const raw = req.body as Buffer;
  if (!Buffer.isBuffer(raw) || !verifySignature(raw, req.header("x-hub-signature-256"))) {
    res.sendStatus(401);
    return;
  }
  res.sendStatus(200); // responder rápido; Meta reintenta si tardamos

  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return;
  }
  for (const msg of parseWebhook(body as Parameters<typeof parseWebhook>[0])) {
    if (msg.from !== config.OWNER_WHATSAPP) {
      console.warn(`Mensaje ignorado de un número que no es el tuyo: ${msg.from}`);
      continue;
    }
    if (!markSeen(msg.id)) continue; // reintento duplicado de Meta
    enqueue(() => handleMessage(msg));
  }
});

cron.schedule(
  config.DIGEST_CRON,
  () =>
    enqueue(async () => {
      const digest = await buildDigest();
      await notify(`☀️ ${digest}`);
    }),
  { timezone: config.TIMEZONE, name: "resumen-diario" },
);

cron.schedule(config.POLL_CRON, () => enqueue(checkNewEmail), {
  timezone: config.TIMEZONE,
  name: "revisar-correo",
});

app.listen(config.PORT, () => {
  console.log(`Asistente escuchando en el puerto ${config.PORT}`);
  console.log(`Resumen diario: "${config.DIGEST_CRON}" · revisión de correo: "${config.POLL_CRON}" (${config.TIMEZONE})`);
  if (config.WHATSAPP_DRY_RUN) console.log("Modo prueba: los mensajes se imprimen en consola, no se envían.");
  enqueue(checkNewEmail); // primera revisión al arrancar
});
