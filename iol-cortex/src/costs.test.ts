import { expect, test } from "bun:test"
import { costsFor } from "./lab/backtest"
import { costGate } from "./matrix/signals"
import { admission } from "./scanner"
import { loadGovernance } from "./learning/governance"

test("comisión y spread de referencia por activo, en puntos porcentuales", () => {
  expect(costsFor("PAMP")).toEqual({ spreadPct: 0.4, feePct: 0.5 })
  expect(costsFor("meli")).toEqual({ spreadPct: 0.3, feePct: 0.5 })
  expect(costsFor("GFGC5000DI")).toEqual({ spreadPct: 2, feePct: 0.5 })
})

test("scanner y matriz exigen superar, incluso si el movimiento empata el umbral", () => {
  const rules = { ...loadGovernance(), horizon_bars: 1, cost_multiple: 2 }
  const book = { bid: 99.8, ask: 100.2 }
  for (const close of [102.79, 102.8, 102.81]) {
    const bars = [100, close].map((price, i) => ({
      time: 60 * i, open: price, high: price, low: price, close: price, volume: 1,
      price: 1, bid: price - 0.2, ask: price + 0.2,
    }))
    const gate = costGate(bars, 0.004, rules)
    expect(gate[0].blocked).toBeTrue()
    expect(gate[1].required).toBeCloseTo(0.028)
    expect(gate[1].blocked).toBe(close <= 102.8)
    expect(admission(bars, book, [[100.2, 20000]], rules).admitted).toBe(close > 102.8)
  }
})
