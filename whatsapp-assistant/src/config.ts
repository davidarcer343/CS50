import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  PORT: z.coerce.number().default(3000),
  TIMEZONE: z.string().default("America/Bogota"),
  DB_PATH: z.string().default("./data/assistant.db"),

  // WhatsApp Cloud API (Meta)
  WHATSAPP_TOKEN: z.string().min(1),
  WHATSAPP_PHONE_NUMBER_ID: z.string().min(1),
  WHATSAPP_VERIFY_TOKEN: z.string().min(1),
  WHATSAPP_APP_SECRET: z.string().min(1),
  // Tu número personal, solo dígitos con código de país (ej. 573001234567)
  OWNER_WHATSAPP: z.string().regex(/^\d{8,15}$/, "Solo dígitos con código de país, sin + ni espacios"),
  // Plantilla aprobada para escribirte fuera de la ventana de 24 h
  WHATSAPP_TEMPLATE_NAME: z.string().default("aviso_asistente"),
  WHATSAPP_TEMPLATE_LANG: z.string().default("es"),
  WHATSAPP_API_VERSION: z.string().default("v23.0"),
  // true = imprime los mensajes en consola en vez de enviarlos (pruebas locales)
  WHATSAPP_DRY_RUN: bool,

  // Gmail (OAuth de tu cuenta, solo lectura)
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REFRESH_TOKEN: z.string().min(1),

  // Claude
  ANTHROPIC_API_KEY: z.string().optional(),
  // Modelo del chat (tus preguntas) y de las tareas de fondo (alertas de correo y resumen diario)
  CLAUDE_MODEL: z.string().default("claude-haiku-5-5"),
  CLAUDE_MODEL_BACKGROUND: z.string().default("claude-haiku-5-5"),
  // Contexto sobre ti para que el bot decida qué es importante (nombre, trabajo, personas clave…)
  OWNER_CONTEXT: z.string().default(""),

  // Automatizaciones
  DIGEST_CRON: z.string().default("0 7 * * *"), // resumen diario, 7:00 am
  POLL_CRON: z.string().default("*/10 * * * *"), // revisar correo nuevo cada 10 min
  GMAIL_POLL_QUERY: z.string().default("in:inbox -category:promotions -category:social"),
});

export type Config = z.infer<typeof schema>;

function load(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    console.error(`Configuración inválida. Revisa tu archivo .env:\n${issues}`);
    process.exit(1);
  }
  return parsed.data;
}

export const config = load();
