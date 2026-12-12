import { money } from "../engine"
import type { Metrics } from "./simulation"

type Run = { result: Metrics; closed: { trade: { pnl?: number } }[] }
export const spreads = [0.1, 0.25, 0.4]

// Remuestreo independiente de cada conjunto de cierres, conservando su tamaño.
// Los lotes aún abiertos afectan el neto de cartera, pero no esta distribución.
export function bootstrap(previous: number[], proposed: number[]) {
  const seed = 20261212
  let state = seed
  function sample(values: number[]) {
    let sum = 0
    for (let i = 0; i < values.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      sum += values[Math.floor((state / 2 ** 32) * values.length)]
    }
    return sum
  }
  if (!previous.length || !proposed.length)
    return { seed, resamples: 0, probabilityBetter: null, deltaInterval95: null }
  const deltas = Array.from({ length: 1000 }, () => money(sample(proposed) - sample(previous))).sort((a, b) => a - b)
  return {
    seed,
    resamples: deltas.length,
    probabilityBetter: deltas.filter((d) => d > 0).length / deltas.length,
    deltaInterval95: [deltas[24], deltas[974]],
  }
}

export function checkChange(
  previous: Run,
  proposed: Run,
  sensitivity: { spreadPct: number; delta: number }[],
  minimum: number,
) {
  const pnl = (run: Run) => run.closed.map((c) => c.trade.pnl!)
  const stats = bootstrap(pnl(previous), pnl(proposed))
  const delta = money(proposed.result.netPnl - previous.result.netPnl)
  const signs = new Set(sensitivity.map((s) => Math.sign(s.delta)))
  const signChanged = signs.size > 1
  const minTrades = Math.max(2, minimum)
  const enough = Math.min(previous.result.trades, proposed.result.trades) >= minTrades
  const reason = signChanged
    ? "El signo del delta cambia con el spread."
    : delta <= 0
      ? "No mejora el neto de cartera."
      : !stats.resamples
        ? "Faltan cierres para remuestrear ambas versiones."
        : !enough
          ? "Menos de " + minTrades + " cierres en alguna versión."
          : stats.deltaInterval95![0] <= 0
            ? "El intervalo incluye resultados sin mejora."
            : "El intervalo y los tres deltas son positivos."
  const verdict =
    delta <= 0 || !stats.resamples
      ? "sin evidencia"
      : signChanged || !enough || stats.deltaInterval95![0] <= 0
        ? "mejora frágil"
        : "mejora robusta"
  return {
    previous: previous.result,
    proposed: proposed.result,
    delta,
    bootstrap: stats,
    sensitivity,
    signChanged,
    fragile: signChanged || verdict === "mejora frágil",
    verdict,
    reason,
  }
}
