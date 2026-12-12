// Asistente HTTP: POST /api/assistant/message, GET /api/assistant/tasks/<id>, POST /api/assistant/whatsapp, GET / (chat).
import { join } from "node:path"
import { createConcierge } from "./core"
import { loadConversations } from "./conversations"
import { createWhatsAppBridge, type WaEvent } from "./whatsapp"

const root = join(import.meta.dir, "../..")
const c = createConcierge({ root })
const waEvents: WaEvent[] = []
const wa = createWhatsAppBridge(c.handleMessage, { onEvent: e => { waEvents.push(e); if (waEvents.length > 200) waEvents.shift() } })
if (process.env.CORTEX_WA === "1") wa.start()
const port = Number(process.env.PORT ?? 3422)
// solo otras páginas de esta máquina (el desk) pueden leer o accionar desde un navegador
const local = (origin: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)

Bun.serve({
  hostname: "127.0.0.1", port,
  async fetch(req) {
    const url = new URL(req.url), origin = req.headers.get("origin")
    if (origin && !local(origin)) return new Response("Origen no permitido", { status: 403 })
    const json = (x: unknown, status = 200) => Response.json(x, { status, headers: origin ? { "access-control-allow-origin": origin } : {} })
    if (url.pathname === "/" ) return new Response(Bun.file(join(import.meta.dir, "index.html")))
    if (url.pathname === "/api/assistant/message" && req.method === "POST") {
      const b = await req.json().catch(() => null)
      if (!b || typeof b.userId !== "string" || typeof b.text !== "string") return json({ error: "userId y text requeridos" }, 400)
      return json(await c.handleMessage({ userId: b.userId, channel: b.channel === "whatsapp" ? "whatsapp" : "web", text: b.text }))
    }
    if (url.pathname === "/api/assistant/conversations") return json(loadConversations(root).list())
    if (url.pathname.startsWith("/api/assistant/conversations/")) {
      const id = decodeURIComponent(url.pathname.slice("/api/assistant/conversations/".length)), cv = loadConversations(root), s = cv.summary(id)
      return s ? json({ ...s, thread: cv.thread(id) }) : json({ error: "no existe" }, 404)
    }
    if (url.pathname.startsWith("/api/assistant/tasks/")) {
      const t = c.getTask(decodeURIComponent(url.pathname.split("/").pop()!))
      return t ? json(t) : json({ error: "no existe" }, 404)
    }
    if (url.pathname === "/api/assistant/notify" ) return json({ messages: c.pendingFor(url.searchParams.get("userId") ?? "") })
    if (url.pathname === "/api/assistant/wa/status") return json({ ...wa.state, running: wa.running(), events: waEvents.slice(Number(url.searchParams.get("since") ?? 0)), total: waEvents.length })
    if (url.pathname === "/api/assistant/wa/toggle" && req.method === "POST") { wa.running() ? wa.stop() : wa.start(); return json({ ...wa.state, running: wa.running() }) }
    if (url.pathname === "/api/assistant/whatsapp" && req.method === "POST") {
      const ct = req.headers.get("content-type") ?? ""
      const b: any = ct.includes("json") ? await req.json().catch(() => ({})) : Object.fromEntries(new URLSearchParams(await req.text()))
      const from = String(b.from ?? b.From ?? "").replace(/^whatsapp:/, "")
      const text = String(b.body ?? b.Body ?? "")
      if (!from) return json({ error: "from requerido" }, 400)
      const r = await c.handleMessage({ userId: "wa:" + from, channel: "whatsapp", text })
      return json({ to: from, text: r.reply, taskId: r.taskId })
    }
    return new Response("Not found", { status: 404 })
  },
})
console.log(`Asistente en http://127.0.0.1:${port}`)
