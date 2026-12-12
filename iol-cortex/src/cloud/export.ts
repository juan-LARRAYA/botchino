// Exporta el estado causal del replay (mismo load() de src/live/replay.ts) a JSON para el Worker (sin fs en la nube).
import { writeFileSync } from "node:fs"
import { build } from "../matrix/cli"
import { loadCandles, loadDaily } from "../live/bars"
const r: any = build()
const cells = r.cells.filter((c: any) => c.eligible && c.status === "active")
const symbols = r.universe.symbols.filter((p: any) => r.series[p.market + ":" + p.symbol]?.length).map((p: any) => p.symbol)
const candles = loadCandles()
const series: Record<string, any[]> = {}
for (const s of symbols) {
  const ohlc = new Map((candles[s] ?? []).map((b) => [b.time, b]))
  series[s] = (r.series["BCBA:" + s] ?? []).map((b: any) => { const c: any = ohlc.get(b.time); return { time: b.time, value: b.value, open: c?.open ?? b.value, high: c?.high ?? b.value, low: c?.low ?? b.value, close: b.value } })
}
const prevClose: Record<string, number> = {}
for (const s of symbols) prevClose[s] = loadDaily(s, series[s][0]?.time ?? Infinity).at(-1)?.close ?? series[s][0]?.value
const daily: Record<string, any[]> = {}
for (const s of symbols) daily[s] = loadDaily(s, series[s][0]?.time ?? Infinity)
const times = [...new Set(Object.values(series).flat().map((b) => b.time))].sort((a, b) => a - b)
const ok = (e: any) => cells.some((c: any) => c.strategyId === e.strategyId && c.symbol === e.symbol)
const slim = cells.map((c: any) => ({ strategyId: c.strategyId, symbol: c.symbol, capital: c.capital, equity: c.equity, shadow: { equity: c.shadow?.equity ?? [] } }))
const out = {
  symbols, series, times, prevClose, daily, cells: slim,
  spreads: r.analysis.map((row: any) => [row.symbol, row.spread]),
  strategies: [...new Set(cells.map((c: any) => c.strategyId))],
  gate: { fills: cells.flatMap((c: any) => c.fills), events: r.events.filter(ok) },
  shadow: { fills: cells.flatMap((c: any) => c.shadow?.fills ?? []), events: r.shadowEvents.filter(ok) },
}
writeFileSync(process.argv[2] ?? "deploy/cloudflare/data/replay.json", JSON.stringify(out))
console.log("ok", symbols, times.length)
