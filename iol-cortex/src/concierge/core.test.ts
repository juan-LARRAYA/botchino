import { expect, test } from "bun:test"
import { cpSync, mkdtempSync, mkdirSync, readFileSync, existsSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createConcierge } from "./core"

const repo = join(import.meta.dir, "../..")
function setup() {
  const root = mkdtempSync(join(tmpdir(), "concierge-"))
  mkdirSync(join(root, "config")); mkdirSync(join(root, "out"))
  cpSync(join(repo, "config/assistant.yaml"), join(root, "config/assistant.yaml"))
  cpSync(join(import.meta.dir, "fixture/matrix.json"), join(root, "out/matrix.json"))
  const calls: any[] = []
  const series = (a: number, b: number) => [{ close: a }, { close: b }]
  const c = createConcierge({
    root, wait: true,
    monitor: async (path, body) => { calls.push({ path, body }); return { ok: true } },
    strategies: () => ["Reversión", "Ruptura"],
    symbols: () => ["YPFD"],
    evaluate: ((i: any) => ({ ok: true, from: "2025-12-11", to: "2026-12-11", priceSeries: series(100, 10),
      metrics: { netPct: i.strategyId === "Reversión" ? 3.2 : -5, trades: 4, maxDrawdownPct: 2 } })) as any,
  })
  return { root, c, calls }
}
const onboard = async (c: any, id = "u1") => {
  await c.handleMessage({ userId: id, channel: "web", text: "hola" })
  await c.handleMessage({ userId: id, channel: "web", text: "cercano" })
  await c.handleMessage({ userId: id, channel: "web", text: "moderado" })
  return c.handleMessage({ userId: id, channel: "web", text: "GGAL y YPFD" })
}

test("onboarding de 3 preguntas guarda preferencias por usuario", async () => {
  const { root, c } = setup()
  const first = await c.handleMessage({ userId: "u1", channel: "web", text: "hola" })
  expect(first.reply).toContain("¿Cómo querés que te hable?")
  expect((await c.handleMessage({ userId: "u1", channel: "web", text: "no sé" })).reply).toContain("No te entendí")
  await c.handleMessage({ userId: "u1", channel: "web", text: "cercano" })
  await c.handleMessage({ userId: "u1", channel: "web", text: "moderado" })
  const done = await c.handleMessage({ userId: "u1", channel: "web", text: "GGAL, YPFD" })
  expect(done.actions[0].type).toBe("onboarding.done")
  const u = JSON.parse(readFileSync(join(root, "out/concierge/users/u1.json"), "utf8"))
  expect(u).toMatchObject({ tone: "cercano", risk: "moderado", symbols: ["GGAL", "YPFD"] })
})

test("intents: cuenta, estrategias, ayuda, pará todo, activar, repregunta", async () => {
  const { c, calls, root } = setup()
  await onboard(c)
  const acc = await c.handleMessage({ userId: "u1", channel: "web", text: "¿Cómo va mi cuenta?" })
  expect(acc.reply).toContain("Capital $1.000.000")
  expect(acc.reply.split("\n").length).toBeGreaterThanOrEqual(3)
  expect((await c.handleMessage({ userId: "u1", channel: "web", text: "¿qué estrategias tengo?" })).reply).toContain("Reversión")
  expect((await c.handleMessage({ userId: "u1", channel: "web", text: "ayuda" })).reply).toContain("*SI*")
  await c.handleMessage({ userId: "u1", channel: "web", text: "pará todo" })
  expect(calls.at(-1)).toEqual({ path: "/api/connection", body: { action: "kill", value: true } })
  await c.handleMessage({ userId: "u1", channel: "web", text: "pausá ruptura" })
  expect(calls.at(-1)).toEqual({ path: "/api/strategy", body: { id: "Ruptura", enabled: false } })
  expect((await c.handleMessage({ userId: "u1", channel: "web", text: "qué opinás del clima" })).actions[0].type).toBe("clarify")
  expect(readFileSync(join(root, "out/concierge/log.jsonl"), "utf8").split("\n").length).toBeGreaterThan(8)
})

test("operar X crea tarea, evalúa estrategias y termina con recomendación", async () => {
  const { c, calls, root } = setup()
  await onboard(c)
  const r = await c.handleMessage({ userId: "u1", channel: "web", text: "quiero empezar a operar YPFD" })
  expect(r.reply).toContain("Listo, le pedí al equipo")
  const t = c.getTask(r.taskId!)!
  expect(t.status).toBe("done")
  expect(t.result.best).toBe("Reversión")
  expect(t.reply).toContain("Para YPFD la mejor fue Reversión: +3,2% en 12 meses vs −90,0%")
  expect(calls[0]).toEqual({ path: "/api/universe/add", body: { market: "BCBA", symbol: "YPFD" } })
  expect(existsSync(join(root, "out/sessions", t.sessionId!, "meta.json"))).toBe(true)
  const next = await c.handleMessage({ userId: "u1", channel: "web", text: "dale" })
  expect(next.reply).toContain("Activé Reversión")
  expect(calls.at(-1)).toEqual({ path: "/api/strategy", body: { id: "Reversión", enabled: true } })
})

test("operar un papel sin datos lo dice", async () => {
  const { c } = setup()
  await onboard(c)
  const r = await c.handleMessage({ userId: "u1", channel: "web", text: "quiero operar COME" })
  expect(c.getTask(r.taskId!)!.reply).toContain("no hay historial")
})

test("puente WhatsApp: lee pendientes por MCP, responde una vez y en texto plano", async () => {
  const { createWhatsAppBridge } = await import("./whatsapp")
  const sent: any[] = []
  const fake = (async (_u: string, init: any) => {
    const b = JSON.parse(init.body)
    sent.push(b.params)
    const text = b.params.name === "leer_whatsapp" ? JSON.stringify([{ id: "m1", texto: "ayuda" }]) : JSON.stringify({ aceptado: true })
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: b.id, result: { content: [{ type: "text", text }] } }))
  }) as any
  const br = createWhatsAppBridge(async () => ({ reply: "**Hola** " + "x".repeat(900) }), { fetch: fake, env: () => ({ url: "http://x", token: "t" }) })
  await br.tick(); await br.tick()
  const replies = sent.filter(p => p.name === "responder_whatsapp")
  expect(replies.length).toBe(1)
  expect(replies[0].arguments.id).toBe("m1")
  expect(replies[0].arguments.texto.length).toBeLessThanOrEqual(700)
  expect(replies[0].arguments.texto.startsWith("*Hola*")).toBe(true)
  expect(br.state.status).toBe("escuchando")
})

test("estilo WhatsApp: plata, cartera, precio, compra con SI (dry-run) y ayuda", async () => {
  const { root, c } = setup()
  mkdirSync(join(root, "data/market/2026-12-12"), { recursive: true })
  cpSync(join(repo, "data/market/2026-12-12/quotes.json"), join(root, "data/market/2026-12-12/quotes.json"))
  const mp = join(root, "out/matrix.json"), mx = JSON.parse(readFileSync(mp, "utf8"))
  mx.cells = [{ symbol: "GGAL", capital: 75 }, { symbol: "YPFD", capital: 25 }]; await Bun.write(mp, JSON.stringify(mx))
  await onboard(c, "w1")
  const say = async (text: string) => (await c.handleMessage({ userId: "w1", channel: "whatsapp", text })).reply
  expect(await say("¿Cuánta plata tengo?")).toMatch(/^\*Tu plata\*\nPesos \$ [\d.]+,\d\d\nDólares US\$ 0,00$/)
  expect(await say("¿Cómo está mi cartera?")).toBe("*Tu cartera*\nGGAL 75,0%\nYPFD 25,0%")
  expect(await say("¿A cuánto está Galicia?")).toMatch(/^\*GGAL\* · Grupo Financiero Galicia\n\$ 4\.981,87 \(\+1,00% hoy\)$/)
  expect(await say("Comprá 10 GGAL")).toBe("*Comprar 10 GGAL*\nPrecio $ 4.981,87\nImporte sin comisión $ 49.818,70\n\nRespondé *SI* para confirmar o *NO* para cancelar")
  const ok = await say("SI")
  expect(ok).toContain("no se envió ninguna orden real")
  expect(readdirSync(join(root, "out/concierge/tasks")).some(f => f.endsWith(".order.json"))).toBe(true)
  expect(await say("Ayuda")).toBe("Podés pedirme tu *cartera*, consultar el precio de *GGAL* o preparar una orden. Siempre espero tu *SI* antes de operar.")
})
