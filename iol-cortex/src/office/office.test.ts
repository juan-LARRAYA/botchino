import { describe, expect, test } from "bun:test"
import { parseRoster } from "../debate/roster"
import { buildProposal, buildTree, findAgent, parseCommand, quantReport, retroMessages, riskReport, type Desk } from "./model"

const yaml = `teams:
  - { id: analisis, name: Análisis, enabled: true }
  - { id: control, name: Control, enabled: true }
  - { id: investigacion, name: Investigación pública, enabled: false }
members:
  - { id: analista, name: Analista, team: analisis, role: analista, enabled: true, tools: [replay.metrics], hooks: [round:end] }
  - { id: riesgo, name: Riesgo, team: control, role: riesgo, enabled: true, tools: [replay.metrics], hooks: [round:end] }
  - { id: contexto, name: Investigación pública, team: investigacion, role: investigacion, enabled: false, tools: [], hooks: [] }
`
const teamRows = [
  { id: "analisis", name: "Análisis", enabled: true },
  { id: "control", name: "Control", enabled: true },
  { id: "investigacion", name: "Investigación pública", enabled: false },
]

const desk: Desk = {
  generatedAt: "2026-12-12T18:00:00.000Z",
  governance: { capital: 200000, max_drawdown_pct: 2 },
  scanner: [
    { symbol: "GGAL", score: 77, verdict: "watch", edgeAfterCostPct: 0.51, spreadPct: 0.4, gates: ["Movimiento mediano a 20 velas 0.31% < 1.00% (2 × costo 0.50%)"] },
    { symbol: "YPFD", score: 91, verdict: "watch", edgeAfterCostPct: 0.81, spreadPct: 0.4, gates: ["Movimiento mediano a 20 velas 0.24% < 1.00% (2 × costo 0.50%)"] },
  ],
  diagnosis: { strategy: "Ruptura + VWAP", netPnl: -100, grossPnl: -10, commissions: 40, spreadCost: 50,
    causes: [{ cause: "Spread simulado", amount: 50, evidence: "x" }, { cause: "Comisiones", amount: 40, evidence: "y" }] },
  rounds: [{
    round: 3, champion: { id: "ggal-v1", params: { maxQty: 0, signal: "print" } },
    championResult: { netPnl: -50, maxDrawdownPct: 1.2, trades: 2, fees: 4 },
    trades: [
      { t: "a", symbol: "GGAL", side: "buy", qty: 19, price: 5000, strategy: "Ruptura" },
      { t: "b", symbol: "GGAL", side: "buy", qty: 19, price: 5000, strategy: "VWAP" },
      { t: "c", symbol: "GGAL", side: "sell", qty: 19, price: 4990, strategy: "Ruptura" },
    ],
    challengers: [
      { id: "ggal-v8", author: "Risk", hypothesis: "Limitar a 30", changes: { maxQty: { from: 0, to: 30 } }, decision: "waiting", reason: "faltan requisitos",
        gates: ["Cumple · 6 cierres", "Falla · Δ $863, debe superar $1000"] },
      { id: "ggal-v9", author: "Performance Analyst", hypothesis: "Filtro", changes: { signal: { from: "print", to: "mid60s" } }, decision: "promoted", reason: "ok" },
    ],
  }],
}

describe("parseCommand", () => {
  test("retro", () => {
    expect(parseCommand("abrí una retro")).toEqual({ kind: "retro" })
    expect(parseCommand("Retro sobre GGAL")).toEqual({ kind: "retro", scope: "GGAL" })
  })
  test("mensaje a equipo", () => {
    expect(parseCommand("@risk ¿cuánta exposición?")).toEqual({ kind: "message", target: "risk", text: "¿cuánta exposición?" })
  })
  test("cambio de estrategia con hipótesis", () => {
    expect(parseCommand("cambiá Ruptura window a 8 porque filtra ruido")).toEqual(
      { kind: "change", strategy: "Ruptura", param: "window", value: "8", hypothesis: "filtra ruido" })
    expect(parseCommand("cambia ggal-v1 maxQty a 30")).toMatchObject({ kind: "change", strategy: "ggal-v1", param: "maxQty", value: "30" })
  })
  test("ayuda por defecto", () => expect(parseCommand("hola")).toEqual({ kind: "help" }))
})

describe("árbol", () => {
  const teams = buildTree(parseRoster(yaml), teamRows)
  test("equipos de teams.yaml más la mesa del sistema", () => {
    expect(teams.map(t => t.id)).toEqual(["analisis", "control", "investigacion", "mesa"])
    expect(teams[0].agents[0]).toMatchObject({ id: "analista", name: "Performance Analyst", channel: "retrospectives" })
    expect(teams[2].agents[0].enabled).toBe(false)
    expect(teams[3].agents.map(a => a.name)).toEqual(["Quant", "Trading"])
  })
  test("alias de @equipo", () => {
    expect(findAgent(teams, "risk")?.id).toBe("riesgo")
    expect(findAgent(teams, "control")?.id).toBe("riesgo")
    expect(findAgent(teams, "quant")?.id).toBe("quant")
    expect(findAgent(teams, "nada")).toBeUndefined()
  })
})

describe("mensajes derivados", () => {
  test("risk calcula exposición abierta", () => {
    const m = riskReport(desk)
    expect(m.text).toContain("GGAL 19 nominales")
    expect(m.evidence?.source).toBe("out/desk.json")
  })
  test("quant ordena por el gate de movimiento, no por medio rango", () => {
    const m = quantReport(desk)
    expect(m.text).toContain("vs 1,00% requerido")
    expect(m.text.indexOf("GGAL 0,31%")).toBeLessThan(m.text.indexOf("YPFD 0,24%"))
    expect(m.text).toContain("no cumple, Observar")
    expect(m.text).not.toContain("neto de costos")
  })
  test("retro en orden PA, Risk, Quant", () => {
    const ms = retroMessages(desk)
    expect(ms.map(m => m.author)).toEqual(["Performance Analyst", "Risk", "Quant"])
    expect(ms[2].text).toContain("1 promovidas")
    expect(ms[2].text).toContain("debe superar $1000")
  })
  test("propuesta valida parámetro y tipo", () => {
    const ok = buildProposal({ kind: "change", strategy: "ggal-v1", param: "maxqty", value: "30" }, desk, undefined, "p1", "t")
    expect(ok).toMatchObject({ ok: true, proposal: { param: "maxQty", change: { from: 0, to: 30 }, author: "usuario" } })
    expect(buildProposal({ kind: "change", strategy: "ggal-v1", param: "foo", value: "1" }, desk, undefined, "p2", "t").ok).toBe(false)
  })
})
