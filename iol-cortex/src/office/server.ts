// Oficina de agentes · bun src/office/server.ts → http://127.0.0.1:3420
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "yaml"
import { parseRoster } from "../debate/roster"
import { PROVIDERS, cliModel, loadAgentsConfig, resolveChoice, saveAgentsConfig, setChoice, type Resolved } from "../agents/config"
import {
  ORCHESTRATOR, HELP, allAgents, baseline, buildProposal, buildTree, findAgent, parseCommand, retroMessages,
  statusFrom, teamReply, type Agent, type Desk, type Matrix, type Memory, type Message, type Mode, type Proposal, type Status, type Team,
} from "./model"
import { createSessions } from "./sessions"

const ROOT = join(import.meta.dir, "../..")
const OUT = join(ROOT, "out/office")
const LOG = join(OUT, "log.jsonl")
const PROPOSALS = join(OUT, "proposals.json")
const AGENTS_YAML = join(ROOT, "config/agents.yaml")
const PORT = Number(process.env.PORT ?? 3420)
const DESK_URL = process.env.DESK_URL ?? "http://127.0.0.1:3418"
const LLM = process.env.OFFICE_LLM === "1"
mkdirSync(OUT, { recursive: true })
const sessions = createSessions(ROOT)

const readJson = <T>(rel: string): T | undefined => {
  try { return JSON.parse(readFileSync(join(ROOT, rel), "utf8")) as T } catch { return undefined }
}

function loadTeams(): { teams: Team[], error?: string } {
  try {
    const source = readFileSync(join(ROOT, "config/teams.yaml"), "utf8")
    const raw = parse(source) as { teams: { id: string, name: string, enabled: boolean }[] }
    return { teams: buildTree(parseRoster(source), raw.teams) }
  } catch (e) {
    return { teams: buildTree([], []), error: (e as Error).message }
  }
}

function choiceFor(agentId: string, teams: Team[]): Resolved {
  const team = teams.find(t => t.agents.some(a => a.id === agentId))
  try { return resolveChoice(loadAgentsConfig(AGENTS_YAML), agentId, team?.id) }
  catch { return { provider: "none", model: null, budget_per_round: 0, scope: "default" } }
}

/* ---------- Estado vivo: log persistente + estados transitorios ---------- */
let seq = 0
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`
const log: Message[] = []
if (existsSync(LOG)) for (const line of readFileSync(LOG, "utf8").split("\n")) {
  if (!line.trim()) continue
  try { const e = JSON.parse(line); if (e.message) log.push(e.message) } catch {}
}
const live = new Map<string, Status>()
const used = new Map<string, number>() // llamadas de modelo por agente en la ronda actual
let busy = false
let runStartedAt = new Date().toISOString() // "Esta corrida": desde que arrancó el proceso o desde el último reset

function publish(m: Omit<Message, "id" | "at"> & { at?: string, session?: string }, refs: string[] = []): Message {
  const msg: Message = { ...m, id: newId("m"), at: m.at ?? new Date().toISOString(), refs: [...(m.refs ?? []), ...refs] }
  log.push(msg)
  appendFileSync(LOG, JSON.stringify({ id: msg.id, at: msg.at, author: msg.author, kind: msg.kind, channel: msg.channel, refs: msg.refs, mode: msg.mode, message: msg }) + "\n")
  return msg
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

// Redacción con modelo: sólo con OFFICE_LLM=1, provider habilitado, presupuesto disponible y el aislamiento de src/agents.
async function draftWithModel(agentId: string, choice: Resolved, text: string, context: unknown): Promise<{ text: string, mode: Mode, executedWith: string }> {
  if (choice.provider === "none") return { text, mode: "reglas", executedWith: "reglas (provider none)" }
  if (!LLM) return { text, mode: "reglas", executedWith: `reglas (OFFICE_LLM≠1; configurado ${choice.provider}/${choice.model})` }
  if ((used.get(agentId) ?? 0) >= choice.budget_per_round) return { text, mode: "reglas", executedWith: `reglas (presupuesto ${choice.budget_per_round}/ronda agotado)` }
  const prompt = JSON.stringify({ instruccion: "Reescribí el borrador en una o dos oraciones, en español rioplatense. No agregues datos que no estén en el contexto.", borrador: text, contexto: context }).slice(0, 6000)
  try {
    used.set(agentId, (used.get(agentId) ?? 0) + 1)
    if (choice.provider === "claude-code") {
      const { runClaude } = await import("../agents/claude")
      return { text: await runClaude(prompt, cliModel(choice)), mode: "modelo", executedWith: `claude-code/${cliModel(choice)}` }
    }
    if (choice.provider === "codex") {
      const { codex } = await import("../agents/codex")
      return { text: await codex.ask(prompt, cliModel(choice)), mode: "modelo", executedWith: `codex/${cliModel(choice)}` }
    }
    return { text, mode: "reglas", executedWith: "reglas (provider api sin SDK conectado en la oficina)" }
  } catch (e) {
    return { text, mode: "reglas", executedWith: `reglas (fallo ${choice.provider}: ${(e as Error).message.slice(0, 120)})` }
  }
}

type Draft = ReturnType<typeof teamReply>

// Cada despertar = sesión nueva: sin historial, contexto = memoria + sesión anterior + evidencia del evento.
async function wake(agent: Agent, trigger: string, teams: Team[], draft: Draft, refs: string[], strategies: string[]) {
  const choice = choiceFor(agent.id, teams)
  const memory = readJson<Memory & Record<string, unknown>>("out/memory.json")
  const s = sessions.start({ agent: agent.id, agentName: agent.name, trigger, choice, memory: memory as never, event: draft.evidence ?? null })
  s.read("out/memory.json")
  for (const src of (draft.evidence?.source ?? "").split(" + ")) if (src) s.read(src)
  s.strategy(...strategies)
  const out = await draftWithModel(agent.id, choice, draft.text, { sesion: s.id, memoria: s.context.memory, anterior: s.context.previous, evento: draft.evidence })
  const msg = publish({ ...draft, text: out.text, mode: out.mode, kind: "agente", session: s.id }, [...refs, s.id])
  s.message(out.text, out.mode)
  s.end(out.text, out.executedWith)
  return msg
}

function orchestratorSession(trigger: string, event: unknown, strategies: string[], teams: Team[]) {
  const s = sessions.start({ agent: "orquestador", agentName: ORCHESTRATOR.name, trigger, choice: choiceFor("orquestador", teams), memory: readJson("out/memory.json"), event })
  s.strategy(...strategies)
  return s
}

/* ---------- Comandos ---------- */
const strategiesOf = (desk?: Desk) => {
  const r = desk?.rounds?.at(-1)
  return r ? [r.champion.id, ...r.challengers.map(c => c.id)] : []
}

async function runRetro(cmdId: string, teams: Team[], scope?: string) {
  busy = true
  used.clear() // nueva ronda → se renueva el presupuesto de llamadas
  const agents = ["analista", "riesgo", "quant"]
  for (const a of agents) live.set(a, "trabajando")
  const proc = Bun.spawn(["bun", "run", "learn"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) {
    for (const a of agents) live.delete(a)
    publish({ agent: "orquestador", author: ORCHESTRATOR.name, channel: "system", kind: "orquestador", mode: "reglas",
      text: `bun run learn falló (código ${code}). No publico conclusiones sin datos nuevos.`,
      evidence: { source: "bun run learn", path: "stderr", data: (stderr || stdout).slice(-2000) } }, [cmdId])
    busy = false
    return
  }
  publish({ agent: "orquestador", author: ORCHESTRATOR.name, channel: "system", kind: "orquestador", mode: "reglas",
    text: "bun run learn terminó: out/desk.json regenerado. Abro la retro en #retrospectives con sesiones nuevas por agente.",
    evidence: { source: "bun run learn", path: "stdout", data: stdout.slice(-2000) } }, [cmdId])
  const desk = readJson<Desk>("out/desk.json")
  if (!desk) { for (const a of agents) live.delete(a); busy = false; return }
  const all = allAgents(teams)
  const r = desk.rounds?.at(-1)
  for (const draft of retroMessages(desk, scope)) {
    await wait(1200)
    const agent = all.find(a => a.id === draft.agent)
    if (!agent) continue
    const mine = draft.agent === "riesgo" ? (r?.challengers ?? []).filter(c => c.author === "Risk").map(c => c.id)
      : draft.agent === "quant" ? strategiesOf(desk) : r ? [r.champion.id] : []
    await wake(agent, `retro${scope ? " sobre " + scope : ""}`, teams, draft, [cmdId, "out/desk.json@" + desk.generatedAt], mine)
    live.set(draft.agent, "idle")
  }
  for (const a of agents) live.delete(a)
  busy = false
}

async function command(input: string) {
  const text = String(input ?? "").trim().slice(0, 600)
  const user = publish({ agent: "usuario", author: "Vos", channel: "system", kind: "usuario", mode: "reglas", text })
  const cmd = parseCommand(text)
  const desk = readJson<Desk>("out/desk.json")
  const matrix = readJson<Matrix>("out/matrix.json")
  const { teams } = loadTeams()
  const reply = (body: string, extra: Partial<Message> = {}) =>
    publish({ agent: "orquestador", author: ORCHESTRATOR.name, channel: "system", kind: "orquestador", mode: "reglas", text: body, ...extra }, [user.id])

  if (cmd.kind === "retro") {
    if (busy) return reply("Ya hay una retro en curso; esperá a que termine.")
    const r = reply(`Abro una retro${cmd.scope ? ` sobre ${cmd.scope}` : ""}: corro bun run learn y despierto a Performance Analyst, Risk y Quant, cada uno en sesión nueva.`)
    void runRetro(user.id, teams, cmd.scope)
    return r
  }
  if (cmd.kind === "message") {
    const agent = findAgent(teams, cmd.target)
    if (!agent) return reply(`No conozco el equipo «${cmd.target}». Probá @risk, @quant, @trading o @analisis.`)
    if (!desk) return reply("Falta out/desk.json; corré bun run learn.")
    publish({ agent: "usuario", author: "Vos → " + agent.name, channel: agent.channel, kind: "usuario", mode: "reglas", text: cmd.text || "(sin texto)" }, [user.id])
    const r = reply(`Entregué tu mensaje a ${agent.name} en #${agent.channel}; arranca una sesión nueva.`)
    live.set(agent.id, "trabajando")
    const draft = teamReply(agent, desk, matrix)
    const evidence = { ...draft.evidence!, data: { pedido: cmd.text, dato: draft.evidence?.data } }
    const strategies = agent.id === "trading" ? (matrix?.strategies ?? []).map(s => s.id) : agent.role === "riesgo" || agent.role === "analista" ? strategiesOf(desk).slice(0, 1) : []
    setTimeout(() => { void wake(agent, `@${cmd.target}: ${cmd.text}`.slice(0, 120), teams, { ...draft, evidence }, [user.id], strategies).finally(() => live.delete(agent.id)) }, 700)
    return r
  }
  if (cmd.kind === "change") {
    if (!desk) return reply("Falta out/desk.json; corré bun run learn.")
    const id = newId("prop")
    const built = buildProposal(cmd, desk, matrix, id, new Date().toISOString())
    if (!built.ok) return reply(built.error)
    const list = readJson<Proposal[]>("out/office/proposals.json") ?? []
    list.push(built.proposal)
    const tmp = PROPOSALS + "." + process.pid
    writeFileSync(tmp, JSON.stringify(list, null, 2) + "\n")
    renameSync(tmp, PROPOSALS)
    const p = built.proposal
    const s = orchestratorSession(`cambio: ${text}`.slice(0, 120), p, [p.strategy], teams)
    s.read(p.source)
    s.proposal(p.id, p)
    const body = `Propuesta ${p.id}: ${p.strategy} ${p.param} ${String(p.change.from)}→${String(p.change.to)}. No toqué configs; queda pendiente de evaluación en la próxima ronda.`
    s.end(body, "reglas")
    return reply(body, { evidence: { source: "out/office/proposals.json", path: p.id, data: p }, refs: [s.id] })
  }
  if (cmd.kind === "rollback") {
    const s = orchestratorSession(`rollback: ${cmd.strategy}`, { strategyId: cmd.strategy, url: DESK_URL + "/api/rollback" }, [cmd.strategy], teams)
    let body: string
    let data: unknown
    try {
      const res = await fetch(DESK_URL + "/api/rollback", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ strategyId: cmd.strategy }), signal: AbortSignal.timeout(5000) })
      const raw = await res.text()
      try { data = JSON.parse(raw) } catch { data = raw.slice(0, 1000) }
      body = res.status === 404 || res.status === 405 ? `Rollback no disponible aún en la mesa (HTTP ${res.status} en ${DESK_URL}/api/rollback).`
        : res.ok ? `Mesa confirmó el rollback de ${cmd.strategy} (HTTP ${res.status}).`
        : `La mesa rechazó el rollback de ${cmd.strategy} (HTTP ${res.status}).`
    } catch (e) {
      data = (e as Error).message
      body = `Rollback no disponible aún: la mesa no responde en ${DESK_URL}.`
    }
    s.log("rollback", { strategyId: cmd.strategy, response: data })
    s.end(body, "reglas")
    return reply(body, { evidence: { source: "POST " + DESK_URL + "/api/rollback", path: s.id, data: { strategyId: cmd.strategy, response: data } }, refs: [s.id] })
  }
  return reply("No entendí el pedido. Comandos: " + HELP.join(" | "))
}

/* ---------- Snapshot para la UI ---------- */
function snapshot() {
  const desk = readJson<Desk>("out/desk.json")
  const matrix = readJson<Matrix>("out/matrix.json")
  const memory = readJson<Memory>("out/memory.json")
  const { teams, error } = loadTeams()
  let configError: string | undefined
  try { loadAgentsConfig(AGENTS_YAML) } catch (e) { configError = (e as Error).message }
  const base = desk ? baseline(desk, matrix, memory) : []
  const feed = [...base, ...log.filter(m => m.kind !== "usuario" || m.channel !== "system")]
    .sort((a, b) => a.at.localeCompare(b.at))
  const thread = log.filter(m => m.channel === "system" && (m.kind === "usuario" || m.kind === "orquestador"))
  const agents = allAgents(teams).map((a: Agent) => {
    const last = [...feed].reverse().find(m => m.agent === a.id && m.kind !== "usuario")
    const status = live.get(a.id) ?? (a.id === "orquestador" ? (busy ? "trabajando" : "idle") : statusFrom(a, memory))
    const choice = choiceFor(a.id, teams)
    return { id: a.id, status, doing: last?.text ?? (a.enabled ? "Sin eventos todavía." : "Deshabilitado en config/teams.yaml."),
      lastAt: last?.at, lastSource: last?.evidence?.source, choice, used: used.get(a.id) ?? 0 }
  })
  const list = sessions.list()
  return {
    now: new Date().toISOString(), llm: LLM, rosterError: error, configError, providers: PROVIDERS,
    flags: { CORTEX_CLAUDE: process.env.CORTEX_CLAUDE === "1", CORTEX_CODEX: process.env.CORTEX_CODEX === "1" },
    sources: { desk: desk?.generatedAt, matrix: matrix?.generatedAt, memory: !!memory },
    runStartedAt,
    orchestrator: ORCHESTRATOR, teams, agents, feed, thread, help: HELP,
    proposals: readJson<Proposal[]>("out/office/proposals.json") ?? [],
    sessions: list.slice(0, 200),
    strategies: [...new Set(list.flatMap(s => s.strategies))].sort(),
  }
}

const dir = import.meta.dir
const file = (name: string, type: string) => new Response(Bun.file(join(dir, name)), { headers: { "content-type": type, "cache-control": "no-store" } })

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url)
    if (req.method === "GET" && url.pathname === "/") return file("index.html", "text/html; charset=utf-8")
    if (req.method === "GET" && url.pathname === "/office.css") return file("office.css", "text/css; charset=utf-8")
    if (req.method === "GET" && url.pathname === "/office.js") return file("office.js", "text/javascript; charset=utf-8")
    if (req.method === "GET" && url.pathname === "/api/office") return Response.json(snapshot(), { headers: { "cache-control": "no-store" } })
    if (req.method === "GET" && url.pathname.startsWith("/api/sessions/")) {
      const md = sessions.summary(decodeURIComponent(url.pathname.slice("/api/sessions/".length)))
      return md ? new Response(md, { headers: { "content-type": "text/markdown; charset=utf-8" } }) : new Response("No encontrada", { status: 404 })
    }
    if (req.method === "GET" && url.pathname === "/api/strategy") {
      return new Response(sessions.strategyLog(url.searchParams.get("id") ?? ""), { headers: { "content-type": "text/markdown; charset=utf-8" } })
    }
    if (req.method === "POST" && url.pathname === "/api/reset") {
      // Los archivos ya los movió src/matrix/reset.ts a out/archive; acá se vacía la memoria del proceso.
      log.length = 0
      live.clear()
      used.clear()
      runStartedAt = new Date().toISOString()
      return Response.json({ ok: true, runStartedAt })
    }
    if (req.method === "POST" && url.pathname === "/api/agents-config") {
      try {
        const b = await req.json() as { scope?: "agent" | "team" | "default", id?: string, provider?: string, model?: string | null, budget_per_round?: number }
        const scope = b.scope === "team" || b.scope === "default" ? b.scope : "agent"
        const next = setChoice(loadAgentsConfig(AGENTS_YAML), scope, String(b.id ?? ""), {
          provider: b.provider, model: b.provider === "none" ? null : (b.model || null), budget_per_round: Number(b.budget_per_round ?? 0) })
        saveAgentsConfig(AGENTS_YAML, next)
        publish({ agent: "orquestador", author: ORCHESTRATOR.name, channel: "system", kind: "orquestador", mode: "reglas",
          text: `Modelo de ${scope === "default" ? "default" : b.id} → ${b.provider}${b.model && b.provider !== "none" ? "/" + b.model : ""} · ${b.budget_per_round ?? 0} llamadas/ronda. Guardado en config/agents.yaml (backup .bak).`,
          evidence: { source: "config/agents.yaml", path: scope + "." + b.id, data: b } })
        return Response.json({ ok: true })
      } catch (e) {
        return Response.json({ ok: false, error: (e as Error).message }, { status: 400 })
      }
    }
    if (req.method === "POST" && url.pathname === "/api/command") {
      let body: { text?: unknown }
      try { body = await req.json() } catch { return Response.json({ error: "JSON inválido" }, { status: 400 }) }
      if (typeof body.text !== "string" || !body.text.trim()) return Response.json({ error: "Falta text" }, { status: 400 })
      const reply = await command(body.text)
      return Response.json({ reply })
    }
    return new Response("No encontrado", { status: 404 })
  },
})
console.log(`Oficina de agentes en http://${server.hostname}:${server.port} · OFFICE_LLM ${LLM ? "1 (modelo según config/agents.yaml)" : "0 (reglas)"}`)
