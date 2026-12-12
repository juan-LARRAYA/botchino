import type { Bar, Result } from "../contracts"

export function priorHigh(bars: readonly Bar[], i: number, window: number) {
  if (i < window || window < 1 || i >= bars.length) return null
  return Math.max(...bars.slice(i - window, i).map(b => b.high))
}

// Bar approximation using typical price, through the current close.
export function rollingVwap(bars: readonly Bar[], i: number, window: number) {
  if (i + 1 < window || window < 1 || i >= bars.length) return null
  let amount = 0, volume = 0
  for (const b of bars.slice(i + 1 - window, i + 1)) {
    amount += (b.high + b.low + b.close) / 3 * b.volume
    volume += b.volume
  }
  return volume ? amount / volume : null
}

export const money = (n: number) => Math.round(n * 100) / 100

export function maxDrawdown(equity: Result["equity"], initial: number) {
  let peak = initial, worst = 0
  for (const { value } of equity) {
    peak = Math.max(peak, value)
    if (peak > 0) worst = Math.max(worst, 100 * (peak - value) / peak)
  }
  return money(worst)
}

export function portfolio(results: readonly Result[]): Result {
  const sum = (read: (r: Result) => number) => money(results.reduce((n, r) => n + read(r), 0))
  const equity = (results[0]?.equity ?? []).map(({ time }, i) => ({
    time, value: sum(r => r.equity[i]!.value)
  }))
  const net = sum(r => r.net), cash = sum(r => r.cash)
  const initial = money((equity.at(-1)?.value ?? cash) - net)
  return { id: "portfolio", net, cash, qty: sum(r => r.qty), equity, drawdownPct: maxDrawdown(equity, initial) }
}
