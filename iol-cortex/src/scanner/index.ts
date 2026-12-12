import { loadGovernance, type Governance } from "../learning/governance"
import { aggregateMinutes, defaultStrategies, feeRate, halfSpread, money } from "../engine"

export type Quote = { bid: number; ask: number }
export type Print = { time: number; price: number; volume: number } & Partial<Quote>
export type Scan = {
  symbol: string
  score: number
  moveVsRequiredPct: number
  spreadPct: number
  volatilityPct: number
  edgeAfterCostPct: number
  trend: "up" | "down" | "flat"
  relVolume: number
  verdict: "candidate" | "watch" | "avoid"
  gates: string[]
  reasons: string[]
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1)
export function median(xs: number[]) {
  if (!xs.length) return 0
  const sorted = [...xs].sort((a, b) => a - b)
  return (sorted[Math.floor(xs.length / 2)] + sorted[Math.floor((xs.length - 1) / 2)]) / 2
}
const hasBook = (p: Partial<Quote>): p is Quote => !!p.bid && p.bid > 0 && !!p.ask && p.ask >= p.bid
const mid = (q: Quote) => (q.bid + q.ask) / 2
const spread = (q: Quote) => (100 * (q.ask - q.bid)) / mid(q)

// El último registro del simulador puede ser el total acumulado de la sesión.
export function cleanPrints(rows: Print[]) {
  const prior = rows.slice(0, -1)
  const prints = rows.length > 2 && rows.at(-1)!.volume === prior.reduce((n, p) => n + p.volume, 0) ? prior : rows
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

export function admission(prints: Print[], book: Quote | undefined, asks: Snapshot["asks"], rules: Governance) {
  const bars = causalMid(prints)
  const h = rules.horizon_bars
  const motion = median(bars.slice(h).map((b, i) => 100 * Math.abs(b.close / bars[i].close - 1)))
  const depth = asks.slice(0, 5).reduce((sum, [, qty]) => sum + qty, 0)
  const width = book && hasBook(book) ? money(spread(book)) : null
  const cost = width === null ? 0 : money(width + 200 * feeRate)
  // Orden conjunta máxima de las estrategias activas con sus cupos iniciales.
  const qty =
    book && width !== null
      ? defaultStrategies
          .filter((s) => s.enabled)
          .reduce((n, s) => n + Math.floor(s.budget / (book.ask * (1 + feeRate))), 0)
      : 0
  const required = cost * rules.cost_multiple
  const history = bars.length > h
  const movementOK = history && width !== null && motion >= required
  const depthOK = qty > 0 && depth >= rules.depth_multiple * qty && asks.length > 0
  const gates = [
    !bars.length
      ? "sin intradiario, borde no verificado"
      : bars.length + " velas " + (history ? "≥" : "<") + " " + (h + 1) + " requeridas",
    width === null
      ? "Sin spread de libro"
      : !history
        ? "Movimiento a " + h + " velas sin verificar"
        : "Movimiento mediano a " +
          h +
          " velas " +
          motion.toFixed(2) +
          "% " +
          (movementOK ? "≥" : "<") +
          " " +
          required.toFixed(2) +
          "% (" +
          rules.cost_multiple +
          " × costo " +
          cost.toFixed(2) +
          "%)",
    qty === 0
      ? "Sin cantidad comprable"
      : "Ask top-5 " +
        depth +
        " " +
        (depthOK ? "≥" : "<") +
        " " +
        qty * rules.depth_multiple +
        " (" +
        rules.depth_multiple +
        " × " +
        qty +
        " nominales)",
  ]
  // 100% equivale al mínimo de movimiento. La profundidad se evalúa aparte.
  const moveVsRequiredPct = !history || width === null ? 0 : required === 0 ? 100 : money((100 * motion) / required)
  return {
    gates,
    admitted: movementOK && depthOK,
    reason: !history ? gates[0] : !movementOK ? gates[1] : gates[2],
    moveVsRequiredPct,
    score: Math.min(100, Math.round(moveVsRequiredPct)),
    edgeAfterCostPct: history && width !== null ? money(motion - cost) : null,
  }
}

export function signalBars(prints: Print[]) {
  return aggregateMinutes(
    prints.map((p, i) => ({
      ...p,
      price: hasBook(p) ? mid(p) : median(prints.slice(Math.max(0, i - 4), i + 1).map((t) => t.price)),
    })),
  )
}

export function scan(symbol: string, prints: Print[], snapshot?: Quote, rules = loadGovernance()): Scan {
  const bars = signalBars(prints)
  if (!bars.length) throw Error("Sin precios de " + symbol)
  const books = prints.filter((p): p is Print & Quote => hasBook(p))
  const photo = snapshot && hasBook(snapshot)
  const width = books.length ? median(books.map(spread)) : photo ? spread(snapshot) : 200 * halfSpread
  const moves = bars.slice(1).map((b, i) => 100 * (b.close / bars[i].close - 1))
  const avg = mean(moves)
  const vol = Math.sqrt(mean(moves.map((x) => (x - avg) ** 2)))
  const change = 100 * (bars.at(-1)!.close / bars[0].close - 1)
  const trend = Math.abs(change) <= width ? "flat" : change > 0 ? "up" : "down"
  const volumes = bars.map((b) => b.volume)
  const n = Math.min(5, Math.floor(bars.length / 2))
  const rel = n ? mean(volumes.slice(-n)) / mean(volumes.slice(0, -n)) : 0
  const typical = median(moves.map(Math.abs))
  const cost = width + 200 * feeRate
  const edge = typical - cost
  const { gates, reason, score, moveVsRequiredPct, edgeAfterCostPct } = admission(
    prints,
    snapshot ?? books.at(-1),
    [],
    rules,
  )
  const verdict = bars.length < 3 || edge <= 0 ? "avoid" : "watch"
  return {
    symbol,
    gates,
    score,
    moveVsRequiredPct,
    spreadPct: money(width),
    volatilityPct: money(vol),
    trend,
    edgeAfterCostPct: edgeAfterCostPct ?? money(edge),
    relVolume: money(rel),
    verdict,
    reasons: [
      reason,
      books.length
        ? "Precio medio del libro donde está disponible."
        : "Mediana móvil de hasta 5 prints, sin libro histórico.",
      "Spread " +
        (books.length ? "mediano" : photo ? "de foto puntual" : "supuesto del motor") +
        " " +
        width.toFixed(2) +
        "%.",
      "Movimiento absoluto mediano por barra " + typical.toFixed(2) + "% vs costo total " + cost.toFixed(2) + "%.",
      bars.length < 3
        ? "Muestra insuficiente."
        : "Cambio " + change.toFixed(2) + "% · volumen de últimas " + n + " barras vs previas " + rel.toFixed(2) + "×.",
    ],
  }
}

export type Snapshot = {
  symbol: string
  open: number
  high: number
  low: number
  nominalVolume: number
  bid: { price: number }
  ask: { price: number }
  bids: [number, number][]
  asks: [number, number][]
}

// Una foto no permite estimar retornos por minuto. El rango es una medida
// descriptiva común a todos los símbolos y no alimenta las pruebas históricas.
export function scanQuotes(quotes: Snapshot[], history: Map<string, Print[]>, rules = loadGovernance()): Scan[] {
  const typicalVolume = median(quotes.map((q) => q.nominalVolume))
  const depth = (q: Snapshot) => [...q.bids.slice(0, 5), ...q.asks.slice(0, 5)].reduce((n, [, qty]) => n + qty, 0)
  return quotes.map((q): Scan => {
    const book = { bid: q.bid.price, ask: q.ask.price }
    if (!hasBook(book) || !(q.open > 0 && q.high >= q.low && q.low > 0))
      throw Error("Cotización inválida de " + q.symbol)
    const width = spread(book)
    const range = (100 * (q.high - q.low)) / mid(book)
    const change = 100 * (mid(book) / q.open - 1)
    const trend = Math.abs(change) <= width ? "flat" : change > 0 ? "up" : "down"
    const relVolume = typicalVolume ? q.nominalVolume / typicalVolume : 0
    const prints = history.get(q.symbol) ?? []
    const { gates, admitted, reason, score, moveVsRequiredPct, edgeAfterCostPct } = admission(
      prints,
      book,
      q.asks,
      rules,
    )
    const verdict = admitted ? "candidate" : !depth(q) ? "avoid" : "watch"
    const reasons = [
      "Medio $" + mid(book).toFixed(2) + " · " + change.toFixed(2) + "% desde apertura.",
      "Profundidad en cinco niveles " +
        depth(q) +
        " nominales · volumen diario " +
        relVolume.toFixed(2) +
        "× la mediana del grupo.",
    ]
    reasons.unshift(reason)
    return {
      symbol: q.symbol,
      gates,
      score,
      moveVsRequiredPct,
      spreadPct: money(width),
      volatilityPct: money(range),
      edgeAfterCostPct: edgeAfterCostPct ?? 0,
      trend,
      relVolume: money(relVolume),
      verdict,
      reasons,
    }
  })
}
