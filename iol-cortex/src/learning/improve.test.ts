import { expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { improveResponse } from "../desk/improve"
import { evaluateStrategy, findStrategy, findVersion, loadRegistry } from "../lab"
import { createSessions } from "../office/sessions"
import { improve, readRun, splitTimes } from "./improve"
import { parseSteer, validateSteer } from "./steer"
import { loadGovernance } from "./governance"

const daily = { strategyId: "VWAP", symbol: "GGAL", from: "2025-12-12", to: "2026-12-12", timeframe: "1d" as const }
const intraday = { ...daily, from: daily.to, timeframe: "1m" as const }
const temp = () => mkdtempSync(join(tmpdir(), "iol-improve-"))

test("walk-forward elige por entrenamiento, nunca reutiliza una vela de prueba y hereda la promoción", async () => {
  const base = temp()
  const report = await improve(daily, base, { ...loadGovernance(), approval: "auto" })
  const { train, test, folds } = report.ranges
  expect(train.bars).toBe(Math.floor(0.6 * (train.bars + test.bars)))
  expect(folds.reduce((a, b) => a + b.bars, 0)).toBe(test.bars)
  expect(report.iterations.length).toBe(3)
  for (const [i, it] of report.iterations.entries()) {
    expect(it.testWindow.fromTime).toBeGreaterThan((folds[i - 1] ?? train).toTime)
    expect(it.champion).toEqual(report.iterations[i - 1]?.next ?? report.initial)
    expect(it.challengers.length).toBeGreaterThanOrEqual(3)
    expect(it.challengers.length).toBeLessThanOrEqual(5)
    const best = it.challengers.find((c) => c.id === it.selectedId)!
    expect(best.train.netPnl).toBe(Math.max(...it.challengers.map((c) => c.train.netPnl)))
    expect(best.changeReport.delta).toEqual(it.deltaVsChampion)
    expect(it.test.bars).toEqual(folds[i].bars)
    if (it.decision === "promoted") {
      expect(best.changeReport.verdict).not.toBe("sin evidencia")
      expect(best.gates.every((g) => g.startsWith("Cumple"))).toBe(true)
      expect(it.next.id).toBe(best.id)
    } else expect(it.next.id).toBe(it.champion.id)
  }
  expect(report.iterations[0].decision).toBe("promoted")
  expect(
    createSessions(base)
      .list()
      .map((s) => s.id)
      .sort(),
  ).toEqual(report.iterations.map((i) => i.sessionId).sort())
  expect(readRun(report.runId, base)).toEqual(report)
  const manual = await improve(daily, base, { ...loadGovernance(), approval: "manual" })
  expect(manual.iterations[0].decision).toBe("pending_approval")
  expect(manual.active).toEqual(manual.initial)
  expect(createSessions(base).list().length).toBe(6)
  expect(() => splitTimes([1, 2, 3], 2)).toThrow()
})

test("steering acotado y esquema sin decisiones ni umbrales", () => {
  expect(parseSteer("probá stops más amplios y menos operaciones")).toEqual({ stop: "increase", frequency: "decrease" })
  expect(parseSteer("papel BMA, objetivo y ventana, costo, pausa y tope")).toEqual({
    symbol: "BMA",
    target: "vary",
    window: "vary",
    gate: "vary",
    cooldown: "vary",
    exposure: "vary",
  })
  expect(parseSteer("Más operaciones, menor exposición")).toEqual({ frequency: "increase", exposure: "decrease" })
  expect(() => validateSteer({ decision: "promoted" })).toThrow()
  expect(() => validateSteer({ stop: 300 })).toThrow()
  expect(() => validateSteer({ symbol: "../GGAL" })).toThrow()
  expect(validateSteer({ window: "increase" })).toEqual({ window: "increase" })
})

test("runMatrix aplica los filtros opcionales de movimiento y pausa tras pérdidas", () => {
  const st = findStrategy(loadRegistry(undefined, false), "Ruptura")
  const v = findVersion(st, "active")
  const filtered = evaluateStrategy({ ...intraday, strategyId: st.id }, [st])
  expect(filtered.metrics?.costGateBlocked).toBeGreaterThan(0)
  expect(filtered.fills).toHaveLength(0)
  // La serie diaria permite observar el efecto aislado de los filtros opcionales.
  const run = (patch: Record<string, number>) =>
    evaluateStrategy({ ...daily, strategyId: st.id }, [
      { ...st, versions: [{ ...v, params: { ...v.params, ...patch } }] },
    ])
  const regular = run({})
  expect(run({ minMovePct: 0, cooldownBars: 0 }).fills).toEqual(regular.fills)
  expect(regular.metrics!.trades).toBeGreaterThan(1)
  expect(run({ minMovePct: 100 }).fills).toHaveLength(0)
  const pause = run({ cooldownBars: 1000 })
  expect(pause.metrics!.trades).toBeLessThan(regular.metrics!.trades)
  expect(pause.fills.at(-1)!.pnl!).toBeLessThan(0)
})

test("HTTP desde la oficina permite 1m con orientación, informe guardado y validación", async () => {
  const base = temp()
  const office = "http://127.0.0.1:3419"
  const url = "http://127.0.0.1:3418/api/improve"
  const call = (method: string, body?: unknown, origin = office) =>
    improveResponse(
      new Request(url, { method, headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      base,
    )
  expect((await call("OPTIONS")).headers.get("Access-Control-Allow-Origin")).toBe(office)
  expect((await call("POST", daily, "https://example.org")).status).toBe(403)
  for (const iterations of [0, 1.5, 11]) expect((await call("POST", { ...daily, iterations })).status).toBe(400)
  expect((await call("POST", { ...daily, from: "2026-02-31" })).status).toBe(400)
  const steer = "papel BMA, pausa"
  const response = await call("POST", { ...intraday, steer, iterations: 1 })
  expect(response.status).toBe(200)
  const report = await response.json()
  expect(report.steer).toBe(steer)
  expect(report.input.symbol).toBe("BMA")
  expect(report.iterations).toHaveLength(1)
  for (const c of report.iterations[0].challengers) {
    expect(c.changes.cooldownBars.to).toBeGreaterThan(0)
    expect(c.author).toBe("Risk")
  }
  expect(await (await improveResponse(new Request(url + "/" + report.runId), base)).json()).toEqual(report)
})
