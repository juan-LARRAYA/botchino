import { credentials, positive, today, type Env } from "./config"
import type { RequestPlan } from "./adapter"

export type Transport = (url: string, init: RequestInit) => Promise<Response>
type Holding = { instrument: { symbol: string }, quantity: number, availability: { quantity_available: number } }
type Money = { currency: string, value: number }
type Estimate = { amount: Money, commission: Money, regulatory_fees: { vat: Money, market_fee: Money } }

function ars(m: Money) {
  if (m?.currency !== "ARS" || !Number.isFinite(m.value) || m.value < 0) throw Error("Importe ARS inválido")
  return m.value
}

// A new authenticated, verified session per operation. Never retry mutations.
export async function paper(base: string, env: Env, send: Transport) {
  if (env.IOL_ENV !== "simulator") throw Error("Falta IOL_ENV=simulator")
  if (!credentials(env)) throw Error("Faltan credenciales")
  let token = env.IOL_ACCESS_TOKEN?.trim()

  async function request<T>(path: string, method = "GET", body?: unknown, headers = {}) {
    try {
      const res = await send(base + path, {
        method, redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!res.ok) throw Error()
      const json = await res.json() as { data: T, error: unknown, meta?: { environment?: string } }
      if (json.error !== null || json.data == null) throw Error()
      return json
    } catch { throw Error("Falló " + method + " " + path.split("?")[0]) }
  }

  if (!token) {
    token = (await request<{ access_token: string }>("/auth/token", "POST", {
      grant_type: "password", username: env.IOL_USERNAME, password: env.IOL_PASSWORD,
    })).data.access_token
    if (typeof token !== "string" || !token.trim()) throw Error("Token inválido")
  }
  const balances = await request<{ ars: { currency: string, totals: { t1: number },
    available: { t1: number }, committed: { t1: number } } }>("/broker/accounts/AR/balances")
  // llms.txt does not guarantee this signal. Missing evidence MUST block writes.
  if (balances.meta?.environment !== "simulator") throw Error("IOL no confirmó el simulador")
  const cash = balances.data.ars
  return {
    async risk(symbol: string) {
      const { data } = await request<{ currency: string, total_market_value: number, positions: Holding[] }>(
        "/broker/accounts/AR/positions?valuation_currency=ARS")
      if (cash?.currency !== "ARS" || data.currency !== "ARS" || !Array.isArray(data.positions) ||
          !Number.isFinite(cash.totals.t1) || !Number.isFinite(data.total_market_value) ||
          cash.committed.t1 !== 0) throw Error("Saldo inválido o comprometido")
      const rows = data.positions.filter(p => p.instrument.symbol === symbol)
      if (rows.length > 1) throw Error("Posición ambigua")
      const p = rows[0]
      return { equity: cash.totals.t1 + data.total_market_value, available: cash.available.t1,
        opening: Number(env.IOL_OPEN_EQUITY_ARS), qty: p ? p.quantity : 0,
        sellable: p ? p.availability.quantity_available : 0 }
    },
    async quote(symbol: string) {
      const path = "/broker/market-data/" + symbol
      const query = "?market=BCBA&term=T1"
      type Book = { symbol: string, market: string, settlement_term: string }
      type Level = { price: number, size: number }
      const q = (await request<Book & { currency: string, prices: { current: number } }>(path + "/quote" + query)).data
      const d = (await request<Book & { bids: Level[], asks: Level[] }>(path + "/depth" + query)).data
      if (q.currency !== "ARS" || [q,d].some(v => v.symbol !== symbol || v.market !== "BCBA" || v.settlement_term !== "T1"))
        throw Error("Cotización incompatible")
      return { last: q.prices.current, bid: d.bids[0], ask: d.asks[0] }
    },
    async estimate(body: RequestPlan["body"]) {
      const { data: e } = await request<Estimate>("/broker/orders/estimate", "POST", body)
      const amount = ars(e.amount)
      if (!amount) throw Error("Estimación vacía")
      return { amount, fees: ars(e.commission) + ars(e.regulatory_fees.vat) + ars(e.regulatory_fees.market_fee) }
    },
    async place(plan: RequestPlan) {
      const { data } = await request<{ successful_purchase: boolean, order_id: string }>(
        "/broker/orders", plan.method, plan.body, plan.headers)
      if (data.successful_purchase !== true || typeof data.order_id !== "string" || !data.order_id)
        throw Error("Orden sin confirmar")
      return { id: data.order_id, status: "submitted" }
    },
    async status(id: string) {
      const date = today()
      const { data } = await request<{ order_id: string, status: string }[]>(
        "/broker/accounts/activities/operations?country=AR&start_date=" + date + "&end_date=" + date)
      const row = data.find(r => r.order_id === id)
      if (!row?.status) throw Error("Orden ausente en operaciones de hoy")
      return { id, status: row.status }
    },
    async cancel(id: string) {
      const { data } = await request<{ cancelled: boolean }>("/broker/orders/" + id, "DELETE")
      if (data.cancelled !== true) throw Error("Cancelación sin confirmar")
      return { id, status: "cancelled" }
    },
  }
}
