import { entryThreshold } from "../costs"
import type { Bar } from "../contracts"
import { feeRate, priorHigh, rollingVwap } from "../engine"
import { median } from "../scanner"

export type Instrument = {
  market: string
  symbol: string
  status: "candidate" | "active" | "paused" | "retired"
  added: string
  file: string
}
export type Selection = {
  mode: "auto" | "manual"
  symbols: string[]
  auto: { top_n: number; rank_by: "edge_after_cost"; require_gates: boolean }
}
export type Universe = {
  selection: Selection
  markets: { id: string; enabled: boolean; status: string; quotes?: string }[]
  symbols: Instrument[]
}
export type Strategy = {
  id: string
  version: number
  status?: "active" | "trial" | "paused"
  enabled?: boolean
  kind: "breakout" | "vwap_reclaim" | "mean_reversion" | "ema_trend" | "pairs_ratio"
  params: Record<string, number>
  applies_to: { markets: string[]; symbols: "*" | string[]; exclude: string[] }
  capital: number
  max_position_pct: number
  max_daily_loss_pct: number
  /** Techo por posición en ARS (perfil de riesgo y execution.yaml; el menor gana). */
  max_position_ars?: number
}
export type Config = {
  account: { capital: number; max_exposure_pct: number }
  depth_multiple: number
  cost_multiple: number
  horizon_bars: number
  strategies: Strategy[]
}
export const key = (p: Pick<Instrument, "market" | "symbol">) => p.market + ":" + p.symbol

export function skipReason(s: Strategy, p: Instrument, universe: Universe) {
  const a = s.applies_to
  if (!universe.markets.find((m) => m.id === p.market)?.enabled) return "mercado deshabilitado"
  if (p.status !== "active") return p.status
  if (!a.markets.includes(p.market)) return "otro mercado"
  if (a.exclude.includes(p.symbol) || (a.symbols !== "*" && !a.symbols.includes(p.symbol))) return "excluido"
  if (s.enabled === false) return "desactivada"
  if (s.status === "paused") return "paused"
}

export function costGate(bars: Bar[], spread: number, config: Pick<Config, "horizon_bars" | "cost_multiple">, fee = feeRate) {
  const moves: number[] = []
  const h = config.horizon_bars
  const { required, passes } = entryThreshold(spread, config.cost_multiple, fee)
  return bars.map((b, i) => {
    if (i >= h) moves.push(Math.abs(b.close / bars[i - h].close - 1))
    const expected = moves.length ? median(moves) : null
    return { expected, required, blocked: expected === null || !passes(expected) }
  })
}

type Signal = { buy?: string; sell?: string; mean?: number }

function zScore(past: number[], current: number) {
  const mean = past.reduce((a, b) => a + b, 0) / past.length
  const sd = Math.sqrt(past.reduce((sum, x) => sum + (x - mean) ** 2, 0) / past.length)
  return { mean, z: sd ? (current - mean) / sd : 0 }
}

// Las dos patas usan el mismo cociente A/B, sólo con cierres simultáneos.
export function pairSignals(bars: Bar[], other: Bar[], first: boolean, strategy: Strategy): Signal[] {
  const { window: n, k } = strategy.params
  const ratios: number[] = []
  const closes = new Map(other.map((b) => [b.time, b.close]))
  return bars.map((b) => {
    const peer = closes.get(b.time)
    if (!peer) return {}
    const ratio = first ? b.close / peer : peer / b.close
    const past = ratios.slice(-n)
    ratios.push(ratio)
    if (past.length < n) return {}
    const { mean, z } = zScore(past, ratio)
    const leg = first ? z : -z
    return {
      mean: first ? mean * peer : peer / mean,
      buy: leg < -k ? "Ratio Z " + z.toFixed(2) : undefined,
      sell: leg >= 0 ? "Ratio vuelve a la media" : undefined,
    }
  })
}

// Cada salida depende sólo de velas ya cerradas. El runner opera en la próxima apertura.
export function signals(bars: Bar[], strategy: Strategy) {
  const { window: n, fast, slow, k } = strategy.params
  let quick = bars[0]?.close,
    long = quick
  return bars.map((bar, i): Signal => {
    const price = bar.close
    if (strategy.kind === "ema_trend") {
      const before = quick - long
      quick += (2 * (price - quick)) / (fast + 1)
      long += (2 * (price - long)) / (slow + 1)
      if (i + 1 < slow) return {}
      if (before <= 0 && quick > long) return { buy: "Cruce alcista EMA" }
      if (before >= 0 && quick < long) return { sell: "Cruce bajista EMA" }
      return {}
    }
    if (i < n) return {}
    switch (strategy.kind) {
      case "pairs_ratio":
        throw Error("Se requieren dos patas")
      case "breakout":
        return price > priorHigh(bars, i, n)! ? { buy: "Ruptura de " + n + " velas" } : {}
      case "vwap_reclaim": {
        const above = price > rollingVwap(bars, i, n)!
        const wasAbove = bars[i - 1].close > rollingVwap(bars, i - 1, n)!
        if (above && !wasAbove) return { buy: "Recupera VWAP" }
        return wasAbove && !above ? { sell: "Pierde VWAP" } : {}
      }
      case "mean_reversion": {
        const { mean, z } = zScore(
          bars.slice(i - n, i).map((b) => b.close),
          price,
        )
        return { mean, buy: z < -k ? "Z " + z.toFixed(2) : undefined, sell: z > 0 ? "Z positivo" : undefined }
      }
    }
  })
}
