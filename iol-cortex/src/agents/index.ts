import type { Snapshot } from "../contracts"
import { claudeAvailable, runClaude } from "./claude"
import { codex } from "./codex"

export const roles = {
  analista: { tools: ["replay.metrics", "replay.strategies", "replay.hooks"] },
  modelo: { tools: [] },
} as const

type Input = { provider: string, model?: string, message: string, snapshot: Snapshot }

const format = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 })
const num = (n: number) => format.format(n)
const clean = (s: string) => s.slice(0, 64).replace(/[\p{Cc}\p{Cf}]/gu, " ")
const state = (enabled: boolean) => enabled ? "activa" : "pausada"

function summary(s: Snapshot, message: string) {
  const last = s.bars.at(-1)
  let head = `Simulación · vela ${s.cursor}/${s.total} · ${last ? "cierre " + num(last.close) : "sin cotización"} · ${s.fills.length} ejecuciones`
  if (s.results.length) {
    head += `\nNeto de la cartera ${num(s.results.reduce((sum, r) => sum + r.net, 0))}`
    const risk = /riesgo|caída|caida|drawdown/i.test(message)
    const metric = risk ? "drawdownPct" : "net"
    const active = s.results.filter(r => s.strategies.some(st => st.id === r.id && st.enabled))
    if (active.length > 1) {
      const high = Math.max(...active.map(r => r[metric]))
      const names = active.filter(r => r[metric] === high).slice(0, 8)
        .map(r => clean(s.strategies.find(st => st.id === r.id)?.name ?? r.id))
      head += `\n${risk ? "Mayor caída" : "Mayor neto"} entre las activas · ${names.join(", ")} (${num(high)}${risk ? "%" : ""})`
    }
  }
  const rows = s.strategies.slice(0, 8).map(strategy => {
    const r = s.results.find(result => result.id === strategy.id)
    const { name, version, enabled, kind, window, budget, stopPct, takePct } = strategy
    const config = `${clean(name)} v${version} (${state(enabled)}) · ${kind} de ${window} velas · presupuesto ${num(budget)} · stop ${num(stopPct)}% · objetivo ${num(takePct)}%`
    return config + (r ? `\nNeto ${num(r.net)} · caída máxima ${num(r.drawdownPct)}% · efectivo ${num(r.cash)} · posición ${r.qty}` : "\nSin resultado todavía.")
  })
  const hooks = s.hooks.slice(0, 8).map(h =>
    `${clean(h.name)} (${h.enabled ? "activo" : "pausado"}) · ${clean(h.event)} → ${h.action === "notify" ? "notificar" : "analizar"} en ${clean(h.channel)}`)
  const rules = ["Hooks", ...(hooks.length ? hooks : ["Sin hooks configurados."])]
  if (s.hooks.length > 8) rules.push("Se muestran los primeros 8 hooks.")
  if (s.strategies.length > 8) rows.push("Se muestran las primeras 8 estrategias.")
  if (!rows.length) rows.push("Sin estrategias configuradas.")
  const groups = /hook|alert|notif|canal/i.test(message) ? [...rules, ...rows] : [...rows, ...rules]
  return [head, ...groups].join("\n").slice(0, 6000)
}

export async function providers() {
  return [
    { id: "local", label: "Analista local", available: true },
    { id: "claude", label: "Claude Code", available: await claudeAvailable() },
    { id: "codex", label: "Codex", available: await codex.available() },
  ]
}

export async function ask({ provider, model, message, snapshot }: Input): Promise<{ text: string }> {
  if (typeof message !== "string" || !message.trim() || message.length > 1200)
    throw new Error("Escribí una consulta de hasta 1200 caracteres.")
  if (provider !== "local" && provider !== "claude" && provider !== "codex") throw new Error("Proveedor desconocido.")
  const replay = summary(snapshot, message)
  if (provider === "local") return { text: replay }
  const run = provider === "codex" ? codex.ask : runClaude
  return { text: await run(JSON.stringify({ replay, pregunta: message }), model) }
}
