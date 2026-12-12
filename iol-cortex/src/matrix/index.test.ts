import { expect, test } from "bun:test"
import { causalMid } from "../scanner"
import { runMatrix, type Tape } from "./index"
import {
  costGate,
  pairSignals,
  signals,
  skipReason,
  type Config,
  type Instrument,
  type Strategy,
  type Universe,
} from "./signals"

const instrument = (symbol: string): Instrument => ({
  symbol,
  market: "X",
  status: "active",
  file: "",
  added: "2026-12-12",
})
const universe: Universe = {
  markets: [
    { id: "X", enabled: true, status: "habilitado" },
    { id: "Y", enabled: true, status: "habilitado" },
  ],
  symbols: [instrument("A"), instrument("B")],
  selection: { mode: "auto", symbols: ["A"], auto: { top_n: 1, rank_by: "edge_after_cost", require_gates: true } },
}
const strategy: Strategy = {
  id: "test",
  version: 1,
  kind: "breakout",
  params: { window: 2, stop_pct: 1, target_pct: 3 },
  applies_to: { markets: ["X"], symbols: "*", exclude: [] },
  capital: 10000,
  max_position_pct: 100,
  max_daily_loss_pct: 2,
}
const config: Config = {
  account: { capital: 10000, max_exposure_pct: 60 },
  strategies: [strategy],
  cost_multiple: 2,
  depth_multiple: 5,
  horizon_bars: 1,
}
function tape(closes: number[], spread = 0.004): Tape {
  return {
    spread,
    depth: 10000,
    bars: closes.map((close, i) => ({ time: 60 * i, open: close, high: close, low: close, close, volume: 100 })),
  }
}
const rally = tape([100, 103, 106, 107])
const tapes = new Map([
  ["X:A", rally],
  ["X:B", tape([100, 105, 110, 111])],
])

test("applies_to respeta mercado, lista, comodín y exclusiones", () => {
  const a = instrument("A")
  expect(skipReason(strategy, a, universe)).toBeUndefined()
  expect(skipReason(strategy, { ...a, market: "Y" }, universe)).toBe("otro mercado")
  const filter = { ...strategy.applies_to, symbols: ["B"] }
  expect(skipReason({ ...strategy, applies_to: filter }, a, universe)).toBe("excluido")
  expect(skipReason({ ...strategy, applies_to: { ...strategy.applies_to, exclude: ["A"] } }, a, universe)).toBe(
    "excluido",
  )
})

test("paused y sin datos no reservan subcuenta ni ejecutan", () => {
  const u: Universe = { ...universe, symbols: [{ ...instrument("A"), status: "paused" }, instrument("C")] }
  const { cells } = runMatrix(u, config, tapes)
  expect(cells.map((c) => c.skipReason)).toEqual(["paused", "sin datos"])
  expect(cells.every((c) => !c.eligible && !c.fills.length && !c.capital)).toBe(true)
})

test("costo bloquea aun con selección manual", () => {
  const u: Universe = { ...universe, selection: { ...universe.selection, mode: "manual" } }
  const { cells } = runMatrix(
    u,
    config,
    new Map([
      ["X:A", tape([100, 100.1, 100.2, 100.3])],
      ["X:B", rally],
    ]),
  )
  expect(cells[0].costGateBlocked).toBe(2)
  expect(cells[0].fills).toHaveLength(0)
  expect(cells[1].skipReason).toBe("fuera de selección")
})

test("el futuro no cambia el medio, las señales, el gate ni las órdenes previas", () => {
  const ticks = [100, 102, 101, 103, 105, 106, 101, 105, 102, 107, 108, 102, 900, 400].map((price, i) => ({
    time: 30 * i,
    price,
    volume: 1,
  }))
  const prefix = causalMid(ticks.slice(0, 12))
  const full = causalMid(ticks)
  expect(prefix).toEqual(full.slice(0, prefix.length))
  expect(prefix[0].close).toBe(101)
  for (const kind of ["breakout", "ema_trend", "mean_reversion", "vwap_reclaim"] as const) {
    const s = { ...strategy, kind, params: { window: 2, fast: 2, slow: 3, k: 1 } }
    expect(signals(prefix, s)).toEqual(signals(full, s).slice(0, prefix.length))
  }
  expect(costGate(prefix, 0.004, config)).toEqual(costGate(full, 0.004, config).slice(0, prefix.length))
  const later = new Map(tapes)
  later.set("X:A", tape([100, 103, 106, 107, 999, 1500, 3000]))
  expect(runMatrix(universe, config, later).events.filter((e) => e.time < 240)).toEqual(
    runMatrix(universe, config, tapes).events,
  )
})

test("auto elige la mejor ventaja admisible y excluye libros sin profundidad", () => {
  const result = runMatrix(universe, config, tapes)
  expect(result.cells.map((c) => c.fills.length)).toEqual([0, 1])
  expect(result.analysis.filter((m) => m.selected).map((m) => m.symbol)).toEqual(["B"])
  const shallow = new Map(tapes)
  shallow.set("X:B", { ...tapes.get("X:B")!, depth: 1 })
  expect(runMatrix(universe, config, shallow).cells.map((c) => c.fills.length)).toEqual([1, 0])
})

test("dos estrategias comparten el límite al abrir y pagan spread y comisiones", () => {
  const strategies = ["a", "b"].map((id) => ({ ...strategy, id, capital: 5000 }))
  const u = { ...universe, symbols: [instrument("A")] }
  const result = runMatrix(u, { ...config, strategies }, tapes)
  const fills = result.cells.flatMap((c) => c.fills)
  expect(fills.map((f) => f.time)).toEqual([180, 180])
  expect(fills.map((f) => f.qty)).toEqual([46, 10])
  expect(fills[0].price).toBe(107.21)
  expect(result.totals.account.exposure).toBeLessThanOrEqual(6000)
  expect(result.cells[0].position?.bid).toBe(106.79)
  expect(result.totals.account.fees).toBeGreaterThan(0)
  expect(result.totals.account.netPnl).toBeLessThan(0)
  expect(result.totals.account.netPnl).toBeCloseTo(
    result.cells.reduce((sum, c) => sum + c.netPnl, 0),
    2,
  )
})

test("stop diario cierra en el próximo minuto e impide reentrada", () => {
  const t = tape([100, 103, 106, 107, 90, 92, 110, 120, 125])
  const [c] = runMatrix(universe, config, new Map([["X:A", t]])).cells
  expect(c.halted).toBe(true)
  expect(c.fills.map((f) => f.side)).toEqual(["buy", "sell"])
  expect(c.fills[1].time).toBe(300)
  expect(c.trades).toBe(1)
  expect(c.position).toBeNull()
  expect(c.maxDrawdownPct).toBeGreaterThan(2)
})

test("pares compra sólo la pata barata y sale al cruzar cero", () => {
  const a = tape([100, 101, 99, 90, 103]).bars,
    b = tape([100, 100, 100, 100, 100]).bars
  const pair: Strategy = { ...strategy, kind: "pairs_ratio", params: { window: 3, k: 2.5 } }
  const first = pairSignals(a, b, true, pair)
  expect(first[3].buy).toBeDefined()
  expect(first[4].sell).toBeDefined()
  expect(pairSignals(b, a, false, pair)[3].buy).toBeUndefined()
  expect(pairSignals(a, b.slice(0, 3), true, pair)[3].buy).toBeUndefined()
})

test("la sombra opera lo que el gate de costo bloquea y mide la pérdida evitada", () => {
  const u: Universe = { ...universe, selection: { ...universe.selection, mode: "manual" } }
  const result = runMatrix(
    u,
    config,
    new Map([
      ["X:A", tape([100, 100.1, 100.2, 100.3, 100.2])],
      ["X:B", rally],
    ]),
  )
  const [c] = result.cells
  expect(c.fills).toHaveLength(0)
  expect(c.shadow.fills.length).toBeGreaterThan(0)
  expect(c.shadow.fees).toBeGreaterThan(0)
  expect(c.avoidedLoss).toBe(-c.shadow.netPnl)
  const s = result.totals.byStrategy.test
  expect(s.avoidedLoss).toBe(s.netPnl - s.shadow.netPnl)
  expect(result.totals.account.avoidedLoss).toBe(result.totals.account.netPnl - result.totals.account.shadow.netPnl)
})
