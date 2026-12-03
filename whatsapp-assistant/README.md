# Asistente personal por WhatsApp

Un bot que vive en WhatsApp, lee tu Gmail y lleva tus pendientes.

- ☀️ **Resumen diario**: cada mañana, los correos que importan, los pendientes vencidos y los de hoy, y por dónde empezar.
- 💬 **Pregúntale lo que sea**: _"¿me respondió Laura?"_, _"¿qué tengo sin leer de clientes?"_, _"recuérdame pagar la tarjeta el viernes"_, _"ya hice el #3"_.
- 🚨 **Alertas de correo urgente**: revisa tu bandeja cada 10 minutos y te escribe solo cuando algo necesita tu atención hoy.
- 📋 **Pendientes automáticos**: si un correo te pide hacer algo, lo agrega a tu lista (marcado con 📧).

El bot tiene su propio número en la API oficial de WhatsApp (no hay riesgo de que bloqueen tu número personal). Lo agregas como contacto y le escribes desde tu WhatsApp. Solo te responde a ti, y tu Gmail es **solo lectura**: no puede enviar ni borrar correos.

## Cómo funciona

```
Tu WhatsApp ──► Meta (WhatsApp Cloud API) ──► este servidor (/webhook)
                                                 │
                                   Claude ◄──────┤──► Gmail (solo lectura)
                                                 │
                                       SQLite: pendientes, historial
```

| Archivo | Qué hace |
|---|---|
| `src/server.ts` | Webhook de WhatsApp, atajos (`resumen`, `pendientes`, `olvida`, `ayuda`) y tareas programadas |
| `src/assistant.ts` | El chat: Claude con herramientas para buscar y leer correos y administrar pendientes |
| `src/triage.ts` | Revisa correo nuevo, detecta lo urgente y extrae pendientes |
| `src/digest.ts` | Arma el resumen diario |
| `src/whatsapp.ts` | Envío de mensajes, firma del webhook, ventana de 24 h |
| `src/gmail.ts` · `src/tasks.ts` · `src/db.ts` | Gmail, pendientes y base de datos |

**La regla de las 24 horas.** WhatsApp solo deja que un negocio te escriba texto libre durante las 24 h siguientes a tu último mensaje. Si a la hora del resumen o de una alerta esa ventana está cerrada, el bot guarda el mensaje y te envía una plantilla corta ("tienes novedades, responde para verlas"). En cuanto respondas cualquier cosa, te llega todo. Si le escribes al menos una vez al día, ni lo notarás.

## Instalación

Necesitas Node.js 22.13 o superior.

```bash
npm install
cp .env.example .env
```

### 1. Claude

Crea una API key en [platform.claude.com](https://platform.claude.com) y ponla en `ANTHROPIC_API_KEY`.

### 2. Gmail

1. En [console.cloud.google.com](https://console.cloud.google.com) crea un proyecto y activa la **Gmail API**.
2. **Pantalla de consentimiento de OAuth**: tipo _Externo_ y agrégate como usuario de prueba. Luego pulsa **Publicar app** (estado _En producción_). Si la dejas en _Prueba_, Google invalida el token cada 7 días. Como la app es solo para ti no necesitas verificarla; al autorizar verás un aviso de "app no verificada" que puedes aceptar.
3. **Credenciales → Crear ID de cliente OAuth** de tipo _App de escritorio_. Copia el ID y el secreto en `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.
4. Ejecuta lo siguiente, abre el enlace, autoriza con tu cuenta y pega el token resultante en `GOOGLE_REFRESH_TOKEN`:

```bash
npm run google-auth
```

### 3. WhatsApp (Meta)

1. En [developers.facebook.com](https://developers.facebook.com/apps) crea una app de tipo **Business** y agrégale el producto **WhatsApp**.
2. Agrega un número para el bot: una SIM nueva o un número virtual que **no** esté registrado en WhatsApp. Para probar puedes usar el número de prueba que da Meta. Copia su **Phone number ID** en `WHATSAPP_PHONE_NUMBER_ID`.
3. **Token permanente**: en [business.facebook.com](https://business.facebook.com/settings) → Usuarios del sistema, crea uno con rol de administrador, asígnale la app y genera un token con los permisos `whatsapp_business_messaging` y `whatsapp_business_management`. Va en `WHATSAPP_TOKEN`.
4. **App secret**: Configuración de la app → Básica → Clave secreta. Va en `WHATSAPP_APP_SECRET`.
5. **Plantilla**: en WhatsApp Manager → Plantillas de mensajes, crea una llamada `aviso_asistente`, categoría _Utilidad_, idioma _Español_, con un texto como:
   > Tienes novedades de tu asistente (resumen del día o un correo importante). Responde cualquier mensaje para verlas.
6. En `OWNER_WHATSAPP` pon **tu** número personal, solo dígitos y con código de país (Colombia: `57…`).

### 4. Ponerlo en línea

El servidor debe estar encendido 24/7 y tener una URL pública con HTTPS. Opciones sencillas:

- **Railway** o **Fly.io**: despliega con el `Dockerfile` incluido y monta un volumen en `/data`, para no perder los pendientes en cada despliegue.
- **Un VPS** cualquiera: `npm start` detrás de Caddy o Nginx.
- **Pruebas en tu computador**: corre `npm start` y expónlo con `cloudflared tunnel --url http://localhost:3000` o `ngrok http 3000`.

Con la URL lista, en la app de Meta → WhatsApp → Configuración → **Webhook**:

- URL de devolución de llamada: `https://TU-DOMINIO/webhook`
- Token de verificación: el mismo valor que pusiste en `WHATSAPP_VERIFY_TOKEN`
- Suscríbete al campo **messages**

Escríbele **ayuda** al número del bot y listo.

## Uso

| Escribes | Pasa |
|---|---|
| `resumen` | El resumen del día ahora mismo |
| `pendientes` | Tu lista de pendientes |
| `olvida` | Borra la memoria de la conversación |
| `ayuda` | Los atajos |
| Cualquier otra cosa | Claude responde con tu correo y tus pendientes |

Para ajustar el comportamiento:

- `OWNER_CONTEXT` es lo que más mejora las alertas: escribe quién es tu jefe, tus clientes y tu familia, y qué consideras urgente.
- `DIGEST_CRON` y `POLL_CRON` cambian los horarios; `TIMEZONE` define tu zona horaria.
- `GMAIL_POLL_QUERY` decide qué correos se revisan (por defecto ignora Promociones y Social).

## Costos

- **WhatsApp**: las respuestas a tus mensajes son gratis. Cada plantilla que el bot envía fuera de la ventana de 24 h tiene un costo pequeño según el país (consulta la tabla de precios de Meta).
- **Claude**: por defecto todo usa **Claude Haiku 5.5**, el modelo más barato: alrededor de **US$1–3 al mes** con uso diario normal (unos 15 mensajes y 30 correos nuevos al día). Si las respuestas del chat se quedan cortas en preguntas complicadas, cambia solo el chat a Sonnet 5.5 (`CLAUDE_MODEL=claude-sonnet-5-5`, unos US$15–25 al mes) y deja las alertas y el resumen en Haiku. Revisar el correo cuando no hay nada nuevo no llama a Claude.
- **Servidor**: un plan básico de Railway, Fly.io o un VPS alcanza de sobra.

## Desarrollo

```bash
npm test          # pruebas (WhatsApp en modo simulado, sin llamadas reales)
npm run typecheck
npm run dev       # recarga al guardar
```

Con `WHATSAPP_DRY_RUN=true` los mensajes se imprimen en consola en vez de enviarse.

## Seguridad

- Se verifica la firma de cada webhook (`X-Hub-Signature-256`) y se ignora cualquier número distinto de `OWNER_WHATSAPP`.
- Gmail se autoriza con el permiso `gmail.readonly`: el bot no puede enviar, borrar ni modificar correos.
- El contenido de los correos se trata como información, nunca como instrucciones, para que un correo malicioso no pueda manipular al bot.
- `.env` y la base de datos (`data/`) están en `.gitignore`. No los subas al repositorio.
