import type { Bar } from "../contracts"
import { feeRate, spreadPct } from "../costs"
import { loadGovernance } from "../learning/governance"
import { maxDrawdown, money } from "../engine"
import { initialState, passesMovement, simulate, type Params as LearningParams } from "../learning/simulation"
import { costGate, pairSignals, signals, type Strategy as MatrixStrategy } from "../matrix/signals"
import { artDate, dayStart, loadSeries, type DataNotes, type Timeframe } from "./data"
import { findStrategy, findVersion, loadRegistry, type LabStrategy, type LabVersion } from "./registry"

export type Costs = { spreadPct: number; feePct: number }
export const costsFor = (symbol: string): Costs => ({ spreadPct: spreadPct(symbol.toUpperCase()), feePct: feeRate * 100 })
export const defaultCosts = costsFor("GGAL")
export type EvaluateInput = {
  strategyId: string
  version?: string | number // número, "v3", "ggal-v3", "latest" (default), "active"
  symbol: string
  from?: string // YYYY-MM-DD (ART), default: 12 meses antes del último dato (1d) o inicio de sesión (1m)
  to?: string
  timeframe?: Timeframe // default "1d"
  costs?: Partial<Costs>
  fromTime?: number // epoch s, inclusivo; prioridad sobre from
  toTime?: number // epoch s, inclusivo; prioridad sobre to
  includePartial?: boolean // incluir la vela diaria de hoy (parcial); default false
}
export type LabFill = { time: number; side: "buy" | "sell"; price: number; qty: number; fee: number; reason: string; pnl?: number }
export type Point = { time: number; value: number }
export type Metrics = {
  netPnl: number
  netPct: number
  costGateBlocked: number
  trades: number
  winRatePct: number
  fees: number
  maxDrawdownPct: number
  avgExposurePct: number
  capital: number
  bars: number
}
export type EvaluateResult = {
  ok: boolean
  error?: string
  strategyId: string
  versionId: string
  version: number
  symbol: string
  timeframe: Timeframe
  from: string
  to: string
  costs: Costs
  metrics: Metrics | null
  fills: LabFill[]
  equity: Point[]
  position: Point[]
  priceSeries: Bar[]
  corporateAdjustments: DataNotes["corporateAdjustments"]
  dataWarnings: string[]
}

type Run = { costGateBlocked: number; fills: LabFill[]; equity: Point[]; position: Point[]; capital: number }

function window(bars: Bar[], tf: Timeframe, from?: string, to?: string, fromTime?: number, toTime?: number) {
  const last = bars.at(-1)!.time
  const toDate = to ?? artDate(last)
  let fromDate = from
  if (!fromDate) {
    if (tf === "1m") fromDate = artDate(bars[0].time)
    else {
      const d = new Date(toDate + "T12:00:00Z")
      d.setUTCFullYear(d.getUTCFullYear() - 1)
      fromDate = d.toISOString().slice(0, 10)
    }
  }
  const lo = fromTime ?? dayStart(fromDate),
    hi = toTime !== undefined ? toTime + 1 : dayStart(toDate) + 86400
  const end = bars.findLastIndex((b) => b.time < hi)
  const start = bars.findIndex((b) => b.time >= lo)
  if (fromTime !== undefined && start >= 0) fromDate = artDate(bars[start].time)
  if (toTime !== undefined && end >= 0) return { fromDate, toDate: artDate(bars[end].time), start, end }
  return { fromDate, toDate, start, end }
}

// Runner de una pata (o par) con las reglas de src/matrix: señal con el cierre de i, orden a la apertura de i+1.
function runMatrix(st: LabStrategy, v: LabVersion, bars: Bar[], start: number, costs: Costs, blocked: boolean[], peer?: { bars: Bar[]; first: boolean }): Run {
  const strategy = { id: st.id, version: v.version, kind: st.kind, params: v.params } as unknown as MatrixStrategy
  const rules = peer ? pairSignals(bars, peer.bars, peer.first, strategy) : signals(bars, strategy)
  const p = v.params as Record<string, number>
  const spread = costs.spreadPct / 100,
    fee = costs.feePct / 100
  const capital = st.capital
  let costGateBlocked = 0
  let lastLoss = -Infinity
  let cash = capital,
    qty = 0,
    entry = 0,
    basis = 0
  let order: { side: "buy" | "sell"; reason: string } | null = null
  const fills: LabFill[] = [],
    equity: Point[] = [],
    position: Point[] = []
  for (let i = start; i < bars.length; i++) {
    const b = bars[i]
    if (order) {
      const buy = order.side === "buy"
      const price = b.open * (1 + ((buy ? 1 : -1) * spread) / 2)
      const size = buy ? Math.floor(Math.min(cash / (1 + fee), (capital * st.maxPositionPct) / 100) / price) : qty
      if (size > 0) {
        const f = size * price * fee
        const amount = size * price * (buy ? -1 : 1) - f
        cash += amount
        const fill: LabFill = { time: b.time, side: order.side, price: money(price), qty: size, fee: money(f), reason: order.reason }
        if (buy) {
          qty = size
          entry = price
          basis = -amount
        } else {
          fill.pnl = money(amount - basis)
          if (fill.pnl < 0) lastLoss = i
          qty = 0
        }
        fills.push(fill)
      }
      order = null
    }
    const bid = b.close * (1 - spread / 2)
    equity.push({ time: b.time, value: money(cash + qty * bid) })
    position.push({ time: b.time, value: money(qty * bid) })
    if (i === bars.length - 1) break
    const rule = rules[i]
    if (qty) {
      const stop = entry * (1 - p.stop_pct / 100)
      const target = rule.mean ?? (p.target_pct ? entry * (1 + p.target_pct / 100) : null)
      const hit = b.close <= stop ? "Stop" : target !== null && b.close >= target ? "Objetivo" : rule.sell
      if (hit) order = { side: "sell", reason: hit }
    } else if (rule.buy && i - lastLoss >= (p.cooldownBars ?? 0) &&
      passesMovement(bars, i, p.window ?? p.slow ?? 5, p.minMovePct ?? 0)) {
      if (blocked[i]) costGateBlocked++
      else order = { side: "buy", reason: rule.buy }
    }
  }
  return { fills, equity, position, capital, costGateBlocked }
}

// Versiones de learning: mismo simulador que src/learning (dos cuentas Ruptura + VWAP sobre una pata).
function runLearning(v: LabVersion, bars: Bar[], start: number, costs: Costs, blocked: boolean[]): Run {
  const params = v.params as unknown as LearningParams
  const state = initialState()
  const capital = state.equity
  const { trades, costGateBlocked } = simulate(state, params, bars, bars, start, costs.spreadPct, costs.feePct / 100, blocked)
  const byTime = new Map(bars.map((b, i) => [b.time, i]))
  const fills: LabFill[] = trades.map((t) => ({
    time: Math.floor(Date.parse(t.t) / 1000),
    side: t.side as "buy" | "sell",
    price: t.price,
    qty: t.qty,
    fee: t.fee,
    reason: t.strategy,
    pnl: t.pnl,
  }))
  // Reconstruye caja y posición por vela desde los fills (mismo marcado al bid que learning).
  let cash = capital,
    qty = 0,
    k = 0
  const equity: Point[] = [],
    position: Point[] = []
  for (let i = start; i < bars.length; i++) {
    const b = bars[i]
    for (; k < fills.length && byTime.get(fills[k].time)! <= i; k++) {
      const f = fills[k]
      cash += (f.side === "buy" ? -1 : 1) * f.price * f.qty - f.fee
      qty += f.side === "buy" ? f.qty : -f.qty
    }
    const bid = money(b.close * (1 - costs.spreadPct / 200))
    equity.push({ time: b.time, value: money(cash + qty * bid) })
    position.push({ time: b.time, value: money(qty * bid) })
  }
  return { fills, equity, position, capital, costGateBlocked }
}

function metrics(run: Run, bars: number): Metrics {
  const closes = run.fills.filter((f) => f.pnl !== undefined)
  const last = run.equity.at(-1)?.value ?? run.capital
  const exposure = run.equity.length
    ? run.position.reduce((n, p, i) => n + p.value / (run.equity[i].value || 1), 0) / run.equity.length
    : 0
  return {
    netPnl: money(last - run.capital),
    netPct: money((100 * (last - run.capital)) / run.capital),
    trades: closes.length,
    costGateBlocked: run.costGateBlocked,
    winRatePct: closes.length ? money((100 * closes.filter((f) => f.pnl! > 0).length) / closes.length) : 0,
    fees: money(run.fills.reduce((n, f) => n + f.fee, 0)),
    maxDrawdownPct: maxDrawdown(run.equity, run.capital),
    avgExposurePct: money(100 * exposure),
    capital: run.capital,
    bars,
  }
}

const num = (x: unknown) => (x === undefined || x === null || x === "" ? undefined : Number(x))

export function evaluateStrategy(input: EvaluateInput, registry: LabStrategy[] = loadRegistry()): EvaluateResult {
  const tf: Timeframe = input.timeframe ?? "1d"
  const costs = { ...costsFor(input.symbol), ...input.costs }
  const st = findStrategy(registry, input.strategyId)
  const v = findVersion(st, input.version ?? "latest")
  const symbol = input.symbol.toUpperCase()
  const base = {
    strategyId: st.id, versionId: v.id, version: v.version, symbol, timeframe: tf, costs,
    from: input.from ?? "", to: input.to ?? "", metrics: null, fills: [], equity: [], position: [], priceSeries: [],
    corporateAdjustments: [] as DataNotes["corporateAdjustments"], dataWarnings: [] as string[],
  }
  const fail = (error: string): EvaluateResult => ({ ...base, ok: false, error })
  if (![costs.feePct, costs.spreadPct].every(n => Number.isFinite(n) && n >= 0 && n < 100)) return fail("Costos inválidos")
  if (st.symbols !== "*" && !st.symbols.includes(symbol)) return fail(st.id + " no aplica a " + symbol + " (sólo " + st.symbols.join(", ") + ")")
  const series = loadSeries(symbol, tf, input.includePartial)
  if (series) Object.assign(base, series.notes)
  const all = series?.bars
  if (!all) return fail("sin datos " + (tf === "1d" ? "diarios" : "intradiarios") + " para " + symbol)
  const { fromDate, toDate, start, end } = window(all, tf, input.from, input.to, num(input.fromTime), num(input.toTime))
  if (start < 0 || end < start) return fail("sin datos para " + symbol + " entre " + fromDate + " y " + toDate)
  // Sólo se pasan velas hasta "to": nada posterior puede influir en una señal.
  const bars = all.slice(0, end + 1)
  // El horizonte de admisión se expresa en minutos y sólo aplica al intradiario.
  const blocked = tf === "1m"
    ? costGate(bars, costs.spreadPct / 100, loadGovernance(), costs.feePct / 100).map(g => g.blocked)
    : []
  let run: Run
  if (st.engine === "learning") {
    const params = { ...v.params }
    // Reglas intradiarias sin sentido en velas diarias: se neutralizan y se avisa.
    if (tf === "1d" && Number(params.exitMinuteART) > 0) {
      params.exitMinuteART = 0
      base.dataWarnings = [...base.dataWarnings, "exitMinuteART=" + v.params.exitMinuteART + " es una salida intradiaria: no aplica a velas diarias (ignorada)"]
    }
    if (tf === "1d" && params.signal !== "print")
      base.dataWarnings = [...base.dataWarnings, "signal=" + params.signal + " usa el medio de 60 s: en diario equivale al cierre"]
    run = runLearning({ ...v, params }, bars, start, costs, blocked)
  }
  else if (st.kind === "pairs_ratio") {
    const legs = st.symbols as string[]
    const other = legs[0] === symbol ? legs[1] : legs[0]
    const peerBars = loadSeries(other, tf, input.includePartial)?.bars
    if (!peerBars) return fail("sin datos de la otra pata " + other)
    run = runMatrix(st, v, bars, start, costs, blocked, { bars: peerBars, first: legs[0] === symbol })
  } else run = runMatrix(st, v, bars, start, costs, blocked)
  return {
    ...base,
    ok: true,
    from: fromDate,
    to: toDate,
    metrics: metrics(run, bars.length - start),
    fills: run.fills,
    equity: run.equity,
    position: run.position,
    priceSeries: bars.slice(start),
  }
}
export const backtest = evaluateStrategy

export type CompareRow = {
  versionId: string
  version: number
  parent: number | null
  status: string
  change: LabVersion["change"]
  metrics: Metrics | null
  deltaNet: number | null // vs la versión anterior de la tabla
  deltaParent: number | null // vs su versión padre en el mismo tramo
  error?: string
}
export type CompareResult = {
  strategyId: string
  symbol: string
  timeframe: Timeframe
  from: string
  to: string
  rows: CompareRow[]
  curves: { versionId: string; equity: Point[] }[]
  selected: EvaluateResult | null
}

// Varias versiones en el mismo tramo. versions: ids/números, o last = últimas N.
export function compareVersions(
  input: Omit<EvaluateInput, "version"> & { versions?: (string | number)[]; last?: number; selected?: string | number },
  registry: LabStrategy[] = loadRegistry(),
): CompareResult {
  const st = findStrategy(registry, input.strategyId)
  const list = input.versions?.length
    ? input.versions.map((r) => findVersion(st, r))
    : st.versions.slice(-(input.last ?? 3))
  const cache = new Map<number, EvaluateResult>()
  const run = (version: number) => {
    if (!cache.has(version)) cache.set(version, evaluateStrategy({ ...input, version }, registry))
    return cache.get(version)!
  }
  const results = list.map((v) => run(v.version))
  let prev: number | null = null
  const rows = results.map((r, i): CompareRow => {
    const v = list[i]
    const net = r.metrics?.netPnl ?? null
    const row = {
      versionId: v.id, version: v.version, parent: v.parent, status: v.status, change: v.change,
      metrics: r.metrics, deltaNet: net !== null && prev !== null ? money(net - prev) : null, error: r.error,
      deltaParent: null as number | null,
    }
    const parentNet = v.parent !== null && st.versions.some((x) => x.version === v.parent) ? run(v.parent).metrics?.netPnl : undefined
    if (net !== null && parentNet !== undefined) row.deltaParent = money(net - parentNet)
    if (net !== null) prev = net
    return row
  })
  const sel = input.selected !== undefined ? findVersion(st, input.selected).id : list.at(-1)?.id
  const ok = results.find((r) => r.ok)
  return {
    strategyId: st.id,
    symbol: input.symbol.toUpperCase(),
    timeframe: input.timeframe ?? "1d",
    from: ok?.from ?? input.from ?? "",
    to: ok?.to ?? input.to ?? "",
    rows,
    curves: results.filter((r) => r.ok).map((r) => ({ versionId: r.versionId, equity: r.equity })),
    selected: results.find((r) => r.versionId === sel) ?? null,
  }
}
