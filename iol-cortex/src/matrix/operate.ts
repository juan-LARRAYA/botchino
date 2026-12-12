import { copyFileSync, readFileSync, writeFileSync } from "node:fs"
import { parseDocument } from "yaml"
import { createExecutionAdapter, type ExecutionAdapter, type Order } from "../execution/adapter"
import { loadConfig, today, type Config, type Env } from "../execution/config"
import { paper, type Transport } from "../execution/paper"

// Credenciales solo en memoria de este proceso: nunca se escriben, loguean ni devuelven.
type Secret = { username?: string; password?: string; token?: string; openEquity: number }
type Row = {
  at: string
  strategyId: string
  symbol: string
  side: "buy" | "sell"
  quantity: number
  type: "limit"
  price: number
  status: string
  id?: string
  estimate?: number
  fees?: number
  reason?: string
}
type Mode = "sim" | "operate"
type Verification = "none" | "confirmed" | "unconfirmed" | "failed"

export function createConnection(opts: { fetch?: Transport; config?: () => Config } = {}) {
  let mode: Mode = "sim"
  let secret: Secret | null = null
  let dryRun = false
  let verification: Verification = "none"
  let detail = ""
  let confirmed = false
  let killed = false
  let adapter: ExecutionAdapter | null = null
  const orders: Row[] = []
  const seen = new Set<string>()
  const base = () => (opts.config ?? loadConfig)()
  const env = (): Env =>
    secret
      ? {
          IOL_ENV: "simulator",
          IOL_ACCESS_TOKEN: secret.token,
          IOL_USERNAME: secret.username,
          IOL_PASSWORD: secret.password,
          IOL_OPEN_DATE: today(),
          IOL_OPEN_EQUITY_ARS: String(secret.openEquity),
        }
      : {}
  const config = (): Config => {
    const c = base()
    return { ...c, mode: dryRun ? "dry-run" : "iol-paper", kill_switch: c.kill_switch || killed }
  }
  const ready = () => mode === "operate" && !!adapter && (dryRun || verification === "confirmed" || confirmed)

  async function connect(input: {
    username?: string
    password?: string
    token?: string
    openEquity?: number
    dryRun?: boolean
  }) {
    const s: Secret = {
      username: input.username?.trim() || undefined,
      password: input.password || undefined,
      token: input.token?.trim() || undefined,
      openEquity: Number(input.openEquity),
    }
    dryRun = !!input.dryRun
    if (!dryRun && !(s.token || (s.username && s.password))) throw Error("Faltan usuario y contraseña o token")
    if (!dryRun && !(s.openEquity > 0)) throw Error("Falta el patrimonio de apertura en ARS")
    secret = s
    confirmed = false
    mode = "operate"
    adapter = createExecutionAdapter({ config, env: env(), fetch: opts.fetch, log: () => {} })
    if (dryRun) {
      verification = "confirmed"
      detail = "Prueba sin red (dry-run): ninguna orden sale del proceso"
      return
    }
    // Verificación de solo lectura: login + saldos + señal de entorno del adaptador.
    try {
      await paper(base().base_url, env(), opts.fetch ?? fetch)
      verification = "confirmed"
      detail = "IOL confirmó el entorno simulador"
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error"
      verification = msg.includes("simulador") ? "unconfirmed" : "failed"
      detail =
        verification === "unconfirmed"
          ? "Login OK, pero IOL no informa que sea el simulador"
          : "No se pudo verificar: " + msg.replace(/Bearer\s+\S+/g, "Bearer ***")
    }
  }
  function disconnect() {
    mode = "sim"
    secret = null
    adapter = null
    confirmed = false
    verification = "none"
    detail = ""
    dryRun = false
  }
  function mask(v?: string) {
    return v ? v.slice(0, 2) + "•".repeat(Math.max(3, v.length - 2)) : null
  }
  function state() {
    const c = base()
    return {
      mode,
      dryRun,
      verification,
      detail,
      confirmed,
      ready: ready(),
      killed: killed || c.kill_switch,
      user: secret ? (mask(secret.username) ?? (secret.token ? "token " + mask(secret.token) : null)) : null,
      limits: {
        max_order_ars: c.max_order_ars,
        max_position_pct: c.max_position_pct,
        max_daily_loss_ars: c.max_daily_loss_ars,
        allowed_symbols: c.allowed_symbols,
        account: c.account,
      },
      orders: orders.slice(-60),
    }
  }

  // Convierte señales nuevas de estrategias activas en órdenes límite (estimate antes de place).
  async function route(
    signals: { time: number; strategyId: string; symbol: string; side: "buy" | "sell"; price: number }[],
  ) {
    if (!ready() || killed) return []
    const placed: Row[] = []
    for (const s of signals) {
      const id = s.strategyId + ":" + s.symbol + ":" + s.time + ":" + s.side
      if (seen.has(id)) continue
      seen.add(id)
      const c = config()
      const price = Math.round(s.price * 100) / 100
      const quantity = Math.floor(c.max_order_ars / 1.01 / price)
      const row: Row = {
        at: new Date().toISOString(),
        strategyId: s.strategyId,
        symbol: s.symbol,
        side: s.side,
        quantity,
        type: "limit",
        price,
        status: "rechazada",
      }
      orders.push(row)
      placed.push(row)
      if (quantity < 1) {
        row.reason = "max_order_ars no alcanza 1 u."
        continue
      }
      const order: Order = { symbol: s.symbol, side: s.side, quantity, type: "limit", price }
      try {
        const cost = await adapter!.estimate(order)
        row.estimate = cost.amount
        row.fees = cost.fees
        const receipt = await adapter!.place(order)
        row.id = receipt.id
        row.status = receipt.status
      } catch (e) {
        row.reason = e instanceof Error ? e.message : "Error"
      }
    }
    return placed
  }
  async function refresh() {
    if (!adapter || dryRun) return
    for (const o of orders) {
      if (!o.id || ["cancelled", "completed", "dry-run"].includes(o.status)) continue
      try {
        o.status = (await adapter.status(o.id)).status
      } catch {}
    }
  }
  return {
    connect,
    disconnect,
    state,
    route,
    refresh,
    confirm(v: boolean) {
      if (verification === "unconfirmed") confirmed = v
    },
    kill(v: boolean) {
      killed = v
    },
  }
}

// Activar o desactivar una estrategia en config/strategies.yaml, con backup .bak.
export function setEnabled(id: string, enabled: boolean, path = "config/strategies.yaml") {
  const text = readFileSync(path, "utf8")
  const doc = parseDocument(text)
  const list = doc.get("strategies") as { items: { get(k: string): unknown; set(k: string, v: unknown): void }[] }
  const item = list?.items?.find((s) => s.get("id") === id)
  if (!item) throw Error("Estrategia desconocida")
  copyFileSync(path, path + ".bak")
  item.set("enabled", enabled)
  writeFileSync(path, doc.toString({ flowCollectionPadding: true }))
}

// Agrega un papel como candidate en config/universe.yaml, con backup .bak.
export function addSymbol(symbol: string, market: string, path = "config/universe.yaml") {
  const sym = symbol.trim().toUpperCase()
  const mkt = market.trim().toUpperCase()
  if (!/^[A-Z0-9.]{1,12}$/.test(sym) || !/^[A-Z]{2,10}$/.test(mkt)) throw Error("Símbolo o mercado inválido")
  const doc = parseDocument(readFileSync(path, "utf8"))
  const list = doc.get("symbols") as { items: { get(k: string): unknown }[]; add(v: unknown): void }
  if (list.items.some((p) => p.get("symbol") === sym && p.get("market") === mkt)) throw Error("Ya está en el universo")
  copyFileSync(path, path + ".bak")
  const item = doc.createNode({ market: mkt, symbol: sym, status: "candidate", added: today(), file: "data/market/" + today() + "/" + sym + ".intraday.csv" })
  ;(item as { flow?: boolean }).flow = true
  list.add(item)
  writeFileSync(path, doc.toString({ flowCollectionPadding: true }))
  return { symbol: sym, market: mkt }
}

// Activa o quita una estrategia sobre un papel: reescribe applies_to.symbols como lista explícita.
export function assign(id: string, symbol: string, on: boolean, universe: string[], path = "config/strategies.yaml") {
  const doc = parseDocument(readFileSync(path, "utf8"))
  const list = doc.get("strategies") as { items: { get(k: string): unknown; setIn(p: unknown[], v: unknown): void; getIn(p: unknown[]): unknown }[] }
  const item = list.items.find((s) => s.get("id") === id)
  if (!item) throw Error("Estrategia desconocida")
  const raw = (item.getIn(["applies_to", "symbols"]) as { toJSON?: () => unknown } | string)
  const current = typeof raw === "string" ? raw : (raw as { toJSON(): string[] }).toJSON()
  const exclude = ((item.getIn(["applies_to", "exclude"]) as { toJSON(): string[] })?.toJSON?.() ?? []) as string[]
  const set = new Set<string>((current === "*" ? universe : (current as string[])).filter((s) => !exclude.includes(s)))
  if (on) set.add(symbol)
  else set.delete(symbol)
  const next = universe.filter((s) => set.has(s)).concat([...set].filter((s) => !universe.includes(s)))
  if (item.get("kind") === "pairs_ratio" && next.length !== 2) throw Error("Pares necesita exactamente 2 papeles")
  copyFileSync(path, path + ".bak")
  const node = doc.createNode(next)
  ;(node as { flow?: boolean }).flow = true
  const ex = doc.createNode([])
  ;(ex as { flow?: boolean }).flow = true
  item.setIn(["applies_to", "symbols"], node)
  item.setIn(["applies_to", "exclude"], ex)
  writeFileSync(path, doc.toString({ flowCollectionPadding: true }))
  return next
}
