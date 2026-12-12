import { feeRate } from "../costs"
import { build } from "../matrix/cli"
import { ask, modelsEnabled, startHint } from "./model"
import { loadCandles, loadDaily } from "./bars"

// Reproducción de la sesión de hoy. El runner de src/matrix es causal (cada fill usa sólo velas
// cerradas y opera en la apertura siguiente); acá sólo se revela vela por vela: nada futuro se emite.
type Fill = { strategyId: string; symbol: string; time: number; side: "buy" | "sell"; qty: number; price: number; fee: number; pnl?: number; reason?: string }
type Ev = { strategyId: string; symbol: string; time: number; type: string; reason: string }
export type LiveEvent = { type: string; [k: string]: unknown }

const AGENTS = [
  { id: "performance", name: "Performance Analyst", model: "claude-sonnet-5-5" },
  { id: "riesgo", name: "Risk", model: "claude-opus-5-5" },
  { id: "quant", name: "Quant", model: "claude-sonnet-5-5" },
]
export const MAX_CALLS = 6

export function createReplay(source = build) {
  let data = load()
  let i = 0
  let playing = false
  let speed = 1
  let gate = false // por defecto "sin gate": el gate de costo bloquea casi todo hoy
  let agentsOn = false
  let callsUsed = 0
  let rotation = 0
  let lossStreak = 0
  let lastWake = -99
  let busy = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const log: LiveEvent[] = []
  const clients = new Set<(e: LiveEvent) => void>()
  let pos = new Map<string, { qty: number; price: number; fee: number }>()
  const recent: Fill[] = []

  function load() {
    const r = source()
    const cells = r.cells.filter((c: any) => c.eligible && c.status === "active")
    const symbols = r.universe.symbols.filter((p: any) => r.series[p.market + ":" + p.symbol]?.length).map((p: any) => p.symbol)
    const candles = loadCandles()
    const series: Record<string, { time: number; value: number; open: number; high: number; low: number; close: number }[]> = {}
    for (const s of symbols) {
      const ohlc = new Map((candles[s] ?? []).map((b) => [b.time, b]))
      series[s] = (r.series["BCBA:" + s] ?? []).map((b: { time: number; value: number }) => {
        const c = ohlc.get(b.time)
        return { time: b.time, value: b.value, open: c?.open ?? b.value, high: c?.high ?? b.value, low: c?.low ?? b.value, close: b.value }
      })
    }
    // Cierre de ayer (diario) para la variación del día.
    const prevClose: Record<string, number> = {}
    for (const s of symbols) prevClose[s] = loadDaily(s, series[s][0]?.time ?? Infinity).at(-1)?.close ?? series[s][0]?.value
    const times = [...new Set(Object.values(series).flat().map((b) => b.time))].sort((a, b) => a - b)
    const ok = (e: { strategyId: string; symbol: string }) => cells.some((c: any) => c.strategyId === e.strategyId && c.symbol === e.symbol)
    return {
      symbols, series, times, prevClose, cells,
      spreads: new Map(r.analysis.map(row => [row.symbol, row.spread])),
      strategies: [...new Set(cells.map((c: any) => c.strategyId as string))],
      gate: { fills: cells.flatMap((c: any) => c.fills) as Fill[], events: (r.events as Ev[]).filter(ok) },
      shadow: { fills: cells.flatMap((c: any) => c.shadow?.fills ?? []) as Fill[], events: (r.shadowEvents as Ev[]).filter(ok) },
    }
  }
  const at = <T extends { time: number }>(list: T[], t: number) => list.filter((x) => x.time === t)

  function emit(e: LiveEvent) {
    const stamped = { ...e, clock: data.times[Math.max(0, i - 1)] ?? 0, at: Date.now() }
    log.push(stamped)
    if (log.length > 4000) log.splice(0, 1000)
    for (const c of clients) c(stamped)
  }
  function last(sym: string, t: number) {
    const s = data.series[sym]
    let v = s[0]?.value
    for (const b of s) if (b.time <= t) v = b.value
    return v
  }
  function pnl(t: number) {
    const open = []
    const byStrategy: Record<string, number> = {}
    const bySymbol: Record<string, number> = {}
    // La matriz ya marca al bid con la comisión pagada. Reconstruir desde fills
    // redondeados introduce diferencias de centavos que se acumulan por papel.
    for (const cell of data.cells) {
      const curve = gate ? cell.equity : cell.shadow.equity
      const value = curve.findLast(point => point.time <= t)?.value ?? cell.capital
      const net = value - cell.capital
      byStrategy[cell.strategyId] = (byStrategy[cell.strategyId] ?? 0) + net
      bySymbol[cell.symbol] = (bySymbol[cell.symbol] ?? 0) + net
    }
    for (const [k, p] of pos) {
      if (!p.qty) continue
      const [st, sym] = k.split("|")
      const mid = last(sym, t)
      const spread = data.spreads.get(sym)
      if (spread == null) continue // Sin libro no hay celdas elegibles.
      const bid = mid * (1 - spread / 2)
      const u = (bid - p.price) * p.qty - p.fee
      // La cartera marca al bid. Sólo la comparación de salida descuenta la venta hipotética.
      open.push({
        strategy: st, symbol: sym, qty: p.qty, bid: round(bid),
        iol: round((mid - p.price) * p.qty),
        net: round(u - bid * p.qty * feeRate),
        breakEven: round(p.price * (1 + feeRate) / (1 - feeRate)),
      })
    }
    const total = Object.values(byStrategy).reduce((a, b) => a + b, 0)
    return { open, total: round(total), byStrategy: map(byStrategy, round), bySymbol: map(bySymbol, round) }
  }

  function step() {
    if (i >= data.times.length) {
      playing = false
      emit({ type: "end" })
      return
    }
    const t = data.times[i++]
    const mode = gate ? data.gate : data.shadow
    for (const s of data.symbols) {
      const b = data.series[s].find((x) => x.time === t)
      if (b) emit({ type: "bar", symbol: s, time: t, value: b.value, o: b.open, h: b.high, l: b.low, c: b.close, prev: data.prevClose[s] })
    }
    for (const e of at(mode.events, t)) {
      if (e.type === "Costo") emit({ type: "gate_blocked", strategyId: e.strategyId, symbol: e.symbol, time: t, reason: e.reason })
      else emit({ type: "signal", strategyId: e.strategyId, symbol: e.symbol, time: t, reason: e.reason })
    }
    for (const f of at(mode.fills, t) as Fill[]) {
      const k = f.strategyId + "|" + f.symbol
      const p = pos.get(k) ?? { qty: 0, price: 0, fee: 0 }
      if (f.side === "buy") pos.set(k, { qty: p.qty + f.qty, price: f.price, fee: f.fee })
      else {
        pos.set(k, { qty: Math.max(0, p.qty - f.qty), price: p.price, fee: 0 })
        const v = f.pnl ?? ((f.price - p.price) * f.qty - p.fee - f.fee)
        lossStreak = v < 0 ? lossStreak + 1 : 0
      }
      recent.push(f)
      if (recent.length > 12) recent.shift()
      emit({ type: "fill", strategyId: f.strategyId, symbol: f.symbol, time: t, side: f.side, qty: f.qty, price: f.price, pnl: f.pnl ?? null, reason: f.reason ?? "" })
      emit({ type: "position", strategyId: f.strategyId, symbol: f.symbol, qty: pos.get(k)!.qty, price: pos.get(k)!.price })
    }
    emit({ type: "pnl", index: i, ...pnl(t) })
    if (i - lastWake < 10) return // enfriamiento: como mucho un agente cada 10 velas
    if (i % 30 === 0) wake("cada 30 velas")
    else if (lossStreak >= 3) {
      lossStreak = 0
      wake("3 pérdidas seguidas")
    }
  }

  function rules(agent: (typeof AGENTS)[number], state: ReturnType<typeof snapshot>) {
    const worst = Object.entries(state.pnl.byStrategy).sort((a, b) => a[1] - b[1])[0]
    if (agent.id === "riesgo")
      return state.gate ? "Gate de costo activo: " + state.blocked + " señales bloqueadas. Exposición dentro de límites." : "Sin gate: se opera aunque el movimiento no cubra costos. Vigilar " + (worst?.[0] ?? "-") + "."
    if (agent.id === "quant") return "Peor estrategia hasta ahora: " + (worst ? worst[0] + " (" + worst[1] + " ARS)" : "-") + ". Revisar ventana de señal."
    return "P&L total " + state.pnl.total + " ARS tras " + state.bars + " velas, " + state.fills + " operaciones."
  }
  function snapshot() {
    const mode = gate ? data.gate : data.shadow
    const t = data.times[Math.max(0, i - 1)]
    return {
      bars: i, gate, pnl: pnl(t),
      fills: mode.fills.filter((f) => f.time <= t).length,
      blocked: data.gate.events.filter((e) => e.type === "Costo" && e.time <= t).length,
      recent: recent.slice(-6).map((f) => ({ s: f.strategyId, p: f.symbol, side: f.side, price: f.price, pnl: f.pnl ?? null })),
    }
  }
  async function wake(trigger: string) {
    lastWake = i
    const agent = AGENTS[rotation++ % AGENTS.length]
    const state = snapshot()
    const useModel = agentsOn && !busy && callsUsed < MAX_CALLS && (await modelsEnabled())
    if (!useModel) {
      const why = !agentsOn ? "" : busy ? " (modelo ocupado)" : callsUsed >= MAX_CALLS ? " (presupuesto agotado: " + MAX_CALLS + "/" + MAX_CALLS + ")" : " (modelos no habilitados: " + startHint + ")"
      emit({ type: "agent_message", agent: agent.name, model: null, source: "reglas", trigger, text: rules(agent, state) + why })
      return
    }
    busy = true
    callsUsed++
    emit({ type: "agent_status", agent: agent.name, model: agent.model, status: "pensando", trigger, calls: callsUsed })
    const prompt =
      "Rol: " + agent.name + " de IOL Cortex. Disparador: " + trigger + ". Estado del replay (JSON): " + JSON.stringify(state) +
      '\nDevolvé exactamente {"mensaje": "<máx 40 palabras, concreto, con números>", "propuesta": "<opcional: un cambio de parámetro o gate, o null>"}'
    const r = await ask(agent.model, prompt)
    busy = false
    if (r.ok && r.json?.mensaje)
      emit({ type: "agent_message", agent: agent.name, model: agent.model, source: "modelo", trigger, ms: r.ms, text: String(r.json.mensaje), proposal: r.json.propuesta ? String(r.json.propuesta) : null, calls: callsUsed })
    else
      emit({ type: "agent_message", agent: agent.name, model: null, source: "reglas", trigger, text: rules(agent, state) + " (Claude falló: " + (r.error ?? "sin JSON") + "; cae a reglas)", calls: callsUsed })
  }

  function loop() {
    clearTimeout(timer)
    if (!playing) return
    // Mientras un agente piensa, la cinta espera: se ve el agente trabajando y ningún disparador se pierde.
    if (busy) {
      timer = setTimeout(loop, 200)
      return
    }
    step()
    if (playing) timer = setTimeout(loop, 1000 / speed)
  }
  function reset() {
    clearTimeout(timer)
    playing = false
    data = load()
    i = 0
    callsUsed = 0
    rotation = 0
    lossStreak = 0
    lastWake = -99
    pos = new Map()
    recent.length = 0
    log.length = 0
    emit({ type: "reset", ...info() })
  }
  function info() {
    return { symbols: data.symbols, sessionStart: data.times[0] ?? Infinity, prevClose: data.prevClose, strategies: data.strategies, total: data.times.length, index: i, playing, speed, gate, agentsOn, callsUsed, maxCalls: MAX_CALLS }
  }
  return {
    info,
    async status() {
      return { ...info(), modelsEnabled: await modelsEnabled(), hint: startHint }
    },
    control(action: string, value?: unknown) {
      if (action === "play") {
        if (i >= data.times.length) reset()
        playing = true
        loop()
      } else if (action === "pause") {
        playing = false
        clearTimeout(timer)
      } else if (action === "speed") speed = [1, 5, 20].includes(Number(value)) ? Number(value) : 1
      else if (action === "gate") {
        gate = !!value
        reset()
      } else if (action === "agents") agentsOn = !!value
      else if (action === "reset") reset()
      else throw Error("acción inválida")
      emit({ type: "control", ...info() })
      return info()
    },
    subscribe(fn: (e: LiveEvent) => void) {
      fn({ type: "hello", ...info(), series: Object.fromEntries(data.symbols.map((s) => [s, data.series[s].filter((b) => b.time <= (data.times[i - 1] ?? 0))])) })
      for (const e of log) if (!["bar", "pnl", "control", "reset", "hello"].includes(e.type)) fn(e)
      const lastPnl = log.findLast((e) => e.type === "pnl")
      if (lastPnl) fn(lastPnl)
      clients.add(fn)
      return () => clients.delete(fn)
    },
    step,
  }
}
const round = (x: number) => Math.round(x * 100) / 100
const map = <T, U>(o: Record<string, T>, f: (x: T) => U) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]))

export const live = createReplay()
