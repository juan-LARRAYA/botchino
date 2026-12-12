// Sesiones limpias por despertar de agente: id nuevo, sin historial de chat.
// Contexto = resumen de memoria (out/memory.json) + resumen de la sesión anterior del agente + evidencia del evento.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Resolved } from "../agents/config"

export type SessionMeta = {
  id: string, agent: string, agentName: string, trigger: string, startedAt: string, endedAt?: string, durationMs?: number,
  provider: string, model: string | null, executedWith?: string, result?: string, strategies: string[], proposals: string[], reads: string[],
}

type Memory = { champion?: { id: string }, pending?: { id: string, author: string, changes: Record<string, { from: unknown, to: unknown }> }[], lessons?: { id: string, lesson: string }[] }

export function memorySummary(memory?: Memory): string {
  if (!memory) return "Sin out/memory.json."
  const pend = (memory.pending ?? []).map(p => `${p.id} (${p.author}: ${Object.entries(p.changes).map(([k, v]) => `${k} ${String(v.from)}→${String(v.to)}`).join(", ")})`)
  const lessons = (memory.lessons ?? []).slice(-3).map(l => `${l.id}: ${l.lesson}`)
  return [`Campeón ${memory.champion?.id ?? "?"}.`, `Pendientes: ${pend.join("; ") || "ninguna"}.`, `Últimas lecciones: ${lessons.join(" | ") || "ninguna"}.`].join(" ")
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 60)

export function createSessions(root: string) {
  const dir = join(root, "out/sessions")
  const byStrategy = join(dir, "by-strategy")
  mkdirSync(byStrategy, { recursive: true })
  let seq = 0

  function list(): SessionMeta[] {
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter(d => d.startsWith("s-")).map(d => {
      try { return JSON.parse(readFileSync(join(dir, d, "meta.json"), "utf8")) as SessionMeta } catch { return undefined }
    }).filter((x): x is SessionMeta => !!x).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }

  function previousSummary(agent: string): string {
    const prev = list().find(s => s.agent === agent && s.endedAt)
    if (!prev) return "Primera sesión de este agente."
    try { return `Sesión anterior ${prev.id}: ` + readFileSync(join(dir, prev.id, "summary.md"), "utf8").split("\n").filter(l => l.startsWith("- **Resultado**")).join(" ").replace("- **Resultado**:", "").trim() }
    catch { return `Sesión anterior ${prev.id} sin resumen.` }
  }

  function start(opts: { agent: string, agentName: string, trigger: string, choice: Resolved, memory?: Memory, event: unknown }) {
    const startedAt = new Date().toISOString()
    const id = `s-${startedAt.replace(/[-:.TZ]/g, "").slice(0, 14)}-${safe(opts.agent)}-${(seq++).toString(36)}`
    const sdir = join(dir, id)
    mkdirSync(sdir, { recursive: true })
    const context = { memory: memorySummary(opts.memory), previous: previousSummary(opts.agent), event: opts.event }
    const meta: SessionMeta = { id, agent: opts.agent, agentName: opts.agentName, trigger: opts.trigger, startedAt,
      provider: opts.choice.provider, model: opts.choice.model, strategies: [], proposals: [], reads: [] }
    const write = () => writeFileSync(join(sdir, "meta.json"), JSON.stringify(meta, null, 2))
    const log = (type: string, data: unknown) => appendFileSync(join(sdir, "log.jsonl"), JSON.stringify({ at: new Date().toISOString(), session: id, agent: opts.agent, type, data }) + "\n")
    write()
    log("start", { trigger: opts.trigger, provider: meta.provider, model: meta.model, scope: opts.choice.scope, history: "vacío (sesión nueva)", context })
    return {
      id, context,
      read(source: string) { if (!meta.reads.includes(source)) meta.reads.push(source); log("read", { source }) },
      strategy(...ids: string[]) { for (const s of ids) if (s && !meta.strategies.includes(s)) meta.strategies.push(s) },
      proposal(pid: string, data: unknown) { meta.proposals.push(pid); log("proposal", { id: pid, data }) },
      message(text: string, mode: string) { log("message", { text, mode }) },
      log,
      end(result: string, executedWith: string) {
        meta.endedAt = new Date().toISOString()
        meta.durationMs = Date.parse(meta.endedAt) - Date.parse(startedAt)
        meta.result = result
        meta.executedWith = executedWith
        write()
        log("end", { result, executedWith, durationMs: meta.durationMs })
        const md = [
          `# Sesión ${id}`, "",
          `- **Agente**: ${meta.agentName} (${meta.agent})`,
          `- **Modelo configurado**: ${meta.provider}${meta.model ? " · " + meta.model : ""} (${opts.choice.scope})`,
          `- **Ejecutado con**: ${executedWith}`,
          `- **Disparador**: ${meta.trigger}`,
          `- **Inicio**: ${startedAt} · **duración** ${meta.durationMs} ms`,
          `- **Historial de chat**: ninguno (sesión nueva)`,
          `- **Datos leídos**: ${meta.reads.join(", ") || "ninguno"}`,
          `- **Estrategias**: ${meta.strategies.join(", ") || "ninguna"}`,
          `- **Propuestas emitidas**: ${meta.proposals.join(", ") || "ninguna"}`,
          `- **Resultado**: ${result}`, "",
          "## Contexto recibido", "", `- Memoria: ${context.memory}`, `- Sesión anterior: ${context.previous}`, "",
          "## Evidencia del evento", "", "```json", JSON.stringify(opts.event, null, 2).slice(0, 4000), "```", "",
        ].join("\n")
        writeFileSync(join(sdir, "summary.md"), md)
        for (const s of meta.strategies)
          appendFileSync(join(byStrategy, safe(s) + ".md"), `- ${meta.endedAt} · ${id} · ${meta.agentName} · ${meta.provider}${meta.model ? "/" + meta.model : ""} · ${meta.trigger} · ${result.replace(/\n/g, " ").slice(0, 240)}\n`)
        return meta
      },
    }
  }

  function summary(id: string) {
    if (!/^s-[A-Za-z0-9._-]+$/.test(id)) return undefined
    try { return readFileSync(join(dir, id, "summary.md"), "utf8") } catch { return undefined }
  }
  function strategyLog(sid: string) {
    try { return readFileSync(join(byStrategy, safe(sid) + ".md"), "utf8") } catch { return "" }
  }
  return { list, start, summary, strategyLog }
}
