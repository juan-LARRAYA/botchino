import { test, expect } from "bun:test"
import { replay, preview, currencies, type Frame } from "./engine"
import { rules } from "./config"
import demo from "./synthetic.json"
import { botchinoResponse } from "./route"

function frame(at = "14:00:00") {
  const f = structuredClone(demo.frames[0])
  f.at = at
  for (const c of currencies) {
    f.rankings[c].generado = new Date("2026-12-12T" + at + "-03:00").toISOString()
    Object.values(f.quotes[c])[0].at = at
  }
  return f as Frame & typeof f
}
const run = (...frames: Frame[]) => replay(frames, rules)
test("visor crudo o combinado sólo muestra ranking", () => {
  const { rankings } = frame()
  expect(preview(rankings.USD)[0].rows[0].simbolo).toBe("DEMOU")
  expect(preview({ rankings })).toHaveLength(2)
  rankings.USD.ranking[0].bid = 0
  expect(preview(rankings.USD)[0].rows).toHaveLength(0)
})
test("no duplica alta del mismo bloque con hora distinta o tras rechazo", () => {
  const second = usd("14:00:40", 8750)
  expect(run(first(), second).orders).toHaveLength(1)
  const third = usd("14:00:50", 10000)
  third.updates = [{ id: "1-USD-1", status: "rejected", filled: 0 }]
  const result = run(first(), second, third)
  expect(result.stopped).toBe("")
  expect(result.orders).toHaveLength(1)
  expect(result.journal.at(-1)?.entries[1].available).toBe(10000)
})
test("no reintenta al corte y acepta fill final durante cancelación", () => {
  const start = usd("16:48:00", 10000)
  const request = usd("16:49:30", 7000)
  const close = usd("16:50:00", 10000)
  close.updates = [{ id: "6-USD-1", status: "cancelled", filled: 0 }]
  const result = run(start, request, close)
  expect(result.stopped).toBe("")
  expect(result.orders).toHaveLength(1)
  expect(result.orders[0].status).toBe("cancelled")
  const fill = usd("16:50:00", 7000, 3000)
  fill.updates = [{ id: "6-USD-1", status: "filled", filled: 3000 }]
  expect(run(start, request, fill).orders[0].status).toBe("filled")
})
test("paridad ARS/USD, igualdad del camino, caída 2%, mejor ask, top y repetición", () => {
  const f = frame()
  const result = run(f, f)
  expect(result).toEqual(run(f))
  expect(result.stopped).toBe("")
  expect(result.orders.map((o) => o.amount)).toEqual([1250000, 1250])
  for (const [i, c] of currencies.entries()) {
    const e = result.journal[0].entries[i]
    expect(e.path).toBe(rules[c].initial)
    expect(e.available + e.reserved).toBe(e.V)
    expect(e.top.length).toBe(1)
    expect(e.notes.join()).toContain("ventana corta")
    expect(result.orders[i]).toMatchObject({
      currency: c,
      side: "buy",
      limit_price: 100.5,
      settlement_term: "t1",
      filled: 0,
    })
  }
})
test("camino exponencial, bloque tardío, tope por papel y caja", () => {
  const start = frame("15:00:00")
  start.allowSimulation = false
  const f = frame("16:30:00")
  const result = run(start, f)
  expect(result.goals.USD?.T0).toBe(start.at)
  expect(result.journal[1].entries[1].path).toBeCloseTo(10000 * 10 ** (90 / 115))
  expect(result.orders.map((o) => o.amount)).toEqual([3000000, 3000])
  const custom = { ...rules, USD: { ...rules.USD, initial: 300 } }
  expect(replay([f], custom).stopped).toContain("saldo")
  f.account.USD.available.t0 = 300
  expect(replay([f], custom).orders.map((o) => o.currency)).toEqual(["ARS"])
})
test("sin permiso, ranking, o ask T1 fresco no abre órdenes", () => {
  const f: Frame = frame()
  delete f.allowSimulation
  expect(run(f).orders).toHaveLength(0)
  f.allowSimulation = true
  delete f.rankings!.USD
  delete f.quotes!.ARS
  expect(run(f).orders).toHaveLength(0)
  const late = frame("14:01:01")
  late.quotes.ARS.DEMOA.at = "14:00:00"
  late.rankings.USD.generado = frame().rankings.USD.generado
  expect(run(late).orders).toHaveLength(0)
})
test("filtros por volumen, spread estricto, liquidez, signo y orden estable", () => {
  const f = frame()
  const r = f.rankings.USD.ranking[0]
  f.rankings.USD.ranking = [
    { ...r, simbolo: "FLAT", variacionVentanaPct: 0 },
    { ...r, simbolo: "LOW", variacionVentanaPct: -5, montoVentana: 416 },
    { ...r, simbolo: "WIDE", ask: 101 },
    { ...r, simbolo: "ZERO", volumenVentana: 0 },
    { ...r, montoVentana: 417 },
  ]
  f.rankings.ARS.ranking[0].variacionVentanaPct = 0
  const result = run(f)
  expect(result.orders.map((o) => o.symbol)).toEqual(["DEMOU"])
  expect(result.journal[0].entries[1].top.map((r) => r.simbolo)).toEqual(["LOW", "DEMOU", "FLAT"])
})
test("no usa el candidato 16 y registra sólo cinco", () => {
  const f = frame()
  const r = f.rankings.ARS.ranking[0]
  f.rankings.ARS.ranking = [
    ...Array.from({ length: 15 }, (_, i) => ({ ...r, simbolo: "X" + i, montoVentana: 1 })),
    r,
  ]
  expect(run(f).orders).toHaveLength(1)
  expect(run(f).journal[0].entries[0].top).toHaveLength(5)
})
test("cortes ART, inclusive 16:50 y freeze", () => {
  for (const at of ["13:59:59", "16:50:00", "16:55:00", "17:00:00"])
    expect(run(frame(at)).orders).toHaveLength(0)
  expect(run(frame("16:49:59")).orders).toHaveLength(2)
})
function usd(at: string, available: number, cost = 0, value = cost): Frame {
  const f: Frame = frame(at)
  delete f.rankings!.ARS
  f.account.USD = { available: { t0: available }, positions: cost ? { DEMOU: { cost, value } } : {} }
  return f
}
const first = () => usd("14:00:00", 10000)
test("parcial, reserva hasta confirmación, reintento del saldo a ask nuevo y nunca un tercero", () => {
  const partial = usd("14:01:29", 8750, 250)
  partial.updates = [{ id: "1-USD-1", status: "partial", filled: 250 }]
  expect(run(first(), partial).orders[0].status).toBe("partial")
  const request = usd("14:01:30", 8750, 250)
  const waiting = run(first(), partial, request)
  expect(waiting.orders[0].status).toBe("cancelRequested")
  expect(waiting.journal[2].entries[1].reserved).toBe(1000)
  const cancel = usd("14:01:31", 9700, 300)
  cancel.updates = [{ id: "1-USD-1", status: "cancelled", filled: 300 }]
  cancel.quotes!.USD!.DEMOU.asks = [102]
  const again = usd("14:03:01", 8750, 300)
  const final = usd("14:03:02", 9700, 300)
  final.updates = [{ id: "1-USD-2", status: "cancelled", filled: 0 }]
  const result = run(first(), partial, request, cancel, again, final)
  expect(result.stopped).toBe("")
  expect(result.orders).toHaveLength(2)
  expect(result.orders[1]).toMatchObject({ amount: 950, limit_price: 102, status: "cancelled" })
  expect(result.journal.at(-1)?.entries[1].reserved).toBe(0)
})
test("reconciliación atómica, link de confirmación y cancelación prematura", () => {
  const f = frame()
  f.account.USD.available.t0++
  expect(run(f).orders).toHaveLength(0)
  const extra = usd("14:00:00", 10000, 1)
  expect(run(extra).stopped).toContain("posición")
  for (const status of ["confirmation", "cancelled", "filled"] as const) {
    const bad = usd("14:00:01", 10000)
    bad.updates = [{ id: "1-USD-1", status, filled: 0 }]
    const result = run(first(), bad)
    expect(result.stopped).toBeTruthy()
    expect(result.orders[0].status).toBe("open")
  }
})
function filled(at: string, value: number) {
  const f = usd(at, 8750, 1250, value)
  f.updates = [{ id: "1-USD-1", status: "filled", filled: 1250 }]
  return f
}
test("objetivo ×100 antes de las 16, mantener desde las 16 aunque baje", () => {
  expect(run(first(), filled("15:59:59", 91250)).goals.USD?.O).toBe(10000000)
  const result = run(first(), filled("16:00:00", 91250), usd("16:30:00", 8750, 1250))
  expect(result.goals.USD?.hold).toBe(true)
  expect(result.orders).toHaveLength(1)
})
test("promedia hasta 30%, después salta al próximo papel con tope 40%", () => {
  const second = filled("14:30:00", 1250)
  const third = usd("16:30:00", 7000, 3000)
  third.updates = [{ id: "2-USD-1", status: "filled", filled: 1750 }]
  const rows = third.rankings!.USD!.ranking
  rows.push({ ...rows[0], simbolo: "OTRO" })
  third.quotes!.USD!.OTRO = third.quotes!.USD!.DEMOU
  const result = run(first(), second, third)
  expect(result.orders.map((o) => o.amount)).toEqual([1250, 1750, 2800])
  expect(result.orders[2].symbol).toBe("OTRO")
})
test("panel autónomo, sin red ni activación al cargar", async () => {
  const response = await botchinoResponse()
  expect(response.status).toBe(200)
  expect(response.headers.get("Content-Security-Policy")).toContain("default-src 'none'")
  const body = await response.text()
  expect(body).toContain("Sin capturas")
  expect(body).toContain("Ver ejemplo sintético")
  expect(body).not.toContain("fetch(")
})
