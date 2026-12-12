import type { Round } from "../rounds"
import type { loadRoster } from "../debate/roster"

export type Discussion = { recorded?: Round["notes"], agents?: Round["notes"], unavailable?: boolean }
export type Frame = { text: string, ms: number, round: number, kind: "bar" | "review" | "summary" | "roster" }
const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim()
const clock = (t: number) => new Date((t - 10800) * 1000).toISOString().slice(11, 19)
const fmt = (n: number) => Math.abs(n).toFixed(2).replace(".", ",")
const pnl = (n: number) => (n < -.005 ? "−" : n >= .005 ? "+" : "") + "$" + fmt(n)
const tone = (n: number) => n < -.005 ? 91 : n >= .005 ? 92 : 97
function clip(s: string, width: number) {
  s = clean(s)
  return s.length > width ? s.slice(0, width - 1) + "…" : s
}
function wrap(s: string, width: number) {
  const lines = []
  s = clean(s)
  while (s.length > width) {
    const n = s.lastIndexOf(" ", width)
    const end = n > width / 2 ? n : width
    lines.push(s.slice(0, end))
    s = s.slice(end).trimStart()
  }
  return [...lines, s]
}

export function timeline(rounds: Round[], discussion: Map<number, Discussion>, cols = 110, rows = 32, roster: ReturnType<typeof loadRoster> = []) {
  const frames: Frame[] = []
  const w = Math.max(20, cols - 3), h = Math.max(9, rows - 3)
  const wide = w >= 84
  const line = (s: string, c = 37) => " \x1b[" + c + "m" + clip(s, w) + "\x1b[0m"
  const section = (s: string) => line("─ " + s + " " + "─".repeat(Math.max(0, w - s.length - 3)), 96)
  const paragraph = (s: string, c = 37) => wrap(s, w).map(t => line(t, c))
  function pages(round: number, kind: Exclude<Frame["kind"], "bar">, heading: string, body: string[]) {
    const size = h - 2
    const chunks: string[][] = []
    for (let i = 0; i < body.length;) {
      let end = Math.min(i + size, body.length)
      if (end < body.length) {
        const split = body.lastIndexOf("", end)
        if (split > i + size / 2) end = split
      }
      chunks.push(body.slice(i, end))
      i = end
      while (body[i] === "") i++
    }
    for (const [i, chunk] of chunks.entries()) {
      const count = chunks.length
      const head = section((count > 1 ? (i + 1) + "/" + count + "  " : "") + heading)
      frames.push({ round, kind, ms: kind === "roster" ? 4600 : 8500, text: [head, "", ...chunk].join("\n") })
    }
  }
  const rosterRows = [...paragraph("GGAL    /    " + rounds.length + " rondas    /    Replay aislado · ARS · hora argentina", 97), "",
    section("MESA AUTOMÁTICA  ·  REGLAS"),
    ...paragraph("Estrategias    " + rounds[0].snapshot.strategies.filter(s => s.enabled).map(s => s.name + " v" + s.version).join("   /   ")),
    ...paragraph("Hooks          " + rounds[0].snapshot.hooks.filter(h => h.enabled).map(h => h.name).join("   /   ")), "",
    section("CONTRATACIÓN  ·  config/teams.yaml"),
    ...paragraph("Permisos configurados · actividad efectiva en la retrospectiva de cada ronda"), ""]
  for (const a of roster) {
    rosterRows.push(...paragraph((a.enabled ? "● Activo    " : "○ Inactivo  ") + a.team + "   /   " + a.name + "   ·   " + a.role, a.enabled ? 97 : 90),
      ...paragraph("Herramientas   " + (a.tools.join(", ") || "—") + "     /     Hooks   " + (a.hooks.join(", ") || "—"), 96), "")
  }
  if (!roster.length) rosterRows.push(line("Sin agentes configurados", 90))
  rosterRows.push(section("DEBATE  /  FUENTES"),
    ...paragraph("Reglas automáticas   ·   LLM " + ([...discussion.values()].some(d => d.agents) ? "solicitado" : "desactivado")
      + ([...discussion.values()].some(d => d.recorded?.length) ? "   ·   Workers grabados" : ""), 93),
    ...paragraph("Las intervenciones no alteran el replay. Sin conexión a broker ni envío de órdenes."))
  pages(0, "roster", "IOL CORTEX  /  EQUIPOS", rosterRows)
  const summary = [line("GGAL   /   Tramos consecutivos · ARS · valuación al último precio", 97), ""]
  let previous: Round["snapshot"] | undefined
  let accumulated = 0
  for (const round of rounds) {
    const { id, snapshot: s } = round
    const name = (key: string) => s.strategies.find(x => x.id === key)?.name ?? key
    let total = ""
    for (const [i, bar] of s.bars.entries()) {
      const fills = s.fills.filter(f => f.time <= bar.time)
      const events = s.events.filter(e => e.time <= bar.time)
      const hooks = events.filter(e => ["analyze", "notify"].includes(e.type))
      const teams = s.strategies.map(a => {
        const history = fills.filter(f => f.strategyId === a.id)
        const initial = previous?.results.find(r => r.id === a.id)
        const qty = history.reduce((n, f) => n + (f.side === "buy" ? f.qty : -f.qty), initial?.qty ?? 0)
        const value = s.results.find(r => r.id === a.id)?.equity[i]?.value ?? a.budget
        const last = [...(previous?.events ?? []), ...events].findLast(e => e.strategyId === a.id && ["signal", "fill", "blocked"].includes(e.type))
        const action = last?.type === "signal" ? (qty ? "Venta pendiente" : "Compra pendiente")
          : last?.type === "blocked" ? "Bloqueo" : last ? (qty ? "Compra" : "Venta") : "Sin señal"
        return { a, qty, net: value - (initial?.equity.at(-1)?.value ?? a.budget), last, action }
      })
      const net = teams.reduce((n, a) => n + a.net, 0)
      const pos = teams.reduce((n, a) => n + a.qty, 0)
      total = "P&L " + pnl(net) + "   ·   " + pos + " GGAL   ·   " + fills.length + " ejecuciones"
      const prices = s.bars.slice(Math.max(0, i - w + 21), i + 1).map(b => b.close)
      const low = Math.min(...prices), range = Math.max(...prices) - low
      const spark = prices.map(p => "▁▂▃▄▅▆▇█"[Math.round((p - low) * 7 / (range || 1))]).join("")
      const heading = "R" + id + "/" + rounds.length + "  " + clock(bar.time) + " ART  " + (i + 1) + "/" + s.bars.length
      const top = [
        line((wide ? "IOL  /  CORTEX     SIMULACIÓN     " : "") + heading + "    " + round.title, 96),
        ...(wide ? paragraph("Hipótesis   " + round.hypothesis).slice(0, 3) : [line(round.hypothesis)]),
        line("GGAL  $" + fmt(bar.close) + "   " + spark, 93),
        line(total + (wide ? "    /    Acumulado " + pnl(accumulated + net) : ""), tone(net)),
        ...(id > 1 && wide ? [line("○ Laboratorio v" + id + "   ·   Variante inactiva en evaluación", 90)] : []),
        section("EQUIPOS  /  ESTRATEGIAS"),
      ]
      for (const { a, net, qty, last, action } of teams) {
        const label = (a.enabled ? "● " : "○ ") + a.name + " v" + a.version
        const state = !a.enabled ? "Inactiva" : qty ? "En posición" : "Activa"
        const detail = last ? clock(last.time).slice(0, 5) + " " + action : action
        if (wide) {
          top.push(line(clip(label, 27).padEnd(28) + state.padEnd(13) + (qty + " GGAL").padEnd(10)
            + pnl(net).padStart(12) + "   " + (a.enabled ? detail : "—"), a.enabled ? tone(net) : 90))
          if (h >= 26 && teams.length <= 4)
            top.push(line("↳ " + a.window + " velas    stop " + a.stopPct + "%    objetivo " + a.takePct + "%    capital $" + fmt(a.budget), 90))
        } else {
          top.push(line(clip(label, w - 15).padEnd(w - 14) + pnl(net), a.enabled ? tone(net) : 90))
          if (h >= 18) top.push(line(state + " · " + qty + " u · " + (a.enabled ? detail : "—")))
        }
      }
      const trades = fills.slice().reverse().map(f => line((f.time === bar.time ? "▸ " : "· ") + clock(f.time)
        + (f.side === "buy" ? "  COMPRA " : "  VENTA  ") + String(f.qty).padStart(3) + " × $" + fmt(f.price)
        + "   " + name(f.strategyId) + (wide ? "    ·    comisión $" + fmt(f.fee) : ""), f.time === bar.time ? 93 : 37))
      const tasks = hooks.slice().reverse().flatMap(e => paragraph(clock(e.time) + (e.type === "analyze" ? "  ANÁLISIS  " : "  AVISO  ") + e.text, e.time === bar.time ? 93 : 37))
      const latest = events.findLast(e => ["signal", "blocked", "fill", "start"].includes(e.type))
      const activity = latest && wide && h >= 26 ? paragraph(clock(latest.time) + "  " + latest.actor + "  /  " + latest.text, 97).slice(0, 2) : []
      const room = h - top.length - activity.length - 2
      const limit = Math.max(1, Math.floor(room / 2))
      const body = [...top, section("EJECUCIONES  ·  " + fills.length),
        ...(trades.length ? trades.slice(0, limit) : [line("Sin operaciones", 90)]),
        section("HOOKS Y TAREAS  ·  " + hooks.length),
        ...(tasks.length ? tasks.slice(0, Math.max(1, room - limit)) : [line("En espera de señal", 90)]), ...activity]
      const active = latest?.time === bar.time || hooks.at(-1)?.time === bar.time
      frames.push({ round: id, kind: "bar", ms: active ? 850 : 220, text: body.slice(0, h).join("\n") })
    }
    previous = s
    accumulated += s.results.reduce((sum, r) => sum + r.net, 0)
    const d = discussion.get(id)
    const review = [...paragraph(round.title, 97), ...paragraph("Hipótesis · " + round.hypothesis),
      ...paragraph(total, 93), ...paragraph("Comité por reglas · " + round.decision, 97), ""]
    if (d?.recorded?.length) review.push(...paragraph("RETROSPECTIVA GRABADA DE WORKERS  /  Posterior al cierre · sin efecto en las decisiones", 93), "")
    for (const [origin, notes] of [["Workers grabados", d?.recorded], ["Agentes LLM", d?.agents], ["Reglas", round.notes]] as const) {
      if (origin === "Reglas" && (d?.recorded?.length || d?.agents?.length)) {
        pages(id, "review", "R" + id + "  /  RETROSPECTIVA", review)
        review.length = 0
      }
      for (const n of notes ?? []) review.push(...paragraph(origin + "  /  " + n.team.replace(/ · reglas$/, ""), 96),
        ...paragraph(n.action, 97), ...paragraph("Evidencia · " + n.evidence), "")
    }
    if (d?.unavailable) review.push(line("Agentes no disponibles", 93))
    pages(id, "review", "R" + id + "  /  RETROSPECTIVA  ·  REGLAS", review)
    summary.push(...paragraph("R" + id + "   " + round.title, 96), ...paragraph(total, 93), ...paragraph(round.decision), "")
  }
  summary.splice(1, 0, line("P&L acumulado   " + pnl(accumulated), tone(accumulated)))
  pages(0, "summary", "IOL CORTEX  /  RESUMEN", summary)
  return frames
}
