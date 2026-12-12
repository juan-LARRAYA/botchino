import type { Strategy } from "../contracts"

const templates = {
  breakout: {
    title: "Ruptura de máximos",
    level: "Máximo previo",
    formula: `float level = ta.highest(high[1], lengthInput)
bool setup = dayBars > lengthInput and close > level`,
  },
  vwap: {
    title: "Recuperación del VWAP móvil",
    level: "VWAP móvil",
    formula: `float volSum = math.sum(nz(volume), lengthInput)
float amount = math.sum(hlc3 * nz(volume), lengthInput)
float missing = math.sum(na(volume) ? 1 : 0, lengthInput)
float level = dayBars >= lengthInput and missing == 0 and volSum > 0 ? amount / volSum : na
bool setup = dayBars > lengthInput and not na(level[1]) and close[1] <= level[1] and close > level`,
  },
}

// Only fixed fragments and validated numeric/boolean literals enter the source.
export function exportPine(strategy: Strategy): string {
  const { kind, window, budget, stopPct, takePct, enabled } = strategy
  if (kind !== "breakout" && kind !== "vwap") throw new RangeError("Plantilla desconocida.")
  if (typeof enabled !== "boolean") throw new TypeError("Estado de estrategia inválido.")
  if (!Number.isInteger(window) || window < 2 || window > 1000)
    throw new RangeError("La ventana debe tener entre 2 y 1000 velas enteras.")
  if (!Number.isFinite(budget) || budget < 0.01 || budget > Number.MAX_SAFE_INTEGER || Number(budget.toFixed(2)) !== budget)
    throw new RangeError("Cupo inválido. Usá un importe positivo con hasta dos decimales.")
  if (![stopPct, takePct].every(n => Number.isFinite(n) && n >= 0.01 && n <= 100))
    throw new RangeError("Stop y objetivo deben estar entre 0,01% y 100%.")
  const template = templates[kind]

  return `//@version=6
indicator("IOL Cortex · ${template.title}", overlay = true)
// Visualización intradía. Usá velas normales de 1 minuto.
// Referencia en la apertura siguiente, sin spread, comisiones ni órdenes.
bool enabledInput = input.bool(${enabled}, "Mostrar señales")
int lengthInput = input.int(${window}, "Ventana en velas", minval = 2, maxval = 1000)
float stopInput = input.float(${stopPct}, "Stop (%)", minval = 0.01, maxval = 100.0, step = 0.01)
float takeInput = input.float(${takePct}, "Objetivo (%)", minval = 0.01, maxval = 100.0, step = 0.01)
float budgetInput = input.float(${budget.toFixed(2)}, "Cupo indicativo en ARS", minval = 0.01, maxval = 9007199254740991.0)

bool newDay = timeframe.change("1D") or barstate.isfirst
var int dayBars = 0
dayBars := newDay ? 1 : dayBars + 1
${template.formula}

var float reference = na
var bool pendingEntry = false
var bool pendingExit = false
if newDay or pendingExit
    reference := na
else if pendingEntry
    reference := open

bool confirmed = timeframe.isintraday and barstate.isconfirmed
bool visible = enabledInput and confirmed
float stopLevel = reference * (1 - stopInput / 100)
float takeLevel = reference * (1 + takeInput / 100)
bool entrySignal = visible and na(reference) and setup
bool stopSignal = visible and not na(reference) and close <= stopLevel
bool takeSignal = visible and not na(reference) and close >= takeLevel
pendingEntry := entrySignal
pendingExit := stopSignal or takeSignal

plot(confirmed and dayBars > lengthInput ? level : na, "${template.level}", color.aqua, 2, style = plot.style_linebr)
plot(visible ? stopLevel : na, "Stop de referencia", color.red, style = plot.style_linebr)
plot(visible ? takeLevel : na, "Objetivo de referencia", color.green, style = plot.style_linebr)
plot(visible and close > 0 ? math.floor(budgetInput / close) : na, "Unidades al cierre sin costos", display = display.data_window)
plotshape(entrySignal, title = "Entrada", style = shape.triangleup, location = location.belowbar, color = color.lime, size = size.small)
plotshape(stopSignal, title = "Stop", style = shape.triangledown, location = location.abovebar, color = color.red, text = "Stop")
plotshape(takeSignal, title = "Objetivo", style = shape.triangledown, location = location.abovebar, color = color.green, text = "Objetivo")
`
}
