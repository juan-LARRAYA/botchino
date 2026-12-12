import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { loadGovernance } from "../learning/governance"
import { parse } from "yaml"
import { cleanPrints, causalMid, type Print } from "../scanner"
import { key, type Selection, type Config, type Universe } from "./signals"
import { runMatrix, type Tape } from "./index"
import { loadRisk } from "../capital/allocate"
import { applyProfile, capitalReport } from "../capital/matrix"

const read = (path: string) => readFileSync(path, "utf8")
export function build(override?: Pick<Selection, "mode" | "symbols">) {
  const universe: Universe = parse(read("config/universe.yaml"))
  const saved = override ?? (existsSync("out/selection.json") ? JSON.parse(read("out/selection.json")) : null)
  if (saved) {
    universe.selection.mode = saved.mode
    universe.selection.symbols = saved.symbols ?? universe.selection.symbols
  }
  const base: Config = { ...parse(read("config/strategies.yaml")), ...loadGovernance() }
  // Perfil de riesgo: prorrata del capital por estrategia y techo por posición. execution.yaml sigue siendo techo duro.
  const risk = existsSync("config/risk-profile.yaml") ? loadRisk() : null
  const hard = existsSync("config/execution.yaml") ? Number(parse(read("config/execution.yaml")).max_position_pct) || undefined : undefined
  const config = risk ? applyProfile(base, risk, hard).config : base

  function load(file: string): Print[] {
    if (file.endsWith(".json")) {
      const raw = JSON.parse(read(file))
      return raw.trades ?? raw.intraday?.sessions[0].trades ?? []
    }
    return read(file)
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .filter(Boolean)
      .map((line) => {
        const [time, price, volume] = line.split(",").map(Number)
        return { time, price, volume }
      })
  }

  const tapes = new Map<string, Tape>()
  for (const market of universe.markets) {
    if (!market.enabled) continue
    const quotes = market.quotes && existsSync(market.quotes) ? JSON.parse(read(market.quotes)).quotes : []
    for (const p of universe.symbols.filter((p) => p.market === market.id && p.status === "active")) {
      if (!existsSync(p.file)) continue
      const rows = load(p.file)
      if (!rows.length) continue
      const ticks = cleanPrints(rows)
      const bars = causalMid(ticks)
      const q = quotes.find((q: { symbol: string }) => q.symbol === p.symbol)
      const ask = q?.ask?.price,
        bid = q?.bid?.price
      const spread = ask >= bid && bid > 0 ? (2 * (ask - bid)) / (ask + bid) : null
      const depth = q?.asks?.slice(0, 5).reduce((n: number, level: number[]) => n + level[1], 0) ?? 0
      tapes.set(key(p), { bars, spread, depth })
    }
  }
  const result = runMatrix(universe, config, tapes)
  return { ...result, capital: risk ? capitalReport(result, risk, hard, base.strategies) : null }
}

if (import.meta.main) {
  const result = build()
  mkdirSync("out", { recursive: true })
  await Bun.write("out/matrix.json", JSON.stringify(result))
  console.table(
    result.cells.map(({ strategyId, market, symbol, skipReason, netPnl, trades, costGateBlocked }) => ({
      strategyId,
      market,
      symbol,
      skipReason,
      netPnl,
      trades,
      costGateBlocked,
    })),
  )
  console.log("out/matrix.json · Neto ARS", result.totals.account.netPnl)
}
