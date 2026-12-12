import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { loadGovernance } from "../learning/governance"
import capture from "../rounds/ggal.json"
import { cleanPrints, scan, scanQuotes, type Snapshot, type Print, type Quote } from "./index"

type Raw = {
  symbol?: string
  trades?: Print[]
  sessions?: { trades: Print[] }[]
  intraday?: { sessions: { trades: Print[] }[] }
  quote?: { bids?: { price: number }[]; asks?: { price: number }[] }
}

function series(raw: Raw) {
  const rows = raw.intraday?.sessions?.[0]?.trades ?? raw.sessions?.[0]?.trades ?? raw.trades
  if (!rows) return
  const bid = raw.quote?.bids?.[0]?.price,
    ask = raw.quote?.asks?.[0]?.price
  const book: Quote | undefined = bid && ask ? { bid, ask } : undefined
  return { prints: cleanPrints(rows), book }
}

export function intradayCsv(source: string) {
  const [header, ...lines] = source.trim().split(/\r?\n/)
  if (header !== "time,price,volume") throw Error("Cabecera de captura inválida")
  const rows = lines.map((line) => {
    const fields = line.split(",")
    const [time, price, volume] = fields.map(Number)
    if (fields.length !== 3 || !Number.isSafeInteger(time) || time <= 0 || !Number.isSafeInteger(volume))
      throw Error("Fila intradiaria inválida")
    return { time, price, volume }
  })
  const prints = cleanPrints(rows)
  if (prints.length !== rows.length - 1) throw Error("El acumulado intradiario no coincide con el volumen")
  return prints
}

export function market(directory = "data/market/2026-12-12", rules = loadGovernance()) {
  const fallback = series(capture)!
  const all = new Map([["GGAL", fallback]])
  let loaded = 0
  let snapshot: { quotes: Snapshot[]; capturedAt: string } | undefined
  for (const file of existsSync(directory) ? readdirSync(directory).sort() : []) {
    if (file.endsWith(".intraday.csv")) {
      const symbol = file.split(".")[0].toUpperCase()
      const prints = intradayCsv(readFileSync(join(directory, file), "utf8"))
      all.set(symbol, { prints, book: all.get(symbol)?.book })
      loaded++
      continue
    }
    if (!file.endsWith(".json")) continue
    if (file === "quotes.json") {
      snapshot = JSON.parse(readFileSync(join(directory, file), "utf8"))
      continue
    }
    const raw: Raw = JSON.parse(readFileSync(join(directory, file), "utf8"))
    const data = series(raw)
    if (!data) continue
    const symbol = (raw.symbol ?? file.split(/[._-]/)[0]).toUpperCase()
    if (symbol === "GGAL") data.book ??= fallback.book
    all.set(symbol, data)
    loaded++
  }
  const scanner = scanQuotes(snapshot?.quotes ?? [], new Map(Array.from(all, ([k, v]) => [k, v.prints])), rules)
  for (const [symbol, { prints, book }] of all) {
    if (!scanner.some((s) => s.symbol === symbol)) scanner.push(scan(symbol, prints, book, rules))
  }
  scanner.sort((a, b) => b.moveVsRequiredPct - a.moveVsRequiredPct)
  const lastTrade = 1000 * Math.max(...Array.from(all.values(), (s) => s.prints.at(-1)!.time))
  const capturedAt = new Date(Math.max(lastTrade, snapshot ? Date.parse(snapshot.capturedAt) : 0)).toISOString()
  const spreadPct = scanner.find((s) => s.symbol === "GGAL")!.spreadPct
  const note =
    (snapshot
      ? "Foto del libro top-5 de " +
        snapshot.capturedAt +
        ". " +
        all.size +
        " series intradiarias sin el acumulado final. Orden por porcentaje del movimiento requerido a " +
        rules.horizon_bars +
        " velas. El 100% cubre el mínimo. Volumen relativo a la mediana del grupo."
      : loaded
        ? "Scanner con capturas de " + directory + "."
        : "Sin capturas adicionales en " + directory + ". Solo GGAL del repo.") +
    " Diagnóstico y rondas sobre GGAL de src/rounds, sesión parcial. " +
    "Spread de la foto del libro GGAL " +
    spreadPct.toFixed(2).replace(".", ",") +
    "% constante sobre el medio causal de 60 s, comisión 0,05% por lado. Ambas carteras conservan caja, posiciones y órdenes entre rondas. Valuación al bid estimado, sin liquidación final. Usamos hooks determinísticos y plantillas de hipótesis fijadas a partir del diagnóstico de la sesión completa. Evaluación por ronda causal, sin validación independiente."
  return {
    spreadPct,
    scanner,
    source: { kind: "iol-simulator-capture" as const, symbols: scanner.map((s) => s.symbol), capturedAt, note },
  }
}
