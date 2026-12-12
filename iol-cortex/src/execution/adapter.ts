import { appendFileSync, mkdirSync } from "node:fs"
import { feeRate, halfSpread, money } from "../engine"
import snapshot from "../../data/market/2026-12-12/quotes.json"
import { loadConfig, missing, positive, today, validate, type Config, type Env } from "./config"
import { paper, type Transport } from "./paper"

export type Order = { symbol: string, side: "buy" | "sell", quantity: number } &
  ({ type: "limit", price: number } | { type: "market", price?: never })
type Level = { price: number, size: number }
type Quote = { last: number, bid: Level, ask: Level }
type Cost = { amount: number, fees: number, assumedFees: number }
type Receipt = { id: string, status: string, request?: RequestPlan }
export interface ExecutionAdapter {
  estimate(order: Order): Promise<Cost>
  place(order: Order): Promise<Receipt>
  status(id: string): Promise<Receipt>
  cancel(id: string): Promise<Receipt>
  quote(symbol: string): Promise<Quote>
}

function plan(c: Config, o: Order) {
  return { method: "POST", url: c.base_url + "/broker/orders",
    headers: { "Content-Type": "application/json", Authorization: "Bearer <redacted>",
      "X-Idempotency-Key": crypto.randomUUID() },
    body: { symbol: o.symbol, market_id: "BCBA", side: o.side, order_type: o.type,
      quantity: o.quantity, ...(o.type === "limit" ? { limit_price: o.price } : {}),
      due_date: today(), settlement_term: "T1" } }
}
export type RequestPlan = ReturnType<typeof plan>

function audit(entry: object) {
  mkdirSync("out/execution", { recursive: true })
  appendFileSync("out/execution/orders.jsonl", JSON.stringify({ at: new Date(), ...entry }) + "\n")
}
function localQuote(symbol: string) {
  const row = snapshot.quotes.find(q => q.symbol === symbol)
  if (!row) throw Error("Sin cotización local")
  return { last: row.last, bid: { ...row.bid }, ask: { ...row.ask } }
}
function checkQuote(q: Quote) {
  if (![q.last, q.bid?.price, q.ask?.price, q.ask?.size, q.bid?.size].every(positive) || q.ask.price < q.bid.price)
    throw Error("Libro inválido")
  return q
}

type Options = { config?: () => Config, env?: Env, fetch?: Transport, log?: (entry: object) => void }
export function createExecutionAdapter(options: Options = {}): ExecutionAdapter {
  const config = () => validate((options.config ?? loadConfig)())
  const initial = config()
  const mode = initial.mode
  const env = options.env ?? process.env
  const log = options.log ?? audit
  const session = () => paper(initial.base_url, env, options.fetch ?? fetch)
  const orders = new Map<string, Receipt>()
  const holdings = new Map<string, number>()
  const opening = 200_000
  let cash = opening
  let busy = false

  function localRisk(symbol: string) {
    let equity = cash
    for (const [s, qty] of holdings) equity += localQuote(s).last * qty
    const qty = holdings.get(symbol) ?? 0
    return { opening, equity, available: cash, qty, sellable: qty }
  }
  function gate(c: Config, o: Order) {
    if (c.mode !== mode) throw Error("Modo modificado, recreá el adaptador")
    if (c.kill_switch) throw Error("kill_switch")
    if (!c.allowed_symbols.includes(o.symbol)) throw Error("allowed_symbols")
    if (!["buy", "sell"].includes(o.side) || !Number.isSafeInteger(o.quantity) || o.quantity <= 0 ||
      !(o.type === "limit" ? positive(o.price) : o.type === "market" && o.price === undefined))
      throw Error("Orden inválida")
    if (o.type === "limit" && o.price * o.quantity > c.max_order_ars) throw Error("max_order_ars")
    if (mode === "iol-paper" && missing(env).length) throw Error(missing(env).join(", "))
  }

  async function prepare(o: Order, place: boolean) {
    const c = config()
    gate(c, o)
    const client = mode === "iol-paper" ? await session() : undefined
    const q = checkQuote(client ? await client.quote(o.symbol) : localQuote(o.symbol))
    const buying = o.side === "buy"
    const level = buying ? q.ask : q.bid
    if (o.type === "market" && o.quantity > level.size) throw Error("Profundidad insuficiente")
    const price = client ? level.price : money(q.last * (1 + (buying ? halfSpread : -halfSpread)))
    const reference = o.type === "limit" ? o.price : price
    const amount = money(o.quantity * reference)
    const assumedFees = money(amount * feeRate)
    const r = client ? await client.risk(o.symbol) : localRisk(o.symbol)
    const qty = r.qty + (buying ? o.quantity : -o.quantity)
    function limits(cfg: Config, value: number, fees: number) {
      if (![r.opening, r.equity, value].every(positive) ||
          ![r.qty, r.sellable, r.available, fees].every(v => Number.isFinite(v) && v >= 0))
        throw Error("Riesgo indeterminado")
      if (value + fees > cfg.max_order_ars) throw Error("max_order_ars")
      if (r.opening - r.equity + fees >= cfg.max_daily_loss_ars) throw Error("max_daily_loss_ars")
      if (qty < 0 || (!buying && r.sellable < o.quantity) || (buying && value + fees > r.available))
        throw Error("Saldo o tenencia insuficiente")
      if (qty * Math.max(q.last, reference, value / o.quantity) > (r.equity - fees) * cfg.max_position_pct / 100)
        throw Error("max_position_pct")
    }
    // A sell limit is a floor. Include a higher executable bid in the risk check.
    const exposure = buying ? amount : Math.max(amount, money(price * o.quantity))
    limits(c, exposure, money(exposure * feeRate))
    const request = plan(c, o)
    const estimate = client ? await client.estimate(request.body) : { amount, fees: assumedFees }
    const cost = { ...estimate, assumedFees }
    log({ mode, event: "estimate", request, cost })
    const current = config()
    gate(current, o)
    if (request.body.due_date !== today()) throw Error("Cambió la fecha")
    limits(current, Math.max(exposure, estimate.amount), client ? estimate.fees : money(exposure * feeRate))
    if (!place) return { cost }
    if (client) return { cost, receipt: await client.place(request) }
    const id = request.headers["X-Idempotency-Key"]
    if (mode === "dry-run") return { cost, receipt: { id, status: "dry-run", request } }
    // Same execution price, commission and cash rounding as src/engine, on a single snapshot.
    const fill = o.type === "market" || (buying ? price <= o.price : price >= o.price)
    if (fill) {
      const gross = price * o.quantity
      cash = money(cash + (buying ? -gross : gross) - money(gross * feeRate))
      holdings.set(o.symbol, qty)
    }
    return { cost, receipt: { id, status: fill ? "completed" : "pending" } }
  }

  async function lookup(id: string, cancel: boolean): Promise<Receipt> {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw Error("ID inválido")
    if (mode === "iol-paper") {
      if (config().mode !== mode) throw Error("Modo modificado")
      const client = await session()
      if (config().mode !== mode || env.IOL_ENV !== "simulator") throw Error("Entorno modificado")
      return cancel ? client.cancel(id) : client.status(id)
    }
    const row = orders.get(id)
    if (!row) throw Error("Orden desconocida")
    if (cancel) {
      if (row.status !== "pending") throw Error("Orden no cancelable")
      row.status = "cancelled"
    }
    return { ...row }
  }
  return {
    async quote(symbol) {
      if (!config().allowed_symbols.includes(symbol)) throw Error("allowed_symbols")
      return checkQuote(mode === "iol-paper" ? await (await session()).quote(symbol) : localQuote(symbol))
    },
    async estimate(order) { return (await prepare({ ...order }, false)).cost },
    async place(order) {
      if (busy) {
        log({ mode, event: "blocked", reason: "Orden en curso" })
        throw Error("Orden en curso")
      }
      busy = true
      try {
        const receipt = (await prepare({ ...order }, true)).receipt!
        if (mode !== "iol-paper") orders.set(receipt.id, { ...receipt })
        log({ mode, event: "result", id: receipt.id, status: receipt.status })
        return receipt
      } catch (error) {
        log({ mode, event: "error", reason: error instanceof Error ? error.message : "Error" })
        throw error
      } finally { busy = false }
    },
    status: id => lookup(id, false),
    async cancel(id) {
      try {
        log({ mode, event: "cancel", id })
        return await lookup(id, true)
      } catch (error) {
        log({ mode, event: "cancel-error", reason: error instanceof Error ? error.message : "Error" })
        throw error
      }
    },
  }
}
