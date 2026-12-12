import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { compareVersions, evaluateStrategy } from "./backtest"
import { adjustSplits, cleanDaily, parseDaily } from "./data"
import { findVersion, lineage, loadRegistry, type Sources } from "./registry"

const tmp = mkdtempSync(join(tmpdir(), "lab-"))
const day = (i: number) => new Date(Date.UTC(2026, 0, 5) + i * 86400e3).toISOString().slice(0, 10)
// Serie diaria chica: subida, caída, rebote. Determinística.
const closes = Array.from({ length: 80 }, (_, i) => 1000 + 120 * Math.sin(i / 6) + i * 2)
const csv = (c: number[]) =>
  "time,open,high,low,close,volume\n" +
  c.map((x, i) => `${day(i)},${(i ? c[i - 1] : x).toFixed(2)},${(Math.max(x, i ? c[i - 1] : x) + 5).toFixed(2)},${(Math.min(x, i ? c[i - 1] : x) - 5).toFixed(2)},${x.toFixed(2)},1000`).join("\n")

const yaml = (v: number, window: number) => `account: { capital: 1000000, max_exposure_pct: 60 }
strategies:
  - id: Ruptura
    version: ${v}
    kind: breakout
    params: { window: ${window}, stop_pct: 3, target_pct: 6 }
    applies_to: { markets: [BCBA], symbols: "*", exclude: [] }
    capital: 200000
    max_position_pct: 80
    max_daily_loss_pct: 2
`
const desk = {
  generatedAt: "2026-12-12T18:00:00.000Z",
  rounds: [
    { round: 2, challengers: [
      { id: "ggal-v2", version: 2, parent: 1, author: "Risk", decision: "promoted", changes: { cooldownBars: { from: 0, to: 5 } } },
      { id: "ggal-v3", version: 3, parent: 2, author: "Performance Analyst", decision: "rejected", changes: { minMovePct: { from: 0, to: 0.5 } } },
    ] },
  ],
  next: { status: "champion" },
}
const memory = {
  champion: { id: "ggal-v2", version: 2, params: { stopPct: 0.45, takePct: 0.6, maxQty: 0, minMovePct: 0, signal: "print", cooldownBars: 5, exitMinuteART: 0 } },
  pending: [{ id: "ggal-v4", version: 4, parent: 2, author: "Risk", proposedIn: 3, hypothesis: "h", changes: { maxQty: { from: 0, to: 30 } },
    params: { stopPct: 0.45, takePct: 0.6, maxQty: 30, minMovePct: 0, signal: "print", cooldownBars: 5, exitMinuteART: 0 } }],
}
const src: Sources = {
  strategiesYaml: join(tmp, "strategies.yaml"),
  deskJson: join(tmp, "desk.json"),
  memoryJson: join(tmp, "memory.json"),
  versionsJson: join(tmp, "lab/versions.json"),
}

beforeAll(() => {
  process.env.LAB_MARKET_DIR = join(tmp, "market")
  process.env.LAB_TODAY = "2027-01-01"
  mkdirSync(join(tmp, "market/daily"), { recursive: true })
  writeFileSync(join(tmp, "market/daily/TEST.daily.csv"), csv(closes))
  writeFileSync(src.strategiesYaml, yaml(1, 5))
  writeFileSync(src.deskJson, JSON.stringify(desk))
  writeFileSync(src.memoryJson, JSON.stringify(memory))
})
afterAll(() => {
  delete process.env.LAB_MARKET_DIR
  delete process.env.LAB_TODAY
  rmSync(tmp, { recursive: true, force: true })
})

test("registro: linaje, estados y snapshots inmutables", () => {
  const reg = loadRegistry(src)
  const learning = reg.find((s) => s.engine === "learning")!
  expect(learning.versions.map((v) => [v.id, v.status])).toEqual([
    ["ggal-v1", "reemplazada"], ["ggal-v2", "activa"], ["ggal-v3", "rechazada"], ["ggal-v4", "en prueba"],
  ])
  const v3 = findVersion(learning, "v3")
  expect(v3.params.cooldownBars).toBe(5) // hereda del padre v2
  expect(v3.params.minMovePct).toBe(0.5)
  expect(lineage(learning, v3).map((v) => v.id)).toEqual(["ggal-v1", "ggal-v2", "ggal-v3"])
  const saved = JSON.parse(readFileSync(src.versionsJson, "utf8")).versions
  expect(saved.map((s: any) => s.id)).toContain("Ruptura@v1")
  // Editar el yaml crea una versión nueva con padre y cambio, sin tocar la anterior.
  writeFileSync(src.strategiesYaml, yaml(1, 8))
  const r2 = loadRegistry(src).find((s) => s.id === "Ruptura")!
  expect(r2.versions.map((v) => [v.id, v.status, v.parent])).toEqual([["Ruptura@v1", "reemplazada", null], ["Ruptura@v2", "activa", 1]])
  expect(r2.versions[1].change).toEqual({ window: { from: 5, to: 8 } })
  const again = JSON.parse(readFileSync(src.versionsJson, "utf8")).versions
  expect(again.find((s: any) => s.id === "Ruptura@v1").params.window).toBe(5)
  expect(again.length).toBe(saved.length + 1)
  writeFileSync(src.strategiesYaml, yaml(1, 5))
})

test("backtest diario con fixture chico: métricas consistentes", () => {
  const reg = loadRegistry(src, false)
  const r = evaluateStrategy({ strategyId: "Ruptura", version: "v1", symbol: "TEST", timeframe: "1d", from: day(0), to: day(79) }, reg)
  expect(r.ok).toBe(true)
  const m = r.metrics!
  expect(m.bars).toBe(80)
  expect(m.trades).toBeGreaterThan(0)
  expect(r.fills.filter((f) => f.side === "buy").length).toBeGreaterThanOrEqual(m.trades)
  expect(m.netPnl).toBeCloseTo(r.equity.at(-1)!.value - m.capital, 1)
  expect(m.fees).toBeGreaterThan(0)
  // Fill a la apertura siguiente ± medio spread.
  const f = r.fills[0]
  const i = r.priceSeries.findIndex((b) => b.time === f.time)
  expect(i).toBeGreaterThan(0)
  expect(f.price).toBeCloseTo(r.priceSeries[i].open * 1.002, 1)
  const cmp = compareVersions({ strategyId: "GGAL-aprendizaje", symbol: "TEST", timeframe: "1d", last: 3 }, reg)
  expect(cmp.rows.map((x) => x.versionId)).toEqual(["ggal-v2", "ggal-v3", "ggal-v4"])
  expect(cmp.rows[1].deltaNet).toBeCloseTo(cmp.rows[1].metrics!.netPnl - cmp.rows[0].metrics!.netPnl, 1)
  expect(evaluateStrategy({ strategyId: "Ruptura", symbol: "NADA", timeframe: "1d" }, reg)).toMatchObject({ ok: false, error: expect.stringContaining("sin datos") })
})

test("sin lookahead: cambiar el futuro no altera fills ni equity del pasado", () => {
  const reg = loadRegistry(src, false)
  for (const strategyId of ["Ruptura", "GGAL-aprendizaje"]) {
    const run = () => evaluateStrategy({ strategyId, symbol: "TEST", timeframe: "1d", from: day(0), to: day(79) }, reg)
    const a = run()
    const cut = 50
    const altered = closes.map((c, i) => (i > cut ? c * (i % 2 ? 1.3 : 0.7) : c))
    writeFileSync(join(tmp, "market/daily/TEST.daily.csv"), csv(altered))
    const b = run()
    writeFileSync(join(tmp, "market/daily/TEST.daily.csv"), csv(closes))
    const t = a.priceSeries[cut].time
    // Hasta la vela cut inclusive todo es idéntico: la orden de cut se ejecuta en cut+1.
    expect(b.equity.filter((p) => p.time <= t)).toEqual(a.equity.filter((p) => p.time <= t))
    expect(b.fills.filter((f) => f.time <= t)).toEqual(a.fills.filter((f) => f.time <= t))
    // Y "to" recorta: evaluar hasta cut da el mismo pasado.
    const c = evaluateStrategy({ strategyId, symbol: "TEST", timeframe: "1d", from: day(0), to: day(cut) }, reg)
    expect(c.equity).toEqual(a.equity.filter((p) => p.time <= t))
  }
})

test("loader diario: split no ajustado, OHLC inconsistente y vela parcial", () => {
  const rows = [
    "time,open,high,low,close,volume",
    "2026-07-30,82000,83500,81000,83000,10",
    "2026-07-31,83000,84000,82500,83000,10",
    "2026-08-03,8105,8300,8000,8200,100",
    "2026-08-04,8200,8100,8250,8150,90", // high < open, low > close
  ]
  process.env.LAB_TODAY = "2026-08-04"
  const s = cleanDaily(parseDaily(rows.join("\n")), "YPFD")
  process.env.LAB_TODAY = "2027-01-01"
  expect(s.notes.partialExcluded).toBe("2026-08-04")
  expect(s.bars.length).toBe(3)
  expect(s.notes.corporateAdjustments).toHaveLength(1)
  expect(s.notes.corporateAdjustments[0].ratio).toBe(10)
  expect(s.bars[1].close).toBe(8300)
  expect(s.bars[1].volume).toBe(100)
  const all = cleanDaily(parseDaily(rows.join("\n")), "YPFD", true)
  expect(all.bars[3]).toMatchObject({ high: 8250, low: 8100 })
  expect(all.notes.dataWarnings.some((w) => w.includes("OHLC"))).toBe(true)
  expect(adjustSplits(parseDaily(rows.slice(0, 3).join("\n"))).adjustments).toHaveLength(0)
})

test("fromTime/toTime recortan la ventana con prioridad sobre from/to (partición 60/40)", () => {
  const reg = loadRegistry(src, false)
  const full = evaluateStrategy({ strategyId: "Ruptura", symbol: "TEST", timeframe: "1d", from: day(0), to: day(79) }, reg)
  const times = full.priceSeries.map((b) => b.time)
  const split = times[47]
  const train = evaluateStrategy({ strategyId: "Ruptura", symbol: "TEST", timeframe: "1d", from: day(70), fromTime: times[0], toTime: split }, reg)
  const test = evaluateStrategy({ strategyId: "Ruptura", symbol: "TEST", timeframe: "1d", to: day(10), fromTime: split + 1, toTime: times.at(-1) }, reg)
  expect(train.metrics!.bars).toBe(48)
  expect(test.metrics!.bars).toBe(32)
  expect(train.priceSeries.at(-1)!.time).toBe(split)
  expect(test.priceSeries[0].time).toBe(times[48])
  expect(train.equity).toEqual(full.equity.slice(0, 48))
})
