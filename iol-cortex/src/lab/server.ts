import { join } from "node:path"
import { compareVersions, evaluateStrategy, type EvaluateInput } from "./backtest"
import { listSymbols, root } from "./data"
import { loadRegistry } from "./registry"
import { evaluateStrategyTool } from "./tool"

const port = Number(process.env.PORT ?? 3421)
const dir = import.meta.dir
const files: Record<string, [string, string]> = {
  "/": [join(dir, "index.html"), "text/html; charset=utf-8"],
  "/lab.js": [join(dir, "lab.js"), "text/javascript; charset=utf-8"],
  "/lab.css": [join(dir, "lab.css"), "text/css; charset=utf-8"],
  "/vendor/lightweight-charts.js": [
    join(root, "node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js"),
    "text/javascript; charset=utf-8",
  ],
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } })

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(req) {
    const url = new URL(req.url)
    const q = Object.fromEntries(url.searchParams)
    try {
      const f = files[url.pathname]
      if (f && req.method === "GET") return new Response(Bun.file(f[0]), { headers: { "content-type": f[1], "cache-control": "no-store" } })
      if (url.pathname === "/api/strategies") return json(loadRegistry())
      if (url.pathname === "/api/symbols") return json({ "1d": listSymbols("1d"), "1m": listSymbols("1m") })
      if (url.pathname === "/api/tool") return json({ ...evaluateStrategyTool, handler: undefined })
      if (url.pathname === "/api/evaluate_strategy") {
        const input = (req.method === "POST" ? await req.json() : { ...q, timeframe: q.timeframe ?? q.tf }) as EvaluateInput
        if (!input?.strategyId || !input?.symbol) return json({ ok: false, error: "strategyId y symbol son obligatorios" }, 400)
        return json(evaluateStrategy(input))
      }
      if (url.pathname === "/api/compare") {
        const body = req.method === "POST" ? await req.json() : q
        return json(
          compareVersions({
            strategyId: body.strategyId,
            symbol: body.symbol,
            from: body.from || undefined,
            to: body.to || undefined,
            timeframe: body.timeframe ?? body.tf ?? "1d",
            last: body.last ? Number(body.last) : undefined,
            versions: body.versions ? String(body.versions).split(",") : undefined,
            selected: body.selected || undefined,
          }),
        )
      }
      return new Response("No encontrado", { status: 404 })
    } catch (e) {
      return json({ ok: false, error: (e as Error).message }, 400)
    }
  },
})
console.log("Laboratorio de estrategias en http://" + server.hostname + ":" + server.port)
