import { loadGovernance, capital } from "./governance"
import { readDecisions, readRollbacks } from "./decisions"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { feeRate, money, portfolio } from "../engine"
import { buildRounds } from "../rounds"
import capture from "../rounds/ggal.json"
import { cleanPrints } from "../scanner"
import { market } from "../scanner/market"
import { causalMid } from "./simulation"
import { walkForward } from "./index"

export function diagnose({ summary, costs }: ReturnType<typeof walkForward>) {
  const { commissions, fills, qty, openSpread } = costs
  const spreadCost = money(costs.spreadCost + openSpread)
  const netPnl = summary.controlNet
  const grossPnl = money(netPnl + commissions + spreadCost)
  return {
    strategy: "Ruptura + Recuperación VWAP v1",
    netPnl,
    grossPnl,
    commissions,
    spreadCost,
    causes: [
      { cause: "Comisiones", amount: commissions, evidence: fills + " ejecuciones al " + (100 * feeRate).toFixed(2).replace(".", ",") + "% por lado." },
      {
        cause: "Spread simulado",
        amount: spreadCost,
        evidence:
          "Cruce de puntas y ajuste de $" +
          openSpread.toFixed(2) +
          " por valuar " +
          qty +
          " GGAL abiertas al bid estimado.",
      },
      {
        cause: "Movimiento de precios",
        amount: -grossPnl,
        evidence: "Resultado a precios medios antes del spread y las comisiones.",
      },
    ],
  }
}

function save(file: string, data: unknown) {
  const tmp = file + "." + process.pid
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n")
  renameSync(tmp, file)
}

export function learn(directory = "out", persist = true) {
  const control = buildRounds()
  const governance = loadGovernance()
  const { spreadPct, ...data } = market(import.meta.dir + "/../../data/market/2026-12-12", governance)
  const smooth = causalMid(cleanPrints(capture.intraday.sessions[0].trades))
  if (persist) mkdirSync(directory, { recursive: true })
  const learned = walkForward(
    control.map((r) => r.snapshot.bars),
    smooth,
    spreadPct,
    (m) => {
      if (!persist) return structuredClone(m)
      save(directory + "/memory.json", m)
      return JSON.parse(readFileSync(directory + "/memory.json", "utf8"))
    },
    governance,
    readDecisions(directory),
    readRollbacks(directory),
  )
  const { summary, rounds, memory } = learned
  const originalNet = money(control.reduce((n, r) => n + portfolio(r.snapshot.results).net, 0))
  const desk = {
    generatedAt: new Date().toISOString(),
    ...data,
    governance: { ...governance, capital },
    next: learned.next,
    diagnosis: diagnose(learned),
    summary: { ...summary, originalNet, spreadPct },
    rounds,
    memory,
  }
  if (persist) save(directory + "/desk.json", desk)
  return desk
}

if (import.meta.main) {
  const desk = learn()
  console.log(desk.summary)
  console.log(desk.source.note, desk.source.symbols.join(", "))
  console.log("Control v1 · neto $" + desk.diagnosis.netPnl)
  for (const r of desk.rounds) {
    console.log("R" + r.round, r.champion.id, "neto $" + r.championResult.netPnl, ...r.lessons)
  }
}
