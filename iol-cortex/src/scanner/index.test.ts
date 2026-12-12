import { expect, test } from "bun:test"
import { loadGovernance } from "../learning/governance"
import { admission, cleanPrints, scan, scanQuotes, signalBars } from "./index"
import { intradayCsv, market } from "./market"

test("el precio medio descarta rebote y el spread y ambas comisiones consumen el borde", () => {
  const prints = [99, 101, 99, 101].map((price, i) => ({ price, time: 60 * i, volume: i + 1, bid: 99, ask: 101 }))
  expect(signalBars(prints).map((b) => b.close)).toEqual([100, 100, 100, 100])
  expect(scan("ABC", prints)).toMatchObject({
    trend: "flat",
    volatilityPct: 0,
    verdict: "avoid",
    spreadPct: 2,
    edgeAfterCostPct: -3,
    relVolume: 2.33,
  })
})

test("sin libro la mediana usa sólo el prefijo y se excluye el registro acumulado", () => {
  const rows = [100, 100, 160, 90, 90].map((price, i) => ({ price, time: 60 * i, volume: i + 1 }))
  expect(signalBars(rows)[2].close).toBe(100)
  expect(signalBars(rows.slice(0, 3))).toEqual(signalBars(rows).slice(0, 3))
  expect(cleanPrints([...rows, { time: 300, price: 90, volume: 15 }])).toEqual(rows)
  const fallback = market("ruta-sin-datos")
  expect(fallback.source.symbols).toEqual(["GGAL"])
  expect(fallback.source.note).toContain("Solo GGAL")
})

test("sin intradiario la foto no otorga puntaje, independientemente de la profundidad", () => {
  const quote = {
    symbol: "ABC",
    bid: { price: 99 },
    ask: { price: 101 },
    nominalVolume: 110,
    high: 106,
    low: 94,
    open: 97,
    bids: [],
    asks: [],
  }
  const [liquid, empty] = scanQuotes([{ ...quote, bids: [[99, 300]], asks: [[101, 200]] }, quote], new Map())
  expect(liquid).toMatchObject({
    trend: "up",
    volatilityPct: 12,
    spreadPct: 2,
    score: 0,
    moveVsRequiredPct: 0,
    relVolume: 1,
  })
  expect(liquid.verdict).toBe("watch")
  expect(liquid.reasons).toContain("sin intradiario, borde no verificado")
  expect(liquid.reasons.join(" ")).not.toContain("medio rango neto de costos")
  expect(empty.verdict).toBe("avoid")
  expect(empty.score).toBe(liquid.score)
})

test("admisión exige cubrir dos veces el costo y cinco veces la compra al ask", () => {
  const rules = { ...loadGovernance(), horizon_bars: 20, cost_multiple: 2, depth_multiple: 5 }
  const ggal = market("data/market/2026-12-12", rules).scanner.find((s) => s.symbol === "GGAL")!
  expect(ggal.verdict).not.toBe("candidate")
  expect(ggal.gates[1]).toContain("0.31% <= 2.80%")
  const book = { bid: 99.8, ask: 100.2 }
  const prints = Array.from({ length: 21 }, (_, i) => ({
    time: i * 60,
    volume: 1,
    price: 100 + i,
    bid: 99.8 + i,
    ask: 100.2 + i,
  }))
  expect(admission(prints, book, [[100.2, 20000]], rules).admitted).toBe(true)
  expect(admission(prints, book, [[100.2, 1]], rules).admitted).toBe(false)
  expect(admission(prints.slice(0, 20), book, [[100.2, 20000]], rules).admitted).toBe(false)
  expect(
    admission(
      prints.map((p) => ({ ...p, ...book })),
      book,
      [[100.2, 20000]],
      rules,
    ).admitted,
  ).toBe(false)
})

test("CSV intradiario excluye el total verificado y comparte los controles de GGAL", () => {
  const csv = "time,price,volume\r\n1,10,20\r\n2,11,10\r\n3,11,30\r\n"
  expect(intradayCsv(csv).map((t) => t.volume)).toEqual([20, 10])
  expect(intradayCsv(csv.replace(",30", ",31")).at(-1)?.volume).toBe(31)
  expect(intradayCsv(csv.replace("3,11", "3,50"))).toHaveLength(2)
  expect(intradayCsv("time,price,volume\n1,10,5\n2,12,5")).toHaveLength(1)
  const rows = market("data/market/2026-12-12", { ...loadGovernance(), horizon_bars: 20, cost_multiple: 2 }).scanner
  expect(rows.map((r) => r.symbol)).toEqual(["PAMP", "GGAL", "YPFD", "BMA", "ALUA", "TXAR"])
  const doubled = market("data/market/2026-12-12", { ...loadGovernance(), horizon_bars: 20, cost_multiple: 4 }).scanner
  for (const [i, row] of rows.entries()) {
    expect(row.score).toBe(Math.round(row.moveVsRequiredPct))
    expect(row.edgeAfterCostPct).toBeLessThan(0)
    expect(Math.abs(doubled[i].moveVsRequiredPct * 2 - row.moveVsRequiredPct)).toBeLessThan(0.02)
  }
  for (const row of rows) {
    expect(row.gates[0]).toContain("≥ 21")
    expect(row.gates[1]).toContain("20 velas")
    expect(row.gates[1]).toContain("costo 1.40%")
    expect(row.verdict).not.toBe("candidate")
  }
})
