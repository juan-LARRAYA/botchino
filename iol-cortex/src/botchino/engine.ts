export const currencies = ["ARS", "USD"] as const
type Currency = (typeof currencies)[number]
type Pair<T> = Record<Currency, T>
export type Rules = Pair<{ initial: number; target: number; minimum: number }> & {
  date: string
  start: string
  hold: string
  cutoff: string
  targetTime: string
  freeze: string
  maxAgeSeconds: number
  cancelSeconds: number
}
type Row = {
  moneda: string
  simbolo: string
  bid: number
  ask: number
  volumenVentana: number
  montoVentana: number
  variacionVentanaPct: number
  ventanaRealMin: number
}
type Ranking = { generado: string; minutos: number; moneda: string; ranking: Row[] }
type Quote = { at: string; market: string; term: string; asks: number[] }
type Account = { available: { t0: number }; positions: Record<string, { cost: number; value: number }> }
type Update = {
  id: string
  filled: number
  status: "partial" | "filled" | "cancelled" | "rejected" | "confirmation"
}
export type Frame = {
  at: string
  account: Pair<Account>
  rankings?: Partial<Pair<Ranking>>
  quotes?: Partial<Pair<Record<string, Quote>>>
  updates?: Update[]
  allowSimulation?: boolean
}
type Order = {
  id: string
  currency: Currency
  symbol: string
  block: number
  at: string
  attempt: number
  amount: number
  filled: number
  limit_price: number
  status: "open" | "cancelRequested" | Update["status"]
  side: "buy"
  type: "limit"
  settlement_term: "t1"
  rationale: string
}
type Goal = { V0: number; T0: string; O: number; hold: boolean }
type Entry = {
  currency: Currency
  V: number
  path: number
  target: number
  available: number
  reserved: number
  top: Row[]
  notes: string[]
}
type Log = { at: string; block: number; entries: Entry[]; events: string[] }

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}
function seconds(at: string) {
  check(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(at), "Hora ART inválida")
  const [h, m, s] = at.split(":").map(Number)
  return 3600 * h + 60 * m + s
}
const cents = (v: number) => Math.round(v * 100)
const money = (v: number) => Number.isSafeInteger(cents(v)) && v >= 0 && cents(v) / 100 === v
const active = (o: Order) => ["open", "partial", "cancelRequested"].includes(o.status)
const pending = (o: Order) => (active(o) ? cents(o.amount) - cents(o.filled) : 0)
const sum = (orders: Order[], fn: (o: Order) => number) => orders.reduce((n, o) => n + fn(o), 0)
const symbolOK = (s: string) => typeof s === "string" && /^[A-Z0-9._-]{1,28}$/.test(s)

function ranked(frame: Frame, c: Currency, rules: Rules, notes: string[]) {
  const data = frame.rankings?.[c]
  const now = Date.parse(rules.date + "T" + frame.at + "-03:00")
  const age = data && (now - Date.parse(data.generado)) / 1000
  if (
    !data ||
    data.moneda !== c ||
    data.minutos !== 30 ||
    !Array.isArray(data.ranking) ||
    age === undefined ||
    !(age >= 0 && age <= rules.maxAgeSeconds)
  ) {
    notes.push("Falta ranking válido y reciente del visor")
    return []
  }
  return filterRanking(data, c, notes)
}

function filterRanking(data: Ranking, c: Currency, notes: string[]) {
  const seen = new Set<string>()
  const rows: Row[] = []
  for (const row of data.ranking) {
    if (
      !row ||
      !symbolOK(row.simbolo) ||
      seen.has(row.simbolo) ||
      typeof row.moneda !== "string" ||
      row.moneda.toUpperCase() !== c ||
      ![
        row.bid,
        row.ask,
        row.volumenVentana,
        row.montoVentana,
        row.variacionVentanaPct,
        row.ventanaRealMin,
      ].every(Number.isFinite) ||
      row.bid <= 0 ||
      row.ask < row.bid ||
      row.ventanaRealMin < 0 ||
      !money(row.montoVentana) ||
      row.variacionVentanaPct < -100
    ) {
      notes.push("Ranking inconsistente o sin puntas")
      return []
    }
    seen.add(row.simbolo)
    if (row.volumenVentana > 0 && row.ask * 100 < row.bid * 101) rows.push(row)
    else notes.push(row.simbolo + " sin volumen o spread ≥ 1%")
  }
  return rows.sort((a, b) => a.variacionVentanaPct - b.variacionVentanaPct).slice(0, 15)
}

// Raw visor exports are informative only. There is no account or fresh T1 book.
export function preview(input: { moneda?: string; rankings?: Partial<Pair<Ranking>> }) {
  return currencies.flatMap((c) => {
    const data = input.moneda === c ? (input as Ranking) : input.rankings?.[c]
    if (
      !data ||
      data.moneda !== c ||
      data.minutos !== 30 ||
      !Array.isArray(data.ranking) ||
      !Number.isFinite(Date.parse(data.generado))
    )
      return []
    const notes: string[] = []
    const rows = filterRanking(data, c, notes)
    return [{ currency: c, generated: data.generado, rows, notes }]
  })
}

function updateOrders(frame: Frame, orders: Order[], log: Log, rules: Rules) {
  const retry: Order[] = []
  const seen = new Set<string>()
  for (const u of frame.updates ?? []) {
    const o = orders.find((o) => o.id === u.id)
    check(o && active(o) && !seen.has(u.id), "Orden desconocida, repetida o cerrada")
    seen.add(u.id)
    check(u.status !== "confirmation", "Se requiere confirmación externa. Detenido")
    check(
      money(u.filled) &&
        u.filled >= o.filled &&
        u.filled <= o.amount &&
        (u.status === "filled"
          ? u.filled === o.amount
          : u.status === "partial"
            ? u.filled > 0 && u.filled < o.amount
            : u.status === "rejected"
              ? u.filled === 0
              : u.status === "cancelled" && o.status === "cancelRequested" && u.filled < o.amount),
      "Estado o ejecución inconsistente de " + o.id,
    )
    o.filled = u.filled
    if (!(o.status === "cancelRequested" && u.status === "partial")) o.status = u.status
    log.events.push(o.id + " · " + u.status + " · ejecutado acumulado " + o.filled)
    if (u.status === "cancelled" && o.attempt === 1 && o.block === log.block) retry.push(o)
  }
  for (const o of orders) {
    if (
      active(o) &&
      o.status !== "cancelRequested" &&
      seconds(frame.at) - seconds(o.at) >= rules.cancelSeconds
    ) {
      o.status = "cancelRequested"
      log.events.push(o.id + " · cancelación solicitada, reserva retenida hasta confirmación")
    }
  }
  return retry
}

function reconcile(account: Account, orders: Order[], c: Currency, rules: Rules) {
  check(
    account &&
      money(account.available?.t0) &&
      account.positions &&
      typeof account.positions === "object" &&
      !Array.isArray(account.positions),
    c + " falta balance T0 o cartera",
  )
  const reserved = sum(orders, pending)
  const cash = cents(rules[c].initial) - sum(orders, (o) => cents(o.filled))
  check(cash === cents(account.available.t0) + reserved, c + " saldo sin explicar")
  const costs = new Map<string, number>()
  for (const o of orders) if (o.filled) costs.set(o.symbol, (costs.get(o.symbol) ?? 0) + cents(o.filled))
  let value = cash
  for (const [symbol, p] of Object.entries(account.positions)) {
    check(
      p && money(p.cost) && money(p.value) && costs.get(symbol) === cents(p.cost),
      c + " posición sin explicar " + symbol,
    )
    costs.delete(symbol)
    value += cents(p.value)
  }
  check(!costs.size && Number.isSafeInteger(value), c + " faltan posiciones o valor inválido")
  return { V: value / 100, reserved: reserved / 100, available: account.available.t0 }
}

function decide(
  frame: Frame,
  entry: Entry,
  orders: Order[],
  retry: Order | undefined,
  block: number,
  rules: Rules,
) {
  const { currency: c, notes, available, V, path } = entry
  const own = orders.filter((o) => o.currency === c)
  if (own.some(active)) return "Orden pendiente, sin nueva exposición"
  if (!retry && own.some((o) => o.block === block)) return "Compra del bloque ya registrada"
  if (orders.filter((o) => o.block === block).length >= 6) return "Límite de seis órdenes"
  const rows = ranked(frame, c, rules, notes)
  entry.top = rows.slice(0, 5)
  if (frame.allowSimulation !== true) return "Simulación no habilitada en la captura"
  if (!rows.length) return "Sin universo elegible"
  for (const row of entry.top)
    if (row.ventanaRealMin < 30)
      notes.push(row.simbolo + " ventana corta " + row.ventanaRealMin + " min")
  const base = (cents(available) / (7 - block)) * (V < path ? 1.5 : 0.5)
  const budget = base * (rows[0].variacionVentanaPct <= -2 ? 1.5 : 1)
  for (const row of rows) {
    const symbol = row.simbolo
    if (retry && symbol !== retry.symbol) continue
    const position = frame.account[c].positions[symbol]
    const exposure = position ? Math.max(cents(position.cost), cents(position.value)) : 0
    const room = Math.floor(cents(rules[c].initial) * 0.3) - exposure
    const amount = retry
      ? cents(retry.amount) - cents(retry.filled)
      : Math.floor(Math.min(budget, cents(available) * 0.4, room))
    if (amount < cents(rules[c].minimum) || amount > room || amount > cents(available)) {
      notes.push(symbol + " tope o mínimo")
      continue
    }
    if (row.variacionVentanaPct >= 0 || amount > 3 * cents(row.montoVentana)) {
      notes.push(symbol + " sin caída o liquidez insuficiente")
      continue
    }
    if (row.ventanaRealMin < 30 && !entry.top.includes(row))
      notes.push(symbol + " ventana corta " + row.ventanaRealMin + " min")
    const quote = frame.quotes?.[c]?.[symbol]
    if (
      !quote ||
      quote.market !== "BCBA" ||
      quote.term !== "t1" ||
      !Array.isArray(quote.asks) ||
      !quote.asks.length ||
      !quote.asks.every((a) => Number.isFinite(a) && a > 0) ||
      seconds(quote.at) > seconds(frame.at) ||
      seconds(frame.at) - seconds(quote.at) > rules.maxAgeSeconds ||
      (retry && quote.at <= retry.at)
    )
      return symbol + " falta ask fresco BCBA T1"
    const attempt = retry ? 2 : 1
    const order: Order = {
      id: [block, c, attempt].join("-"),
      block,
      currency: c,
      at: frame.at,
      symbol,
      attempt,
      amount: amount / 100,
      filled: 0,
      limit_price: Math.min(...quote.asks),
      status: "open",
      side: "buy",
      type: "limit",
      settlement_term: "t1",
      rationale: "VCA: el que más cayó en la media hora",
    }
    orders.push(order)
    entry.reserved = cents(entry.reserved + order.amount) / 100
    entry.available = (cents(available) - amount) / 100
    return (
      order.id +
      " · " +
      (retry ? "reintento" : "caída elegible") +
      " " +
      symbol +
      " " +
      row.variacionVentanaPct +
      "% · reserva " +
      order.amount +
      " @ " +
      order.limit_price
    )
  }
  return "Sin candidato elegible"
}

export function replay(frames: Frame[], rules: Rules) {
  let orders: Order[] = []
  let goals: Partial<Pair<Goal>> = {}
  const journal: Log[] = []
  let stopped = ""
  let last = ""
  const seen = new Set<string>()
  try {
    check(Array.isArray(frames) && frames.length, "Faltan capturas")
    for (const frame of frames) {
      const key = JSON.stringify(frame)
      if (seen.has(key)) continue
      seen.add(key)
      const t = seconds(frame.at)
      check(frame.at > last, "Hora repetida o fuera de orden")
      last = frame.at
      const block = 1 + Math.floor((t - seconds(rules.start)) / 1800)
      const log: Log = { block, at: last, entries: [], events: [] }
      if (block < 1 || last >= rules.freeze) {
        log.events.push("Fuera de horario")
        journal.push(log)
        continue
      }
      // Commit the entire frame only after reconciling BOTH sides of the account.
      const next = structuredClone(orders)
      const targets = structuredClone(goals)
      const retries = updateOrders(frame, next, log, rules)
      for (const c of currencies) {
        const account = reconcile(
          frame.account?.[c],
          next.filter((o) => o.currency === c),
          c,
          rules,
        )
        if (!targets[c] && last >= rules.cutoff) {
          log.events.push(c + " cierre, sin inicio")
          continue
        }
        const g = (targets[c] ??= { V0: account.V, T0: last, O: rules[c].target, hold: false })
        if (account.V >= g.O) {
          if (last < rules.hold) g.O *= 100
          else g.hold = true
          log.events.push(
            c + " · " + (g.hold ? "objetivo alcanzado, mantener" : "nuevo objetivo " + g.O),
          )
        }
        const progress = Math.min(1, (t - seconds(g.T0)) / (seconds(rules.targetTime) - seconds(g.T0)))
        const path = g.V0 * (g.O / g.V0) ** progress
        log.entries.push({ ...account, currency: c, path, target: g.O, notes: [], top: [] })
      }
      for (const e of log.entries) {
        const c = e.currency
        e.notes.push(
          last >= rules.cutoff
            ? "Cierre, sin altas"
            : targets[c]?.hold
              ? "Objetivo alcanzado, mantener"
              : decide(
                  frame,
                  e,
                  next,
                  retries.find((o) => o.currency === c),
                  block,
                  rules,
                ),
        )
      }
      orders = next
      goals = targets
      journal.push(log)
    }
  } catch (error) {
    stopped = (last ? last + " · " : "") + (error instanceof Error ? error.message : "Entrada inválida")
  }
  return { goals, orders, journal, stopped }
}
