/**
 * Obtiene el GOOGLE_REFRESH_TOKEN para que el asistente lea tu Gmail.
 * Uso: GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... npm run google-auth
 * (o ponlos en .env y ejecuta: node --env-file=.env --import tsx scripts/google-auth.ts)
 */
import { createServer } from "node:http";
import { OAuth2Client } from "google-auth-library";

const PORT = 53682;
const REDIRECT = `http://localhost:${PORT}/oauth2callback`;
const SCOPES = ["https://www.googleapis.com/auth/gmail.readonly"];

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en el entorno.");
  process.exit(1);
}

const oauth = new OAuth2Client({ clientId, clientSecret, redirectUri: REDIRECT });
const url = oauth.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: SCOPES });

const server = createServer(async (req, res) => {
  const reqUrl = new URL(req.url ?? "/", REDIRECT);
  if (reqUrl.pathname !== "/oauth2callback") {
    res.writeHead(404).end();
    return;
  }
  const code = reqUrl.searchParams.get("code");
  if (!code) {
    res.writeHead(400).end(`Error: ${reqUrl.searchParams.get("error") ?? "sin código"}`);
    return;
  }
  try {
    const { tokens } = await oauth.getToken(code);
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("Listo. Ya puedes cerrar esta pestaña.");
    if (!tokens.refresh_token) {
      console.error("Google no devolvió refresh_token. Revoca el acceso en myaccount.google.com/permissions y repite.");
    } else {
      console.log("\nAgrega esta línea a tu .env:\n");
      console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`);
    }
  } catch (err) {
    res.writeHead(500).end("Error intercambiando el código. Mira la consola.");
    console.error(err);
  } finally {
    server.close();
  }
});

server.listen(PORT, () => {
  console.log("Abre este enlace en tu navegador e inicia sesión con tu cuenta de Gmail:\n");
  console.log(url + "\n");
});
