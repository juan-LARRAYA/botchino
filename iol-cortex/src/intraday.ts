import type { Bar } from "./contracts"

export type Quote = { bid: number; ask: number }
export type Print = { time: number; price: number; volume: number } & Partial<Quote>

export const hasBook = (p: Partial<Quote>): p is Quote => !!p.bid && p.bid > 0 && !!p.ask && p.ask >= p.bid
export const mid = (q: Quote) => (q.bid + q.ask) / 2

// El último registro del simulador puede ser el total acumulado de la sesión.
export function cleanPrints(rows: Print[]) {
  const prior = rows.slice(0, -1)
  const prints = rows.length > 1 && rows.at(-1)!.volume === prior.reduce((n, p) => n + p.volume, 0) ? prior : rows
  if (
    !prints.length ||
    prints.some(
      (p, i) =>
        !Number.isFinite(p.time) ||
        p.time < (prints[i - 1]?.time ?? 0) ||
        !(p.price > 0 && p.volume > 0 && Number.isFinite(p.price * p.volume)),
    )
  )
    throw Error("Serie intradiaria inválida")
  return prints
}

// Proxy retrospectivo del diagnóstico, limitado a los últimos 60 segundos
// disponibles en cada print. La foto posterior sólo calibra el costo constante.
export function causalMid(prints: Print[]) {
  let first = 0
  return aggregateMinutes(
    prints.map((p, i) => {
      while (prints[first].time < p.time - 60) first++
      const recent = prints.slice(first, i + 1).map((q) => q.price)
      return { ...p, price: hasBook(p) ? mid(p) : (Math.max(...recent) + Math.min(...recent)) / 2 }
    }),
  )
}

export function aggregateMinutes(trades: readonly { time: number, price: number, volume: number }[]): Bar[] {
  const bars: Bar[] = []
  for (const { time, price, volume } of trades) {
    const minute = Math.floor(time / 60) * 60
    const b = bars.at(-1)
    if (!b || minute > b.time) {
      bars.push({ time: minute, open: price, high: price, low: price, close: price, volume })
    } else {
      if (minute < b.time) throw Error("Captura fuera de orden")
      b.high = Math.max(b.high, price)
      b.low = Math.min(b.low, price)
      b.close = price
      b.volume += volume
    }
  }
  return bars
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
  return cleanPrints(rows)
}
