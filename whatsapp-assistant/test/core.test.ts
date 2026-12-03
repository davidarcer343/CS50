import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";

const dir = mkdtempSync(join(tmpdir(), "wa-assistant-"));
const env = {
  PORT: "3999",
  DB_PATH: join(dir, "test.db"),
  WHATSAPP_TOKEN: "x",
  WHATSAPP_PHONE_NUMBER_ID: "123",
  WHATSAPP_VERIFY_TOKEN: "verify-me",
  WHATSAPP_APP_SECRET: "app-secret",
  OWNER_WHATSAPP: "573001112233",
  WHATSAPP_DRY_RUN: "true",
  GOOGLE_CLIENT_ID: "x",
  GOOGLE_CLIENT_SECRET: "x",
  GOOGLE_REFRESH_TOKEN: "x",
  ANTHROPIC_API_KEY: "sk-ant-test",
  POLL_CRON: "0 0 1 1 *",
};
Object.assign(process.env, env);

const wa = await import("../src/whatsapp.ts");
const tasks = await import("../src/tasks.ts");
const claude = await import("../src/claude.ts");

function sign(body: string) {
  return "sha256=" + createHmac("sha256", env.WHATSAPP_APP_SECRET).update(body).digest("hex");
}

function inbound(from: string, text: string, id: string) {
  return JSON.stringify({
    entry: [{ changes: [{ value: { messages: [{ id, from, type: "text", text: { body: text } }] } }] }],
  });
}

test("splitMessage respeta el límite y no pierde texto", () => {
  const text = Array.from({ length: 300 }, (_, i) => `Línea número ${i} con algo de texto.`).join("\n");
  const parts = wa.splitMessage(text, 1000);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 1000));
  assert.equal(parts.join("\n").replace(/\s+/g, ""), text.replace(/\s+/g, ""));
});

test("verifySignature acepta firmas válidas y rechaza las demás", () => {
  const body = '{"a":1}';
  assert.ok(wa.verifySignature(Buffer.from(body), sign(body)));
  assert.ok(!wa.verifySignature(Buffer.from(body), sign('{"a":2}')));
  assert.ok(!wa.verifySignature(Buffer.from(body), undefined));
  assert.ok(!wa.verifySignature(Buffer.from(body), "sha256=abcd"));
});

test("parseWebhook extrae texto y botones", () => {
  const msgs = wa.parseWebhook({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                { id: "1", from: "57", type: "text", text: { body: "hola" } },
                { id: "2", from: "57", type: "button", button: { text: "Ver" } },
                { id: "3", from: "57", type: "audio" },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.deepEqual(
    msgs.map((m) => m.text),
    ["hola", "Ver", null],
  );
});

test("modelParams solo pide reintento ante rechazos a modelos que lo admiten", () => {
  assert.deepEqual(claude.modelParams("claude-haiku-5-5"), { model: "claude-haiku-5-5" });
  const sonnet = claude.modelParams("claude-sonnet-5-5");
  assert.equal(sonnet.model, "claude-sonnet-5-5");
  assert.equal("fallbacks" in sonnet && sonnet.fallbacks, "default");
});

test("CRUD de pendientes", () => {
  const t = tasks.addTask({ title: "Pagar tarjeta", dueDate: "2026-12-05", source: "whatsapp" });
  assert.equal(tasks.listTasks("open").length, 1);
  assert.match(tasks.formatTask(t), /#\d+ Pagar tarjeta \(vence 2026-12-05\)/);
  tasks.updateTask(t.id, { dueDate: null });
  assert.equal(tasks.listTasks("open")[0].due_date, null);
  tasks.completeTask(t.id);
  assert.equal(tasks.listTasks("open").length, 0);
  assert.equal(tasks.listTasks("done").length, 1);
  assert.ok(tasks.deleteTask(t.id));
});

test("notify fuera de la ventana de 24 h encola y manda una sola plantilla", async () => {
  const logs: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => logs.push(a.join(" "));
  try {
    await wa.notify("alerta 1");
    await wa.notify("alerta 2");
    assert.equal(logs.filter((l) => l.includes('"type": "template"')).length, 1);
    wa.recordInbound();
    await wa.flushOutbox();
    assert.ok(logs.some((l) => l.includes("alerta 1")) && logs.some((l) => l.includes("alerta 2")));
  } finally {
    console.log = orig;
  }
});

// --- Prueba de punta a punta del servidor (modo dry-run) ---
let server: ChildProcess;
let output = "";

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: { ...process.env, ...env, DB_PATH: join(dir, "server.db") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout!.on("data", (d) => (output += d));
  server.stderr!.on("data", (d) => (output += d));
  for (let i = 0; i < 100 && !output.includes("escuchando"); i++) await new Promise((r) => setTimeout(r, 100));
});

after(() => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
});

test("servidor: verificación de webhook", async () => {
  const ok = await fetch(`http://localhost:3999/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42`);
  assert.equal(await ok.text(), "42");
  const bad = await fetch(`http://localhost:3999/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42`);
  assert.equal(bad.status, 403);
});

test("servidor: rechaza firmas inválidas, ignora extraños y responde al dueño", async () => {
  const post = (body: string, sig: string) =>
    fetch("http://localhost:3999/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig },
      body,
    });

  const forged = inbound(env.OWNER_WHATSAPP, "ayuda", "m0");
  assert.equal((await post(forged, "sha256=00")).status, 401);

  const stranger = inbound("15550000000", "ayuda", "m1");
  assert.equal((await post(stranger, sign(stranger))).status, 200);

  const help = inbound(env.OWNER_WHATSAPP, "ayuda", "m2");
  assert.equal((await post(help, sign(help))).status, 200);
  await post(help, sign(help)); // reintento duplicado: no debe responder dos veces

  const list = inbound(env.OWNER_WHATSAPP, "pendientes", "m3");
  await post(list, sign(list));

  for (let i = 0; i < 50 && !output.includes("No tienes pendientes"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(output, /ignorado de un número que no es el tuyo: 15550000000/);
  assert.equal(output.split("Tu asistente").length - 1, 1, "la ayuda se envía una sola vez");
  assert.match(output, /No tienes pendientes/);
});
