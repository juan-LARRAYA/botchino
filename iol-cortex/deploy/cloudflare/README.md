# IOL Cortex en Cloudflare (100 % Workers)

URL: https://iol-cortex.facundo-prieto321.workers.dev/cortex/ (Worker `iol-cortex`). Páginas: `/cortex/`, `/cortex/live`, `/cortex/asistente`, `/cortex/login`.
Build + deploy: `./build.sh && npx wrangler@4 deploy` desde este directorio. `build.sh` copia la UI final, reescribe las URLs a `/cortex/...`, empaqueta `data/market`, `out/matrix.json`, `out/desk.json` y precomputa `data/replay.json` (runner causal de src/matrix) y `data/lab.json` (registry + `evaluateStrategy` de src/lab).
Durable Object `LiveRoom` (SQLite, plan free): reproducción compartida de las velas de 1 min (`src/cloud/replay.ts`), SSE en `/cortex/api/live/stream`, controles en `POST /cortex/api/live/control` (play/pause/speed públicos; gate/reset con admin).
Agentes: Account Manager, Performance Analyst, Risk, Quant. Disparan cada 30 velas o tras 3 pérdidas. Usan sólo `claude-sonnet-5-5` con max_tokens 500 y timeout 30 s. Cada sesión arranca limpia: organigrama, memoria resumida y evento.
Herramientas tipadas: get_live_state, list_strategies, evaluate_strategy (precomputado) y propose_strategy_change (queda pendiente y no toca la estrategia activa). Cada sesión admite hasta 3 llamadas. Presupuesto: 6 sesiones por reproducción y 200 por día (contador en el DO).
Sin ANTHROPIC_API_KEY, con el modelo fallando o con el presupuesto agotado, los agentes responden con reglas y el feed lo indica. Las propuestas se consultan en `GET /cortex/api/live/proposals`.
Asistente: core determinístico sin fs (`src/cloud/assistant.ts`) en `POST /cortex/api/assistant/message`; conversaciones en `/cortex/api/assistant/conversations`.
Puente WhatsApp (BotChino MCP, alarm cada 5 s): arranca APAGADO. `POST /cortex/api/assistant/wa/toggle` (admin) lo prende/apaga. No prenderlo si el local en 3422 está escuchando (respondería dos veces).
Admin: header `x-cortex-token: <CORTEX_ADMIN_TOKEN>` o cookie tras `/cortex/login`. Lectura pública. Ejecución sólo simulada (dry-run), nunca órdenes reales.
Secretos (`npx wrangler@4 secret put <NOMBRE>`): `ANTHROPIC_API_KEY`, `AGENTE_TOKEN`, `CORTEX_ADMIN_TOKEN`. Var opcional: `BOTCHINO_URL`.
Tras cargar secretos o redeployar, subí `ROOM` en worker.ts si una instancia vieja del DO sigue viva (SSE abiertos retienen el código/env previo).
UI de la nube (`cloud.js`, inyectado por build.sh): badge Simulador (paper), tabla por estrategia con/sin gate (`/cortex/api/strategies/summary`), feed de agentes en la pestaña Agentes y pestaña Histórico (`/cortex/lab.json`).
No disponible en la nube: crear estrategias desde En vivo (501), improve/aprobar, oficina de agentes (3420), órdenes IOL. Sin Containers (no hay Docker): todo corre en el Worker.
