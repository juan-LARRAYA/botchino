// Port sin fs de src/live/replay.ts: mismos eventos, mismos disparadores. Los datos causales vienen precomputados
// por src/cloud/export.ts (mismo runner de src/matrix). Agentes: Claude por fetch con presupuesto duro, o reglas.
export type LiveEvent = { type: string; [k: string]: unknown }
type Fill = { strategyId: string; symbol: string; time: number; side: "buy" | "sell"; qty: number; price: number; fee: number; pnl?: number; reason?: string }
type Ev = { strategyId: string; symbol: string; time: number; type: string; reason: string }
export type ReplayData = {
  symbols: string[]; series: Record<string, { time: number; value: number; open: number; high: number; low: number; close: number }[]>
  times: number[]; prevClose: Record<string, number>; daily: Record<string, unknown[]>
  cells: { strategyId: string; symbol: string; capital: number; equity: { time: number; value: number }[]; shadow: { equity: { time: number; value: number }[] } }[]
  spreads: [string, number][]; strategies: string[]
  gate: { fills: Fill[]; events: Ev[] }; shadow: { fills: Fill[]; events: Ev[] }
}
export const MODEL = "claude-sonnet-5-5"
export const MAX_CALLS = 6
export const MAX_DAY = 200
const FEE = 0.005 // config/costs.yaml fee_bps 50
export const AGENTS = [
  { id: "account", name: "Account Manager" },
  { id: "performance", name: "Performance Analyst" },
  { id: "riesgo", name: "Risk" },
  { id: "quant", name: "Quant" },
]
const ORG = "Organigrama IOL Cortex: Account Manager (habla con el cliente, resume), Performance Analyst (P&L y operaciones), Risk (exposición, gate de costo, límites), Quant (señales y parámetros de estrategias). Operación simulada (paper), nunca órdenes reales."
export type ToolCall = { name: string; input: any; summary: string }
export type Ask = (prompt: string, tools: Tool[], exec: (name: string, input: any) => any, onTool: (c: ToolCall) => void) => Promise<{ ok: boolean; json?: any; error?: string; ms: number }>
export type Tool = { name: string; description: string; input_schema: any }
export type Lab = { strategies: { id: string; version: unknown; params: unknown; symbols: unknown; status?: unknown }[]; evals: Record<string, any> }
export type Proposal = { id: string; agent: string; strategyId: string; param: string; from: unknown; to: unknown; hypothesis: string; status: "pendiente"; at: string }
const SYMS = ["GGAL", "YPFD", "BMA", "PAMP", "ALUA", "TXAR"]
export const TOOLS: Tool[] = [
  { name: "get_live_state", description: "Estado de la sala en vivo: P&L total y por estrategia/papel, posiciones abiertas, últimas operaciones, señales bloqueadas por el gate.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "list_strategies", description: "Estrategias del registry con versión activa y parámetros.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "evaluate_strategy", description: "Backtest de src/lab (función pura, datos empaquetados): 1d = último año diario, 1m = sesión de hoy. Devuelve métricas netas de costos.", input_schema: { type: "object", properties: { strategyId: { type: "string" }, symbol: { type: "string", enum: SYMS }, timeframe: { type: "string", enum: ["1d", "1m"] } }, required: ["strategyId", "symbol", "timeframe"], additionalProperties: false } },
  { name: "propose_strategy_change", description: "Crea una propuesta estructurada from→to con hipótesis. NO modifica la estrategia activa: queda pendiente de aprobación (improve).", input_schema: { type: "object", properties: { strategyId: { type: "string" }, param: { type: "string" }, from: {}, to: {}, hypothesis: { type: "string" } }, required: ["strategyId", "param", "to", "hypothesis"], additionalProperties: false } },
]
export type Budget = { day: () => Promise<number>; spend: () => Promise<void> }

export function createReplay(data: ReplayData, opts: { ask: Ask | null; budget: Budget; hint: string; lab: Lab }) {
  const proposals: Proposal[] = []
  let i = 0, playing = false, speed = 1, gate = false, agentsOn = false, callsUsed = 0, rotation = 0, lossStreak = 0, lastWake = -99, busy = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const log: LiveEvent[] = []
  const memory: string[] = []
  const clients = new Set<(e: LiveEvent) => void>()
  let pos = new Map<string, { qty: number; price: number; fee: number }>()
  const recent: Fill[] = []
  const spreads = new Map(data.spreads)
  const at = <T extends { time: number }>(list: T[], t: number) => list.filter((x) => x.time === t)

  function emit(e: LiveEvent) {
    const stamped = { ...e, clock: data.times[Math.max(0, i - 1)] ?? 0, at: Date.now() }
    log.push(stamped)
    if (log.length > 4000) log.splice(0, 1000)
    for (const c of clients) c(stamped)
  }
  function last(sym: string, t: number) { let v = data.series[sym][0]?.value; for (const b of data.series[sym]) if (b.time <= t) v = b.value; return v }
  function pnl(t: number) {
    const open = [], byStrategy: Record<string, number> = {}, bySymbol: Record<string, number> = {}
    for (const cell of data.cells) {
      const curve = gate ? cell.equity : cell.shadow.equity
      const value = curve.findLast((p) => p.time <= t)?.value ?? cell.capital
      const net = value - cell.capital
      byStrategy[cell.strategyId] = (byStrategy[cell.strategyId] ?? 0) + net
      bySymbol[cell.symbol] = (bySymbol[cell.symbol] ?? 0) + net
    }
    for (const [k, p] of pos) {
      if (!p.qty) continue
      const [st, sym] = k.split("|"), mid = last(sym, t), spread = spreads.get(sym)
      if (spread == null) continue
      const bid = mid * (1 - spread / 2), u = (bid - p.price) * p.qty - p.fee
      open.push({ strategy: st, symbol: sym, qty: p.qty, bid: round(bid), iol: round((mid - p.price) * p.qty), net: round(u - bid * p.qty * FEE), breakEven: round(p.price * (1 + FEE) / (1 - FEE)) })
    }
    const total = Object.values(byStrategy).reduce((a, b) => a + b, 0)
    return { open, total: round(total), byStrategy: map(byStrategy, round), bySymbol: map(bySymbol, round) }
  }
  function step() {
    if (i >= data.times.length) { playing = false; emit({ type: "end" }); return }
    const t = data.times[i++], mode = gate ? data.gate : data.shadow
    for (const s of data.symbols) {
      const b = data.series[s].find((x) => x.time === t)
      if (b) emit({ type: "bar", symbol: s, time: t, value: b.value, o: b.open, h: b.high, l: b.low, c: b.close, prev: data.prevClose[s] })
    }
    for (const e of at(mode.events, t)) {
      if (e.type === "Costo") emit({ type: "gate_blocked", strategyId: e.strategyId, symbol: e.symbol, time: t, reason: e.reason })
      else emit({ type: "signal", strategyId: e.strategyId, symbol: e.symbol, time: t, reason: e.reason })
    }
    for (const f of at(mode.fills, t)) {
      const k = f.strategyId + "|" + f.symbol, p = pos.get(k) ?? { qty: 0, price: 0, fee: 0 }
      if (f.side === "buy") pos.set(k, { qty: p.qty + f.qty, price: f.price, fee: f.fee })
      else {
        pos.set(k, { qty: Math.max(0, p.qty - f.qty), price: p.price, fee: 0 })
        const v = f.pnl ?? ((f.price - p.price) * f.qty - p.fee - f.fee)
        lossStreak = v < 0 ? lossStreak + 1 : 0
      }
      recent.push(f); if (recent.length > 12) recent.shift()
      emit({ type: "fill", strategyId: f.strategyId, symbol: f.symbol, time: t, side: f.side, qty: f.qty, price: f.price, pnl: f.pnl ?? null, reason: f.reason ?? "" })
      emit({ type: "position", strategyId: f.strategyId, symbol: f.symbol, qty: pos.get(k)!.qty, price: pos.get(k)!.price })
    }
    emit({ type: "pnl", index: i, ...pnl(t) })
    if (i - lastWake < 10) return
    if (i % 30 === 0) void wake("cada 30 velas")
    else if (lossStreak >= 3) { lossStreak = 0; void wake("3 pérdidas seguidas") }
  }
  function rules(agent: (typeof AGENTS)[number], s: ReturnType<typeof snapshot>) {
    const worst = Object.entries(s.pnl.byStrategy).sort((a, b) => a[1] - b[1])[0]
    if (agent.id === "riesgo") return s.gate ? "Gate de costo activo: " + s.blocked + " señales bloqueadas. Exposición dentro de límites." : "Sin gate: se opera aunque el movimiento no cubra costos. Vigilar " + (worst?.[0] ?? "-") + "."
    if (agent.id === "quant") return "Peor estrategia hasta ahora: " + (worst ? worst[0] + " (" + worst[1] + " ARS)" : "-") + ". Revisar ventana de señal."
    if (agent.id === "account") return "Resumen para el cliente: " + s.fills + " operaciones simuladas, P&L " + s.pnl.total + " ARS."
    return "P&L total " + s.pnl.total + " ARS tras " + s.bars + " velas, " + s.fills + " operaciones."
  }
  function snapshot() {
    const mode = gate ? data.gate : data.shadow, t = data.times[Math.max(0, i - 1)]
    return { bars: i, gate, pnl: pnl(t), fills: mode.fills.filter((f) => f.time <= t).length,
      blocked: data.gate.events.filter((e) => e.type === "Costo" && e.time <= t).length,
      recent: recent.slice(-6).map((f) => ({ s: f.strategyId, p: f.symbol, side: f.side, price: f.price, pnl: f.pnl ?? null })) }
  }
  async function wake(trigger: string) {
    lastWake = i
    const agent = AGENTS[rotation++ % AGENTS.length], state = snapshot()
    const dayUsed = await opts.budget.day()
    const useModel = agentsOn && !busy && !!opts.ask && callsUsed < MAX_CALLS && dayUsed < MAX_DAY
    if (!useModel) {
      const why = !agentsOn ? "" : busy ? " (modelo ocupado)" : !opts.ask ? " (modelos no habilitados: " + opts.hint + ")" : callsUsed >= MAX_CALLS ? " (presupuesto agotado: " + MAX_CALLS + "/" + MAX_CALLS + ")" : " (tope diario " + MAX_DAY + " alcanzado)"
      const text = rules(agent, state) + why
      remember(agent.name + ": " + text)
      emit({ type: "agent_message", agent: agent.name, model: null, source: "reglas", trigger, text })
      return
    }
    busy = true; callsUsed++
    await opts.budget.spend()
    emit({ type: "agent_status", agent: agent.name, model: MODEL, status: "pensando", trigger, calls: callsUsed })
    const prompt = ORG + "\nSos " + agent.name + ". Memoria resumida: " + (memory.slice(-4).join(" | ") || "(vacía)") +
      "\nPodés usar hasta 3 herramientas (get_live_state, list_strategies, evaluate_strategy, propose_strategy_change) antes de responder." + "\nEvento: " + trigger + ". Estado del replay (JSON): " + JSON.stringify(state) +
      '\nDevolvé exactamente {"mensaje": "<máx 40 palabras, concreto, con números>", "propuesta": "<opcional: un cambio de parámetro o gate, o null>"}'
    const exec = (name: string, input: any) => {
      if (name === "get_live_state") return snapshot()
      if (name === "list_strategies") return opts.lab.strategies
      if (name === "evaluate_strategy") {
        const tf = input?.timeframe === "1m" ? "1m" : "1d", sym = String(input?.symbol ?? "").toUpperCase()
        if (!SYMS.includes(sym)) return { ok: false, error: "papel fuera del universo" }
        return opts.lab.evals[`${input?.strategyId}|${sym}|${tf}`] ?? { ok: false, error: "sin evaluación para esa combinación" }
      }
      if (name === "propose_strategy_change") {
        const st = opts.lab.strategies.find((x) => x.id === input?.strategyId)
        if (!st) return { ok: false, error: "estrategia inexistente" }
        const from = input.from ?? (st.params as any)?.[input.param] ?? null
        const pr: Proposal = { id: "p" + (proposals.length + 1), agent: agent.name, strategyId: st.id, param: String(input.param).slice(0, 40), from, to: input.to, hypothesis: String(input.hypothesis).slice(0, 300), status: "pendiente", at: new Date().toISOString() }
        proposals.push(pr); if (proposals.length > 50) proposals.shift()
        emit({ type: "proposal", ...pr })
        return { ok: true, id: pr.id, status: "pendiente de aprobación (no se modificó la estrategia activa)" }
      }
      return { ok: false, error: "herramienta desconocida" }
    }
    const onTool = (c: ToolCall) => emit({ type: "agent_tool", agent: agent.name, model: MODEL, tool: c.name, input: c.input, summary: c.summary })
    const r = await opts.ask!(prompt, TOOLS, exec, onTool).catch((e) => ({ ok: false, error: String(e), ms: 0 } as any))
    busy = false
    if (r.ok && r.json?.mensaje) {
      remember(agent.name + ": " + r.json.mensaje)
      emit({ type: "agent_message", agent: agent.name, model: MODEL, source: "modelo", trigger, ms: r.ms, text: String(r.json.mensaje), proposal: r.json.propuesta ? String(r.json.propuesta) : null, calls: callsUsed })
    } else emit({ type: "agent_message", agent: agent.name, model: null, source: "reglas", trigger, text: rules(agent, state) + " (Claude falló: " + (r.error ?? "sin JSON") + "; cae a reglas)", calls: callsUsed })
  }
  const remember = (s: string) => { memory.push(s.slice(0, 160)); if (memory.length > 8) memory.shift() }
  function loop() {
    clearTimeout(timer)
    if (!playing) return
    if (busy) { timer = setTimeout(loop, 200); return }
    step()
    if (playing) timer = setTimeout(loop, 1000 / speed)
  }
  function reset() {
    clearTimeout(timer); playing = false; i = 0; callsUsed = 0; rotation = 0; lossStreak = 0; lastWake = -99
    pos = new Map(); recent.length = 0; log.length = 0; memory.length = 0
    emit({ type: "reset", ...info() })
  }
  function info() {
    return { symbols: data.symbols, sessionStart: data.times[0] ?? Infinity, prevClose: data.prevClose, strategies: data.strategies, total: data.times.length, index: i, playing, speed, gate, agentsOn, callsUsed, maxCalls: MAX_CALLS }
  }
  return {
    info,
    async status() { return { ...info(), modelsEnabled: !!opts.ask, model: MODEL, callsToday: await opts.budget.day(), maxDay: MAX_DAY, hint: opts.ask ? null : opts.hint } },
    control(action: string, value?: unknown) {
      if (action === "play") { if (i >= data.times.length) reset(); playing = true; loop() }
      else if (action === "pause") { playing = false; clearTimeout(timer) }
      else if (action === "speed") speed = [1, 5, 20].includes(Number(value)) ? Number(value) : 1
      else if (action === "gate") { gate = !!value; reset() }
      else if (action === "agents") agentsOn = !!value
      else if (action === "reset") reset()
      else throw Error("acción inválida")
      emit({ type: "control", ...info() })
      return info()
    },
    subscribe(fn: (e: LiveEvent) => void) {
      fn({ type: "hello", ...info(), series: Object.fromEntries(data.symbols.map((s) => [s, data.series[s].filter((b) => b.time <= (data.times[i - 1] ?? 0))])) })
      for (const e of log) if (!["bar", "pnl", "control", "reset", "hello"].includes(e.type)) fn(e)
      const lastPnl = log.findLast((e) => e.type === "pnl")
      if (lastPnl) fn(lastPnl)
      clients.add(fn)
      return () => clients.delete(fn)
    },
    clients: () => clients.size,
    proposals: () => proposals,
    wake, step,
  }
}
const round = (x: number) => Math.round(x * 100) / 100
const map = <T, U>(o: Record<string, T>, f: (x: T) => U) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]))

const brief = (x: any) => { const t = JSON.stringify(x); return t.length > 220 ? t.slice(0, 220) + "…" : t }
/** Sesión limpia (sin historial previo): model fijo, max_tokens 500, timeout 30 s, ≤3 llamadas a herramientas y respuesta final. */
export function anthropicAsk(key: string): Ask {
  return async (prompt, tools, exec, onTool) => {
    const t0 = Date.now(), deadline = AbortSignal.timeout(30000)
    const messages: any[] = [{ role: "user", content: prompt }]
    let toolCalls = 0
    try {
      for (let turn = 0; turn < 5; turn++) {
        const allowTools = toolCalls < 3
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST", signal: deadline,
          headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
          body: JSON.stringify({ model: MODEL, max_tokens: 500, tools, tool_choice: allowTools ? { type: "auto" } : { type: "none" }, messages }),
        })
        if (!r.ok) return { ok: false, error: "HTTP " + r.status, ms: Date.now() - t0 }
        const j: any = await r.json()
        const uses = (j.content ?? []).filter((c: any) => c.type === "tool_use")
        if (j.stop_reason === "tool_use" && uses.length && allowTools) {
          messages.push({ role: "assistant", content: j.content })
          const results = uses.map((u: any) => {
            if (toolCalls >= 3) return { type: "tool_result", tool_use_id: u.id, content: "límite de 3 herramientas alcanzado", is_error: true }
            toolCalls++
            const out = exec(u.name, u.input)
            onTool({ name: u.name, input: u.input, summary: brief(out) })
            return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out).slice(0, 6000) }
          })
          messages.push({ role: "user", content: results })
          continue
        }
        const text = (j.content ?? []).map((c: any) => c.text ?? "").join("")
        const m = text.match(/\{[\s\S]*\}/)
        let json: any = null
        try { json = m ? JSON.parse(m[0]) : null } catch {}
        // JSON cortado por max_tokens: rescatar sólo el texto de "mensaje"/"propuesta"; nunca mostrar JSON crudo.
        if (!json && /"mensaje"/.test(text)) {
          const field = (k: string) => text.match(new RegExp('"' + k + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)'))?.[1]?.replace(/\\(.)/g, "$1")
          const mensaje = field("mensaje")
          json = mensaje ? { mensaje: mensaje.trim() + (text.trim().endsWith("}") ? "" : "…"), propuesta: field("propuesta") ?? null } : null
        }
        const plain = text.replace(/```(?:json)?/g, "").trim()
        return { ok: true, json: json ?? (plain && !plain.startsWith("{") ? { mensaje: plain.slice(0, 400) } : null), ms: Date.now() - t0 }
      }
      return { ok: false, error: "sin respuesta final", ms: Date.now() - t0 }
    } catch (e) { return { ok: false, error: e instanceof Error ? e.name : String(e), ms: Date.now() - t0 } }
  }
}
