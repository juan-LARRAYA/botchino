import { improveResponse } from "./improve"
import { learn } from "../learning/cli"
import { recordDecision, recordRollback } from "../learning/decisions"
const local = (path: string) => Bun.file(`${import.meta.dir}/${path}`)
const assets = new Map([
  ["/", "index.html"],
  ["/desk.css", "desk.css"],
  ["/desk.js", "desk.js"],
  ["/charts.js", "../../node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js"],
])

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 3418),
  async fetch(request) {
    const path = new URL(request.url).pathname
    if (path === "/api/improve" || path.startsWith("/api/improve/")) return improveResponse(request)
    if (path === "/api/decision" || path === "/api/rollback") {
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } })
      const url = new URL(request.url)
      const origin = request.headers.get("origin")
      if (!["127.0.0.1", "localhost"].includes(url.hostname) || (origin && origin !== url.origin))
        return new Response(null, { status: 403 })
      if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
        return new Response(null, { status: 415 })
      const input = await request.json().catch(() => null)
      const directory = import.meta.dir + "/../../out"
      const expected = request.headers.get("if-match")
      if (path === "/api/rollback") {
        if (!input || typeof input.strategyId !== "string") return Response.json({ ok: false }, { status: 400 })
        const current = learn(directory, false)
        if (current.next.id !== input.strategyId || !current.next.predecessorId)
          return Response.json(
            { ok: false, error: "La estrategia no está vigente o carece de versión anterior." },
            { status: 409 },
          )
        if (expected && expected !== current.next.rollbackKey)
          return Response.json({ ok: false, error: "Actualizá el informe." }, { status: 409 })
        const requestInfo = recordRollback(directory, input, current.next.rollbackKey)
        if (!requestInfo)
          return Response.json({ ok: false, error: "Solicitud desactualizada o inválida." }, { status: 409 })
        const { next } = learn(directory)
        return Response.json(
          { ok: true, ...requestInfo, next },
          { status: requestInfo.status === "pending" ? 202 : 200 },
        )
      }
      const ok = recordDecision(directory, input, expected)
      return Response.json({ ok }, { status: ok ? 200 : 400 })
    }
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } })
    if (path === "/botchino") {
      try {
        const { botchinoResponse } = await import("../botchino/route.ts")
        return await botchinoResponse()
      } catch (error) {
        console.warn("BotChino no disponible", error)
        return new Response("BotChino VCA no disponible", { status: 404 })
      }
    }
    if (path === "/api/desk") {
      const report = local("../../out/desk.json")
      const example = !(await report.exists())
      return new Response(example ? local("fixture.json") : report, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Desk-Example": String(example),
        },
      })
    }
    const asset = assets.get(path)
    return asset ? new Response(local(asset)) : new Response(null, { status: 404 })
  },
})
console.log(`Mesa de inversión · ${server.url}`)
