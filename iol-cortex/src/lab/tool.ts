import { evaluateStrategy, type EvaluateInput } from "./backtest"

// Definición lista para el Tool Registry de agentes. handler = evaluateStrategy.
export const evaluateStrategyTool = {
  name: "evaluate_strategy",
  description:
    "Evalúa una versión de una estrategia de IOL Cortex sobre una ventana fija de datos históricos (velas de 1 minuto de hoy o diarias de ~12 meses). " +
    "Señal con el cierre de la vela i y ejecución en la apertura de i+1 (sin lookahead), costo spread 0,40% del libro + comisión 0,05% por lado. " +
    "Devuelve neto, operaciones, % ganadoras, comisiones, drawdown, exposición media, fills, equity, posición y la serie de precios, " +
    "más ajustes corporativos y advertencias de datos.",
  input_schema: {
    type: "object",
    properties: {
      strategyId: { type: "string", description: "Id de estrategia: Ruptura, VWAP, Reversión, Tendencia, Pares o GGAL-aprendizaje" },
      version: { type: ["string", "number"], description: "Número, 'v3', 'ggal-v3', 'latest' (default) o 'active'" },
      symbol: { type: "string", description: "Papel BCBA, p. ej. GGAL" },
      from: { type: "string", format: "date", description: "YYYY-MM-DD (ART). Default: 12 meses antes del último dato (1d)" },
      to: { type: "string", format: "date", description: "YYYY-MM-DD (ART). Default: último dato completo" },
      fromTime: { type: "integer", description: "Epoch en segundos, inclusivo. Prioridad sobre from (p. ej. partir el día de 1m en 60/40)" },
      toTime: { type: "integer", description: "Epoch en segundos, inclusivo. Prioridad sobre to" },
      timeframe: { type: "string", enum: ["1d", "1m"], default: "1d" },
      costs: {
        type: "object",
        properties: { spreadPct: { type: "number", default: 0.4 }, feePct: { type: "number", default: 0.05 } },
      },
    },
    required: ["strategyId", "symbol"],
    additionalProperties: false,
  },
  handler: (input: EvaluateInput) => evaluateStrategy(input),
} as const
