import type { Bar, DeskEvent, Fill, Hook, Result, Side, Snapshot, Strategy } from "../contracts"
import { maxDrawdown, money, portfolio, priorHigh, rollingVwap } from "./indicators"
import fixture from "./ggal.json"
export * from "./indicators"

export const defaultStrategies: Strategy[] = [
  { id: "breakout", name: "Ruptura", kind: "breakout", enabled: true, budget: 100000, window: 4, stopPct: 0.45, takePct: 0.6, version: 1 },
  { id: "vwap", name: "Recuperación VWAP", kind: "vwap", enabled: true, budget: 100000, window: 5, stopPct: 0.45, takePct: 0.6, version: 1 }
]
export const defaultHooks: Hook[] = [
  { id: "alert", name: "Aviso de ruptura", event: "signal:breakout", action: "notify", channel: "alertas", enabled: true },
  { id: "review", name: "Lectura VWAP", event: "signal:vwap", action: "analyze", channel: "analisis", enabled: true }
]
export const feeRate = 0.0005
export const halfSpread = 0.0005

function minuteBars(): Bar[] {
  const trades = fixture.trades.slice(0, -1)
  const volume = trades.reduce((sum, t) => sum + t.volume, 0)
  if (volume !== 113476 || volume !== fixture.trades.at(-1)?.volume) throw Error("Volumen GGAL inconsistente")
  return aggregateMinutes(trades)
}

export function aggregateMinutes(trades: readonly { time: number, price: number, volume: number }[]): Bar[] {
  const bars: Bar[] = []
  for (const { time, price, volume } of trades) {
    const minute = Math.floor(time / 60) * 60
    const b = bars.at(-1)
    if (!b || minute > b.time) {
      bars.push({ time: minute, open: price, high: price, low: price, close: price, volume })
    } else {
      if (minute < b.time) throw Error("Captura fuera de orden")
      b.high = Math.max(b.high, price)
      b.low = Math.min(b.low, price)
      b.close = price
      b.volume += volume
    }
  }
  return bars
}
const originalSession = minuteBars()
const fmt = (n: number) => n.toFixed(2).replace(".", ",")

function entrySignal(s: Strategy, bars: Bar[], i: number) {
  const close = bars[i]!.close
  if (s.kind === "breakout") {
    const high = priorHigh(bars, i, s.window)
    if (high !== null && close > high) return `superó el máximo de ${s.window} barras ($${fmt(high)})`
  } else {
    const before = rollingVwap(bars, i - 1, s.window)
    const now = rollingVwap(bars, i, s.window)
    if (before !== null && now !== null && bars[i - 1]!.close <= before && close > now)
      return `recuperó el VWAP de ${s.window} barras ($${fmt(now)})`
  }
}

const pesos = (n: number) => `${n < 0 ? "−" : ""}$${fmt(Math.abs(n))}`

type ReplayInput = Pick<Snapshot, "cursor" | "strategies" | "hooks">

export function runReplay(input: ReplayInput): Snapshot {
  const base = simulate(input, halfSpread, true)
  if (base.cursor !== base.total) return base

  const wideSpread = 0.004
  const wide = simulate(input, wideSpread / 2, false)
  const time = base.bars.at(-1)!.time
  const baseline = portfolio(base.results)
  const alternative = portfolio(wide.results)
  function scenario({ net, qty }: Result, spread: number) {
    const position = qty ? `${qty} GGAL abiertas` : "sin posición abierta"
    return `${fmt(spread * 100)}% → neto ${pesos(net)} (${position})`
  }
  base.events.push({
    id: `${time}-${base.events.length}`, time, channel: "board", actor: "Retrospectiva", type: "spread",
    text: `Escenarios hipotéticos de spread total, con comisión de ${fmt(feeRate * 100)}% por lado. ${scenario(baseline, 2 * halfSpread)}. ${scenario(alternative, wideSpread)}. Diferencia al ampliar el spread: ${pesos(money(alternative.net - baseline.net))}. Las posiciones abiertas se valúan al último precio observado. El 0,40% surge de una foto puntual de GGAL y no representa una serie histórica.`
  })
  return base
}

type Trial = { from: number, variants: Strategy[] }

export function replayCapture(input: ReplayInput, session: readonly Bar[], source: string, trial?: Trial) {
  return simulate(input, halfSpread, true, session, source, trial)
}

function simulate(input: ReplayInput, halfSpread: number, publish: boolean,
  session: readonly Bar[] = originalSession, source = fixture.source, trial?: Trial): Snapshot {
  const bars = session.slice(0, Math.max(0, Math.trunc(input.cursor))).map(b => ({ ...b }))
  const strategies = input.strategies.map(s => ({ ...s }))
  const hooks = input.hooks.map(h => ({ ...h }))
  for (const list of [strategies, hooks]) {
    if (new Set(list.map(x => x.id)).size !== list.length) throw Error("ID duplicado")
  }
  const accounts = strategies.map(s => {
    const r: Result = { id: s.id, net: 0, qty: 0, cash: money(s.budget), equity: [], drawdownPct: 0 }
    return { s, r, entry: 0, pending: null as Side | null }
  })
  const fills: Fill[] = [], events: DeskEvent[] = []
  for (const [i, bar] of bars.entries()) {
    const { time, open, close } = bar
    function post(type: string, actor: string, text: string, s?: Strategy, channel = "board") {
      if (!publish) return
      events.push({ id: `${time}-${events.length}`, time, type, channel, actor, text, ...(s && { strategyId: s.id }) })
      if (!s) return
      for (const h of hooks) {
        if (!h.enabled || (h.event !== type && h.event !== `${type}:${s.id}`)) continue
        const analyze = h.action === "analyze"
        const { r, entry } = accounts.find(a => a.s === s)!
        const reference = type === "fill" || type === "blocked" ? open : close
        const levels = entry
          ? `${r.qty} GGAL · stop $${fmt(entry * (1 - s.stopPct / 100))} · objetivo $${fmt(entry * (1 + s.takePct / 100))}.`
          : `Sin posición · hasta ${Math.floor(Math.min(r.cash, s.budget) / (reference * (1 + halfSpread) * (1 + feeRate)))} GGAL a precio de referencia $${fmt(reference)} con costos estimados.`
        const detail = analyze
          ? `Disponible $${fmt(r.cash)} · ${levels}`
          : text
        events.push({ id: `${time}-${events.length}`, time, type: h.action, channel: h.channel,
          strategyId: s.id, actor: analyze ? "Analista · reglas" : "Alertas",
          text: `${h.name} · ${s.name} · ${detail}` })
      }
    }
    if (!i) post("start", "Mesa", `GGAL · Simulación de 1 min. Ejecución en la apertura siguiente, spread total supuesto ${fmt(halfSpread * 200)}% y comisión ${fmt(feeRate * 100)}% por lado.`)
    const selling = accounts.some(a => a.pending === "sell")
    for (const side of ["sell", "buy"] as const) {
      for (const a of accounts) {
        if (a.pending !== side) continue
        a.pending = null
        const { s, r } = a
        const buying = side === "buy"
        if (buying && selling) {
          post("blocked", "Riesgo", `${s.name} · compra cancelada por venta simultánea de GGAL.`, s)
          continue
        }
        const price = money(open * (1 + (buying ? halfSpread : -halfSpread)))
        const qty = buying ? Math.floor(Math.min(s.budget, r.cash) / (price * (1 + feeRate))) : r.qty
        if (!qty) {
          post("blocked", "Riesgo", `${s.name} · saldo insuficiente para una unidad con comisión.`, s)
          continue
        }
        const fee = money(price * qty * feeRate)
        r.cash = money(r.cash + (buying ? -1 : 1) * price * qty - fee)
        r.qty = buying ? qty : 0
        a.entry = buying ? price : 0
        fills.push({ id: `${time}-${s.id}`, strategyId: s.id, time, side, price, qty, fee })
        post("fill", "Ejecución", `${s.name} · ${buying ? "compró" : "vendió"} ${qty} GGAL a $${fmt(price)} · comisión $${fmt(fee)}.`, s)
      }
    }
    // Las pendientes del tramo anterior se ejecutan con las reglas originales.
    if (i === trial?.from) {
      for (const variant of trial.variants) {
        const current = strategies.find(s => s.id === variant.id)!
        const { stopPct, takePct, window, version } = variant
        Object.assign(current, { stopPct, takePct, window, version })
      }
    }
    for (const a of accounts) {
      const { s, r, entry } = a
      const value = money(r.cash + r.qty * close)
      r.equity.push({ time, value })
      r.net = money(value - money(s.budget))
      // La última vela de la captura es parcial. Sólo permite ejecutar
      // pendientes de la apertura y valuar al último precio disponible.
      if (!s.enabled || i === session.length - 1) continue
      const change = entry ? 100 * (close / entry - 1) : 0
      const reason = r.qty
        ? change <= -s.stopPct ? "alcanzó el stop" : change >= s.takePct ? "alcanzó el objetivo" : undefined
        : entrySignal(s, bars, i)
      if (reason) {
        a.pending = r.qty ? "sell" : "buy"
        post("signal", s.name, `GGAL cerró a $${fmt(close)} y ${reason}. ${r.qty ? "Venta" : "Compra"} pendiente para la próxima apertura.`, s)
      }
    }
    if (publish && i === session.length - 1) {
      const total = portfolio(accounts.map(a => a.r))
      for (const { s, r } of accounts) {
        if (!s.enabled) continue
        const fees = fills.filter(f => f.strategyId === s.id).reduce((sum, f) => sum + f.fee, 0)
        post("review", "Retrospectiva", `${s.name} · neto ${pesos(r.net)} · comisiones $${fmt(fees)} · caída máxima ${fmt(maxDrawdown(r.equity, s.budget))}%.`, s)
      }
      post("summary", "Retrospectiva", `${fills.length} ejecuciones · neto ${pesos(total.net)} · caída máxima ${fmt(total.drawdownPct)}% · ${total.qty} GGAL al último precio observado. La última vela es parcial y no genera señales.`)
    }
  }
  const results = accounts.map(({ s, r }) => ({ ...r, drawdownPct: maxDrawdown(r.equity, s.budget) }))
  return { bars, strategies, hooks, fills, events, results, cursor: bars.length, total: session.length, source: fixture.source }
}
