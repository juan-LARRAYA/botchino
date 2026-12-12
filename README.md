# Bochino

Equipo Bochino · HackaIOL (12/12/2026). Todo el código de este repo se escribe hoy, durante el hackathon.

## Qué es

**Tu cartera de IOL, por WhatsApp.** Seguir una cartera obliga a entrar al broker, leer precios y acordarse de la estrategia. Bochino lo lleva al chat: preguntás cuánto tenés, pedís precios y gráficos, y tu Claude revisa la cartera según tu estrategia y te propone operaciones. Nada se ejecuta sin que respondas **SI**.

Esta versión es un piloto para **una sola cuenta de IOL**, la del equipo: los números habilitados ven esa cuenta.

- Web: [inicio](https://bochino.vercel.app) · [empezar](https://bochino.vercel.app/empezar) · [panel](https://bochino.vercel.app/panel) · [mercado](https://bochino.vercel.app/mercado) · [dashboard](https://bochino.vercel.app/dashboard)
- Tests: `npm ci` y `npm test`

| Carpeta | Qué tiene |
|---|---|
| `api/` | Funciones de Vercel: webhook de WhatsApp, cuenta, cartera y conector MCP |
| `bot/` | Lógica del bot: IOL, WhatsApp, IA, gráficos y base de datos |
| `comun/` | Código compartido por la web y el servidor |
| `landing/`, `empezar/`, `panel/`, `mercado/`, `dashboard/` | Páginas web |
| `visor/` | Visor local del mercado, solo lectura |
| `operador/` | Prompt y registro del operador VCA |
| `iol-cortex/` | [Mesa de estrategias](iol-cortex/README.md) con replay sobre capturas del simulador |
| `test/` | Tests automáticos |
| `docs/` | Documentación técnica |

Operamos contra el **simulador de IOL** del hackathon, solo por el MCP y la API de IOL (operar en la web de IOL es dinero real).

## Dónde corre Bochino

El bot funciona en [Vercel](https://bochino.vercel.app). Podés apagar la computadora del equipo y seguir usando WhatsApp. La web pública incluye el [simulador](https://bochino.vercel.app/mercado) y el [dashboard de Facu](https://bochino.vercel.app/dashboard).

```mermaid
flowchart TB
  WA["WhatsApp · Meta"] <-->|Mensajes y gráficos| BOT
  WEB["Navegador"] -->|Abrir la web| BOT
  CLAUDE["Claude o tu agente"] <-->|Conector MCP| BOT

  BOT["BOCHINO EN VERCEL<br/>Web, panel y dashboard<br/>Bot de WhatsApp y gráficos<br/>Conector MCP y control de órdenes"]

  BOT <-->|Consultas en lenguaje natural| IA["OpenAI<br/>Respaldo en AI Gateway"]
  BOT <-->|Precios, cartera y órdenes| IOL["Simulador IOL"]
  BOT <-->|Perfiles y propuestas| DB[("Neon · Postgres")]
  DESK["IOL Cortex · local"] -->|Resultados guardados| BOT

  style BOT fill:#102e20,stroke:#25d366,stroke-width:2px,color:#fff
```

**Quién responde.** Bochino resuelve los comandos directos. OpenAI interpreta preguntas en lenguaje natural y explica conceptos. Usa GPT-6.2 Sol con la API de OpenAI si se configura `OPENAI_API_KEY`. Si falta o falla, usa GPT-4.1 mini por Vercel AI Gateway. Para entender referencias, puede usar las tres últimas consultas de ese número en los últimos 15 minutos. Las cifras provienen del simulador de IOL. Claude se conecta por separado para revisar tu estrategia y proponer operaciones.

**Quién decide.** El bot muestra la propuesta con precio, comisión y total. Solo un mensaje de confirmación **SI** dentro de los dos minutos puede enviar la orden al simulador. **NO** cancela la propuesta.

## Acceso libre

En [Mercado](https://bochino.vercel.app/mercado) podés consultar cotizaciones del simulador y armar un perfil orientativo sin registro. El perfil resume cinco respuestas sobre objetivo, plazo, liquidez, experiencia y tolerancia al riesgo. Es independiente del [test de IOL](https://iol.invertironline.com/user/test-del-inversor).

El [dashboard de IOL Cortex](https://bochino.vercel.app/dashboard) permite explorar los datos históricos de la simulación. Cada despliegue usa los archivos `iol-cortex/out/desk.json` y `matrix.json` incluidos en esa versión. El motor Bun queda en local.

## Recorrido para la demo

1. Desde un número habilitado en Bochino y en la lista de prueba de Meta, [abrí el chat](https://wa.me/15551815844). Con el agente externo desconectado, escribí `hola`, después `cartera` y `puntas GGAL`.
2. Para mostrar una propuesta, escribí `comprar 1 GGAL`. Si hay oferta, revisá el precio, la comisión y el total. Respondé **NO** para cancelar la demo. **SI** dentro de dos minutos puede enviar la orden al simulador si la ejecución está habilitada.
3. En [Empezar](https://bochino.vercel.app/empezar), ingresá tu número y tocá **Mandarme el código**. Si es tu primera conversación, enviá **código** desde WhatsApp y volvé con los seis dígitos. Solo entran los números habilitados. Conectá Claude, IOL y completá tus preferencias. El dueño de la cuenta copia la dirección del conector (incluye una clave privada: no la compartas) desde el [panel](https://bochino.vercel.app/panel), la agrega en Claude junto con el conector de IOL y revisa ahí los permisos.

Con `analizá mi cartera`, Bochino consulta el simulador y resume la concentración de las posiciones según tu perfil. Para ese análisis, la API directa recibe la pregunta, el perfil orientativo y hasta 15 símbolos con moneda, peso y variación frente al costo. El servidor omite cantidades y saldos.

En WhatsApp también podés escribir `cómo comprar`, `perfil`, `gráfico GGAL`, `gráfico cartera` o `gráfico cartera USD`. La herramienta MCP `enviar_grafico` recibe un símbolo o CARTERA. Las imágenes se generan en el servidor con datos de IOL y se suben a Meta. Si la API rechaza la carga, el bot intenta enviar el resumen en texto.

### Si WhatsApp no responde

Si Meta devuelve 131047, iniciá el chat enviando **código** desde el teléfono. El bot responde a la solicitud en esa conversación. El número de prueba admite únicamente destinatarios autorizados en Meta.

En Meta, verificá que la app esté suscripta a `messages` y que el callback sea **`https://bochino.vercel.app/api/whatsapp`**. El dominio del proyecto de la hackatón se escribe **bochino**, sin la primera «t». Mandá un mensaje nuevo y buscá el POST en los registros de Vercel. Si Meta rechaza al destinatario con el código `131030`, verificá ese número en la lista de prueba de Meta. Habilitarlo en el panel de Bochino por sí solo no alcanza.

### Probar el bot localmente

Guardá `OPENAI_API_KEY` como secreto del servidor. El respaldo de Vercel usa la identidad OIDC del proyecto. Para probarla localmente configurá AI_GATEWAY_API_KEY o VERCEL_OIDC_TOKEN. Sin esas variables siguen disponibles los comandos directos.

Con Node.js 20 o posterior, ejecutá `npm ci` y creá un archivo `.env` privado en la raíz. Para consultar el simulador, configurá `IOL_USER` e `IOL_PASS`. Arrancá `node bot/server.mjs`. Desde otra terminal de PowerShell, probá el motor de respuestas sin enviar un WhatsApp.

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4701/probar -ContentType 'application/json' -Body '{"texto":"hola"}'
```

Para el despliegue completo, configurá también `DATABASE_URL` de Neon, `SESION_SECRETO`, `WA_TOKEN`, `WA_PHONE_ID`, `WA_API_VERSION`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN` y `WA_TO`. En `WA_PERMITIDOS` podés agregar números separados por coma. Guardá estas variables en Vercel y mantenelas fuera del repositorio.

## Conectar tu backend al chat por MCP

La herramienta privada `consultar_sol` acepta `{ "texto": "¿A cuánto está Galicia?" }` y devuelve una respuesta de lectura sin mandar mensajes.

`/api/mcp` rechaza todo pedido sin clave. Configurá el mismo secreto `AGENTE_TOKEN` en Vercel y en tu backend, y `WA_PUENTE_EXTERNO=1` en Vercel. Habilitá el permiso de escribir por WhatsApp. El agente solo lee mensajes dirigidos a la bandeja del titular (`WA_TO`). Las confirmaciones, cancelaciones y órdenes quedan en el bot.

El backend llama a `leer_whatsapp` cada 5 segundos. Cada llamada activa la derivación de mensajes nuevos durante 45 segundos. Si el backend deja de consultar, el bot vuelve a atender los mensajes nuevos al vencer ese plazo. La lectura devuelve hasta 20 pendientes de los últimos 10 minutos. Respondé usando el mismo `id` y hasta 3500 caracteres.

```js
// Node.js · Invocá este ciclo desde tu backend con la función de respuesta de tu agente.
async function herramienta(name, args = {}) {
  const r = await fetch("https://bochino.vercel.app/api/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.AGENTE_TOKEN,
    },
    body: JSON.stringify({
      jsonrpc: "2.0", id: crypto.randomUUID(), method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const { result, error } = await r.json();
  if (error || result.isError) throw new Error(error?.message ?? result.content[0].text);
  return JSON.parse(result.content[0].text);
}

async function escuchar(responderConMiAgente) {
  for (;;) {
    try {
      for (const mensaje of await herramienta("leer_whatsapp")) {
        const texto = await responderConMiAgente(mensaje.texto);
        await herramienta("responder_whatsapp", { id: mensaje.id, texto });
      }
    } catch (e) {
      console.error(e.message);
    }
    await new Promise(resolve => setTimeout(resolve, 5000));
  }
}
```

## Qué consulta el bot en la API de IOL

| Función | Ruta sobre `https://api.iolinversiones.com` |
|---|---|
| Iniciar la sesión | `POST /auth/token` |
| Consultar saldo y cartera | `GET /broker/accounts/AR/balances` y `GET /broker/accounts/AR/positions` |
| Consultar precio y puntas | `GET /broker/market-data/{simbolo}/quote` y `GET /broker/market-data/{simbolo}/depth` |
| Estimar el costo | `POST /broker/orders/estimate` |
| Enviar una orden confirmada al simulador | `POST /broker/orders` |

## Visor del mercado (`visor/`)

Gráfico de velas, caja de puntas, operaciones y ranking de lo que más sube y baja, en vivo, para todos los instrumentos
(acciones, CEDEARs y bonos). Es **solo lectura**: no tiene ningún endpoint de órdenes.

```powershell
copy .env.example .env    # completar IOL_USER e IOL_PASS
node visor/server.mjs     # http://localhost:4600 (solo esta máquina; HOST=0.0.0.0 lo abre a la red local)
```

Requiere Node 18 o más nuevo, sin dependencias.

- **Gráfico:** velas de 5 s a 15 min, volumen y mejores puntas de compra y venta.
- **▲▼ Suben y bajan:** barras ordenadas por variación, con tres períodos: hoy contra el cierre anterior,
  desde que el visor empezó a grabar, y caída desde el máximo del rato.
- Lista con buscador (`/`), filtro por tipo y orden por monto operado, suba o baja.

Opcionales: `TIPOS=Acciones,Cedears,Bonos,Opciones`, `PANEL=<nombre>`, `PLAZO=T1|T0`, `INTERVALO_MS=3000`, `PUERTO=4600`, `ABRIR=0`.

Cada cambio de precio, volumen o puntas se guarda en `visor/.data/ticks-AAAA-MM-DD.jsonl` (no se sube al repo) para backtestear.

API de IOL usada (`https://api.iolinversiones.com`): `POST /auth/token`, `GET /broker/assets/types`, `/broker/assets/panels`,
`/broker/market-data/screener`, `/broker/market-data/{simbolo}/depth`.

## Operador VCA (`operador/`)

`operador/PROMPT.md` es el prompt para una sesión de Claude Code dedicada solo a operar: value cost averaging en bloques de media hora,
comprando cada bloque lo que más cayó del mercado en esa media hora (pesos y dólares por separado), con órdenes por el MCP de IOL.
Usa el ranking del visor: `GET /api/ranking?minutos=30&moneda=ARS|USD&top=15&spreadMax=1`.
