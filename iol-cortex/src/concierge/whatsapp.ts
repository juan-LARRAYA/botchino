// Puente WhatsApp real vía el MCP de BotChino (JSON-RPC HTTP, Bearer AGENTE_TOKEN). Sin tunnel ni webhook propio.
// Cada 5 s llama leer_whatsapp (abre escucha 45 s y trae pendientes), pasa cada mensaje a handleMessage y contesta
// con responder_whatsapp (una sola respuesta por mensaje, ≤700 caracteres, texto plano).
// Credenciales: se leen en runtime del archivo CORTEX_ENV_FILE (sólo AGENTE_TOKEN y BOTCHINO_URL). Nunca se loguean.
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createConcierge } from "./core"

export type WaState = { status: "apagado" | "escuchando" | "conectado" | "error"; error?: string; lastPollAt?: string; handled: number }
export type WaEvent = { at: string; dir: "in" | "out"; text: string }
type Handle = (m: { userId: string; channel: "whatsapp"; text: string; name?: string }) => Promise<{ reply: string }>

export function readEnv(): { url: string; token: string } | null {
  const file = process.env.CORTEX_ENV_FILE
  const vars: Record<string, string> = {}
  if (file && existsSync(file)) for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) vars[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
  const token = process.env.AGENTE_TOKEN ?? vars.AGENTE_TOKEN
  const url = process.env.BOTCHINO_URL ?? vars.BOTCHINO_URL ?? "https://bochino.vercel.app"
  return token ? { url: url.replace(/\/$/, ""), token } : null
}

const plain = (s: string) => s.replace(/\*\*/g, "*").replace(/[_`#>]/g, "").slice(0, 700) // WhatsApp: *negrita* se conserva

export function createWhatsAppBridge(handle: Handle, opts: { fetch?: typeof fetch; env?: () => ReturnType<typeof readEnv>; everyMs?: number; onEvent?: (e: WaEvent) => void } = {}) {
  const f = opts.fetch ?? fetch
  const state: WaState = { status: "apagado", handled: 0 }
  const seen = new Set<string>()
  let timer: ReturnType<typeof setInterval> | null = null
  let busy = false
  let rpcId = 0

  async function call(name: string, args: Record<string, unknown>) {
    const env = (opts.env ?? readEnv)()
    if (!env) throw new Error("falta AGENTE_TOKEN (CORTEX_ENV_FILE)")
    const r = await f(env.url + "/api/mcp", { method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "content-type": "application/json", authorization: "Bearer " + env.token },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }) })
    if (!r.ok) throw new Error(`MCP HTTP ${r.status}`)
    const j: any = await r.json()
    const text = j.result?.content?.[0]?.text ?? ""
    if (j.error || j.result?.isError) throw new Error(String(j.error?.message ?? text).replace(/Bearer\s+\S+/g, "Bearer ***").slice(0, 200))
    return text
  }

  async function tick() {
    if (busy) return
    busy = true
    try {
      const raw = await call("leer_whatsapp", {})
      const msgs: { id: string; texto: string; [k: string]: unknown }[] = JSON.parse(raw || "[]")
      state.status = "escuchando"; state.error = undefined; state.lastPollAt = new Date().toISOString()
      for (const m of msgs) {
        if (seen.has(m.id)) continue
        seen.add(m.id)
        opts.onEvent?.({ at: new Date().toISOString(), dir: "in", text: m.texto })
        const from = String(m.de ?? m.from ?? m.numero ?? m.telefono ?? m.remitente ?? "").replace(/^whatsapp:/, "").replace(/\D/g, "")
        const name = [m.nombre, m.name, m.pushName].find(x => typeof x === "string" && x) as string | undefined
        const r = await handle({ userId: from.length >= 8 ? "wa:+" + from : "wa:dueno", channel: "whatsapp", text: m.texto, name })
        const reply = plain(r.reply)
        await call("responder_whatsapp", { id: m.id, texto: reply })
        opts.onEvent?.({ at: new Date().toISOString(), dir: "out", text: reply })
        state.handled++; state.status = "conectado"
      }
    } catch (e) {
      state.status = "error"; state.error = e instanceof Error ? e.message : String(e)
    } finally { busy = false }
  }

  return {
    state, tick,
    start() { if (!timer) { state.status = "escuchando"; void tick(); timer = setInterval(tick, opts.everyMs ?? 5000) } },
    stop() { if (timer) clearInterval(timer); timer = null; state.status = "apagado" },
    running: () => !!timer,
  }
}

if (import.meta.main) {
  const c = createConcierge({ root: join(import.meta.dir, "../..") })
  const b = createWhatsAppBridge(c.handleMessage, { onEvent: e => console.log(`[wa ${e.dir}] ${e.text.slice(0, 80)}`) })
  b.start()
  setInterval(() => b.state.status === "error" && console.log("[wa] error:", b.state.error), 5000)
  console.log("Puente WhatsApp escuchando (BotChino MCP). Ctrl+C para cortar.")
}
