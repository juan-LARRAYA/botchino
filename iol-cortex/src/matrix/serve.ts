import { mkdirSync, writeFileSync } from "node:fs"
import { build } from "./cli"
import { key } from "./signals"
import { addSymbol, assign, createConnection, setEnabled } from "./operate"
import { compareVersions, evaluateStrategy, loadRegistry } from "../lab"
import { existsSync } from "node:fs"
import { parse } from "yaml"
import { readFileSync } from "node:fs"
import { setProfile } from "../capital/allocate"

const connection = createConnection()
// Una sola UI: Laboratorio (3421) y Oficina (3420) corren dentro de este proceso si sus puertos están libres.
async function free(port: number) {
  return fetch("http://127.0.0.1:" + port + "/", { signal: AbortSignal.timeout(800) }).then(() => false, () => true)
}
if (!process.env.MONITOR_SOLO) {
  if (await free(3421)) await import("../lab/server").catch((e) => console.error("Laboratorio:", e.message))
  if (await free(3420)) await import("../office/server").catch((e) => console.error("Oficina:", e.message))
}
const lab = process.env.LAB_URL ?? "http://127.0.0.1:3421"
const desk = process.env.DESK_URL ?? "http://127.0.0.1:3418"
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } })
function local(request: Request, url: URL) {
  const origin = request.headers.get("origin")
  return ["127.0.0.1", "localhost"].includes(url.hostname) && (!origin || origin === url.origin)
}
async function body(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return null
  return request.json().catch(() => null)
}
function regenerate() {
  const result = build()
  mkdirSync("out", { recursive: true })
  writeFileSync("out/matrix.json", JSON.stringify(result))
  return result
}
// En modo Operar: solo fills de la última vela de estrategias activas en papeles elegibles.
async function operate() {
  if (!connection.state().ready) return
  const result = regenerate()
  const signals = result.cells.flatMap((c) => {
    const last = result.series[key(c)]?.at(-1)?.time
    if (!c.eligible || c.status !== "active") return []
    return c.fills
      .filter((f) => f.time === last)
      .map((f) => ({ time: f.time, strategyId: c.strategyId, symbol: c.symbol, side: f.side, price: f.price }))
  })
  await connection.route(signals)
  await connection.refresh()
}
setInterval(() => operate().catch(() => {}), 60_000)
async function forward(target: string, init?: RequestInit) {
  try {
    const res = await fetch(target, { ...init, signal: AbortSignal.timeout(init?.method === "POST" ? 120_000 : 10_000) })
    const text = await res.text()
    return new Response(text, { status: res.status, headers: { "Content-Type": "application/json" } })
  } catch {
    return json({ error: "no disponible" }, 503)
  }
}

const assets = new Map([
  ["/", "src/desk/matrix.html"],
  ["/matrix.html", "src/desk/matrix.html"],
  ["/matrix.js", "src/desk/matrix.js"],
  ["/desk.css", "src/desk/desk.css"],
  ["/charts.js", "node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js"],
  ["/matrix.json", "out/matrix.json"],
])
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 3419),
  maxRequestBodySize: 16384,
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname.startsWith("/api/") && request.method === "POST" && !local(request, url))
      return new Response(null, { status: 403 })
    if (url.pathname === "/api/registry" && request.method === "GET") {
      try {
        return json(loadRegistry(undefined, false))
      } catch (e) {
        return json([])
      }
    }
    if (url.pathname === "/api/universe/add" && request.method === "POST") {
      const b = await body(request)
      if (!b || typeof b.symbol !== "string" || typeof b.market !== "string") return new Response(null, { status: 400 })
      try {
        const added = addSymbol(b.symbol, b.market)
        const st = connection.state()
        regenerate()
        return json({
          ...added,
          status: "candidate",
          data: st.mode === "operate" && st.ready ? "sesión IOL: el adaptador no expone históricos, pendiente de datos" : "pendiente de datos",
        })
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : "Error" }, 400)
      }
    }
    if (url.pathname === "/api/assign" && request.method === "POST") {
      const b = await body(request)
      if (!b || typeof b.strategyId !== "string" || typeof b.symbol !== "string" || typeof b.on !== "boolean")
        return new Response(null, { status: 400 })
      try {
        const universe = (parse(readFileSync("config/universe.yaml", "utf8")).symbols as { symbol: string }[]).map((p) => p.symbol)
        const symbols = assign(b.strategyId, b.symbol, b.on, universe)
        regenerate()
        return json({ strategyId: b.strategyId, symbols })
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : "Error" }, 400)
      }
    }
    if (url.pathname === "/api/compare" && request.method === "POST") {
      const b = await body(request)
      if (!b || typeof b.strategyId !== "string" || typeof b.symbol !== "string") return new Response(null, { status: 400 })
      try {
        return json(compareVersions({ strategyId: b.strategyId, symbol: b.symbol, from: b.from || undefined, to: b.to || undefined, timeframe: b.timeframe ?? "1d", last: 4 }))
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : "Error" }, 400)
      }
    }
    if (url.pathname === "/api/versions" && request.method === "GET") {
      try {
        const reg = loadRegistry(undefined, false)
        return json(reg.map((s) => ({ id: s.id, symbols: s.symbols, versions: s.versions.map((v) => ({ version: v.version, status: v.status })) })))
      } catch {
        return json([])
      }
    }
    if (url.pathname === "/api/risk" && request.method === "POST") {
      const b = await body(request)
      if (!b || typeof b.profile !== "string") return new Response(null, { status: 400 })
      try {
        setProfile(b.profile)
        const result = regenerate()
        return json(result.capital)
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : "Error" }, 400)
      }
    }
    if (url.pathname === "/api/connection" && request.method === "GET") return json(connection.state())
    if (url.pathname === "/api/connection" && request.method === "POST") {
      const b = await body(request)
      if (!b) return new Response(null, { status: 400 })
      try {
        if (b.action === "connect") await connection.connect(b)
        else if (b.action === "disconnect") connection.disconnect()
        else if (b.action === "confirm") connection.confirm(!!b.value)
        else if (b.action === "kill") connection.kill(!!b.value)
        else if (b.action === "tick") await operate()
        else return new Response(null, { status: 400 })
        return json(connection.state())
      } catch (e) {
        return json({ ...connection.state(), error: e instanceof Error ? e.message : "Error" }, 400)
      }
    }
    if (url.pathname === "/api/strategy" && request.method === "POST") {
      const b = await body(request)
      if (!b || typeof b.id !== "string" || typeof b.enabled !== "boolean") return new Response(null, { status: 400 })
      try {
        setEnabled(b.id, b.enabled)
        regenerate()
        return json({ id: b.id, enabled: b.enabled })
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : "Error" }, 400)
      }
    }
    if (url.pathname === "/api/evaluate" && request.method === "POST") {
      const b = await body(request)
      if (!b || typeof b.strategyId !== "string" || typeof b.symbol !== "string")
        return new Response(null, { status: 400 })
      const input = { strategyId: b.strategyId, version: b.version, symbol: b.symbol, from: b.from, to: b.to, timeframe: b.timeframe }
      const res = await forward(lab + "/api/evaluate_strategy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      })
      const gates = parse(readFileSync("config/governance.yaml", "utf8"))
      if (res.status !== 503) {
        const data = await res.json().catch(() => null)
        return json({ source: "laboratorio", gates, ...data }, res.ok ? 200 : res.status)
      }
      try {
        return json({ source: "local", gates, ...evaluateStrategy(input) })
      } catch (e) {
        return json({ ok: false, error: e instanceof Error ? e.message : "Error", gates }, 400)
      }
    }
    if (url.pathname === "/api/improve" && request.method === "POST") {
      const b = await body(request)
      const res = await forward(desk + "/api/improve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(b),
      })
      if (![404, 405, 503].includes(res.status)) return res
      // Mesa sin la ruta: se corre el mismo motor (src/learning/improve) en este proceso.
      try {
        const { improve } = await import("../learning/improve")
        const report = await improve({ strategyId: b.strategyId, symbol: b.symbol, from: b.from, to: b.to, timeframe: b.timeframe, iterations: Number(b.iterations), steer: b.steer ?? "" })
        return json({ ...report, source: "local" })
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : "Error" }, 400)
      }
    }
    if (/^\/api\/improve\/[\w-]+$/.test(url.pathname) && request.method === "GET") {
      const res = await forward(desk + url.pathname)
      if (res.ok) return res
      const { readRun } = await import("../learning/improve")
      const run = readRun(url.pathname.split("/").pop()!)
      return run ? json(run) : new Response(null, { status: 404 })
    }
    if (url.pathname === "/api/approve" && request.method === "POST")
      return forward(desk + "/api/improve/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(await body(request)) })
    if (url.pathname === "/api/selection" && request.method === "POST") {
      const origin = request.headers.get("origin")
      if (!["127.0.0.1", "localhost"].includes(url.hostname) || (origin && origin !== url.origin))
        return new Response(null, { status: 403 })
      if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
        return new Response(null, { status: 415 })
      const body = await request.json().catch(() => null)
      if (
        !body ||
        !["manual", "auto"].includes(body.mode) ||
        (body.symbols !== undefined && !Array.isArray(body.symbols))
      )
        return new Response(null, { status: 400 })
      const result = build({ mode: body.mode, symbols: body.symbols })
      const { mode, symbols } = result.universe.selection
      const valid = new Set(result.universe.symbols.flatMap((p) => [p.symbol, key(p)]))
      if (!symbols.every((symbol) => valid.has(symbol))) return new Response(null, { status: 400 })
      mkdirSync("out", { recursive: true })
      writeFileSync("out/selection.json", JSON.stringify({ mode, symbols }))
      writeFileSync("out/matrix.json", JSON.stringify(result))
      return Response.json({ mode, symbols })
    }
    const path = assets.get(url.pathname)
    if (!path || request.method !== "GET") return new Response(null, { status: 404 })
    const file = Bun.file(import.meta.dir + "/../../" + path)
    if (!(await file.exists())) return new Response("Ejecutá bun run matrix", { status: 404 })
    return new Response(file, { headers: { "Cache-Control": "no-store" } })
  },
})
console.log("Monitor · " + server.url)
