import { mkdirSync, writeFileSync, renameSync, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { money } from "../engine"
import {
  evaluateStrategy,
  costsFor,
  findStrategy,
  findVersion,
  loadRegistry,
  loadSeries,
  type LabVersion,
  type LabStrategy,
  type Metrics,
} from "../lab"
import { artDate, dayStart, root } from "../lab/data"
import { createSessions } from "../office/sessions"
import { evaluate, loadGovernance } from "./governance"
import { fields, interpret, type Steering } from "./steer"
import { checkChange, spreads } from "./report"

export type RequestInput = {
  strategyId: string
  symbol: string
  timeframe: "1m" | "1d"
  from: string
  to: string
  iterations?: number
  steer?: string
}
type Version = Pick<LabVersion, "id" | "version" | "params"> & { maxPositionPct: number }
type Range = { fromTime: number; toTime: number; bars: number }
const directory = (base: string) => join(base, "out/improve")
export function readRun(id: string, base = root) {
  if (!/^improve-[a-f0-9-]{36}$/.test(id)) return
  const path = join(directory(base), id + ".json")
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8"))
}

function validate(input: Required<RequestInput>) {
  if (
    !input ||
    typeof input.strategyId !== "string" ||
    !input.strategyId.trim() ||
    typeof input.symbol !== "string" ||
    !/^[a-z0-9.]{1,16}$/i.test(input.symbol)
  )
    throw Error("Estrategia o símbolo inválido")
  if (typeof input.steer !== "string" || input.steer.length > 1200)
    throw Error("Orientación inválida, máximo 1200 caracteres")
  if (!["1d", "1m"].includes(input.timeframe)) throw Error("Usá 1d o 1m")
  if (!Number.isInteger(input.iterations) || input.iterations < 1 || input.iterations > 10)
    throw Error("Indicá entre 1 y 10 iteraciones")
  for (const d of [input.from, input.to])
    if (
      typeof d !== "string" ||
      !/^\d{4}-\d\d-\d\d$/.test(d) ||
      !Number.isFinite(dayStart(d)) ||
      artDate(dayStart(d)) !== d
    )
      throw Error("Fecha inválida")
  if (input.from > input.to) throw Error("Rango invertido")
}

export function splitTimes(times: number[], iterations: number) {
  const split = Math.floor(times.length * 0.6)
  if (split < 2 || times.length - split < 2 * iterations)
    throw Error("Faltan velas para separar entrenamiento y prueba")
  const block = (i: number, j: number): Range => ({ fromTime: times[i], toTime: times[j - 1], bars: j - i })
  const cut = (i: number) => split + Math.floor(((times.length - split) * i) / iterations)
  return {
    train: block(0, split),
    test: block(split, times.length),
    folds: Array.from({ length: iterations }, (_, i) => block(cut(i), cut(i + 1))),
  }
}

function run(
  st: LabStrategy,
  base: LabVersion,
  v: Version,
  input: RequestInput,
  range: Range,
  spreadPct = costsFor(input.symbol).spreadPct,
) {
  const result = evaluateStrategy(
    {
      strategyId: st.id,
      version: v.id,
      symbol: input.symbol,
      timeframe: input.timeframe,
      fromTime: range.fromTime,
      toTime: range.toTime,
      costs: { spreadPct },
    },
    [{ ...st, maxPositionPct: v.maxPositionPct, versions: [{ ...base, ...v }] }],
  )
  if (!result.metrics || !result.ok) throw Error(result.error ?? "Fallo del laboratorio")
  if (
    result.priceSeries[0]?.time !== range.fromTime ||
    result.priceSeries.at(-1)?.time !== range.toTime ||
    result.metrics.bars !== range.bars
  )
    throw Error("La ventana del laboratorio no coincide con el corte")
  return { result: result.metrics, closed: result.fills.filter((f) => f.pnl !== undefined).map((trade) => ({ trade })) }
}

function proposals(
  st: LabStrategy,
  active: Version,
  train: Metrics,
  iteration: number,
  steering: Steering,
  next: () => number,
  costs: ReturnType<typeof costsFor>,
) {
  const roundTrip = costs.spreadPct + 2 * costs.feePct
  const learning = st.engine === "learning"
  const p = active.params
  const n = iteration
  const choices: {
    v: Version
    author: string
    hypothesis: string
    changes: Record<string, { from: unknown; to: number }>
    evidence: string
  }[] = []
  function add(
    author: string,
    hypothesis: string,
    patch: Record<string, number>,
    maxPositionPct = active.maxPositionPct,
  ) {
    if (choices.length >= 5) return
    const changes: Record<string, { from: unknown; to: number }> = {}
    for (const [k, to] of Object.entries(patch))
      if (to !== (p[k] ?? 0)) changes[k] = { from: p[k] ?? (k === "window" ? "por estrategia" : 0), to }
    if (maxPositionPct !== active.maxPositionPct)
      changes.maxPositionPct = { from: active.maxPositionPct, to: maxPositionPct }
    if (!Object.keys(changes).length || choices.some((c) => JSON.stringify(c.changes) === JSON.stringify(changes)))
      return
    const version = next()
    choices.push({
      v: { id: st.id + "@v" + version, version, params: { ...p, ...patch }, maxPositionPct },
      author,
      hypothesis,
      changes,
      evidence:
        "Entrenamiento · " +
        train.trades +
        " cierres · neto $" +
        train.netPnl +
        " · caída " +
        train.maxDrawdownPct +
        "% · comisiones $" +
        train.fees,
    })
  }
  const windowKey = st.kind === "ema_trend" ? "slow" : "window"
  const period = Number(p[windowKey] ?? 5)
  const focus = fields.filter((k) => steering[k])
  // Cambios de un solo parámetro. Rotar la prioridad cuando se piden más de cinco.
  if (focus.length) {
    for (let step = 0; step < 6 && choices.length < 5; step++) {
      for (let j = 0; j < focus.length && choices.length < 5; j++) {
        const key = focus[(j + (focus.length > 5 ? n - 1 : 0)) % focus.length]
        const direction = steering[key]
        const sign = direction === "decrease" ? -1 : direction === "increase" ? 1 : step % 2 === 0 ? 1 : -1
        const size = key === "frequency" && sign > 0 ? 1 + step : n + step
        const bound = (value: number, lo: number, hi: number) => money(Math.max(lo, Math.min(value, hi)))
        if (key === "stop" || key === "target") {
          if (key === "target" && !learning && !p.target_pct) {
            add("Quant", "Acercar o alejar la media objetivo variando su ventana.", {
              [windowKey]: bound(period + sign * size, 2, 80),
            })
            continue
          }
          const param = key === "stop" ? (learning ? "stopPct" : "stop_pct") : learning ? "takePct" : "target_pct"
          add(
            key === "stop" ? "Risk" : "Performance Analyst",
            "Probar otro margen de " + (key === "stop" ? "stop" : "objetivo") + " en múltiplos del costo.",
            { [param]: bound(Number(p[param]) + (sign * roundTrip * size) / 4, 0.1, 8) },
          )
        } else if (key === "cooldown" || (key === "frequency" && sign < 0 && step % 2 === 0)) {
          const bars = Number(p.cooldownBars ?? 0)
          add("Risk", "Ajustar la pausa tras pérdidas para controlar reentradas.", {
            cooldownBars: bound(bars + (key === "frequency" || direction === "vary" ? 1 : sign) * size, 0, 30),
          })
        } else if (key === "gate") {
          const min = Number(p.minMovePct ?? 0)
          add("Quant", "Ajustar el mínimo de movimiento relativo al costo.", {
            minMovePct: bound(min + ((direction === "vary" ? 1 : sign) * roundTrip * size) / 2, 0, 5),
          })
        } else if (key === "exposure") {
          const capSign = direction === "vary" ? -1 : sign
          if (learning)
            add("Risk", "Limitar las unidades simultáneas.", {
              maxQty: bound((Number(p.maxQty) || 40) + capSign * size * 3, 1, 100),
            })
          else
            add(
              "Risk",
              "Ajustar la exposición máxima al papel.",
              {},
              bound(active.maxPositionPct + capSign * size * 4, 5, 100),
            )
        } else {
          const move = key === "frequency" ? -sign : sign
          add("Quant", "Ajustar la ventana para cambiar la frecuencia de entrada.", {
            [windowKey]: bound(period + move * size, Number(p.fast ?? 1) + 1, 80),
          })
        }
      }
    }
    if (choices.length >= 3) return choices
    // Si el parámetro ya está en el límite, variar otro manteniendo el cambio solicitado.
    const first = choices[0]?.v
    if (first) {
      const patch = Object.fromEntries(
        Object.entries(first.params).filter(([k]) => first.params[k] !== p[k]),
      ) as Record<string, number>
      const extra = steering.frequency === "increase" ? "stop" : "cooldown"
      for (let k = 1; k <= 4 && choices.length < 3; k++) {
        const name = extra === "stop" ? (learning ? "stopPct" : "stop_pct") : "cooldownBars"
        const value = extra === "stop" ? money(Math.max(0.1, Number(p[name]) - k * 0.05)) : Number(p[name] ?? 0) + k
        if (!(name in patch))
          add(
            "Risk",
            "Combinar la orientación con un ajuste de salida o pausa.",
            { ...patch, [name]: value },
            first.maxPositionPct,
          )
      }
      if (choices.length >= 3) return choices
    }
  }
  const shift = Math.min(12, n + 1)
  add("Quant", "Ampliar la ventana filtraría entradas por ruido.", { [windowKey]: Math.min(80, period + shift) })
  add("Quant", "Una ventana menor detectaría movimientos antes.", {
    [windowKey]: Math.max(Number(p.fast ?? 1) + 1, period - shift),
  })
  const stop = money(roundTrip * (1.4 + n * 0.2)),
    goal = money(roundTrip * (2.2 + n * 0.3))
  add(
    "Performance Analyst",
    "Calibrar las salidas según el costo de ida y vuelta podría mejorar el resultado neto.",
    learning
      ? { stopPct: stop, takePct: goal }
      : p.target_pct
        ? { stop_pct: stop, target_pct: goal }
        : { stop_pct: stop },
  )
  const factor = train.maxDrawdownPct > 2 ? 0.65 : 0.85
  const cap = Math.max(10, Math.floor(active.maxPositionPct * factor) - n)
  add(
    "Risk",
    "Reducir la exposición limitaría el impacto de las pérdidas.",
    learning ? { maxQty: Math.max(5, Math.min(Number(p.maxQty) || 35, 35) - 5 * n) } : {},
    learning ? active.maxPositionPct : Math.min(active.maxPositionPct, cap),
  )
  if (learning)
    add("Performance Analyst", "Filtrar entradas con movimiento inferior al costo reduciría comisiones.", {
      minMovePct: money(roundTrip * (1 + (n - 1) * 0.2)),
    })
  else if (p.k)
    add("Quant", "Exigir un desvío mayor evitaría señales marginales.", {
      k: money(Math.min(5, Number(p.k) + 0.15 * n)),
    })
  else
    add("Performance Analyst", "Probar un objetivo más exigente para cubrir costos.", {
      target_pct: money(goal + roundTrip),
    })
  if (choices.length < 3)
    add("Risk", "Ajustar el stop para limitar pérdidas.", {
      [learning ? "stopPct" : "stop_pct"]: money(roundTrip * (1 + n / 10)),
    })
  return choices
}

export async function improve(raw: RequestInput, base = root, rules = loadGovernance()) {
  const { strategyId, symbol, timeframe, from, to, iterations: count = 3, steer = "" } = raw ?? {}
  validate({ strategyId, symbol, timeframe, from, to, iterations: count, steer })
  const st = findStrategy(loadRegistry(undefined, false), strategyId)
  const { parsed: steerParsed, source: steerSource } = await interpret(steer)
  const input = {
    strategyId: st.id,
    symbol: steerParsed.symbol ?? symbol.toUpperCase(),
    from,
    to,
    timeframe,
    iterations: count,
  }
  const costs = costsFor(input.symbol)
  const series = loadSeries(input.symbol, input.timeframe)
  if (!series) throw Error("Sin datos para " + input.symbol)
  const times = series.bars
    .map((b) => b.time)
    .filter((t) => t >= dayStart(input.from) && t < dayStart(input.to) + 86400)
  const ranges = splitTimes(times, input.iterations)
  const first =
    st.versions.find((v) => v.status === "en prueba" && v.decision.startsWith("promovida")) ?? findVersion(st, "active")
  const initial: Version = {
    id: first.id,
    version: first.version,
    params: first.params,
    maxPositionPct: st.maxPositionPct,
  }
  let active = initial,
    version = Math.max(...st.versions.map((v) => v.version))
  const runId = "improve-" + crypto.randomUUID()
  const sessions = createSessions(base)
  const iterations = []
  const simulate = (v: Version, range: Range, spread?: number) => run(st, first, v, input, range, spread)
  for (const [i, range] of ranges.folds.entries()) {
    const iteration = i + 1
    const champion = active
    const train = simulate(champion, ranges.train).result
    const candidates = proposals(st, champion, train, iteration, steerParsed, () => ++version, costs).map((p) => ({
      ...p,
      train: simulate(p.v, ranges.train).result,
    }))
    // La selección se congela antes de mirar cualquier resultado del bloque de prueba.
    const selected = candidates
      .slice()
      .sort(
        (a, b) =>
          b.train.netPnl - a.train.netPnl ||
          a.train.maxDrawdownPct - b.train.maxDrawdownPct ||
          a.v.version - b.v.version,
      )[0]
    const previous = simulate(champion, range)
    const atCost = (v: Version, normal: Metrics, spread: number) =>
      spread === costs.spreadPct ? normal.netPnl : simulate(v, range, spread).result.netPnl
    const before = spreads.map((s) => atCost(champion, previous.result, s))
    const challengers = candidates.map(({ v, train: fit, author, hypothesis, changes, evidence }) => {
      const tested = simulate(v, range)
      const sensitivity = spreads.map((spreadPct, j) => ({
        spreadPct,
        delta: money(atCost(v, tested.result, spreadPct) - before[j]),
      }))
      const report = checkChange(previous, tested, sensitivity, rules.min_closed_trades)
      const { eligible, gates, delta } = evaluate(previous.result, tested.result, rules, st.capital)
      const winner = selected.v === v
      const pass = winner && eligible && report.verdict !== "sin evidencia"
      const decision = !winner
        ? "not_selected"
        : !pass
          ? "rejected"
          : rules.approval === "auto"
            ? "promoted"
            : "pending_approval"
      const reason = !winner
        ? "No ganó en entrenamiento."
        : !eligible
          ? gates.filter((g) => g.startsWith("Falla")).join(" · ")
          : !pass
            ? report.reason
            : decision === "pending_approval"
              ? "Pendiente de aprobación manual."
              : "Superó los controles de prueba."
      return {
        ...v,
        parent: champion.version,
        author,
        hypothesis,
        changes,
        evidence,
        train: fit,
        test: tested.result,
        deltaTrain: money(fit.netPnl - train.netPnl),
        deltaVsChampion: delta,
        gates,
        decision,
        reason,
        changeReport: { ...report, previousId: champion.id, proposedId: v.id, author, hypothesis, changes, evidence },
      }
    })
    const best = challengers.find((c) => c.id === selected.v.id)!
    if (best.decision === "promoted") active = selected.v
    const session = sessions.start({
      agent: "improve-" + runId.slice(-12),
      agentName: "Improve · Performance Analyst, Risk y Quant",
      trigger: "improve · " + input.symbol + " · " + iteration + "/" + input.iterations,
      choice: { provider: "none", model: null, budget_per_round: 0, scope: "agente" },
      memory: { champion },
      event: { runId, input, iteration, range, steer, steerParsed, steerSource },
    })
    session.read("config/governance.yaml")
    if (steer) session.read("config/agents.yaml")
    session.read("src/lab · " + input.symbol + " " + input.timeframe)
    session.strategy(st.id, champion.id, active.id)
    for (const c of challengers) session.proposal(c.id, c)
    session.end(best.id + " · " + best.reason + " Δ $" + best.deltaVsChampion, "reglas")
    iterations.push({
      iteration,
      sessionId: session.id,
      champion,
      train,
      test: previous.result,
      testWindow: range,
      challengers,
      selectedId: best.id,
      author: best.author,
      decision: best.decision,
      reason: best.reason,
      deltaVsChampion: best.deltaVsChampion,
      next: active,
    })
  }
  // Descriptivo, nunca usado en las decisiones anteriores.
  const original = simulate(initial, ranges.test).result,
    final = simulate(active, ranges.test).result
  const delta = money(final.netPnl - original.netPnl)
  const summary =
    active === initial
      ? iterations.some((i) => i.decision === "pending_approval")
        ? "Mejora pendiente de aprobación manual."
        : "Ninguna mejora superó los gates."
      : "De v" +
        initial.version +
        " a v" +
        active.version +
        " · " +
        (delta >= 0 ? "+" : "−") +
        "$" +
        Math.abs(delta).toFixed(2) +
        " en prueba."
  const report = {
    ok: true,
    runId,
    status: "completed",
    generatedAt: new Date().toISOString(),
    steer,
    steerParsed,
    steerSource,
    input,
    governance: rules,
    costs,
    ranges,
    initial,
    iterations,
    active,
    summary,
    comparison: { original, final, delta },
    note: "Selección en el primer 60%. Decisiones sobre bloques consecutivos del 40% restante, con cartera reiniciada en cada bloque. El resumen vuelve a comparar ambas versiones sobre todo el 40% y es descriptivo. Las promociones se limitan a esta corrida.",
    warnings: series.notes.dataWarnings,
  }
  mkdirSync(directory(base), { recursive: true })
  const file = join(directory(base), runId + ".json")
  writeFileSync(file + ".tmp", JSON.stringify(report, null, 2) + "\n")
  renameSync(file + ".tmp", file)
  return report
}

if (import.meta.main) {
  try {
    const { values: v } = parseArgs({
      args: process.argv.slice(2).filter((s) => s !== "--"),
      options: {
        strategy: { type: "string" },
        steer: { type: "string" },
        symbol: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        tf: { type: "string" },
        iterations: { type: "string", default: "3" },
      },
    })
    const result = await improve({
      steer: v.steer,
      strategyId: v.strategy!,
      symbol: v.symbol!,
      from: v.from!,
      to: v.to!,
      timeframe: v.tf as RequestInput["timeframe"],
      iterations: Number(v.iterations),
    })
    if (result.steer) console.log(result.steerSource, result.steerParsed)
    console.log(result.summary, "out/improve/" + result.runId + ".json")
    for (const i of result.iterations) console.log(i.iteration, i.selectedId, i.decision, i.deltaVsChampion, i.reason)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
