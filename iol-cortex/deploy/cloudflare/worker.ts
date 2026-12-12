// IOL Cortex en Cloudflare Workers. Todo bajo /cortex. Estáticos en Workers Static Assets; estado vivo en el
// Durable Object LiveRoom (replay + agentes + asistente + puente WhatsApp por alarm). Sin órdenes reales.
import { DurableObject } from "cloudflare:workers"
import replayData from "./data/replay.json"
import labData from "./data/lab.json"
import convFixture from "./data/convlog.json"
import quotesFile from "../../data/market/2026-12-12/quotes.json"
import { createReplay, anthropicAsk, type ReplayData } from "../../src/cloud/replay"
import { createAssistant } from "../../src/cloud/assistant"
import { group, type LogLine } from "../../src/concierge/conversations"

type Env = { ASSETS: Fetcher; LIVE: DurableObjectNamespace<LiveRoom>; ANTHROPIC_API_KEY?: string; AGENTE_TOKEN?: string; BOTCHINO_URL?: string; CORTEX_ADMIN_TOKEN?: string }
const json = (x: unknown, status = 200) => Response.json(x, { status, headers: { "cache-control": "no-store" } })
const quotes = Object.fromEntries(((quotesFile as any).quotes ?? []).map((q: any) => [q.symbol, q]))
// Cambiar ROOM al redeployar fuerza una instancia nueva del DO (las viejas con SSE abiertos tardan en reciclarse).
const ROOM = "main-v6"
const PAGES: Record<string, string> = { "/cortex": "/cortex/index.html", "/cortex/": "/cortex/index.html", "/cortex/live": "/cortex/live.html", "/cortex/asistente": "/cortex/asistente.html" }

// Resumen por estrategia de la sesión completa, con y sin gate de costo (de los datos causales empaquetados).
const SUMMARY = (() => {
  const d = replayData as any
  const side = (mode: "gate" | "shadow") => d.strategies.map((id: string) => {
    const cells = d.cells.filter((c: any) => c.strategyId === id)
    const net = cells.reduce((a: number, c: any) => { const eq = mode === "gate" ? c.equity : c.shadow.equity; return a + ((eq.at(-1)?.value ?? c.capital) - c.capital) }, 0)
    const sells = d[mode].fills.filter((f: any) => f.strategyId === id && f.side === "sell")
    const wins = sells.filter((f: any) => (f.pnl ?? 0) > 0).length
    const blocked = d[mode].events.filter((e: any) => e.strategyId === id && e.type === "Costo").length
    const trades = d[mode].fills.filter((f: any) => f.strategyId === id).length
    const verdict = trades === 0 && blocked > 0 ? "bloqueada por costo" : trades === 0 ? "sin señales" : net > 0 ? "gana" : "pierde"
    return { strategyId: id, net: Math.round(net * 100) / 100, trades, closed: sells.length, winRate: sells.length ? Math.round((wins / sells.length) * 100) : null, blocked, verdict }
  })
  return { gate: side("gate"), shadow: side("shadow") }
})()

function admin(req: Request, env: Env) {
  const tok = env.CORTEX_ADMIN_TOKEN?.trim()
  if (!tok) return false
  const h = req.headers.get("x-cortex-token") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "")?.trim()
  const c = /(?:^|;\s*)cortex_admin=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1]
  return h === tok || (c ? decodeURIComponent(c).trim() === tok : false)
}
// Lecturas y acciones con datos de terceros o que gastan créditos: también piden token.
const privada = (path: string) => path.startsWith("/cortex/api/assistant/conversations") || path.startsWith("/cortex/api/assistant/wa/") || path === "/cortex/api/live/agents/test"
// Escrituras que requieren token: reset, toggles (gate/agentes), WhatsApp.
function needsAdmin(path: string, body: any) {
  if (path === "/cortex/api/reset" || path.startsWith("/cortex/api/assistant/wa/")) return true
  if (path === "/cortex/api/live/control") return ["gate", "agents", "reset"].includes(String(body?.action))
  return false
}
const LOGIN = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>Cortex admin</title>
<body style="font-family:system-ui;max-width:360px;margin:15vh auto;padding:16px"><h2>IOL Cortex · admin</h2>
<form method=post><input name=token type=password placeholder="CORTEX_ADMIN_TOKEN" style="width:100%;padding:8px"><button style="margin-top:8px;padding:8px 16px">Entrar</button></form>`

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url), p = url.pathname
    if (p === "/" ) return Response.redirect(url.origin + "/cortex/", 302)
    if (p === "/health" || p === "/cortex/health") return json({ ok: true })
    if (p === "/cortex/login") {
      if (req.method === "GET") return new Response(LOGIN, { headers: { "content-type": "text/html; charset=utf-8" } })
      const f = await req.formData().catch(() => null), t = String(f?.get("token") ?? "")
      if (!env.CORTEX_ADMIN_TOKEN || t.trim() !== env.CORTEX_ADMIN_TOKEN.trim()) return new Response("Token inválido", { status: 401 })
      return new Response(null, { status: 303, headers: { location: "/cortex/", "set-cookie": `cortex_admin=${encodeURIComponent(t)}; Path=/cortex; HttpOnly; Secure; SameSite=Strict; Max-Age=86400` } })
    }
    if (p.startsWith("/cortex/api/")) {
      let body: any = null
      if (req.method === "POST") { const txt = await req.text(); if (txt.length > 16384) return json({ error: "muy grande" }, 413); try { body = txt ? JSON.parse(txt) : null } catch { body = null } }
      if ((privada(p) || (req.method === "POST" && needsAdmin(p, body))) && !admin(req, env)) return json({ error: "requiere CORTEX_ADMIN_TOKEN (header x-cortex-token o /cortex/login)" }, 401)
      if (p === "/cortex/api/live/history") {
        const s = url.searchParams.get("symbol") ?? "GGAL"
        return json((replayData as any).daily[s] ?? [])
      }
      if (p === "/cortex/api/strategies/summary") return json(SUMMARY)
      if (p === "/cortex/api/connection") return json({ mode: "sim", dryRun: true, note: "Nube: ejecución en simulación, sin órdenes reales." })
      if (p === "/cortex/api/registry" || p === "/cortex/api/versions") return json([])
      const stub = env.LIVE.get(env.LIVE.idFromName(ROOM))
      return stub.fetch(new Request(url.toString(), { method: req.method, headers: req.headers, body: req.method === "POST" ? JSON.stringify(body) : undefined }))
    }
    const mapped = PAGES[p]
    if (mapped) return env.ASSETS.fetch(new Request(url.origin + mapped, req))
    if (p.startsWith("/cortex/")) return env.ASSETS.fetch(req)
    return new Response("Not found", { status: 404 })
  },
}

export class LiveRoom extends DurableObject<Env> {
  replay: ReturnType<typeof createReplay>
  assistant: ReturnType<typeof createAssistant>
  wa = { on: false, status: "apagado" as string, error: undefined as string | undefined, lastPollAt: undefined as string | undefined, handled: 0 }
  waEvents: { at: string; dir: "in" | "out"; text: string }[] = []
  seen = new Set<string>()
  convLog: LogLine[] = [...(convFixture as LogLine[])]
  rpcId = 0

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const day = () => "calls:" + new Date().toISOString().slice(0, 10)
    this.replay = createReplay(replayData as unknown as ReplayData, {
      ask: env.ANTHROPIC_API_KEY ? anthropicAsk(env.ANTHROPIC_API_KEY.trim()) : null,
      hint: "falta el secreto ANTHROPIC_API_KEY",
      lab: labData as any,
      budget: {
        day: async () => (await ctx.storage.get<number>(day())) ?? 0,
        spend: async () => { await ctx.storage.put(day(), ((await ctx.storage.get<number>(day())) ?? 0) + 1) },
      },
    })
    this.assistant = createAssistant(quotes, () => this.replay.info())
    // Arranca en OFF siempre: el local en 3422 también escucha y respondería dos veces.
    ctx.blockConcurrencyWhile(async () => {
      const on = await ctx.storage.get<boolean>("wa_on")
      if (on === undefined) await ctx.storage.put("wa_on", false)
      this.wa.on = !!on; this.wa.status = on ? "escuchando" : "apagado"
    })
  }

  async handle(m: { userId: string; channel: "web" | "whatsapp"; text: string; name?: string }) {
    const t0 = Date.now(), r = await this.assistant(m)
    this.convLog.push({ at: new Date().toISOString(), type: "message", userId: m.userId, channel: m.channel, text: m.text, reply: r.reply, name: m.name, ms: Date.now() - t0, actions: r.actions })
    if (this.convLog.length > 2000) this.convLog.splice(0, 500)
    return r
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url), p = url.pathname.replace(/^\/cortex/, "")
    const body: any = req.method === "POST" ? await req.json().catch(() => null) : null
    if (p === "/api/live/stream") {
      const enc = new TextEncoder()
      let off = () => {}, ping: any
      const stream = new ReadableStream({
        start: (ctrl) => {
          off = this.replay.subscribe((e) => { try { ctrl.enqueue(enc.encode("data: " + JSON.stringify(e) + "\n\n")) } catch { off() } })
          ctrl.enqueue(enc.encode("retry: 2000\n\n"))
          ping = setInterval(() => { try { ctrl.enqueue(enc.encode("event: ping\ndata: 1\n\n")) } catch { off(); clearInterval(ping) } }, 10000)
          req.signal.addEventListener("abort", () => { off(); clearInterval(ping); try { ctrl.close() } catch {} })
        },
        cancel: () => { off(); clearInterval(ping) },
      })
      return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } })
    }
    if (p === "/api/live/status") return json(await this.replay.status())
    if (p === "/api/live/control" && req.method === "POST") {
      try { return json(this.replay.control(String(body?.action), body?.value)) } catch (e) { return json({ error: (e as Error).message }, 400) }
    }
    if (p === "/api/live/agents/test" && req.method === "POST") { await this.replay.wake("prueba manual"); return json(await this.replay.status()) }
    if (p === "/api/live/proposals") return json(this.replay.proposals())
    if (p.startsWith("/api/live/strategy/")) return json({ error: "Crear estrategias no está disponible en la nube (sólo local)." }, 501)
    if (p === "/api/reset" && req.method === "POST") { this.replay.control("reset"); return json({ ok: true }) }
    if (p === "/api/assistant/message" && req.method === "POST") {
      if (!body || typeof body.userId !== "string" || typeof body.text !== "string") return json({ error: "userId y text requeridos" }, 400)
      return json(await this.handle({ userId: body.userId.slice(0, 80), channel: body.channel === "whatsapp" ? "whatsapp" : "web", text: body.text.slice(0, 2000) }))
    }
    if (p === "/api/assistant/notify") return json({ messages: [] })
    if (p === "/api/assistant/conversations") return json(group(this.convLog).list())
    if (p.startsWith("/api/assistant/conversations/")) {
      const id = decodeURIComponent(p.slice("/api/assistant/conversations/".length)), g = group(this.convLog), s = g.summary(id)
      return s ? json({ ...s, thread: g.thread(id) }) : json({ error: "no existe" }, 404)
    }
    if (p === "/api/assistant/wa/status") return json({ ...this.wa, running: this.wa.on, events: this.waEvents.slice(Number(url.searchParams.get("since") ?? 0)), total: this.waEvents.length })
    if (p === "/api/assistant/wa/toggle" && req.method === "POST") {
      this.wa.on = typeof body?.on === "boolean" ? body.on : !this.wa.on
      this.wa.status = this.wa.on ? "escuchando" : "apagado"
      await this.ctx.storage.put("wa_on", this.wa.on)
      if (this.wa.on) await this.ctx.storage.setAlarm(Date.now() + 100); else await this.ctx.storage.deleteAlarm()
      return json({ ...this.wa, running: this.wa.on })
    }
    return json({ error: "no disponible en la nube" }, 404)
  }

  async call(name: string, args: Record<string, unknown>) {
    if (!this.env.AGENTE_TOKEN) throw new Error("falta el secreto AGENTE_TOKEN")
    const base = (this.env.BOTCHINO_URL ?? "https://bochino.vercel.app").replace(/\/$/, "")
    const r = await fetch(base + "/api/mcp", { method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + this.env.AGENTE_TOKEN },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.rpcId, method: "tools/call", params: { name, arguments: args } }) })
    if (!r.ok) throw new Error(`MCP HTTP ${r.status}`)
    const raw = await r.text()
    const j: any = JSON.parse(raw.startsWith("{") ? raw : (raw.match(/data: (\{.*\})/)?.[1] ?? "{}"))
    const text = j.result?.content?.[0]?.text ?? ""
    if (j.error || j.result?.isError) throw new Error(String(j.error?.message ?? text).replace(/Bearer\s+\S+/g, "Bearer ***").slice(0, 200))
    return text
  }

  async alarm() {
    if (!(await this.ctx.storage.get("wa_on"))) { this.wa.on = false; this.wa.status = "apagado"; return }
    this.wa.on = true
    const ev = (dir: "in" | "out", text: string) => { this.waEvents.push({ at: new Date().toISOString(), dir, text }); if (this.waEvents.length > 200) this.waEvents.shift() }
    try {
      const msgs: any[] = JSON.parse((await this.call("leer_whatsapp", {})) || "[]")
      this.wa.status = "escuchando"; this.wa.error = undefined; this.wa.lastPollAt = new Date().toISOString()
      for (const m of msgs) {
        if (this.seen.has(m.id)) continue
        this.seen.add(m.id); ev("in", m.texto)
        const from = String(m.de ?? m.from ?? m.numero ?? m.telefono ?? m.remitente ?? "").replace(/^whatsapp:/, "").replace(/\D/g, "")
        const name = [m.nombre, m.name, m.pushName].find((x) => typeof x === "string" && x)
        const r = await this.handle({ userId: from.length >= 8 ? "wa:+" + from : "wa:dueno", channel: "whatsapp", text: String(m.texto ?? ""), name })
        const reply = r.reply.replace(/\*\*/g, "*").replace(/[_`#>]/g, "").slice(0, 700)
        await this.call("responder_whatsapp", { id: m.id, texto: reply })
        ev("out", reply); this.wa.handled++; this.wa.status = "conectado"
      }
    } catch (e) { this.wa.status = "error"; this.wa.error = e instanceof Error ? e.message : String(e) }
    if (await this.ctx.storage.get("wa_on")) await this.ctx.storage.setAlarm(Date.now() + 5000)
  }
}
