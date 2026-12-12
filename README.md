# BotChino

Equipo BotChino · HackaIOL (12/12/2026). Todo el código de este repo se escribe hoy, durante el hackathon.

Operamos contra el **simulador de IOL** del hackathon, solo por el MCP y la API de IOL (operar en la web de IOL es dinero real).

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
