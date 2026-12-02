import { db } from "./db.ts";

export type Task = {
  id: number;
  title: string;
  notes: string | null;
  due_date: string | null;
  source: "whatsapp" | "email";
  email_id: string | null;
  status: "open" | "done";
  created_at: string;
  done_at: string | null;
};

export function addTask(input: {
  title: string;
  notes?: string | null;
  dueDate?: string | null;
  source: Task["source"];
  emailId?: string | null;
}): Task {
  const row = db
    .prepare(
      `INSERT INTO tasks (title, notes, due_date, source, email_id)
       VALUES (?, ?, ?, ?, ?) RETURNING *`,
    )
    .get(input.title, input.notes ?? null, input.dueDate ?? null, input.source, input.emailId ?? null);
  return row as Task;
}

export function listTasks(status: "open" | "done" | "all" = "open"): Task[] {
  const order = "ORDER BY due_date IS NULL, due_date, id";
  if (status === "all") return db.prepare(`SELECT * FROM tasks ${order}`).all() as Task[];
  return db.prepare(`SELECT * FROM tasks WHERE status = ? ${order}`).all(status) as Task[];
}

export function completeTask(id: number): Task | undefined {
  return db
    .prepare(`UPDATE tasks SET status = 'done', done_at = datetime('now') WHERE id = ? RETURNING *`)
    .get(id) as Task | undefined;
}

export function updateTask(id: number, fields: { title?: string; notes?: string; dueDate?: string | null }) {
  const current = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Task | undefined;
  if (!current) return undefined;
  return db
    .prepare(`UPDATE tasks SET title = ?, notes = ?, due_date = ? WHERE id = ? RETURNING *`)
    .get(
      fields.title ?? current.title,
      fields.notes ?? current.notes,
      fields.dueDate === undefined ? current.due_date : fields.dueDate,
      id,
    ) as Task;
}

export function deleteTask(id: number): boolean {
  return db.prepare("DELETE FROM tasks WHERE id = ?").run(id).changes > 0;
}

export function taskExistsForEmail(emailId: string, title: string): boolean {
  return !!db.prepare("SELECT 1 FROM tasks WHERE email_id = ? AND title = ?").get(emailId, title);
}

export function formatTask(t: Task): string {
  const due = t.due_date ? ` (vence ${t.due_date})` : "";
  const origin = t.source === "email" ? " 📧" : "";
  const done = t.status === "done" ? "✅ " : "";
  return `${done}#${t.id} ${t.title}${due}${origin}`;
}
