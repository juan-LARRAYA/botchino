# Laboratorio de estrategias (`src/lab`)

Estado de cada versión de cada estrategia + evaluación sobre una ventana fija de datos históricos.
Lo usa la persona (UI) y lo usan los agentes (función, CLI, HTTP). Todo pasa por `evaluateStrategy`.

- **UI**: `bun src/lab/server.ts` → http://127.0.0.1:3421 (`PORT` por env).
- **CLI**: `bun src/lab/cli.ts strategies | versions <s> | evaluate <s> <v|latest|all> <SYM> [--from --to --tf 1d|1m] | compare <s> <SYM> --last 3` (`backtest` = alias de `evaluate`; `--json` para máquina).
- **HTTP**: `POST /api/evaluate_strategy` (mismo input/salida JSON que la función), `POST /api/compare`, `GET /api/strategies`, `GET /api/symbols`, `GET /api/tool`.

## Funciones (importar desde `src/lab`)

```ts
evaluateStrategy(input: EvaluateInput, registry?): EvaluateResult   // alias: backtest
compareVersions({ strategyId, symbol, from?, to?, timeframe?, versions?: (string|number)[], last?: number, selected? }): CompareResult
loadRegistry(sources?, persist = true): LabStrategy[]                // une strategies.yaml + learning; agrega snapshots a out/lab/versions.json
findStrategy(reg, id) · findVersion(strategy, "latest"|"active"|3|"v3"|"ggal-v3") · lineage(strategy, version)
evaluateStrategyTool                                                // definición para el Tool Registry, handler incluido
```

`fromTime`/`toTime` (epoch s, inclusivos) recortan inicio y fin antes de simular y tienen prioridad sobre `from`/`to`. Las velas previas a `fromTime` sólo calientan indicadores (no operan); nada posterior a `toTime` se carga.

Reglas: señal con el cierre de la vela i, ejecución en la apertura de i+1 (sólo se cargan velas ≤ `to`); spread de config/costs.yaml según activo (medio spread por lado) + comisión 0,50% por lado; valuación al bid estimado. Estrategias de `strategies.yaml` corren con las señales de `src/matrix/signals.ts` (una pata, filtro de costo en 1m, sin corte de pérdida diaria); `GGAL-aprendizaje` corre con `simulate` de `src/learning/simulation.ts` (Ruptura + VWAP, 2 × $100.000). En diario, `exitMinuteART` se ignora y `signal=mid60s` equivale al cierre (se avisa en `dataWarnings`).

Datos: `1m` = velas de 1 minuto del medio causal de 60 s (`data/market/<fecha>/*.intraday.csv` y la captura GGAL). `1d` = `data/market/daily/<SYM>.daily.csv`: high/low corregidos si son inconsistentes, la vela de hoy (parcial) se excluye y los splits no ajustados (salto de apertura > 40% con razón ~entera) se ajustan hacia atrás; todo queda en `dataWarnings` y `corporateAdjustments`.

Estados de versión: `activa`, `en prueba`, `en espera`, `rechazada`, `revertida`, `reemplazada`.

## Tool: `evaluate_strategy`

```json
{
  "name": "evaluate_strategy",
  "description": "Evalúa una versión de una estrategia de IOL Cortex sobre una ventana fija de datos históricos (velas de 1 minuto de hoy o diarias de ~12 meses). Señal con el cierre de la vela i y ejecución en la apertura de i+1 (sin lookahead), spread según activo (0,40% local) y comisión 0,50% por lado, con filtro de costo en 1m. Devuelve neto, operaciones, % ganadoras, comisiones, drawdown, exposición media, fills, equity, posición y la serie de precios, más ajustes corporativos y advertencias de datos.",
  "input_schema": {
    "type": "object",
    "properties": {
      "strategyId": { "type": "string", "description": "Ruptura, VWAP, Reversión, Tendencia, Pares o GGAL-aprendizaje" },
      "version": { "type": ["string", "number"], "description": "Número, 'v3', 'ggal-v3', 'latest' (default) o 'active'" },
      "symbol": { "type": "string", "description": "Papel BCBA, p. ej. GGAL" },
      "from": { "type": "string", "format": "date", "description": "YYYY-MM-DD (ART). Default: 12 meses antes del último dato (1d)" },
      "to": { "type": "string", "format": "date", "description": "YYYY-MM-DD (ART). Default: último dato completo" },
      "fromTime": { "type": "integer", "description": "Epoch en segundos, inclusivo. Prioridad sobre from (p. ej. partir el día de 1m en 60/40)" },
      "toTime": { "type": "integer", "description": "Epoch en segundos, inclusivo. Prioridad sobre to" },
      "timeframe": { "type": "string", "enum": ["1d", "1m"], "default": "1d" },
      "costs": { "type": "object", "properties": { "spreadPct": { "type": "number", "default": 0.4 }, "feePct": { "type": "number", "default": 0.5 } } }
    },
    "required": ["strategyId", "symbol"],
    "additionalProperties": false
  }
}
```

Salida (`EvaluateResult`): `{ ok, error?, strategyId, versionId, version, symbol, timeframe, from, to, costs,
metrics: { netPnl, netPct, trades, costGateBlocked, winRatePct, fees, maxDrawdownPct, avgExposurePct, capital, bars } | null,
fills: [{ time, side, price, qty, fee, reason, pnl? }], equity: [{ time, value }], position: [{ time, value }],
priceSeries: [{ time, open, high, low, close, volume }], corporateAdjustments: [{ date, ratio, note }], dataWarnings: string[] }`.
`ok: false` con `error: "sin datos ..."` cuando falta el archivo o la ventana está vacía.
