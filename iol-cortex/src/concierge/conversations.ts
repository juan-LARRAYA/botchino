// Conversaciones del asistente agrupadas por usuario/número, leídas de out/concierge/log.jsonl (+ tareas y usuarios).
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export type LogLine = { at: string; type: string; userId?: string; channel?: string; text?: string; reply?: string; name?: string; ms?: number; actions?: { type: string }[]; taskId?: string; symbol?: string }
export type TaskInfo = { id: string; status: string; symbol?: string; reply?: string; result?: any }
export type Turn = { at: string; text: string; reply: string; intent: string; ms: number | null; task?: TaskInfo }
export type Summary = { userId: string; channel: string; numeroEnmascarado: string | null; numero: string | null; nombre: string | null; primerMensaje: string; ultimoMensaje: string; ultimoTexto: string; cantidad: number; ultimoIntent: string; tareasAbiertas: number; onboarding: string }

export const numberOf = (userId: string) => { const m = userId.match(/^wa:\s*\+?(\d{8,15})$/); return m ? "+" + m[1] : null }
export function mask(num: string | null): string | null {
  if (!num) return null
  const d = num.replace(/\D/g, "")
  if (d.startsWith("549") && d.length >= 12) return `+54 9 ${d.slice(3, d.length - 8)} ••••-${d.slice(-4)}`
  return `+${d.slice(0, Math.max(1, d.length - 8))} ••••-${d.slice(-4)}`
}
const intentOf = (l: LogLine) => l.actions?.[0]?.type ?? "conversación"

export function group(lines: LogLine[], tasks: (id: string) => TaskInfo | null = () => null, users: (id: string) => any = () => null) {
  const by = new Map<string, LogLine[]>()
  for (const l of lines) if (l.userId) { const k = l.userId.replace(/^wa:\s*\+?(?=\d)/, "wa:+"); (by.get(k) ?? by.set(k, []).get(k)!).push(l) }
  const thread = (id: string): Turn[] => (by.get(id) ?? []).filter(l => l.type === "message").map(l => ({
    at: l.at, text: l.text ?? "", reply: l.reply ?? "", intent: intentOf(l), ms: l.ms ?? null,
    task: l.taskId ? (tasks(l.taskId) ?? { id: l.taskId, status: (by.get(id) ?? []).some(x => x.type === "task.done" && x.taskId === l.taskId) ? "done" : "running" }) : undefined,
  }))
  const summary = (id: string): Summary | null => {
    const all = by.get(id)!, msgs = all.filter(l => l.type === "message")
    if (!msgs.length) return null
    const last = msgs[msgs.length - 1], num = numberOf(id), u = users(id) ?? users(all[0].userId!)
    const done = new Set(all.filter(l => l.type === "task.done").map(l => l.taskId))
    const open = all.filter(l => l.type === "task.created" && !done.has(l.taskId) && (tasks(l.taskId!)?.status ?? "running") !== "done").length
    return { userId: id, channel: last.channel ?? (id.startsWith("wa:") ? "whatsapp" : "web"), numero: num, numeroEnmascarado: mask(num),
      nombre: [...msgs].reverse().find(l => l.name)?.name ?? null, primerMensaje: msgs[0].at, ultimoMensaje: last.at, ultimoTexto: last.text ?? "",
      cantidad: msgs.length, ultimoIntent: intentOf(last), tareasAbiertas: open,
      onboarding: u ? (u.step > 3 ? "completo" : `paso ${u.step}/3`) : msgs.some(l => l.actions?.some(a => a.type === "onboarding.done")) ? "completo" : "en curso" }
  }
  const list = () => [...by.keys()].map(summary).filter((s): s is Summary => !!s).sort((a, b) => b.ultimoMensaje.localeCompare(a.ultimoMensaje))
  return { list, thread, summary: (id: string) => by.has(id) ? summary(id) : null }
}

export function loadConversations(root: string) {
  const base = join(root, "out/concierge"), p = join(base, "log.jsonl")
  const lines: LogLine[] = existsSync(p) ? readFileSync(p, "utf8").split("\n").flatMap(s => { try { return s ? [JSON.parse(s)] : [] } catch { return [] } }) : []
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._+-]/g, "_").slice(0, 60)
  const read = (f: string) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null } catch { return null } }
  return group(lines, id => read(join(base, "tasks", safe(id) + ".json")), id => read(join(base, "users", safe(id) + ".json")))
}
