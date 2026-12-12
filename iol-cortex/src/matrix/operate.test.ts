import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parse } from "yaml"
import { createConnection, setEnabled } from "./operate"
import type { Config } from "../execution/config"

const config = (): Config => ({
  mode: "sim",
  account: "simulator",
  base_url: "https://api.iolinversiones.com",
  max_order_ars: 10000,
  max_position_pct: 10,
  max_daily_loss_ars: 2000,
  allowed_symbols: ["GGAL"],
  kill_switch: false,
})
const ok = (data: unknown, meta?: unknown) => new Response(JSON.stringify({ data, error: null, meta }))

test("sin señal de simulador queda sin confirmar, enmascarado y sin enviar órdenes", async () => {
  const calls: string[] = []
  const c = createConnection({
    config,
    fetch: async (url) => {
      calls.push(url)
      if (url.endsWith("/auth/token")) return ok({ access_token: "abc123" })
      return ok({ ars: { currency: "ARS", totals: { t1: 1 }, available: { t1: 1 }, committed: { t1: 0 } } })
    },
  })
  await c.connect({ username: "dueño", password: "secreta", openEquity: 200000 })
  const s = c.state()
  expect(s.verification).toBe("unconfirmed")
  expect(s.ready).toBe(false)
  expect(JSON.stringify(s)).not.toContain("secreta")
  expect(JSON.stringify(s)).not.toContain("abc123")
  expect(await c.route([{ time: 1, strategyId: "R", symbol: "GGAL", side: "buy", price: 5000 }])).toEqual([])
  expect(calls.some((u) => u.includes("/broker/orders"))).toBe(false)
})

test("dry-run: estimate y place sin red, respeta límites y kill switch", async () => {
  const c = createConnection({ config, fetch: async () => Promise.reject(Error("sin red")) })
  await c.connect({ dryRun: true })
  const [row] = await c.route([{ time: 1, strategyId: "R", symbol: "GGAL", side: "buy", price: 5000 }])
  expect(row.status).toBe("dry-run")
  expect(row.quantity * row.price).toBeLessThanOrEqual(10000)
  const [bad] = await c.route([{ time: 2, strategyId: "R", symbol: "YPFD", side: "buy", price: 5000 }])
  expect(bad.reason).toBe("allowed_symbols")
  c.kill(true)
  expect(await c.route([{ time: 3, strategyId: "R", symbol: "GGAL", side: "buy", price: 5000 }])).toEqual([])
})

test("toggle de estrategia escribe enabled con backup", () => {
  const dir = mkdtempSync(join(tmpdir(), "strat-"))
  const path = join(dir, "s.yaml")
  writeFileSync(path, "# nota\nstrategies:\n  - id: A\n    version: 1\n")
  setEnabled("A", false, path)
  expect(parse(readFileSync(path, "utf8")).strategies[0].enabled).toBe(false)
  expect(readFileSync(path, "utf8")).toContain("# nota")
  expect(readFileSync(path + ".bak", "utf8")).not.toContain("enabled")
})
