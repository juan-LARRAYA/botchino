import { expect, test } from "bun:test"
import { buildRounds } from "./index"
import { defaultHooks, defaultStrategies, money, portfolio, replayCapture } from "../engine"
import capture from "./ggal.json"

const rounds = buildRounds()
const bars = rounds.flatMap(r => r.snapshot.bars)
const input = { cursor: bars.length, strategies: defaultStrategies, hooks: defaultHooks }

test("608 operaciones sin doble conteo ni consulta a la foto del libro", () => {
  const rows = capture.intraday.sessions[0]!.trades
  expect(rows.slice(0, -1)).toHaveLength(608)
  expect(rows.at(-1)!.volume).toBe(151435)
  expect(bars.reduce((n, b) => n + b.volume, 0)).toBe(151435)
  expect(rounds.map(r => r.snapshot.bars.length)).toEqual([42, 42, 43])
  expect(bars.every((b, i) => b.time % 60 === 0 && b.time < 2e9 && b.time > (bars[i-1]?.time ?? 0))).toBe(true)
})

test("la cartera y las órdenes pendientes coinciden con un replay continuo", () => {
  const full = replayCapture(input, bars, capture.source)
  expect(rounds.flatMap(r => r.snapshot.fills)).toEqual(full.fills)
  expect(rounds.flatMap(r => r.snapshot.events.filter(e => !["hypothesis", "decision"].includes(e.type)))).toEqual(full.events)
  expect(full.events.some(e => e.type === "signal")).toBe(true)
  expect(full.events.some(e => e.type === "analyze")).toBe(true)
  const totals = rounds.map(r => portfolio(r.snapshot.results))
  expect(totals.map(t => t.net)).toEqual([-4865.48, -104.12, -9833.47])
  expect(totals.map(t => t.qty)).toEqual([38, 38, 19])
  expect(portfolio(full.results).net).toBe(money(totals.reduce((sum, t) => sum + t.net, 0)))
  expect(portfolio(full.results).drawdownPct).toBe(7.4)
})

test("la variante conserva el prefijo y las dos ventas pendientes, sin ascenso", () => {
  const base = replayCapture(input, bars, capture.source)
  const variants = defaultStrategies.map(s => ({ ...s, version: 3, stopPct: 0.35 }))
  const trial = replayCapture(input, bars, capture.source, { from: 89, variants })
  const cutoff = bars[89]!.time
  expect(trial.fills.filter(f => f.time <= cutoff)).toEqual(base.fills.filter(f => f.time <= cutoff))
  expect(trial.fills.filter(f => f.time === cutoff && f.side === "sell")).toHaveLength(2)
  expect(money(portfolio(trial.results).net - portfolio(base.results).net)).toBe(-9701.78)
  expect(rounds[1]!.decision).toContain("Δ $-3872.36")
  expect(rounds[2]!.decision).toContain("Δ $-9701.78")
  expect(rounds.every(r => r.snapshot.strategies.every(s => s.version === 1))).toBe(true)
  expect(buildRounds()).toEqual(rounds)
})
