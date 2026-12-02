import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config.ts";

mkdirSync(dirname(config.DB_PATH), { recursive: true });

export const db = new DatabaseSync(config.DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS tasks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL,
    notes      TEXT,
    due_date   TEXT,               -- YYYY-MM-DD
    source     TEXT NOT NULL,      -- 'whatsapp' | 'email'
    email_id   TEXT,
    status     TEXT NOT NULL DEFAULT 'open', -- 'open' | 'done'
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    done_at    TEXT
  );

  -- Historial corto del chat (solo texto) para que el bot recuerde el contexto
  CREATE TABLE IF NOT EXISTS chat_history (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    role       TEXT NOT NULL,      -- 'user' | 'assistant'
    content    TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Correos ya analizados por el detector de urgentes
  CREATE TABLE IF NOT EXISTS processed_emails (
    id         TEXT PRIMARY KEY,
    urgent     INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Mensajes esperando a que se abra la ventana de 24 h de WhatsApp
  CREATE TABLE IF NOT EXISTS outbox (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- IDs de mensajes entrantes ya atendidos (WhatsApp reintenta webhooks)
  CREATE TABLE IF NOT EXISTS seen_messages (
    id         TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS kv (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export function getKV(key: string): string | undefined {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value;
}

export function setKV(key: string, value: string): void {
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    value,
  );
}

/** Devuelve true la primera vez que se ve un id; false si ya se procesó. */
export function markSeen(messageId: string): boolean {
  const res = db.prepare("INSERT OR IGNORE INTO seen_messages (id) VALUES (?)").run(messageId);
  return res.changes > 0;
}
