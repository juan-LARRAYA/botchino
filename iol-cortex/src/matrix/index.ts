import type { Bar, Side } from "../contracts"
import { feeRate, maxDrawdown, money } from "../engine"
import { selectUniverse } from "./selection"
import { key, pairSignals, signals, skipReason, type Config, type Universe } from "./signals"

export type Tape = { bars: Bar[]; spread: number | null; depth: number }
type Point = { time: number; value: number }
type Event = { time: number; type: string; reason: string; strategyId: string; market: string; symbol: string }
type Fill = Event & { side: Side; qty: number; price: number; fee: number; pnl?: number }
type Position = { qty: number; entry: number; stop: number; target: number | null; unrealized: number; bid: number }
type Order = { side: Side; reason: string }

// La sombra repite la corrida sin el gate de costo (ni el ranking por ventaja neta, que es el mismo filtro):
// mismos datos, costos, límites y ejecución.
export function runMatrix(universe: Universe, config: Config, tapes: Map<string, Tape>) {
  const real = simulate(universe, config, tapes, true)
  const shadow = simulate(universe, config, tapes, false)
  const pick = (t: { netPnl: number; trades: number; fees: number; equity: Point[]; maxDrawdownPct: number }) => ({
    netPnl: t.netPnl,
    trades: t.trades,
    fees: t.fees,
    equity: t.equity,
    maxDrawdownPct: t.maxDrawdownPct,
  })
  // Pérdida evitada = neto con gate − neto sombra (con gate en cero operaciones: 0 − neto sombra).
  const avoided = (gate: { netPnl: number }, ghost: { netPnl: number }) => money(gate.netPnl - ghost.netPnl)
  const cells = real.cells.map((c, i) => {
    const g = shadow.cells[i]
    const s = {
      ...pick(g),
      wins: g.wins,
      fills: g.fills,
      position: g.position,
      halted: g.halted,
      lastSignals: g.lastSignals,
    }
    return { ...c, shadow: s, avoidedLoss: avoided(c, g) }
  })
  const group = <T extends { netPnl: number }>(a: Record<string, T>, b: typeof real.totals.byStrategy) =>
    Object.fromEntries(
      Object.entries(a).map(([id, t]) => [id, { ...t, shadow: pick(b[id]), avoidedLoss: avoided(t, b[id]) }]),
    )
  const { bySymbol, byStrategy, account } = real.totals
  return {
    ...real,
    cells,
    shadowEvents: shadow.events,
    totals: {
      bySymbol: group(bySymbol, shadow.totals.bySymbol),
      byStrategy: group(byStrategy, shadow.totals.byStrategy),
      account: {
        ...account,
        shadow: { ...pick(shadow.totals.account), exposure: shadow.totals.account.exposure },
        avoidedLoss: avoided(account, shadow.totals.account),
      },
    },
  }
}

function simulate(universe: Universe, config: Config, tapes: Map<string, Tape>, costGate: boolean) {
  const { account, strategies } = config
  const reserved = strategies.reduce((sum, s) => sum + s.capital, 0)
  const pct = (x: number) => x > 0 && x <= 100
  if (
    !pct(account.max_exposure_pct) ||
    !(account.capital >= reserved) ||
    !(config.cost_multiple > 0 && Number.isInteger(config.horizon_bars) && config.horizon_bars > 0) ||
    new Set(strategies.map((s) => s.id)).size !== strategies.length ||
    new Set(universe.symbols.map(key)).size !== universe.symbols.length
  )
    throw Error("Configuración de cuenta o universo inválida")
  const cap = (account.capital * account.max_exposure_pct) / 100
  const events: Event[] = []
  const series = Object.fromEntries(
    Array.from(tapes, ([id, t]) => [id, t.bars.map((b) => ({ time: b.time, value: b.close }))]),
  )
  const times = [...new Set(Object.values(series).flatMap((points) => points.map((p) => p.time)))].sort((a, b) => a - b)
  const selection = selectUniverse(universe, config, tapes, times)
  const analysis = Array.from(selection.values(), (r) => r.metrics)
  const states = strategies.flatMap((s) => {
    if (!(s.capital > 0 && pct(s.max_position_pct) && pct(s.max_daily_loss_pct) && s.params.stop_pct > 0))
      throw Error("Límites inválidos en " + s.id)
    const { window, fast, slow, k } = s.params
    const period = (n: number) => Number.isInteger(n) && n > 0
    if (
      !["ema_trend", "breakout", "vwap_reclaim", "mean_reversion", "pairs_ratio"].includes(s.kind) ||
      (s.kind === "ema_trend" ? !(period(fast) && period(slow) && fast < slow) : !period(window)) ||
      (["mean_reversion", "pairs_ratio"].includes(s.kind) && !(k > 0)) ||
      (s.applies_to.symbols !== "*" && !Array.isArray(s.applies_to.symbols))
    )
      throw Error("Parámetros inválidos en " + s.id)
    const symbols = s.applies_to.symbols
    if (s.kind === "pairs_ratio" && (symbols === "*" || symbols.length !== 2 || symbols[0] === symbols[1]))
      throw Error("El par requiere dos símbolos distintos")
    const rows = universe.symbols.map((p) => {
      const tape = tapes.get(key(p))
      const row = selection.get(key(p))!
      const first = p.symbol === symbols[0]
      const peerKey = key({ market: p.market, symbol: symbols[first ? 1 : 0] })
      const peer = s.kind === "pairs_ratio" ? tapes.get(peerKey) : undefined
      const unavailable = s.kind === "pairs_ratio" && (!peer || selection.get(peerKey)?.reason)
      const reason = skipReason(s, p, universe) ?? (row.reason || (unavailable ? "par incompleto" : undefined))
      return { p, tape, reason, row, first, peer }
    })
    const count = rows.filter((r) => !r.reason).length
    return rows.map(({ p, tape, reason, row, first, peer }) => {
      const capital = reason ? 0 : Math.floor((100 * s.capital) / count) / 100
      const identity = { strategyId: s.id, market: p.market, symbol: p.symbol }
      const cell = {
        ...identity,
        version: s.version,
        status: s.status ?? "active",
        selected: !reason && row.metrics.selected,
        eligible: !reason,
        skipReason: reason,
        capital,
        netPnl: 0,
        trades: 0,
        wins: 0,
        fees: 0,
        maxDrawdownPct: 0,
        costGateBlocked: 0,
        halted: false,
        lastSignals: [] as Event[],
        fills: [] as Fill[],
        equity: [] as Point[],
        position: null as Position | null,
      }
      const bars = reason ? [] : tape!.bars
      const spread = tape?.spread ?? 0
      const gate = row.gates
      const rules = peer ? pairSignals(bars, peer.bars, first, s) : signals(bars, s)
      const indices = new Map(bars.map((b, i) => [b.time, i]))
      let cash = capital,
        qty = 0,
        entry = 0,
        mark = 0,
        basis = 0
      let order: Order | null = null
      function emit(time: number, type: string, reason: string) {
        const event = { ...identity, time, type, reason }
        events.push(event)
        if (type !== "Ejecución") cell.lastSignals = [...cell.lastSignals.slice(-2), event]
        return event
      }
      function open(i: number) {
        mark = bars[i].open
      }
      function execute(i: number, available: number) {
        if (!order) return
        const { side, reason } = order
        order = null
        const buy = side === "buy"
        const price = bars[i].open * (1 + ((buy ? 1 : -1) * spread) / 2)
        const budget = Math.min(cash / (1 + feeRate), (capital * s.max_position_pct) / 100, s.max_position_ars ?? Infinity, available)
        const size = buy ? Math.floor(budget / price) : qty
        if (size <= 0) {
          emit(bars[i].time, "Límite", available < price ? "Exposición global" : "Capital insuficiente")
          return
        }
        const fee = size * price * feeRate
        const amount = size * price * (buy ? -1 : 1) - fee
        cash += amount
        cell.fees += fee
        const event = emit(
          bars[i].time,
          "Ejecución",
          (buy ? "Compra" : "Venta") + " " + size + " u. a $" + money(price).toFixed(2) + " · " + reason,
        )
        const fill: Fill = { ...event, side, qty: size, price: money(price), fee: money(fee) }
        cell.fills.push(fill)
        if (buy) {
          qty = size
          entry = price
          basis = -amount
        } else {
          qty = 0
          fill.pnl = money(amount - basis)
          cell.trades++
          if (amount > basis) cell.wins++
        }
      }
      function close(i: number) {
        const { time, close } = bars[i]
        mark = close
        const bid = close * (1 - spread / 2)
        const equity = cash + qty * bid
        cell.netPnl = money(equity - capital)
        cell.equity.push({ time, value: money(equity) })
        const rule = rules[i]
        const stop = entry * (1 - s.params.stop_pct / 100)
        const target = rule.mean ?? (s.params.target_pct ? entry * (1 + s.params.target_pct / 100) : null)
        cell.position = qty
          ? {
              qty,
              entry: money(entry),
              bid: money(bid),
              unrealized: money(qty * bid - basis),
              stop: money(stop),
              target: target === null ? null : money(target),
            }
          : null
        if (cell.halted) return
        // Una sesión por archivo. Stops y salidas se evalúan al cierre sobre el medio.
        if (equity <= capital * (1 - s.max_daily_loss_pct / 100)) {
          cell.halted = true
          emit(time, "Stop", "Pérdida diaria")
          if (qty) order = { side: "sell", reason: "Pérdida diaria" }
        } else if (qty) {
          const hit = stop >= close ? "Stop" : s.params.target_pct && target && close >= target ? "Objetivo" : rule.sell
          if (!hit) return
          emit(time, hit === "Stop" ? "Stop" : hit === "Objetivo" || rule.mean ? "Objetivo" : "Señal", hit)
          order = { side: "sell", reason: hit }
        } else if (rule.buy) {
          emit(time, "Señal", rule.buy)
          const { expected, required, blocked } = gate[i]
          if (blocked && costGate) {
            cell.costGateBlocked++
            const why =
              expected === null
                ? "Historial < " + config.horizon_bars + " velas"
                : (expected * 100).toFixed(2) + "% ≤ " + (required * 100).toFixed(2) + "%"
            emit(time, "Costo", rule.buy + " · " + why)
          } else if (costGate && !row.selected.has(time)) emit(time, "Selección", "Fuera del universo operativo")
          else order = { side: "buy", reason: rule.buy }
        }
      }
      return { cell, indices, open, execute, close, exposure: () => qty * mark, side: () => order?.side }
    })
  })

  // Todos los mercados comparten reloj. Las salidas liberan cupo antes de las entradas.
  const exposure = () => states.reduce((sum, r) => sum + r.exposure(), 0)
  for (const time of times) {
    const active = states.flatMap((r) => {
      const i = r.indices.get(time)
      return i === undefined ? [] : [{ r, i }]
    })
    for (const { r, i } of active) r.open(i)
    for (const side of ["sell", "buy"]) {
      for (const { r, i } of active) if (r.side() === side) r.execute(i, cap - exposure())
    }
    for (const { r, i } of active) r.close(i)
  }

  const cells = states.map(({ cell }) => {
    cell.fees = money(cell.fees)
    cell.maxDrawdownPct = maxDrawdown(cell.equity, cell.capital)
    return cell
  })
  function totals(group: typeof cells, capital = group.reduce((a, c) => a + c.capital, 0)) {
    const changes = new Map<number, number>()
    for (const c of group) {
      let prev = c.capital
      for (const { time, value } of c.equity) {
        changes.set(time, (changes.get(time) ?? 0) + value - prev)
        prev = value
      }
    }
    let value = capital
    const equity = times.map((time) => ({ time, value: money((value += changes.get(time) ?? 0)) }))
    return {
      capital: money(capital),
      equity,
      netPnl: money(value - capital),
      maxDrawdownPct: maxDrawdown(equity, capital),
      trades: group.reduce((a, c) => a + c.trades, 0),
      fees: money(group.reduce((a, c) => a + c.fees, 0)),
      costGateBlocked: group.reduce((a, c) => a + c.costGateBlocked, 0),
    }
  }
  const bySymbol = Object.fromEntries(
    universe.symbols.map((p) => [key(p), totals(cells.filter((c) => key(c) === key(p)))]),
  )
  const byStrategy = Object.fromEntries(
    strategies.map((s) => [
      s.id,
      totals(
        cells.filter((c) => c.strategyId === s.id),
        s.capital,
      ),
    ]),
  )
  return {
    generatedAt: new Date().toISOString(),
    universe,
    analysis,
    strategies,
    cells,
    series,
    events,
    horizonBars: config.horizon_bars,
    costMultiple: config.cost_multiple,
    feeRate,
    totals: {
      bySymbol,
      byStrategy,
      account: { ...totals(cells, account.capital), exposure: money(exposure()), cap, reserved },
    },
  }
}
