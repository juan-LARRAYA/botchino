import { improve, readRun } from "../learning/improve"
import { loadRegistry, listSymbols } from "../lab"

export function improveOptions() {
  return {
    strategies: loadRegistry(undefined, false).map((s) => ({ id: s.id, name: s.name, symbols: s.symbols })),
    symbols: { "1d": listSymbols("1d"), "1m": listSymbols("1m") },
  }
}
export async function improveResponse(request: Request, base?: string) {
  const url = new URL(request.url)
  const origin = request.headers.get("origin")
  const office = "http://127.0.0.1:3419"
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || (origin && origin !== url.origin && origin !== office))
    return new Response(null, { status: 403 })
  const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" })
  if (origin === office) {
    headers.set("Access-Control-Allow-Origin", office)
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    headers.set("Access-Control-Allow-Headers", "Content-Type")
  }
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers })
  try {
    if (request.method === "GET") {
      if (url.pathname === "/api/improve") return json(improveOptions())
      const report = readRun(url.pathname.slice("/api/improve/".length), base)
      return report ? json(report) : json({ error: "Corrida inexistente" }, 404)
    }
    if (request.method !== "POST" || url.pathname !== "/api/improve") return json({ error: "Método inválido" }, 405)
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
      return json({ error: "Usá JSON" }, 415)
    const input = await request.json()
    return json(await improve(input, base))
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "No se pudo procesar la mejora." }, 400)
  }
}
