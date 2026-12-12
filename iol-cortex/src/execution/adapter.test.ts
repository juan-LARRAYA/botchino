import { expect, test } from "bun:test"
import { createExecutionAdapter, type Order } from "./adapter"
import { today, type Config, type Env } from "./config"
import type { Transport } from "./paper"

const order: Order = { symbol: "GGAL", type: "limit", side: "buy", quantity: 1, price: 5000 }
const ars = (value: number) => ({ currency: "ARS", value })
function fixture(mode: Config["mode"] = "iol-paper") {
  const c: Config = { mode, base_url: "https://api.iolinversiones.com", account: "simulator",
    allowed_symbols: ["GGAL"], max_order_ars: 10000, max_daily_loss_ars: 2000,
    max_position_pct: 10, kill_switch: false }
  const env: Env = { IOL_ENV: "simulator", IOL_ACCESS_TOKEN: "fake-secret",
    IOL_OPEN_DATE: today(), IOL_OPEN_EQUITY_ARS: "200000" }
  const calls: { path: string, init: RequestInit }[] = []
  const log: object[] = []
  const remote = { environment: "simulator" as string | undefined, amount: 5000, held: 0, cut: false }
  const book = { symbol: "GGAL", market: "BCBA", settlement_term: "T1" }
  const fetch: Transport = async (url, init) => {
    const path = new URL(url).pathname
    calls.push({ path, init })
    const ok = (data: unknown) => Response.json({ data, error: null, meta: { environment: remote.environment } })
    switch (path) {
      case "/auth/token": return ok({ access_token: "fake-secret" })
      case "/broker/accounts/AR/balances": return ok({ ars: { currency: "ARS", totals: { t1: 200000 },
        available: { t1: 200000 }, committed: { t1: 0 } } })
      case "/broker/accounts/AR/positions": return ok({ currency: "ARS", total_market_value: 0,
        positions: [{ instrument: book, quantity: remote.held, availability: { quantity_available: remote.held } }] })
      case "/broker/market-data/GGAL/quote": return ok({ ...book, currency: "ARS", prices: { current: 4980 } })
      case "/broker/market-data/GGAL/depth": return ok({ ...book, bids: [{ price: 4970, size: 2 }], asks: [{ price: 5000, size: 2 }] })
      case "/broker/orders/estimate":
        if (remote.cut) c.kill_switch = true
        return ok({ amount: ars(remote.amount), commission: ars(2), regulatory_fees: { vat: ars(1), market_fee: ars(1) } })
      case "/broker/orders": return ok({ successful_purchase: true, order_id: "abc" })
      case "/broker/accounts/activities/operations": return ok([{ order_id: "abc", status: "pending" }])
      case "/broker/orders/abc": return ok({ cancelled: true })
      default: throw Error("URL no prevista")
    }
  }
  const adapter = createExecutionAdapter({ config: () => c, env, fetch, log: entry => log.push(entry) })
  return { adapter, c, env, calls, log, remote }
}
for (const key of ["kill_switch", "allowed_symbols", "max_order_ars", "max_position_pct", "max_daily_loss_ars", "IOL_ENV"] as const) {
  test("bloquea " + key, async () => {
    const { adapter, c, env, calls, log, remote } = fixture()
    if (key === "kill_switch") c.kill_switch = true
    if (key === "allowed_symbols") c.allowed_symbols = []
    if (key === "max_order_ars") c.max_order_ars = 100
    if (key === "max_position_pct") remote.held = 4
    if (key === "max_daily_loss_ars") env.IOL_OPEN_EQUITY_ARS = "202000"
    if (key === "IOL_ENV") delete env.IOL_ENV
    await expect(adapter.place(order)).rejects.toThrow(key)
    expect(calls.some(c => c.path === "/broker/orders")).toBeFalse()
    expect(JSON.stringify(log)).toContain(key)
  })
}
test("dry-run nunca usa fetch y omite limit_price en market", async () => {
  const { adapter, calls, log } = fixture("dry-run")
  const { request } = await adapter.place({ symbol: "GGAL", quantity: 1, side: "buy", type: "market" })
  expect(request?.body).toEqual({ symbol: "GGAL", quantity: 1, side: "buy", order_type: "market",
    market_id: "BCBA", settlement_term: "T1", due_date: today() })
  expect(request?.headers["X-Idempotency-Key"]).toMatch(/^[a-f0-9-]{36}$/)
  expect(log[0]).toMatchObject({ request })
  expect(calls).toHaveLength(0)
})
test("sin prueba de simulador no hay mutaciones", async () => {
  for (const environment of ["production", undefined]) {
    const { remote, adapter, calls } = fixture()
    remote.environment = environment
    await expect(adapter.place(order)).rejects.toThrow("simulador")
    await expect(adapter.cancel("abc")).rejects.toThrow("simulador")
    expect(calls.every(c => c.init.method === "GET")).toBeTrue()
  }
})
test("revalida la estimación y el corte antes del POST", async () => {
  for (const cut of [false, true]) {
    const { remote, adapter, calls } = fixture()
    remote.cut = cut
    remote.amount = cut ? 5000 : 9999
    await expect(adapter.place(order)).rejects.toThrow(cut ? "kill_switch" : "max_order_ars")
    expect(calls.at(-1)?.path).toBe("/broker/orders/estimate")
  }
})
test("paper con auth, estimate, status y cancel solo con fake", async () => {
  const { adapter, env, log, calls } = fixture()
  delete env.IOL_ACCESS_TOKEN
  env.IOL_USERNAME = "fake-user"
  env.IOL_PASSWORD = "fake-password"
  const { id } = await adapter.place(order)
  expect(calls[0].path).toBe("/auth/token")
  expect(calls.at(-1)?.path).toBe("/broker/orders")
  expect(calls.at(-1)?.init.headers).toMatchObject({ Authorization: "Bearer fake-secret" })
  expect(calls.at(-1)?.init.body).toEqual(calls.at(-2)?.init.body)
  expect(log[0]).toMatchObject({ cost: { amount: 5000, fees: 4, assumedFees: 2.5 } })
  expect((await adapter.status(id)).status).toBe("pending")
  expect((await adapter.cancel(id)).status).toBe("cancelled")
  expect(calls.at(-1)?.init.method).toBe("DELETE")
  expect(JSON.stringify(log)).not.toContain("fake-")
})
test("sim mantiene posición y permite cancelar límites pendientes", async () => {
  const { adapter, calls } = fixture("sim")
  expect((await adapter.place(order)).status).toBe("completed")
  const pending = await adapter.place({ ...order, price: 1 })
  expect((await adapter.cancel(pending.id)).status).toBe("cancelled")
  expect((await adapter.place({ ...order, side: "sell", price: 1 })).status).toBe("completed")
  await expect(adapter.place({ ...order, side: "sell", price: 1 })).rejects.toThrow("tenencia")
  expect(calls).toHaveLength(0)
})
