import { expect, test } from "bun:test"
import { createReplay } from "./replay"
import { validate } from "./strategy"

test("replay emits nothing ahead of the current bar and closes with P&L", () => {
  const r = createReplay()
  const events: any[] = []
  r.subscribe((e) => events.push(e))
  let clock = 0
  const total = r.info().total
  for (let k = 0; k < total; k++) {
    const before = events.length
    r.step()
    for (const e of events.slice(before)) {
      if (e.type === "bar") clock = Math.max(clock, e.time)
      if (e.type === "fill" || e.type === "signal") expect(e.time).toBeLessThanOrEqual(clock)
    }
  }
  expect(events.filter((e) => e.type === "bar").length).toBeGreaterThan(100)
  expect(events.some((e) => e.type === "fill")).toBe(true) // sin gate (default) hay operaciones
  expect(events.some((e) => e.type === "agent_message" && e.source === "reglas")).toBe(true)
})

test("new strategy is validated and written as inactive v1", () => {
  const s = validate({ id: "Caídas", kind: "mean_reversion", params: { window: 15, k: 2, stop_pct: 0.8 }, symbols: ["ggal", "XXX"] })
  expect(s).toMatchObject({ version: 1, enabled: false, applies_to: { symbols: ["GGAL"] } })
  expect(() => validate({ id: "x1", kind: "pairs_ratio", params: {}, symbols: ["GGAL"] })).toThrow()
})

test("posición en sombra distingue ganancia al medio, salida al bid y equilibrio", () => {
  const replay = createReplay()
  replay.control("gate", false)
  let pnl: any
  let entry: any
  let mid = 0
  const marks = new Map<string, number>()
  replay.subscribe(e => {
    if (e.type === "bar") marks.set(String(e.symbol), Number(e.value))
    if (e.type === "fill" && !entry) entry = e
    if (e.type === "pnl" && entry && !pnl) {
      pnl = e
      mid = marks.get(entry.symbol)!
    }
  })
  for (let i = 0; !pnl && i < replay.info().total; i++) replay.step()
  const p = pnl.open.find((v: any) => v.strategy === entry.strategyId && v.symbol === entry.symbol)
  expect(p.bid).toBeLessThan(mid)
  expect(p.iol).toBeCloseTo((mid - entry.price) * entry.qty, 2)
  expect(p.breakEven).toBeCloseTo(entry.price * 1.005 / 0.995, 2)
  expect(Math.abs(p.net - (p.bid * 0.995 - entry.price * 1.005) * entry.qty)).toBeLessThan(0.02 + 0.01 * entry.qty)
})
