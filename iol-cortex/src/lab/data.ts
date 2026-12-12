import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { Bar } from "../contracts"
import capture from "../rounds/ggal.json"
import { causalMid, cleanPrints } from "../scanner"

export type Timeframe = "1m" | "1d"
export const root = join(import.meta.dir, "../..")
const marketDir = () => process.env.LAB_MARKET_DIR ?? join(root, "data/market")

// "YYYY-MM-DD" → epoch en segundos (00:00 ART, UTC-3).
export const dayStart = (d: string) => Date.parse(d + "T00:00:00-03:00") / 1000
export const artDate = (t: number) => new Date((t - 3 * 3600) * 1000).toISOString().slice(0, 10)

function parseTime(raw: string) {
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const n = Number(raw)
    return Math.floor(n > 1e12 ? n / 1000 : n)
  }
  // Fecha sola = sesión del día en ART; con hora se respeta la zona indicada.
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? dayStart(raw) : Math.floor(Date.parse(raw) / 1000)
}

export function parseDaily(text: string): Bar[] {
  const [head, ...rows] = text.trim().split(/\r?\n/)
  const cols = head.toLowerCase().split(",").map((c) => c.trim())
  const at = (name: string) => cols.indexOf(name)
  const idx = { time: at("time"), open: at("open"), high: at("high"), low: at("low"), close: at("close"), volume: at("volume") }
  if (idx.time < 0 || idx.close < 0) throw Error("CSV diario sin columnas time/close")
  const bars = rows
    .map((r) => r.split(","))
    .map((c) => {
      const close = Number(c[idx.close])
      const num = (i: number, fallback: number) => (i < 0 || c[i] === "" || !Number.isFinite(Number(c[i])) ? fallback : Number(c[i]))
      return {
        time: parseTime(c[idx.time].trim()),
        open: num(idx.open, close),
        high: num(idx.high, close),
        low: num(idx.low, close),
        close,
        volume: num(idx.volume, 0),
      }
    })
    .filter((b) => Number.isFinite(b.time) && b.close > 0)
    .sort((a, b) => a.time - b.time)
  return bars.filter((b, i) => i === 0 || b.time > bars[i - 1].time)
}

function intradayPrints(symbol: string) {
  const out: { time: number; price: number; volume: number }[][] = []
  const dir = marketDir()
  const days = existsSync(dir) ? readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : []
  for (const d of days) {
    const file = join(dir, d, symbol + ".intraday.csv")
    if (!existsSync(file)) continue
    const [, ...rows] = readFileSync(file, "utf8").trim().split(/\r?\n/)
    out.push(rows.map((r) => r.split(",").map(Number)).map(([time, price, volume]) => ({ time, price, volume })))
  }
  if (symbol === "GGAL" && !out.length) out.push(capture.intraday.sessions[0].trades)
  return out
}

export type Adjustment = { date: string; ratio: number; note: string }
export type DataNotes = { corporateAdjustments: Adjustment[]; dataWarnings: string[]; partialExcluded: string | null }
export type Series = { bars: Bar[]; notes: DataNotes }
const todayArt = () => process.env.LAB_TODAY ?? artDate(Math.floor(Date.now() / 1000))

// Saltos de apertura > 40% contra el cierre previo con razón ~entera → split no ajustado.
// Se ajusta hacia atrás: precios ÷ razón, volumen × razón.
export function adjustSplits(bars: Bar[], symbol = "") {
  const adjustments: Adjustment[] = []
  const out = bars.map((b) => ({ ...b }))
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1].close,
      open = out[i].open
    if (Math.abs(open / prev - 1) <= 0.4) continue
    const up = prev / open > 1
    const raw = up ? prev / open : open / prev
    const n = Math.round(raw)
    if (n < 2 || Math.abs(raw - n) / n > 0.08) continue
    const factor = up ? n : 1 / n // divisor para las velas previas
    for (let j = 0; j < i; j++) {
      const b = out[j]
      b.open /= factor; b.high /= factor; b.low /= factor; b.close /= factor; b.volume = Math.round(b.volume * factor)
    }
    adjustments.push({
      date: artDate(out[i].time),
      ratio: factor,
      note: symbol + " " + (up ? "split " + n + ":1" : "contrasplit 1:" + n) + " el " + artDate(out[i].time) + " (apertura/cierre previo " + (open / prev).toFixed(3) + "); precios previos ÷ " + (up ? n : "1/" + n) + ", volumen × " + (up ? n : "1/" + n),
    })
  }
  return { bars: out, adjustments }
}

export function cleanDaily(raw: Bar[], symbol = "", includePartial = false): Series {
  const dataWarnings: string[] = []
  let fixed = 0
  let bars = raw.map((b) => {
    const high = Math.max(b.open, b.high, b.low, b.close),
      low = Math.min(b.open, b.high, b.low, b.close)
    if (high !== b.high || low !== b.low) fixed++
    return { ...b, high, low }
  })
  if (fixed) dataWarnings.push(symbol + ": " + fixed + " vela" + (fixed > 1 ? "s" : "") + " con OHLC inconsistente (high/low corregidos a max/min de o,h,l,c)")
  let partialExcluded: string | null = null
  const today = todayArt()
  if (!includePartial && bars.length && artDate(bars.at(-1)!.time) >= today) {
    partialExcluded = artDate(bars.at(-1)!.time)
    bars = bars.slice(0, -1)
    dataWarnings.push(symbol + ": vela del " + partialExcluded + " excluida (rueda en curso, parcial)")
  }
  const { bars: adjusted, adjustments } = adjustSplits(bars, symbol)
  for (const a of adjustments) dataWarnings.push("Ajuste corporativo · " + a.note)
  return { bars: adjusted, notes: { corporateAdjustments: adjustments, dataWarnings, partialExcluded } }
}

// 1m: velas de 1 minuto sobre el medio causal de 60 s (mismo proxy que matrix/learning).
// 1d: data/market/daily/<SYM>.daily.csv, saneado (OHLC, parcial de hoy, splits). null = sin datos.
export function loadSeries(symbol: string, tf: Timeframe, includePartial = false): Series | null {
  const empty: DataNotes = { corporateAdjustments: [], dataWarnings: [], partialExcluded: null }
  if (tf === "1d") {
    const file = join(marketDir(), "daily", symbol + ".daily.csv")
    if (!existsSync(file)) return null
    const s = cleanDaily(parseDaily(readFileSync(file, "utf8")), symbol, includePartial)
    return s.bars.length ? s : null
  }
  const bars = intradayPrints(symbol).flatMap((p) => causalMid(cleanPrints(p)))
  return bars.length ? { bars, notes: empty } : null
}
export const loadBars = (symbol: string, tf: Timeframe) => loadSeries(symbol, tf)?.bars ?? null

export function listSymbols(tf: Timeframe): string[] {
  const dir = marketDir()
  if (tf === "1d") {
    const d = join(dir, "daily")
    return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".daily.csv")).map((f) => f.replace(".daily.csv", "")).sort() : []
  }
  const set = new Set(["GGAL"])
  if (existsSync(dir))
    for (const d of readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
      for (const f of readdirSync(join(dir, d))) if (f.endsWith(".intraday.csv")) set.add(f.replace(".intraday.csv", ""))
  return [...set].sort()
}
