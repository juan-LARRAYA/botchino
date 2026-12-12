// Oficina de agentes: lógica pura (sin IO) para el árbol, los mensajes y el parser de comandos.
// Regla de honestidad: cada texto sale de un dato real de out/*.json o config/teams.yaml y lleva su fuente.
import type { Member } from "../debate/roster"

export type Channel = "trading" | "quant" | "risk" | "retrospectives" | "system"
export type Status = "idle" | "trabajando" | "esperando" | "deshabilitado"
export type Mode = "reglas" | "modelo"

export type Evidence = { source: string, path: string, data: unknown }
export type Message = {
  id: string, at: string, agent: string, author: string, channel: Channel, text: string,
  mode: Mode, evidence?: Evidence, refs?: string[], kind?: "agente" | "usuario" | "orquestador", session?: string
}
export type Agent = {
  id: string, name: string, role: string, channel: Channel, source: string,
  enabled: boolean, aliases: string[], tools: string[], hooks: string[]
}
export type Team = { id: string, name: string, enabled: boolean, source: string, agents: Agent[] }

/* ---------- Datos de entrada (subconjunto tipado de out/desk.json, out/matrix.json, out/memory.json) ---------- */
type Changes = Record<string, { from: unknown, to: unknown }>
type Challenger = {
  id: string, author: string, hypothesis: string, changes: Changes, decision: string, reason: string,
  gates?: string[], deltaVsChampion?: number, result?: { netPnl: number, trades: number, maxDrawdownPct: number }
}
type Trade = { t: string, symbol: string, side: "buy" | "sell", qty: number, price: number, strategy: string, pnl?: number }
type Round = {
  round: number, champion: { id: string, params: Record<string, unknown> },
  championResult: { netPnl: number, maxDrawdownPct: number, trades: number, fees: number },
  challengers: Challenger[], trades?: Trade[], lessons?: string[]
}
type ScanRow = { symbol: string, score: number, verdict: string, edgeAfterCostPct: number, spreadPct: number, reasons?: string[], gates?: string[] }
export type Desk = {
  generatedAt: string, scanner?: ScanRow[], rounds?: Round[],
  governance?: Record<string, number | string>,
  diagnosis?: { strategy: string, netPnl: number, grossPnl: number, commissions: number, spreadCost: number,
    causes: { cause: string, amount: number, evidence: string }[] },
  summary?: { controlNet: number, activeNet: number, delta: number }
}
type MxEvent = { strategyId: string, symbol: string, time: number, type: string, reason: string }
export type Matrix = {
  generatedAt: string,
  strategies?: { id: string, version: number, kind: string, params: Record<string, unknown> }[],
  cells?: { strategyId: string, symbol: string, selected: boolean, eligible: boolean, netPnl: number, trades: number, halted: boolean }[],
  events?: MxEvent[]
}
export type Memory = { pending?: { id: string, author: string, hypothesis: string, changes: Changes }[], rejected?: unknown[] }

/* ---------- Árbol ---------- */
// Alias de presentación: el rol de teams.yaml se muestra con el nombre que usan las rondas (author en out/desk.json).
const ROLE_VIEW: Record<string, { name: string, channel: Channel, aliases: string[] }> = {
  analista: { name: "Performance Analyst", channel: "retrospectives", aliases: ["performance", "analista", "analisis", "análisis", "pa"] },
  riesgo: { name: "Risk", channel: "risk", aliases: ["risk", "riesgo", "control"] },
  investigacion: { name: "Investigación", channel: "system", aliases: ["investigacion", "investigación", "contexto"] },
}

export const ORCHESTRATOR: Agent = {
  id: "orquestador", name: "Account Manager", role: "orquestador", channel: "system",
  source: "src/office (parser de comandos)", enabled: true, aliases: ["orquestador", "am"], tools: [], hooks: [],
}

export function buildTree(roster: Member[], teamIds: { id: string, name: string, enabled: boolean }[]): Team[] {
  const teams: Team[] = teamIds.map(t => ({
    id: t.id, name: t.name, enabled: t.enabled, source: "config/teams.yaml", agents: [],
  }))
  for (const m of roster) {
    const view = ROLE_VIEW[m.role] ?? { name: m.name, channel: "system" as Channel, aliases: [] }
    const team = teams.find(t => t.name === m.team || t.id === m.team)
    if (!team) continue
    team.agents.push({
      id: m.id, name: view.name, role: m.role, channel: view.channel, source: "config/teams.yaml · members." + m.id,
      enabled: m.enabled, aliases: [m.id, ...view.aliases], tools: m.tools, hooks: m.hooks,
    })
  }
  // La mesa de operación no está en teams.yaml: son módulos del sistema con salida propia.
  teams.push({
    id: "mesa", name: "Mesa de operación", enabled: true, source: "módulos del sistema (no configurables en teams.yaml)",
    agents: [
      { id: "quant", name: "Quant", role: "scanner", channel: "quant", source: "src/scanner → out/desk.json · scanner",
        enabled: true, aliases: ["quant", "scanner"], tools: [], hooks: [] },
      { id: "trading", name: "Trading", role: "matriz", channel: "trading", source: "src/matrix → out/matrix.json",
        enabled: true, aliases: ["trading", "mesa", "trader"], tools: [], hooks: [] },
    ],
  })
  return teams
}

export const allAgents = (teams: Team[]) => [ORCHESTRATOR, ...teams.flatMap(t => t.agents)]

export function findAgent(teams: Team[], token: string): Agent | undefined {
  const key = normalize(token)
  for (const team of teams) {
    if (normalize(team.id) === key || normalize(team.name) === key) return team.agents.find(a => a.enabled) ?? team.agents[0]
    const agent = team.agents.find(a => a.aliases.some(alias => normalize(alias) === key) || normalize(a.name) === key)
    if (agent) return agent
  }
}

/* ---------- Parser de comandos ---------- */
export type Command =
  | { kind: "retro", scope?: string }
  | { kind: "message", target: string, text: string }
  | { kind: "change", strategy: string, param: string, value: string, hypothesis?: string }
  | { kind: "rollback", strategy: string }
  | { kind: "help" }

export const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim()

export function parseCommand(input: string): Command {
  const raw = input.trim().replace(/\s+/g, " ")
  const at = raw.match(/^@([\p{L}\d_-]+)[\s:,]*(.*)$/u)
  if (at) return { kind: "message", target: at[1], text: at[2].trim() }
  const n = normalize(raw)
  const rb = raw.match(/^(?:revert[ií]r?|revertí|rollback(?:\s+de)?)\s+(?:la\s+estrategia\s+|el\s+|la\s+)?([^\s.,;]+)/iu)
  if (rb) return { kind: "rollback", strategy: rb[1] }
  const change = raw.match(/^(?:cambia|cambiá|cambiar|cambie|setea|seteá|pone|poné)\s+(?:la\s+estrategia\s+|el\s+|la\s+)?(\S+)\s+(?:el\s+|la\s+)?(\S+)\s+(?:a|en|=)\s+(\S+?)(?:[.,;]?\s+(?:porque|ya que|hipotesis:?|hipótesis:?)\s+(.+))?[.]?$/iu)
  if (change) return { kind: "change", strategy: change[1], param: change[2], value: change[3], hypothesis: change[4]?.trim() }
  if (/\bretro(spectiva)?s?\b/.test(n)) {
    const scope = raw.match(/\bretro(?:spectiva)?\s+(?:sobre|de|del|para)\s+(?:la\s+|el\s+)?(.+)$/iu)?.[1]?.replace(/[.?!]+$/, "").trim()
    return scope ? { kind: "retro", scope } : { kind: "retro" }
  }
  return { kind: "help" }
}

export const HELP = [
  "abrí una retro · corre el aprendizaje y publica Performance Analyst, Risk y Quant",
  "retro sobre GGAL · igual, enfocada en un papel o estrategia",
  "@risk ¿cuánta exposición tenemos? · mensaje a un equipo (@risk @quant @trading @analisis)",
  "cambiá Ruptura window a 8 porque … · crea una propuesta, no edita configs",
  "revertí ggal-v2 · pide rollback a la mesa (POST :3418/api/rollback)",
]

/* ---------- Cálculos que los agentes pueden responder ya ---------- */
const fmt = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2, minimumFractionDigits: 0 })
export const money = (n: number) => (n < 0 ? "-$" : "$") + fmt.format(Math.abs(n))
const fmtChanges = (c: Changes) => Object.entries(c).map(([k, v]) => `${k} ${String(v.from)}→${String(v.to)}`).join(", ")
const lastRound = (d: Desk) => d.rounds?.at(-1)

export function exposure(desk: Desk) {
  const r = lastRound(desk)
  const book = new Map<string, { qty: number, price: number }>()
  for (const t of r?.trades ?? []) {
    const p = book.get(t.symbol) ?? { qty: 0, price: t.price }
    p.qty += t.side === "buy" ? t.qty : -t.qty
    p.price = t.price
    book.set(t.symbol, p)
  }
  const rows = [...book].filter(([, p]) => p.qty !== 0).map(([symbol, p]) => ({ symbol, qty: p.qty, value: p.qty * p.price }))
  const total = rows.reduce((s, r) => s + r.value, 0)
  return { round: r?.round, rows, total, trades: r?.trades?.length ?? 0 }
}

type Draft = Omit<Message, "id" | "at" | "mode"> & { at?: string }

export function riskReport(desk: Desk): Draft {
  const e = exposure(desk)
  const cap = Number(desk.governance?.capital ?? 0)
  const maxDd = desk.governance?.max_drawdown_pct
  const dd = lastRound(desk)?.championResult.maxDrawdownPct
  const pos = e.rows.length
    ? e.rows.map(r => `${r.symbol} ${r.qty} nominales (${money(r.value)})`).join(" · ")
    : "sin posiciones abiertas"
  const pct = cap && e.total ? ` = ${fmt.format(e.total / cap * 100)}% del capital` : ""
  return {
    agent: "riesgo", author: "Risk", channel: "risk",
    text: `Reviso exposición R${e.round ?? "?"}: ${pos}. Total ${money(e.total)}${pct}. Caída máx. ${dd === undefined ? "?" : fmt.format(dd)}% vs límite ${maxDd ?? "?"}%.`,
    evidence: { source: "out/desk.json", path: `rounds[${(desk.rounds?.length ?? 1) - 1}].trades + governance`, data: { exposure: e, governance: desk.governance } },
  }
}

const pct2 = (n: number) => n.toFixed(2).replace(".", ",") + "%"
const VERDICT: Record<string, string> = { candidate: "Candidato", watch: "Observar", avoid: "Evitar" }

// Gate de gobernanza que usa la mesa: movimiento mediano del medio al horizonte configurado vs costo × múltiplo.
export function moveGate(row: ScanRow) {
  const gate = row.gates?.find(g => /Movimiento mediano a \d+ velas/.test(g))
  const m = gate?.match(/a (\d+) velas ([\d.]+)% ([<≥>]=?) ([\d.]+)%/)
  if (!gate || !m) return { gate, move: undefined, required: undefined, bars: undefined, passed: undefined }
  return { gate, bars: Number(m[1]), move: Number(m[2]), required: Number(m[4]), passed: m[3].startsWith(">") || m[3] === "≥" }
}

export function quantReport(desk: Desk): Draft {
  const rows = (desk.scanner ?? []).map(r => ({ ...r, ...moveGate(r) }))
  const ranked = [...rows].sort((a, b) => (b.move ?? -1) - (a.move ?? -1) || b.score - a.score)
  const top = ranked.slice(0, 3)
  const req = rows.find(r => r.required !== undefined)
  const label = (v: string) => VERDICT[v] ?? v
  const counts = Object.entries(rows.reduce<Record<string, number>>((acc, r) => (acc[label(r.verdict)] = (acc[label(r.verdict)] ?? 0) + 1, acc), {}))
    .map(([k, n]) => `${n} en ${k}`).join(", ")
  const text = top.length
    ? `Gate de gobernanza: movimiento mediano a ${req?.bars ?? 20} velas vs ${pct2(req?.required ?? 0)} requerido. Top 3: ` +
      top.map(r => `${r.symbol} ${r.move === undefined ? "sin dato" : pct2(r.move)} (${r.passed === undefined ? "sin gate" : r.passed ? "cumple" : "no cumple"}, ${label(r.verdict)})`).join(" · ") +
      `. Universo: ${counts}.`
    : "El scanner no tiene filas en out/desk.json."
  return { agent: "quant", author: "Quant", channel: "quant", text,
    evidence: { source: "out/desk.json", path: "scanner[*].gates[Movimiento mediano] + verdict",
      data: ranked.map(r => ({ symbol: r.symbol, move: r.move, required: r.required, passed: r.passed, verdict: r.verdict, gate: r.gate })) } }
}

export function tradingReport(desk: Desk, matrix?: Matrix): Draft {
  const r = lastRound(desk)
  const lastTrade = r?.trades?.at(-1)
  const strategies = matrix?.strategies?.map(s => `${s.id} v${s.version}`) ?? []
  const lastSignal = matrix?.events?.filter(e => e.type === "Señal").at(-1)
  const parts = [
    r ? `Campeón ${r.champion.id}${desk.diagnosis ? ` (${desk.diagnosis.strategy})` : ""} neto ${money(r.championResult.netPnl)} en R${r.round}` : "Sin rondas",
    strategies.length ? `matriz: ${strategies.join(", ")}` : "matriz sin generar",
    lastSignal ? `última señal ${lastSignal.strategyId} ${lastSignal.symbol} «${lastSignal.reason}» ${hhmm(new Date(lastSignal.time * 1000).toISOString())}` : "",
    lastTrade ? `última orden ${lastTrade.side === "buy" ? "compra" : "venta"} ${lastTrade.qty} ${lastTrade.symbol} a ${money(lastTrade.price)} (${lastTrade.strategy})` : "",
  ].filter(Boolean)
  return {
    agent: "trading", author: "Trading", channel: "trading", text: parts.join(" · ") + ".",
    evidence: { source: matrix ? "out/desk.json + out/matrix.json" : "out/desk.json",
      path: "rounds[-1].champion/trades[-1] · strategies · events[Señal][-1]",
      data: { champion: r?.champion, lastTrade, strategies: matrix?.strategies, lastSignal } },
  }
}

export function performanceReport(desk: Desk, scope?: string): Draft {
  const d = desk.diagnosis
  const r = lastRound(desk)
  const top = d ? [...d.causes].sort((a, b) => b.amount - a.amount)[0] : undefined
  const focus = scopeNote(desk, scope)
  const text = d
    ? `${focus}${d.strategy} perdió ${money(d.netPnl)} netos: comisiones ${money(d.commissions)}, spread ${money(d.spreadCost)}, precio ${money(-d.grossPnl)}. Mayor causa: ${top?.cause}.` +
      (r ? ` En R${r.round} el control dejó ${money(r.championResult.netPnl)} en ${r.championResult.trades} operaciones.` : "")
    : "No hay diagnóstico en out/desk.json."
  return { agent: "analista", author: "Performance Analyst", channel: "retrospectives", text,
    evidence: { source: "out/desk.json", path: "diagnosis + rounds[-1].championResult", data: { diagnosis: d, round: r?.round, championResult: r?.championResult } } }
}

function scopeNote(desk: Desk, scope?: string) {
  if (!scope) return ""
  const n = normalize(scope)
  const symbols = (desk.scanner ?? []).map(s => s.symbol)
  const sym = symbols.find(s => n.includes(s.toLowerCase()))
  if (sym && sym !== "GGAL") return `Retro sobre ${sym}: las rondas sólo cubren GGAL; reporto GGAL. `
  return `Retro sobre ${scope}: `
}

export function riskProposals(desk: Desk): Draft {
  const r = lastRound(desk)
  const mine = (r?.challengers ?? []).filter(c => c.author === "Risk")
  const text = mine.length
    ? `Propongo ${mine.length}: ` + mine.map(c => `${fmtChanges(c.changes)} — ${c.hypothesis}`).join(" · ")
    : "Sin propuestas de Risk en la última ronda."
  return { agent: "riesgo", author: "Risk", channel: "retrospectives", text,
    evidence: { source: "out/desk.json", path: `rounds[-1].challengers[author=Risk]`, data: mine } }
}

const DECISION: Record<string, string> = {
  promoted: "promovida", rejected: "rechazada", waiting: "en espera", no_effect: "sin efecto", rollback: "revertida",
}

export function quantVerdict(desk: Desk): Draft {
  const r = lastRound(desk)
  const cs = r?.challengers ?? []
  const lines = cs.map(c => {
    const fail = c.gates?.find(g => g.startsWith("Falla"))?.replace(/^Falla · /, "")
    return `${c.id} ${fmtChanges(c.changes)}: ${DECISION[c.decision] ?? c.decision}${fail ? ` (${fail})` : c.reason ? ` (${c.reason})` : ""}`
  })
  const promoted = cs.filter(c => c.decision === "promoted").length
  const rejected = cs.filter(c => c.decision === "rejected").length
  const head = cs.length
    ? `R${r?.round}: ${promoted} promovidas, ${rejected} rechazadas, ${cs.length - promoted - rejected} sin decidir. Campeón sigue ${r?.champion.id}. `
    : "Sin challengers en la última ronda. "
  return { agent: "quant", author: "Quant", channel: "retrospectives", text: head + lines.join(" · "),
    evidence: { source: "out/desk.json", path: "rounds[-1].challengers[*].decision/gates", data: cs.map(c => ({ id: c.id, decision: c.decision, gates: c.gates, reason: c.reason, delta: c.deltaVsChampion })) } }
}

export function retroMessages(desk: Desk, scope?: string): Draft[] {
  return [performanceReport(desk, scope), riskProposals(desk), quantVerdict(desk)]
}

export function teamReply(agent: Agent, desk: Desk, matrix?: Matrix): Draft {
  if (!agent.enabled) return { agent: agent.id, author: agent.name, channel: agent.channel,
    text: `Estoy deshabilitado en config/teams.yaml (${agent.id}); no puedo responder.`,
    evidence: { source: "config/teams.yaml", path: "members." + agent.id + ".enabled", data: { enabled: false } } }
  if (agent.id === "quant") return quantReport(desk)
  if (agent.id === "trading") return tradingReport(desk, matrix)
  if (agent.role === "riesgo") return riskReport(desk)
  if (agent.role === "analista") return performanceReport(desk)
  return { agent: agent.id, author: agent.name, channel: agent.channel, text: "Sin cálculo disponible para este agente." }
}

/* ---------- Mensajes base derivados de los archivos (estado actual de cada agente) ---------- */
export function baseline(desk: Desk, matrix?: Matrix, memory?: Memory): Message[] {
  const at = desk.generatedAt
  const msgs: Draft[] = [quantReport(desk), tradingReport(desk, matrix), riskReport(desk), performanceReport(desk)]
  const r = lastRound(desk)
  if (r) msgs.push({ agent: "analista", author: "Performance Analyst", channel: "retrospectives",
    text: (r.lessons ?? []).at(-1) ?? "Sin lecciones.", evidence: { source: "out/desk.json", path: "rounds[-1].lessons", data: r.lessons } })
  if (memory?.pending?.length) msgs.push({ agent: "riesgo", author: "Risk", channel: "risk",
    text: `Espero la próxima ronda: ${memory.pending.length} propuestas pendientes (${memory.pending.filter(p => p.author === "Risk").length} mías).`,
    evidence: { source: "out/memory.json", path: "pending", data: memory.pending.map(p => ({ id: p.id, author: p.author, changes: p.changes })) } })
  return msgs.map((m, i) => ({ ...m, id: `base-${i}-${at}`, at: m.at ?? (m.agent === "trading" && matrix ? matrix.generatedAt : at), mode: "reglas", kind: "agente" }))
}

export function statusFrom(agent: Agent, memory?: Memory): Status {
  if (!agent.enabled) return "deshabilitado"
  const pending = memory?.pending ?? []
  if ((agent.role === "riesgo" && pending.some(p => p.author === "Risk")) ||
      (agent.role === "analista" && pending.some(p => p.author === "Performance Analyst"))) return "esperando"
  return "idle"
}

/* ---------- Propuestas ---------- */
export type Proposal = {
  id: string, createdAt: string, author: "usuario", strategy: string, param: string,
  change: { from: unknown, to: unknown }, hypothesis: string, status: "pendiente de evaluación en la próxima ronda", source: string
}

export function buildProposal(cmd: Extract<Command, { kind: "change" }>, desk: Desk, matrix: Matrix | undefined, id: string, at: string):
  { ok: true, proposal: Proposal } | { ok: false, error: string } {
  const key = normalize(cmd.strategy)
  const r = lastRound(desk)
  const candidates: { name: string, params: Record<string, unknown>, source: string }[] = [
    ...(matrix?.strategies ?? []).map(s => ({ name: s.id, params: s.params, source: "out/matrix.json · strategies." + s.id })),
    ...(r ? [{ name: r.champion.id, params: r.champion.params, source: "out/desk.json · rounds[-1].champion" }] : []),
  ]
  const strat = candidates.find(c => normalize(c.name) === key) ??
    (["campeon", "champion", "control", "ggal"].includes(key) && r ? candidates.at(-1) : undefined)
  if (!strat) return { ok: false, error: `No encuentro la estrategia «${cmd.strategy}». Disponibles: ${candidates.map(c => c.name).join(", ")}.` }
  const param = Object.keys(strat.params).find(p => normalize(p) === normalize(cmd.param))
  if (!param) return { ok: false, error: `${strat.name} no tiene «${cmd.param}». Parámetros: ${Object.keys(strat.params).join(", ")}.` }
  const from = strat.params[param]
  const num = Number(cmd.value.replace(",", "."))
  const to = typeof from === "number" ? num : cmd.value
  if (typeof from === "number" && !Number.isFinite(num)) return { ok: false, error: `${param} es numérico; «${cmd.value}» no es un número.` }
  return { ok: true, proposal: {
    id, createdAt: at, author: "usuario", strategy: strat.name, param, change: { from, to },
    hypothesis: cmd.hypothesis || "Sin hipótesis explícita del usuario.",
    status: "pendiente de evaluación en la próxima ronda", source: strat.source,
  } }
}

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Argentina/Buenos_Aires" })
