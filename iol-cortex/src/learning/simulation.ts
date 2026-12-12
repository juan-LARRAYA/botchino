import type { Bar, Side } from "../contracts"
import {
  defaultStrategies,
  feeRate as defaultFeeRate,
  halfSpread as engineHalfSpread,
  maxDrawdown,
  money,
  priorHigh,
  rollingVwap,
} from "../engine"
import { median } from "../scanner"
export { causalMid } from "../scanner"

export const baseline = {
  stopPct: defaultStrategies[0].stopPct,
  takePct: defaultStrategies[0].takePct,
  maxQty: 0,
  minMovePct: 0,
  signal: "print",
  cooldownBars: 0,
  exitMinuteART: 0,
}
export type Params = typeof baseline & { window?: number }
export type Metrics = { netPnl: number; maxDrawdownPct: number; trades: number; fees: number }
export type Trade = {
  t: string
  symbol: string
  side: Side
  qty: number
  price: number
  strategy: string
  pnl?: number
  fee: number
}
export type Close = { trade: Trade; buy: Trade; streak: number; peakQty: number; cost: number; premium: number }
export const iso = (time: number) => new Date(time * 1000).toISOString()

export function initialState() {
  return {
    accounts: defaultStrategies.map((s) => ({
      cash: s.budget,
      pending: null as Side | null,
      buy: null as Trade | null,
      open: 0,
      midOpen: 0,
      premium: 0,
      peakQty: 0,
    })),
    equity: defaultStrategies.reduce((sum, s) => sum + s.budget, 0),
    streak: 0,
    lastLoss: -Infinity,
  }
}
type State = ReturnType<typeof initialState>
const exposure = (state: State) => state.accounts.reduce((n, a) => n + (a.buy?.qty ?? 0), 0)

export function passesMovement(bars: Bar[], i: number, window: number, minimum: number) {
  if (!minimum) return true
  if (i < window) return false
  const moves = bars
    .slice(i - window + 1, i + 1)
    .map((b, j) => 100 * Math.abs(b.close / bars[i - window + j].close - 1))
  return median(moves) > minimum
}

function entry(bars: Bar[], i: number, strategy: (typeof defaultStrategies)[number], params: Params) {
  const { kind } = strategy
  const window = params.window ?? strategy.window
  if (i < window) return false
  const price = bars[i].close
  if (!passesMovement(bars, i, window, params.minMovePct)) return false
  if (kind === "breakout") return price > priorHigh(bars, i, window)!
  const before = rollingVwap(bars, i - 1, window),
    now = rollingVwap(bars, i, window)
  return before !== null && now !== null && bars[i - 1].close <= before && price > now
}

// Adaptador para los parámetros que replayCapture no expone. Cada rama hereda
// caja, lotes y pendientes idénticos. Sólo el control continúa a la próxima ronda.
export function simulate(start: State, params: Params, bars: Bar[], smooth: Bar[], from: number, spreadPct?: number, feeRate = defaultFeeRate, blocked: boolean[] = []) {
  // Sin parámetro se reproduce el motor original para la prueba de paridad.
  const halfSpread = spreadPct === undefined ? engineHalfSpread : spreadPct / 200
  const execution = spreadPct === undefined ? bars : smooth
  let costGateBlocked = 0
  let spreadCost = 0
  const state = structuredClone(start)
  const trades: Trade[] = [],
    closed: Close[] = [],
    equity = []
  const signals = params.signal === "print" ? bars : smooth
  for (let i = from; i < bars.length; i++) {
    const { time, open, close } = execution[i]
    const selling = state.accounts.some((a) => a.pending === "sell")
    for (const side of ["sell", "buy"] as const) {
      for (const [k, a] of state.accounts.entries()) {
        if (a.pending !== side) continue
        a.pending = null
        const buying = side === "buy"
        if (buying && selling) continue
        const s = defaultStrategies[k]
        const price = money(open * (1 + (buying ? halfSpread : -halfSpread)))
        const qty = buying
          ? Math.min(
              params.maxQty ? params.maxQty - exposure(state) : Infinity,
              Math.floor(Math.min(a.cash, s.budget) / (price * (1 + feeRate))),
            )
          : a.buy!.qty
        if (qty <= 0) continue
        spreadCost += qty * Math.abs(price - open)
        const fee = money(price * qty * feeRate)
        a.cash = money(a.cash + (buying ? -1 : 1) * price * qty - fee)
        const trade: Trade = { t: iso(time), symbol: "GGAL", side, qty, price, strategy: s.name, fee }
        trades.push(trade)
        if (buying) {
          a.buy = trade
          a.open = open
          a.midOpen = smooth[i].open
          a.premium = money(bars[i - 1].close - smooth[i - 1].close)
          for (const account of state.accounts)
            if (account.buy) account.peakQty = Math.max(account.peakQty, exposure(state))
        } else {
          const buy = a.buy!
          trade.pnl = money((price - buy.price) * qty - fee - buy.fee)
          const cost = money((open - a.open) * qty - trade.pnl)
          state.streak = trade.pnl < 0 ? state.streak + 1 : 0
          if (trade.pnl < 0) state.lastLoss = i
          closed.push({ trade, buy, cost, peakQty: a.peakQty, premium: a.premium, streak: state.streak })
          a.buy = null
          a.peakQty = 0
        }
      }
    }
    // Valor de venta al bid estimado. No se inventa una ejecución ni una comisión.
    const mark = money(close * (1 - halfSpread))
    state.equity = money(state.accounts.reduce((n, a) => n + a.cash + (a.buy?.qty ?? 0) * mark, 0))
    equity.push({ time, value: state.equity })
    const nearClose = params.exitMinuteART > 0 && (time / 60 - 180) % 1440 >= params.exitMinuteART
    for (const [k, a] of state.accounts.entries()) {
      const s = defaultStrategies[k]
      if (a.buy) {
        const reference = params.signal === "print" ? a.buy.price : a.midOpen
        const change = 100 * (signals[i].close / reference - 1)
        if (nearClose || change <= -params.stopPct || change >= params.takePct) a.pending = "sell"
      } else if (
        !nearClose &&
        (!params.cooldownBars || i - state.lastLoss >= params.cooldownBars) &&
        entry(signals, i, s, params)
      ) {
        if (blocked[i]) costGateBlocked++
        else a.pending = "buy"
      }
    }
  }
  const result: Metrics = {
    netPnl: money(state.equity - start.equity),
    maxDrawdownPct: maxDrawdown(equity, start.equity),
    trades: closed.length,
    fees: money(trades.reduce((n, t) => n + t.fee, 0)),
  }
  return { state, result, trades, closed, costGateBlocked, spreadCost: money(spreadCost) }
}
