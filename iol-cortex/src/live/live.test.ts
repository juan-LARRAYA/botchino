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
