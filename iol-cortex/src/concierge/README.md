# Asistente (src/concierge)

Dos capas: el **Asistente** es lo único que habla con el usuario (web hoy, WhatsApp); el **orquestador** (Account Manager) queda interno y recibe tareas del asistente, que quedan como sesiones en `out/sessions` (formato de `src/office/sessions.ts`).

- `config/assistant.yaml`: nombre, tono, voseo, emojis, largo máximo, idioma y onboarding de 3 preguntas (guardado en `out/concierge/users/<id>.json`).
- `core.ts`: `handleMessage({userId, channel, text}) → {reply, actions, taskId?}`. Intents determinísticos: cuenta, operar X, activá/pausá, estrategias, pará todo, ayuda; si no entiende, repregunta. Todo se registra en `out/concierge/log.jsonl`. Hoy no usa modelo: los números salen de `out/matrix.json`, `src/lab` y el monitor.
- "Quiero operar X": agrega el papel como candidato (`POST 3419/api/universe/add`; si el monitor no responde, escribe `out/concierge/tasks/<id>.proposal.json`), evalúa con `evaluateStrategy` cada estrategia en 12 y 6 meses diarios, compara contra quedarse comprado y guarda la recomendación en `out/concierge/tasks/<id>.json`. El aviso al usuario se agrega a su **próxima** respuesta (y en la web aparece solo con el polling de `/api/assistant/notify`). "dale"/"activá" activa la recomendada.

## Servidor (`bun src/concierge/server.ts`, 127.0.0.1:3422, `PORT` por env)

| Método | Ruta | Contrato |
|---|---|---|
| POST | `/api/assistant/message` | `{userId, channel?: "web"\|"whatsapp", text}` → `{reply, actions, taskId?}` |
| GET | `/api/assistant/tasks/<id>` | tarea `{status: running\|done, reply, result, sessionId}` |
| POST | `/api/assistant/whatsapp` | webhook genérico: JSON `{from, body}` o form `From=whatsapp:+54…&Body=…` (estilo Twilio) → `{to, text, taskId?}`. El que integre el proveedor manda `text` a `to`. |
| GET | `/api/assistant/wa/status` | estado del puente BotChino y mensajes recibidos/enviados |
| POST | `/api/assistant/wa/toggle` | prende/apaga el puente |

## WhatsApp real vía BotChino (`whatsapp.ts`)

Sin tunnel: polling al MCP de BotChino (`https://bochino.vercel.app/api/mcp`, JSON-RPC, `Authorization: Bearer AGENTE_TOKEN`). Cada 5 s llama `leer_whatsapp` (abre la escucha 45 s y trae pendientes), pasa cada mensaje a `handleMessage({channel: "whatsapp"})` y contesta una sola vez con `responder_whatsapp {id, texto}` (texto plano, ≤700 caracteres). Nunca manda mensajes sin que haya uno pendiente: si una tarea larga termina después, el resultado sale con la próxima respuesta a ese usuario y también queda visible en la página web.

Credenciales: sólo `AGENTE_TOKEN` (y opcional `BOTCHINO_URL`), leídas en runtime del archivo `CORTEX_ENV_FILE`. No se copian ni se loguean.

```sh
CORTEX_ENV_FILE=~/Downloads/.env bun src/concierge/whatsapp.ts            # sólo el puente
CORTEX_ENV_FILE=~/Downloads/.env CORTEX_WA=1 bun src/concierge/server.ts  # web + puente prendido
```
En la web, el botón "WhatsApp: …" del encabezado prende/apaga el puente y muestra conectado/escuchando/error; los mensajes de WhatsApp aparecen en el mismo hilo con su etiqueta.
