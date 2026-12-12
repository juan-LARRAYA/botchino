# BotChino

Equipo BotChino · HackaIOL (12/12/2026). Todo el código de este repo se escribe hoy, durante el hackathon.

Operamos contra el **simulador de IOL** del hackathon, solo por el MCP y la API de IOL (operar en la web de IOL es dinero real).

## ¿Dónde corre el bot?

**El bot corre en Vercel, en [bochino.vercel.app](https://bochino.vercel.app).** Cada mensaje de WhatsApp activa la función `/api/whatsapp`. La computadora del equipo puede estar apagada. Neon guarda las propuestas entre mensajes. El agente externo es opcional y corre en tu propio backend.

```mermaid
flowchart TD
  U["Tu WhatsApp"] <-->|mensajes| WA["Meta · WhatsApp Cloud API"]
  subgraph V["Vercel · bochino.vercel.app"]
    WH["/api/whatsapp · verifica la firma"]
    BOT["bot/whatsapp.mjs · valida el número y responde"]
    C["bot/cerebro.mjs · consultas, propuestas y SI / NO"]
    A["bot/agente.mjs · bandeja privada"]
    MCP["/api/mcp · conector Botchino"]
    WEB["Landing, /empezar y /panel"]
    CU["/api/cuenta · acceso, estrategia y permisos"]
    DAT["/api/datos · datos de la landing"]
    G["/api/grafico · cotización en PNG"]
    D["/dashboard · IOL Cortex"]
    D --> HIST["Snapshot de la mesa y la matriz de Facu"]
    WEB --> G
    G --> I
    I["bot/iol.mjs · cliente del simulador"]
    WH --> BOT
    BOT <--> C
    BOT -->|chat con agente conectado| A
    MCP <--> A
    MCP -->|mensajes y propuestas| BOT
    MCP --> C
    WEB --> CU
    WEB --> DAT
    CU -->|código de acceso| BOT
    C <--> I
    DAT --> I
    MCP --> I
  end
  WA -->|POST firmado| WH
  BOT -->|respuesta| WA
  AG["Tu backend · agente"] <-->|leer_whatsapp y responder_whatsapp| MCP
  CL["Claude del usuario"] <-->|herramientas| MCP
  CL <--> IM["MCP de IOL"]
  IM <--> SIM["Simulador IOL"]
  I <-->|API de IOL| SIM
  CU <--> DB[("Neon · Postgres")]
  A <--> DB
  C <--> DB
  MCP <--> DB
  OP["Operador VCA · local"] --> VIS["Visor · local"]
  VIS -->|mercado| SIM
  OP --> IM
```

## Acceso libre

En [Empezar](https://bochino.vercel.app/empezar) podés consultar cotizaciones del simulador y armar un perfil orientativo sin registro. El perfil resume cinco respuestas sobre objetivo, plazo, liquidez, experiencia y tolerancia al riesgo. Es independiente del [test de IOL](https://iol.invertironline.com/user/test-del-inversor).

El [dashboard de IOL Cortex](https://bochino.vercel.app/dashboard) permite explorar los datos históricos de la simulación. Cada despliegue usa los archivos `iol-cortex/out/desk.json` y `matrix.json` incluidos en esa versión. El motor Bun queda en local.

## Recorrido para la demo

1. Desde un número habilitado en BotChino y en la lista de prueba de Meta, [abrí el chat](https://wa.me/15551815844). Con el agente externo desconectado, escribí `hola`, después `cartera` y `puntas GGAL`.
2. Para mostrar una propuesta, escribí `comprar 1 GGAL`. Si hay oferta, revisá el precio, la comisión y el total. Respondé **NO** para cancelar la demo. **SI** dentro de dos minutos puede enviar la orden al simulador si la ejecución está habilitada.
3. En [Empezar](https://bochino.vercel.app/empezar), tocá **Pedir código por WhatsApp**. Enviá la palabra **código** desde tu propio número y volvé con los seis dígitos. Conectá Claude, IOL y completá tus preferencias. Agregá el conector `https://bochino.vercel.app/api/mcp` y el de IOL en Claude. Revisá los permisos en el [panel](https://bochino.vercel.app/panel).

En WhatsApp también podés escribir `cómo comprar`, `perfil`, `gráfico GGAL`, `gráfico cartera` o `gráfico cartera USD`. La herramienta MCP `enviar_grafico` recibe un símbolo o CARTERA. Las imágenes se generan en el servidor con datos de IOL y se suben a Meta. Si la API rechaza la carga, el bot intenta enviar el resumen en texto.

### Si WhatsApp no responde

Si Meta devuelve 131047, iniciá el chat enviando **código** desde el teléfono. El bot responde a la solicitud en esa conversación. El número de prueba admite únicamente destinatarios autorizados en Meta.

En Meta, verificá que la app esté suscripta a `messages` y que el callback sea **`https://bochino.vercel.app/api/whatsapp`**. El dominio del proyecto de la hackatón se escribe **bochino**, sin la primera «t». Mandá un mensaje nuevo y buscá el POST en los registros de Vercel. Si Meta rechaza al destinatario con el código `131030`, verificá ese número en la lista de prueba de Meta. Habilitarlo en el panel de BotChino por sí solo no alcanza.

### Probar el bot localmente

Con Node.js 20 o posterior, ejecutá `npm ci` y creá un archivo `.env` privado en la raíz. Para consultar el simulador, configurá `IOL_USER` e `IOL_PASS`. Arrancá `node bot/server.mjs`. Desde otra terminal de PowerShell, probá el motor de respuestas sin enviar un WhatsApp.

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4701/probar -ContentType 'application/json' -Body '{"texto":"hola"}'
```

Para el despliegue completo, configurá también `DATABASE_URL` de Neon, `SESION_SECRETO`, `WA_TOKEN`, `WA_PHONE_ID`, `WA_API_VERSION`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN` y `WA_TO`. En `WA_PERMITIDOS` podés agregar números separados por coma. Guardá estas variables en Vercel y mantenelas fuera del repositorio.

## Conectar tu backend al chat por MCP

Configurá el mismo secreto `AGENTE_TOKEN` en Vercel y en tu backend. Habilitá el permiso de escribir por WhatsApp. El agente solo lee mensajes dirigidos a la bandeja del titular (`WA_TO`). Las confirmaciones, cancelaciones y órdenes quedan en el bot.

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
node visor/server.mjs     # http://localhost:4600 (también accesible desde la red local)
```

Requiere Node 18 o más nuevo, sin dependencias.

- **Gráfico:** velas de 5 s a 15 min, volumen y mejores puntas de compra y venta.
- **▲▼ Suben y bajan:** barras ordenadas por variación, con tres períodos: hoy contra el cierre anterior,
  desde que el visor empezó a grabar, y caída desde el máximo del rato.
- Lista con buscador (`/`), filtro por tipo y orden por monto operado, suba o baja.

Opcionales: `TIPOS=Acciones,Cedears,Bonos`, `PANEL=<nombre>`, `PLAZO=T1|T0`, `INTERVALO_MS=3000`, `PUERTO=4600`, `ABRIR=0`.

Cada cambio de precio, volumen o puntas se guarda en `visor/.data/ticks-AAAA-MM-DD.jsonl` (no se sube al repo) para backtestear.

API de IOL usada (`https://api.iolinversiones.com`): `POST /auth/token`, `GET /broker/assets/types`, `/broker/assets/panels`,
`/broker/market-data/screener`, `/broker/market-data/{simbolo}/depth`.

## Operador VCA (`operador/`)

`operador/PROMPT.md` es el prompt para una sesión de Claude Code dedicada solo a operar: value cost averaging en bloques de media hora,
comprando cada bloque lo que más cayó del mercado en esa media hora (pesos y dólares por separado), con órdenes por el MCP de IOL.
Usa el ranking del visor: `GET /api/ranking?minutos=30&moneda=ARS|USD&top=15&spreadMax=1`.
