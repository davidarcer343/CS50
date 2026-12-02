import { gmail as gmailApi, auth, type gmail_v1 } from "@googleapis/gmail";
import { config } from "./config.ts";

const oauth = new auth.OAuth2(config.GOOGLE_CLIENT_ID, config.GOOGLE_CLIENT_SECRET);
oauth.setCredentials({ refresh_token: config.GOOGLE_REFRESH_TOKEN });
const gmail = gmailApi({ version: "v1", auth: oauth });

export type EmailSummary = {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
  labels: string[];
};

export type EmailFull = EmailSummary & { body: string };

const MAX_BODY_CHARS = 8000;

function header(msg: gmail_v1.Schema$Message, name: string): string {
  return msg.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function toSummary(msg: gmail_v1.Schema$Message): EmailSummary {
  const labels = msg.labelIds ?? [];
  return {
    id: msg.id ?? "",
    threadId: msg.threadId ?? "",
    from: header(msg, "From"),
    to: header(msg, "To"),
    subject: header(msg, "Subject") || "(sin asunto)",
    date: header(msg, "Date"),
    snippet: decodeEntities(msg.snippet ?? ""),
    unread: labels.includes("UNREAD"),
    labels,
  };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

function findPart(part: gmail_v1.Schema$MessagePart | undefined, mime: string): string | undefined {
  if (!part) return undefined;
  if (part.mimeType === mime && part.body?.data) {
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  }
  for (const child of part.parts ?? []) {
    const found = findPart(child, mime);
    if (found) return found;
  }
  return undefined;
}

function extractBody(msg: gmail_v1.Schema$Message): string {
  const plain = findPart(msg.payload, "text/plain");
  const text = plain ?? htmlToText(findPart(msg.payload, "text/html") ?? "");
  const clean = text.replace(/\r/g, "").trim();
  return clean.length > MAX_BODY_CHARS ? `${clean.slice(0, MAX_BODY_CHARS)}\n[…correo recortado…]` : clean;
}

/** Busca correos con la sintaxis de búsqueda de Gmail (from:, newer_than:, is:unread, etc.). */
export async function searchEmails(query: string, maxResults = 10): Promise<EmailSummary[]> {
  const list = await gmail.users.messages.list({ userId: "me", q: query, maxResults });
  const ids = (list.data.messages ?? []).map((m) => m.id!).filter(Boolean);
  const msgs = await Promise.all(
    ids.map((id) =>
      gmail.users.messages.get({
        userId: "me",
        id,
        format: "metadata",
        metadataHeaders: ["From", "To", "Subject", "Date"],
      }),
    ),
  );
  return msgs.map((r) => toSummary(r.data));
}

export async function getEmail(id: string): Promise<EmailFull> {
  const res = await gmail.users.messages.get({ userId: "me", id, format: "full" });
  return { ...toSummary(res.data), body: extractBody(res.data) };
}

export function gmailLink(email: Pick<EmailSummary, "threadId">): string {
  return `https://mail.google.com/mail/u/0/#all/${email.threadId}`;
}
