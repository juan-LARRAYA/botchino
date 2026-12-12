import type { Snapshot, Strategy } from "../contracts"
import { defaultHooks, defaultStrategies, feeRate, halfSpread, maxDrawdown, money, portfolio, replayCapture } from "../engine"
import { causalMid, cleanPrints } from "../intraday"
import capture from "./ggal.json"

export type Round = {
  id: number
  title: string
  hypothesis: string
  decision: string
  snapshot: Snapshot
  notes: { team: string, action: string, evidence: string }[]
}

const fmt = (n: number) => n.toFixed(2)

function readBars() {
  const rows = capture.intraday.sessions[0]!.trades
  const trades = cleanPrints(rows)
  const volume = trades.reduce((sum, row) => sum + row.volume, 0)
  if (trades.length !== 608 || volume !== 151435 || rows.at(-1)?.volume !== volume ||
      trades.some((t, i) => !Number.isInteger(t.time) || t.time < (trades[i - 1]?.time ?? 0) ||
        !(t.price > 0 && t.volume > 0))) throw Error("Captura GGAL inconsistente")
  return causalMid(trades)
}

// El motor reconstruye el prefijo completo. Sólo se recortan las series para mostrar
// el tramo y medir su rendimiento desde la última valuación, sin liquidar posiciones.
function segment(full: Snapshot, from: number): Snapshot {
  const bars = full.bars.slice(from)
  const results = full.results.map((r, i) => {
    const initial = r.equity[from - 1]?.value ?? full.strategies[i]!.budget
    const equity = r.equity.slice(from)
    return { ...r, equity, net: money(equity.at(-1)!.value - initial), drawdownPct: maxDrawdown(equity, initial) }
  })
  return { ...full, bars, results, cursor: bars.length, total: bars.length,
    events: full.events.filter(e => e.time >= bars[0]!.time),
    fills: full.fills.filter(f => f.time >= bars[0]!.time) }
}

function propose(previous: Snapshot, version: number) {
  const changes: string[] = []
  const variants: Strategy[] = previous.strategies.map((s, i) => {
    const { net, qty } = previous.results[i]!
    const evidence = `${s.name} $${fmt(net)}, ${qty} abiertas`
    if (net >= 0) return s
    if (qty) {
      changes.push(`${evidence} → stop ${s.stopPct}% a 0.35% para limitar pérdidas`)
      return { ...s, version, stopPct: 0.35 }
    }
    changes.push(`${evidence} → ventana ${s.window} a ${s.window + 2} para filtrar entradas`)
    return { ...s, version, window: s.window + 2 }
  })
  return { variants, changes }
}

function stats(s: Snapshot, id?: string) {
  const r = id ? s.results.find(r => r.id === id)! : portfolio(s.results)
  const n = s.fills.filter(f => f.side === "sell" && (!id || f.strategyId === id)).length
  return `neto $${fmt(r.net)} · caída ${fmt(r.drawdownPct)}% · ${r.qty} abiertas · n=${n} ventas`
}

export function buildRounds(): Round[] {
  const bars = readBars()
  const rounds: Round[] = []
  let from = 0
  for (const cursor of [42, 84, bars.length]) {
    const id = rounds.length + 1
    const previous = rounds.at(-1)?.snapshot
    const proposal = previous && propose(previous, id)
    const hypothesis = proposal?.changes.length
      ? `R${id - 1} · ${proposal.changes.join(". ")}. ¿Mejora el neto sin aumentar la caída?`
      : "Medir Ruptura y Recuperación VWAP v1 con costos y dos cupos de $100000."
    const input = { cursor, strategies: defaultStrategies, hooks: defaultHooks }
    const full = replayCapture(input, bars, capture.source)
    const snapshot = segment(full, from)
    const notes: Round["notes"] = []
    const note = (team: string, action: string, evidence: string) =>
      notes.push({ team: team + " · reglas", action, evidence })
    const cumulative = portfolio(full.results)
    note("Mesa", "Control v1 activo", stats(snapshot))
    for (const s of snapshot.strategies) {
      note(s.name, `v1 activa · ventana ${s.window} · stop ${s.stopPct}% · objetivo ${s.takePct}%`, stats(snapshot, s.id))
    }
    let decision = "Mantener v1. Sin tramo previo para contrastar variantes."
    if (proposal?.changes.length) {
      const trial = segment(replayCapture(input, bars, capture.source, { from, variants: proposal.variants }), from)
      const delta = money(portfolio(trial.results).net - portfolio(snapshot.results).net)
      note("Laboratorio", `v${id} inactiva · Δ vs control $${fmt(delta)}`, stats(trial))
      for (const s of trial.strategies) {
        const diff = money(trial.results.find(r => r.id === s.id)!.net - snapshot.results.find(r => r.id === s.id)!.net)
        note(s.name, `Prueba v${s.version} · Δ $${fmt(diff)}`, stats(trial, s.id))
      }
      // Una sola sesión nunca alcanza para promover un cambio.
      const verdict = delta <= 0 ? "Sin mejora neta." :
        portfolio(trial.results).drawdownPct > portfolio(snapshot.results).drawdownPct ? "Mayor caída." : ""
      decision = `Ascenso v${id} rechazado. Δ $${fmt(delta)}. ${verdict} Falta otra sesión independiente. Sigue v1.`
    }
    note("Riesgo", "Acumulado v1 desde $200000",
      `Neto $${fmt(cumulative.net)} · caída ${fmt(cumulative.drawdownPct)}% · ${cumulative.qty} abiertas a mercado. Spread ${fmt(200 * halfSpread)}%, comisión ${fmt(100 * feeRate)}% por lado.`)
    note("Comité", decision, "n cuenta ventas, incluidas posiciones heredadas. Muestra de una sesión parcial.")
    const audit = (type: string, time: number, text: string) => ({
      id: `round-${id}-${type}`, time, type, text, channel: "board", actor: "Comité · reglas"
    })
    snapshot.events.unshift(audit("hypothesis", snapshot.bars[0]!.time, hypothesis))
    snapshot.events.push(audit("decision", snapshot.bars.at(-1)!.time, decision))
    rounds.push({ id, title: id === 1 ? "Línea de base" : `Control v1 vs prueba v${id}`, hypothesis, decision, snapshot, notes })
    from = cursor
  }
  return rounds
}
