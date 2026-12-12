import { existsSync, readFileSync } from "node:fs"
import { parse } from "yaml"
import type { Bar } from "../contracts"
import { causalMid, intradayCsv, cleanPrints, type Print } from "../intraday"

// Mismas velas 1 min que arma src/matrix/cli.ts (medio causal de 60 s), pero con OHLC completo.
function prints(file: string): Print[] {
  const text = readFileSync(file, "utf8")
  if (file.endsWith(".json")) {
    const raw = JSON.parse(text)
    const rows = raw.trades ?? raw.intraday?.sessions[0].trades ?? []
    return rows.length ? cleanPrints(rows) : []
  }
  return intradayCsv(text)
}

export function loadCandles(): Record<string, Bar[]> {
  const universe = parse(readFileSync("config/universe.yaml", "utf8"))
  const out: Record<string, Bar[]> = {}
  for (const p of universe.symbols as { symbol: string; status: string; file: string }[]) {
    if (p.status !== "active" || !existsSync(p.file)) continue
    const rows = prints(p.file)
    if (rows.length) out[p.symbol] = causalMid(rows)
  }
  return out
}

/** Diario de 1 año hasta AYER: la vela de hoy se arma en vivo con la reproducción (sin lookahead). */
export function loadDaily(symbol: string, before: number) {
  const file = "data/market/daily/" + symbol.toUpperCase().replace(/[^A-Z0-9]/g, "") + ".daily.csv"
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8").trim().split(/\r?\n/).slice(1).map((line) => {
    const [time, open, high, low, close, volume] = line.split(",").map(Number)
    return { time, open, high, low, close, volume }
  }).filter((b) => b.time < before)
}
