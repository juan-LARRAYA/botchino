// Asistente: única capa que habla con el usuario. Independiente del canal (web | whatsapp).
// Intents determinísticos por palabras clave; nunca inventa números: todo sale de out/matrix.json, src/lab y el monitor.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "yaml"
import { evaluateStrategy, loadRegistry, listSymbols } from "../lab"
import { createSessions } from "../office/sessions"

export type Channel = "web" | "whatsapp"
export type Action = { type: string; [k: string]: unknown }
export type Reply = { reply: string; actions: Action[]; taskId?: string }
export type Ctx = {
  root: string
  monitor?: (path: string, body?: unknown) => Promise<any> // POST/GET al monitor 3419; null si no responde
  evaluate?: typeof evaluateStrategy
  strategies?: () => string[]
  symbols?: () => string[]
  wait?: boolean // tests: esperar a que la tarea termine
}
type Cfg = { name: string; tone: string; voseo: boolean; emojis: boolean; max_reply_chars: number; onboarding: { key: string; question: string; options?: string[] }[] }
type User = { id: string; channel: Channel; step: number; tone?: string; risk?: string; symbols?: string[]; pendingActivate?: string; pendingOrder?: { symbol: string; qty: number; price: number } }
export type Task = { id: string; userId: string; symbol: string; status: "running" | "done"; sessionId?: string; createdAt: string; result?: any; reply?: string }

const dirs = (root: string) => ({ base: join(root, "out/concierge"), users: join(root, "out/concierge/users"), tasks: join(root, "out/concierge/tasks") })
const safe = (s: string) => s.replace(/[^A-Za-z0-9._+-]/g, "_").slice(0, 60)
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim()
const ars = (n: number) => "$" + Math.round(n).toLocaleString("es-AR")
const pct = (n: number) => (n >= 0 ? "+" : "−") + Math.abs(n).toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + "%"

const NAMES: Record<string, string> = { GGAL: "Grupo Financiero Galicia", YPFD: "YPF", PAMP: "Pampa Energía", ALUA: "Aluar", TXAR: "Ternium Argentina", BMA: "Banco Macro" }
const ALIAS: Record<string, string> = { galicia: "GGAL", ypf: "YPFD", pampa: "PAMP", aluar: "ALUA", ternium: "TXAR", macro: "BMA" }
const num = (n: number, d = 2) => n.toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d })

export function loadQuotes(root: string): Record<string, any> {
  const dir = join(root, "data/market")
  if (!existsSync(dir)) return {}
  for (const day of readdirSync(dir).sort().reverse()) {
    const f = join(dir, day, "quotes.json")
    if (existsSync(f)) try { return Object.fromEntries((JSON.parse(readFileSync(f, "utf8")).quotes ?? []).map((q: any) => [q.symbol, q])) } catch {}
  }
  return {}
}

export function loadConfig(root: string): Cfg {
  return parse(readFileSync(join(root, "config/assistant.yaml"), "utf8"))
}

export function createConcierge(ctx: Ctx) {
  const d = dirs(ctx.root)
  for (const p of Object.values(d)) mkdirSync(p, { recursive: true })
  const cfg = loadConfig(ctx.root)
  const sessions = createSessions(ctx.root)
  const evaluate = ctx.evaluate ?? evaluateStrategy
  const strategyIds = ctx.strategies ?? (() => loadRegistry(undefined, false).filter(s => s.engine === "matrix").map(s => s.id))
  const symbolsWithData = ctx.symbols ?? (() => listSymbols("1d"))
  const monitor = ctx.monitor ?? (async (path: string, body?: unknown) => {
    try {
      const r = await fetch("http://127.0.0.1:3419" + path, body === undefined ? { signal: AbortSignal.timeout(3000) }
        : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) })
      return r.ok ? await r.json() : null
    } catch { return null }
  })
  const pending: Record<string, string[]> = {} // avisos de tareas terminadas por usuario

  const userPath = (id: string) => join(d.users, safe(id) + ".json")
  const getUser = (id: string, channel: Channel): User => existsSync(userPath(id)) ? JSON.parse(readFileSync(userPath(id), "utf8")) : { id, channel, step: 0 }
  const saveUser = (u: User) => writeFileSync(userPath(u.id), JSON.stringify(u, null, 2))
  const log = (e: unknown) => appendFileSync(join(d.base, "log.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...(e as object) }) + "\n")
  const taskPath = (id: string) => join(d.tasks, safe(id) + ".json")
  const saveTask = (t: Task) => writeFileSync(taskPath(t.id), JSON.stringify(t, null, 2))
  const getTask = (id: string): Task | null => existsSync(taskPath(id)) ? JSON.parse(readFileSync(taskPath(id), "utf8")) : null

  const clip = (s: string) => s.length > cfg.max_reply_chars ? s.slice(0, cfg.max_reply_chars - 1) + "…" : s
  const say = (u: User, s: string) => {
    let out = s
    const tone = u.tone ?? cfg.tone
    if (tone === "formal" || !cfg.voseo) out = out.replace(/\bquerés\b/g, "quiere").replace(/\btenés\b/g, "tiene").replace(/\bpodés\b/g, "puede").replace(/\bdecime\b/gi, "dígame").replace(/Preguntame/g, "Pregúnteme").replace(/Tenés/g, "Tiene").replace(/\bte hablo\b/gi, "Le hablo")
    return clip(out)
  }

  function account(): string {
    const p = join(ctx.root, "out/matrix.json")
    if (!existsSync(p)) return "Todavía no tengo datos de la cuenta (falta out/matrix.json)."
    const m = JSON.parse(readFileSync(p, "utf8"))
    const now = m.capital?.profiles?.[m.capital.profile]?.now
    const pnl: Record<string, number> = {}
    let trades = 0
    for (const c of m.cells ?? []) { pnl[c.strategyId] = (pnl[c.strategyId] ?? 0) + (c.netPnl ?? 0); trades += c.trades ?? 0 }
    const total = Object.values(pnl).reduce((a, b) => a + b, 0)
    const best = Object.entries(pnl).sort((a, b) => b[1] - a[1])[0]
    const lines = [
      now ? `Capital ${ars(now.capital)}, desplegado ${ars(now.deployed)} (perfil ${m.capital.profile}).` : "Sin datos de capital.",
      now ? (now.idleToCaucion > 0 ? `Caución: ${ars(now.idleToCaucion)} a ${now.netTna}% TNA neta, ~${ars(now.expectedDailyYieldArs)}/día.` : `Caución: nada colocado (${now.reason ?? "sin ocioso"}).`) : "",
      `P&L de hoy: ${total >= 0 ? "+" : "−"}${ars(Math.abs(total))} en ${trades} operaciones.`,
      best && trades > 0 ? `Mejor estrategia: ${best[0]} (${ars(best[1])}).` : "Sin operaciones cerradas todavía.",
    ].filter(Boolean)
    return lines.join("\n")
  }

  async function runTask(t: Task, u: User) {
    const s = sessions.start({ agent: "orquestador", agentName: "Account Manager", trigger: `asistente: operar ${t.symbol}`,
      choice: { provider: "none", model: null, scope: "agente" } as any, event: { from: "asistente", userId: t.userId, symbol: t.symbol } })
    t.sessionId = s.id; saveTask(t)
    const steps: string[] = []
    const added = await monitor("/api/universe/add", { market: "BCBA", symbol: t.symbol })
    if (added) { steps.push(`agregado como candidato vía monitor`); s.read("monitor:/api/universe/add") }
    else {
      writeFileSync(join(d.tasks, `${t.id}.proposal.json`), JSON.stringify({ action: "universe.add", market: "BCBA", symbol: t.symbol, status: "candidate" }, null, 2))
      steps.push("monitor no disponible: propuesta escrita en out/concierge/tasks")
    }
    s.proposal(`universe-add-${t.symbol}`, { symbol: t.symbol, via: added ? "monitor" : "archivo" })
    let rec: any
    if (!symbolsWithData().includes(t.symbol)) {
      rec = { symbol: t.symbol, hasData: false, steps }
      t.reply = `Agregué ${t.symbol} como candidato, pero no hay historial diario para evaluarlo. Cuando haya datos lo pruebo.`
    } else {
      const rows = strategyIds().map(id => {
        const r12 = evaluate({ strategyId: id, symbol: t.symbol })
        const r6 = r12.ok && r12.to ? evaluate({ strategyId: id, symbol: t.symbol, from: new Date(Date.parse(r12.to) - 182 * 864e5).toISOString().slice(0, 10) }) : null
        const ps = r12.priceSeries ?? []
        const hold = ps.length > 1 ? (ps[ps.length - 1].close / ps[0].close - 1) * 100 : null
        s.strategy(id)
        return { id, ok: r12.ok, error: r12.error, pct12: r12.metrics?.netPct ?? null, pct6: r6?.metrics?.netPct ?? null, trades: r12.metrics?.trades ?? 0, dd: r12.metrics?.maxDrawdownPct ?? null, hold, from: r12.from, to: r12.to }
      }).filter(r => r.ok && r.pct12 !== null)
      s.read(`src/lab evaluateStrategy ${t.symbol} 1d`)
      rows.sort((a, b) => b.pct12! - a.pct12!)
      const best = rows[0]
      if (!best) { rec = { symbol: t.symbol, hasData: true, rows, steps }; t.reply = `No pude evaluar ninguna estrategia en ${t.symbol}. Le pedí al equipo una nueva.` }
      else {
        const beats = best.hold === null || best.pct12! > best.hold
        rec = { symbol: t.symbol, hasData: true, best: best.id, newStrategyRequested: best.pct12! <= 0, rows, steps }
        const vs = best.hold !== null ? ` vs ${pct(best.hold)} de quedarse comprado` : ""
        t.reply = best.pct12! > 0
          ? `Para ${t.symbol} la mejor fue ${best.id}: ${pct(best.pct12!)} en 12 meses${vs} (6m: ${best.pct6 === null ? "s/d" : pct(best.pct6)}). ¿La activo?`
          : `Para ${t.symbol} ninguna estrategia ganó en 12 meses (la mejor, ${best.id}: ${pct(best.pct12!)}${vs}). Le pedí al equipo una nueva.`
        rec.beatsHold = beats
        if (best.pct12! > 0) u.pendingActivate = best.id
        saveUser(u)
      }
    }
    t.status = "done"; t.result = rec; t.reply = say(u, t.reply!)
    saveTask(t)
    s.message(t.reply, "reglas")
    ;(pending[t.userId] ??= []).push(t.reply)
    log({ type: "task.done", taskId: t.id, userId: t.userId, reply: t.reply, sessionId: s.id })
  }

  async function handleMessage(m: { userId: string; channel: Channel; text: string; name?: string }): Promise<Reply> {
    const t0 = Date.now()
    const u = getUser(m.userId, m.channel)
    const text = (m.text ?? "").trim()
    const n = norm(text)
    const out = await route(u, text, n)
    const notes = pending[u.id]?.splice(0) ?? []
    const res = { ...out, reply: say(u, [...notes, out.reply].join("\n\n")) }
    saveUser(u)
    log({ type: "message", userId: u.id, channel: m.channel, ...(m.name ? { name: m.name } : {}), text, reply: res.reply, actions: res.actions, taskId: res.taskId, ms: Date.now() - t0 })
    return res
  }

  async function route(u: User, text: string, n: string): Promise<Reply> {
    const ob = cfg.onboarding
    if (u.step === 0) { u.step = 1; return { reply: `Hola, soy ${cfg.name}. ${ob[0].question}`, actions: [{ type: "onboarding", step: 1 }] } }
    if (u.step <= ob.length) {
      const q = ob[u.step - 1]
      if (q.options) {
        const hit = q.options.find(o => n.includes(norm(o)))
        if (!hit) return { reply: `No te entendí. ${q.question}`, actions: [{ type: "onboarding", step: u.step }] }
        ;(u as any)[q.key] = hit
      } else (u as any)[q.key] = text.toUpperCase().split(/[^A-Z0-9]+/).filter(x => /^[A-Z0-9]{2,6}$/.test(x))
      if (u.step < ob.length) { u.step++; return { reply: ob[u.step - 1].question, actions: [{ type: "onboarding", step: u.step }] } }
      u.step++
      return { reply: `Listo. Te hablo ${u.tone}, perfil ${u.risk}${u.symbols?.length ? `, seguimos ${u.symbols.join(", ")}` : ""}. Preguntame "¿cómo va mi cuenta?" o "quiero operar YPFD".`, actions: [{ type: "onboarding.done", tone: u.tone, risk: u.risk, symbols: u.symbols }] }
    }

    if (u.pendingOrder && /^(si|no)\b/.test(n)) {
      const o = u.pendingOrder; u.pendingOrder = undefined
      if (n.startsWith("no")) return { reply: `Listo, cancelé la orden de ${o.qty} ${o.symbol}.`, actions: [{ type: "order.cancel", ...o }] }
      const id = `o-${Date.now().toString(36)}`
      writeFileSync(join(d.tasks, `${id}.order.json`), JSON.stringify({ id, userId: u.id, side: "buy", ...o, mode: "dry-run", status: "proposal", at: new Date().toISOString() }, null, 2))
      return { reply: `*Orden registrada (simulación)*\nComprar ${o.qty} ${o.symbol} a $ ${num(o.price)}\nQuedó como propuesta: no se envió ninguna orden real a IOL.`, actions: [{ type: "order.proposal", id, ...o }] }
    }
    const buy = n.match(/^compr\w*\s+(\d+)\s+([a-z0-9]{2,6})\b/)
    if (buy) {
      const sym = ALIAS[buy[2]] ?? buy[2].toUpperCase(), q = loadQuotes(ctx.root)[sym], qty = Number(buy[1])
      if (!q) return { reply: `No tengo precio de ${sym} para preparar la orden.`, actions: [{ type: "order.noquote", symbol: sym }] }
      const price = q.ask?.price ?? q.last
      u.pendingOrder = { symbol: sym, qty, price }
      return { reply: `*Comprar ${qty} ${sym}*\nPrecio $ ${num(price)}\nImporte sin comisión $ ${num(price * qty)}\n\nRespondé *SI* para confirmar o *NO* para cancelar`, actions: [{ type: "order.prepare", symbol: sym, qty, price }] }
    }
    if (/cuanta plata|cuanto dinero|mi plata|saldo/.test(n)) {
      const p = join(ctx.root, "out/matrix.json"), m = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null
      const now = m?.capital?.profiles?.[m.capital.profile]?.now
      if (!now) return { reply: "Todavía no tengo datos de tu saldo.", actions: [{ type: "cash" }] }
      return { reply: `*Tu plata*\nPesos $ ${num(now.capital - now.deployed)}\nDólares US$ ${num(0)}`, actions: [{ type: "cash" }] }
    }
    if (/cartera|portafolio|portfolio|tenencia/.test(n)) {
      const p = join(ctx.root, "out/matrix.json"), m = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null
      const by: Record<string, number> = {}
      for (const c of m?.cells ?? []) by[c.symbol] = (by[c.symbol] ?? 0) + (c.capital ?? 0)
      const tot = Object.values(by).reduce((a, b) => a + b, 0)
      if (!tot) return { reply: "Todavía no tenés papeles asignados.", actions: [{ type: "portfolio" }] }
      const rows = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${num((v / tot) * 100, 1)}%`)
      return { reply: `*Tu cartera*\n${rows.join("\n")}`, actions: [{ type: "portfolio" }] }
    }
    const px = n.match(/a cuanto (?:esta|cotiza)\s+([a-z0-9]{2,12})/) ?? n.match(/precio (?:de )?([a-z0-9]{2,12})/)
    if (px) {
      const sym = ALIAS[px[1]] ?? px[1].toUpperCase(), q = loadQuotes(ctx.root)[sym]
      if (!q) return { reply: `No tengo cotización de ${sym}.`, actions: [{ type: "quote", symbol: sym, ok: false }] }
      const v = q.variationPct ?? (q.prevClose ? (q.last / q.prevClose - 1) * 100 : 0)
      return { reply: `*${sym}*${NAMES[sym] ? " · " + NAMES[sym] : ""}\n$ ${num(q.last)} (${v >= 0 ? "+" : "−"}${num(Math.abs(v))}% hoy)`, actions: [{ type: "quote", symbol: sym, ok: true }] }
    }
    if (/^(hola|buenas|buen dia)\b/.test(n)) return { reply: `Hola, ¿en qué te ayudo? Podés preguntarme cómo va tu cuenta o pedirme operar un papel.`, actions: [] }
    if (/^(ayuda|help|\?|menu)/.test(n)) return { reply: `Podés pedirme tu *cartera*, consultar el precio de *GGAL* o preparar una orden. Siempre espero tu *SI* antes de operar.`, actions: [{ type: "help" }] }
    if (/(como va|estado de (la )?cuenta|mis inversiones|mi cuenta|resumen)/.test(n)) return { reply: account(), actions: [{ type: "account.summary" }] }
    if (/(para|frena|deten)\w* todo|kill/.test(n)) {
      const r = await monitor("/api/connection", { action: "kill", value: true })
      return { reply: r ? "Paré todo: kill switch activado en el monitor. Nada nuevo se opera hasta que lo liberes." : "No pude llegar al monitor para activar el kill switch. Revisalo en la mesa.", actions: [{ type: "kill", ok: !!r }] }
    }
    if (/que estrategias|mis estrategias|estrategias tengo/.test(n)) return { reply: `Tenés: ${strategyIds().join(", ")}.`, actions: [{ type: "strategies.list" }] }
    const act = n.match(/^(activa|activala|activar|pausa|pausar|si|dale)\b\s*(.*)$/)
    if (act) {
      const on = !act[1].startsWith("pausa")
      const name = act[2].trim() ? strategyIds().find(s => norm(s) === norm(act[2])) : on ? u.pendingActivate : undefined
      if (!name) return { reply: on && !act[2].trim() ? "¿Qué estrategia querés activar?" : `No encuentro "${act[2]}". Tenés: ${strategyIds().join(", ")}.`, actions: [] }
      const r = await monitor("/api/strategy", { id: name, enabled: on })
      if (on) u.pendingActivate = undefined
      return { reply: r ? `${on ? "Activé" : "Pausé"} ${name}.` : `No pude llegar al monitor para ${on ? "activar" : "pausar"} ${name}.`, actions: [{ type: on ? "strategy.enable" : "strategy.disable", id: name, ok: !!r }] }
    }
    const op = text.match(/(?:operar|invertir en|empezar con)\s+\$?([A-Za-z0-9]{2,6})\b/i)
    if (op) {
      const symbol = op[1].toUpperCase()
      const t: Task = { id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, userId: u.id, symbol, status: "running", createdAt: new Date().toISOString() }
      saveTask(t)
      log({ type: "task.created", taskId: t.id, userId: u.id, symbol })
      const job = runTask(t, u).catch(e => { t.status = "done"; t.reply = `No pude terminar el análisis de ${symbol}: ${e instanceof Error ? e.message : e}`; saveTask(t) })
      if (ctx.wait) await job
      return { reply: `Listo, le pedí al equipo que evalúe ${symbol}. Te aviso cuando tenga una recomendación.`, actions: [{ type: "task.created", symbol }], taskId: t.id }
    }
    return { reply: `No te entendí del todo. ¿Querés saber cómo va tu cuenta, o empezar a operar algún papel?`, actions: [{ type: "clarify" }] }
  }

  return { handleMessage, getTask, pendingFor: (id: string) => pending[id]?.splice(0) ?? [], config: cfg }
}
