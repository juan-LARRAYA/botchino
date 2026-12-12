import { readFileSync } from "node:fs"
import { parse } from "yaml"

type Costs = {
  fee_bps: number
  spread_bps: { local: number; cedear: number; option: number }
  cedear: string[]
  option: string[]
  low_volatility: string[]
}
const costs: Costs = parse(readFileSync(new URL("../config/costs.yaml", import.meta.url), "utf8"))
for (const bps of [costs.fee_bps, costs.spread_bps.local, costs.spread_bps.cedear, costs.spread_bps.option])
  if (!Number.isFinite(bps) || bps <= 0 || bps >= 10000) throw Error("Costo inválido en costs.yaml")

export const feeRate = costs.fee_bps / 10000
export const lowVolatility = (symbol: string) => costs.low_volatility.includes(symbol)
export function spreadPct(symbol: string) {
  const asset = costs.option.includes(symbol) ? "option" : costs.cedear.includes(symbol) ? "cedear" : "local"
  return costs.spread_bps[asset] / 100
}

// Tasas en fracción. La tolerancia impide que el redondeo binario admita un empate.
export function entryThreshold(spread: number, multiple: number, fee = feeRate) {
  const cost = spread + 2 * fee
  const required = multiple * cost
  return { cost, required, passes: (move: number) => move > required + 1e-14 }
}
