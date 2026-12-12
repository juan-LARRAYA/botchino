import {
  evaluate,
  loadGovernance,
  reviewProbation,
  reviewHistory,
  type Comparison,
  type Governance,
} from "./governance"
import { fingerprint, type Decisions, type Rollbacks } from "./decisions"
import { checkChange, spreads } from "./report"
export { evaluate } from "./governance"
import type { Bar } from "../contracts"
import { feeRate, money } from "../engine"
import { baseline, initialState, iso, simulate, type Metrics, type Params } from "./simulation"

type Version = { id: string; version: number; params: Params }
type Proposal = {
  id: string
  version: number
  parent: number
  author: string
  hypothesis: string
  changes: Record<string, { from: unknown; to: unknown }>
  evidence: string
  key: keyof Params
  proposedIn: number
  params: Params
}
type Lesson = { id: string; round: number; lesson: string; evidence: string; appliedInRound?: number }
type Memory = {
  champion: Version
  pending: Proposal[]
  rejected: (keyof Params)[]
  awaiting: (keyof Params)[]
  lessons: Lesson[]
  nextVersion: number
  probation?: { remaining: number }
}
type Event = { t: string; type: string; detail: string; author?: string; reason?: string; evidence?: string }
type Trial = Omit<Proposal, "key" | "proposedIn" | "params"> & {
  changeReport: ReturnType<typeof checkChange> &
    Pick<Proposal, "changes" | "hypothesis" | "author" | "evidence"> & {
      round: number
      previousId: string
      proposedId: string
    }
  result: Metrics
  deltaVsChampion: number
  decision: "promoted" | "rejected" | "no_effect" | "waiting" | "pending_approval" | "reverted"
  gates: string[]
  approvalKey?: string
  reason: string
}
type Round = {
  round: number
  dataWindow: { from: string; to: string; bars: number }
  champion: Version
  championResult: Metrics
  status: "champion" | "probation"
  predecessor?: { id: string; result: Metrics; delta: number }
  review?: ReturnType<typeof reviewProbation> & { previousId: string; previousNet: number }
  challengers: Trial[]
  trades: ReturnType<typeof simulate>["trades"]
  events: Event[]
  lessons: string[]
}

function propose(
  control: ReturnType<typeof simulate>,
  memory: Memory,
  round: number,
  events: Event[],
  t: string,
  spreadPct: number,
) {
  const { champion, pending, rejected } = memory
  const params = champion.params
  function hook(author: string, evidence: string, patch: Partial<Params>, hypothesis: string) {
    const keys = Object.keys(patch) as (keyof Params)[]
    const key = keys[0]
    if (memory.awaiting.includes(key) || params[key] === patch[key] || pending.some((p) => p.key === key)) return
    events.push({ t, type: "hook.fired", detail: evidence }, { t, type: "agent.woken", detail: author + " · reglas" })
    if (rejected.includes(key)) {
      events.push({ t, type: "memory.applied", detail: "Se omite " + key + " por rechazo previo." })
      return
    }
    const version = memory.nextVersion++
    const changes = Object.fromEntries(keys.map((k) => [k, { from: params[k], to: patch[k] }]))
    pending.push({
      key,
      id: "ggal-v" + version,
      version,
      parent: champion.version,
      author,
      hypothesis,
      proposedIn: round,
      params: { ...params, ...patch },
      changes,
      evidence,
    })
    events.push({ t, type: "hypothesis.created", detail: "v" + version + " · " + hypothesis })
  }

  for (const { trade, buy, cost, peakQty, streak, premium } of control.closed) {
    if (trade.pnl! >= 0) continue
    const evidence =
      "R" +
      round +
      " · " +
      trade.strategy +
      " · " +
      buy.qty +
      " GGAL compradas " +
      buy.t +
      ", cierre " +
      trade.t +
      " por $" +
      trade.pnl!.toFixed(2) +
      " netos · "
    if (peakQty > 30)
      hook(
        "Risk",
        evidence + "Exposición conjunta de " + peakQty + " GGAL",
        { maxQty: 30 },
        "Limitar la cartera a 30 GGAL reduciría pérdidas simultáneas.",
      )
    if (Math.abs(trade.pnl! + cost) < cost)
      hook(
        "Performance Analyst",
        evidence + "Movimiento bruto $" + money(trade.pnl! + cost) + " menor al costo $" + cost,
        { minMovePct: money(200 * feeRate + spreadPct) },
        "Exigir un movimiento absoluto mediano superior al costo de ida y vuelta evitaría señales débiles.",
      )
    if (streak >= 3)
      hook(
        "Risk",
        evidence + streak + " pérdidas consecutivas",
        { cooldownBars: 5 },
        "Esperar cinco barras tras cada pérdida reduciría reentradas en falso.",
      )
    if (premium > (buy.price * spreadPct) / 200)
      hook(
        "Performance Analyst",
        evidence + "Print de señal $" + premium + " sobre el medio estimado, sin confirmación del ask",
        { signal: "mid60s" },
        "Usar el punto medio de los extremos de los últimos 60 s en señales y salidas filtraría rebotes.",
      )
    if (streak >= 4)
      hook(
        "Risk",
        evidence + streak + " pérdidas consecutivas pese al stop",
        { stopPct: 0.8, takePct: 1.2 },
        "Ampliar el stop a 0,8% y el objetivo a 1,2% reduciría salidas por ruido.",
      )
  }
  const open = control.state.accounts.flatMap((a) =>
    a.buy ? [a.buy.strategy + " " + a.buy.qty + " GGAL desde " + a.buy.t] : [],
  )
  if (open.length)
    hook(
      "Risk",
      "R" + round + " · abiertas al corte " + open.join(", "),
      { exitMinuteART: 1005 },
      "Ordenar salida desde las 16:45 ART limitaría exposición al cierre si hay otra apertura disponible.",
    )
}

// El callback escribe y relee la memoria después de cada ronda. Una ejecución nueva
// reconstruye el pasado desde v1, sin importar conclusiones de su propia ventana futura.
export function walkForward(
  windows: Bar[][],
  smooth: Bar[],
  spreadPct: number,
  persist: (m: Memory) => Memory = structuredClone,
  rules: Governance = loadGovernance(),
  decisions: Decisions = {},
  rollbacks: Rollbacks = {},
) {
  let memory: Memory = {
    champion: { id: "ggal-v1", version: 1, params: baseline },
    nextVersion: 2,
    pending: [],
    rejected: [],
    awaiting: [],
    lessons: [],
  }
  let state = initialState()
  let fixedState = initialState()
  const lineage: {
    previous: Version
    key: keyof Params
    shadow: ReturnType<typeof initialState>
    history: Comparison[]
  }[] = []
  let rollbackKey: string | undefined
  const perRound = []
  let commissions = 0,
    spreadCost = 0,
    fills = 0
  const bars: Bar[] = [],
    rounds: Round[] = []
  for (const window of windows) {
    const round = rounds.length + 1,
      from = bars.length
    const start = iso(window[0].time),
      end = iso(window.at(-1)!.time)
    if (window.some((b, i) => b.time <= (window[i - 1] ?? bars.at(-1))?.time || b.time !== smooth[from + i]?.time))
      throw Error("Ventanas superpuestas o señales desalineadas")
    bars.push(...window)
    const prefix = smooth.slice(0, bars.length)
    const { champion, pending } = memory
    for (const lesson of memory.lessons) if (lesson.round === round - 1) lesson.appliedInRound = round
    const fixed = simulate(fixedState, baseline, bars, prefix, from, spreadPct)
    fixedState = fixed.state
    commissions = money(commissions + fixed.result.fees)
    spreadCost = money(spreadCost + fixed.spreadCost)
    fills += fixed.trades.length
    const control = simulate(state, champion.params, bars, prefix, from, spreadPct)
    const activeNet = control.result.netPnl,
      controlNet = fixed.result.netPnl
    perRound.push({ round, controlNet, activeNet, activeId: champion.id })
    const events: Event[] = [],
      challengers: Trial[] = [],
      lessons: string[] = []
    const status = memory.probation ? "probation" : "champion"
    let review: Round["review"]
    let predecessor: Round["predecessor"]
    const parent = lineage.at(-1)
    function rollback(author: string, reason: string, evidence: string) {
      const { previous, key } = lineage.pop()!
      const lesson = "Volver a " + previous.id + " · " + author + " · " + reason
      events.push({ t: end, type: "strategy.rolled_back", author, reason, evidence, detail: lesson + " · " + evidence })
      lessons.push(lesson)
      memory.lessons.push({ id: "rollback-" + memory.champion.id + "-r" + round, round, lesson, evidence })
      memory.rejected.push(key)
      memory.champion = previous
      delete memory.probation
      // Tras volver, se inicia otra comparación desde la cartera real, sin heredar
      // resultados de una versión que dejó de estar en operación.
      const older = lineage.at(-1)
      if (older) {
        older.history = []
        older.shadow = control.state
      }
    }
    if (parent) {
      const { previous } = parent
      const reference = simulate(parent.shadow, previous.params, bars, prefix, from, spreadPct)
      parent.shadow = reference.state
      const previousNet = reference.result.netPnl
      parent.history.push({ round, activeNet, previousNet })
      predecessor = { id: previous.id, result: reference.result, delta: money(activeNet - previousNet) }
      const check =
        memory.probation && reviewProbation(control.result, reference.result, memory.probation.remaining, rules)
      const analyst = reviewHistory(parent.history, rules)
      const evidence =
        champion.id +
        " vs " +
        previous.id +
        " · Δ $" +
        predecessor.delta.toFixed(2) +
        " · caída " +
        control.result.maxDrawdownPct +
        "%"
      if (check?.outcome === "rolled_back" || analyst) {
        const risk = check?.outcome === "rolled_back"
        const reason = risk ? check.reason : analyst!.reason
        const proof = risk ? evidence : champion.id + " vs " + previous.id + " · " + analyst!.evidence
        review = { outcome: "rolled_back", reason, delta: predecessor.delta, previousId: previous.id, previousNet }
        rollback(risk ? "Risk" : "Performance Analyst / Risk", reason, proof)
      } else if (check) {
        review = { ...check, previousId: previous.id, previousNet }
        if (check.outcome === "probation") memory.probation!.remaining = Math.max(1, memory.probation!.remaining - 1)
        else delete memory.probation
        events.push({ t: end, type: "strategy." + check.outcome, detail: evidence + " · " + check.reason })
        const lesson = champion.id + " · " + check.reason
        lessons.push(lesson)
        memory.lessons.push({ id: "review-r" + round, round, lesson, evidence })
      }
    }
    const replay = (params: Params, spread: number) => simulate(state, params, bars, prefix, from, spread)
    const controls = pending.length
      ? spreads.map((spread) => ({
          spread,
          net: (spread === spreadPct ? control : replay(champion.params, spread)).result.netPnl,
        }))
      : []
    // Una decisión explícita puede levantar los mínimos de promoción, sin
    // saltear el período de prueba ni aplicar una versión sobre una base revertida.
    const blocked = !!memory.probation || review?.outcome === "rolled_back"
    const trials = pending.map((proposal) => {
      if (proposal.proposedIn !== round - 1 || proposal.parent !== champion.version)
        throw Error("Propuesta fuera de ronda")
      const run = replay(proposal.params, spreadPct)
      const { result, trades } = run
      const sensitivity = controls.map(({ spread, net }) => ({
        spreadPct: spread,
        delta: money((spread === spreadPct ? run : replay(proposal.params, spread)).result.netPnl - net),
      }))
      const { author, hypothesis, evidence, changes } = proposal
      const changeReport = {
        round,
        previousId: champion.id,
        proposedId: proposal.id,
        author,
        hypothesis,
        evidence,
        changes,
        ...checkChange(control, run, sensitivity, rules.min_closed_trades),
      }
      const unchanged = JSON.stringify(trades) === JSON.stringify(control.trades)
      const evaluation = evaluate(control.result, result, rules)
      const approvalKey =
        !blocked && evaluation.delta > 0 && (!evaluation.eligible || rules.approval === "manual")
          ? fingerprint([rules, spreadPct, round, champion, proposal, result, control.result])
          : undefined
      const recorded = decisions[proposal.id]
      const action = approvalKey && recorded?.fingerprint === approvalKey ? recorded.action : undefined
      return { proposal, changeReport, result, unchanged, approvalKey, action, ...evaluation }
    })
    const automatic = trials.filter((t) => t.eligible).sort((a, b) => b.delta - a.delta)[0]
    const best = blocked ? undefined : (trials.find((t) => t.action === "approve") ?? automatic)
    const promote = rules.approval === "auto" || best?.action === "approve"
    memory.pending = []
    if (best && promote) {
      const { id, version, params, key } = best.proposal
      memory.champion = { id, version, params }
      memory.probation = { remaining: rules.probation_rounds }
      lineage.push({ previous: champion, key, shadow: control.state, history: [] })
    }
    for (const trial of trials) {
      const { proposal, result, delta, evidence, gates, eligible, approvalKey, action } = trial
      const { key, params, proposedIn, ...report } = proposal
      let decision: Trial["decision"]
      let reason: string
      if (delta === 0 && trial.unchanged) {
        decision = "no_effect"
        reason = "sin efecto: la regla no se activó."
      } else if (delta <= 0) {
        decision = "rejected"
        reason = "Sin mejora neta."
      } else if (trial !== best) {
        decision = "waiting"
        reason = !eligible
          ? "Evidencia insuficiente (" + result.trades + (result.trades === 1 ? " cierre)" : " cierres)")
          : blocked
            ? "Reevaluar tras la prueba o reversión."
            : "Otra versión mejoró más o empató primero."
      } else if (promote) {
        decision = "promoted"
        reason = (action === "approve" ? "Aprobación manual. " : "") + "En prueba desde la próxima ronda."
      } else if (action === "revert") {
        decision = "reverted"
        reason = "Revertida por decisión manual."
      } else {
        decision = "pending_approval"
        reason = "Pendiente de aprobación manual."
      }
      challengers.push({
        ...report,
        changeReport: trial.changeReport,
        result,
        deltaVsChampion: delta,
        decision,
        gates,
        ...(approvalKey && (trial === best || !eligible) ? { approvalKey } : {}),
        reason,
      })
      events.push({ t: end, type: "experiment.run", detail: report.id + " · " + reason })
      if (decision === "pending_approval") memory.awaiting.push(key)
      if (decision === "rejected" || decision === "reverted") memory.rejected.push(key)
      if (decision === "waiting") {
        // Se transfiere sólo el cambio probado. La base ahora es la ganadora.
        const version = memory.nextVersion++
        const base = memory.champion
        const patch = Object.fromEntries(Object.entries(report.changes).map(([k, v]) => [k, v.to]))
        const changes = Object.fromEntries(
          Object.entries(patch).map(([k, to]) => [k, { from: base.params[k as keyof Params], to }]),
        )
        memory.pending.push({
          ...proposal,
          id: "ggal-v" + version,
          version,
          parent: base.version,
          proposedIn: round,
          changes,
          params: { ...base.params, ...patch },
          evidence:
            "R" +
            round +
            " · " +
            report.id +
            " en espera sobre " +
            champion.id +
            " · " +
            evidence +
            " Repetir sobre " +
            base.id +
            ".",
        })
        events.push({
          t: end,
          type: "hypothesis.created",
          detail: "v" + version + " · Repetir " + report.id + " sobre " + base.id,
        })
      }
      const lesson =
        {
          promoted: "Probar ",
          no_effect: "Sin evidencia para ",
          waiting: "En espera ",
          rejected: "Descartar ",
          pending_approval: "Pendiente de aprobación ",
          reverted: "Revertir ",
        }[decision] +
        Object.entries(report.changes)
          .map(([k, v]) => k + "=" + v.to)
          .join(", ") +
        " · " +
        reason
      lessons.push(lesson)
      memory.lessons.push({
        id: report.id,
        round,
        lesson,
        evidence: report.evidence + " · prueba R" + round + " · " + evidence,
      })
    }
    if (best && promote)
      events.push({
        t: end,
        type: "strategy.promoted",
        detail: memory.champion.id + " para la próxima ronda simulada.",
      })
    else if (!best && !blocked)
      lessons.push(
        trials.length
          ? "Ninguna variante supera los criterios. Se mantiene el control."
          : "Sin propuestas previas para evaluar.",
      )
    // Las hipótesis se formulan al cierre, una vez conocida la versión de la próxima ronda.
    if (champion.version !== 1) {
      const diff = money(activeNet - controlNet)
      const lesson =
        champion.id +
        (diff < 0
          ? " rindió peor que v1 tras su promoción."
          : diff > 0
            ? " superó a v1 en operación."
            : " igualó a v1 en operación.")
      const evidence =
        "R" +
        round +
        " · activa $" +
        activeNet.toFixed(2) +
        " vs v1 $" +
        controlNet.toFixed(2) +
        " · Δ $" +
        diff.toFixed(2)
      lessons.push(lesson + " " + evidence)
      memory.lessons.push({ id: "active-r" + round, round, lesson, evidence })
    }
    // Las solicitudes sólo se aplican en el corte que vio el operador.
    rollbackKey = undefined
    while (lineage.length) {
      const previous = lineage.at(-1)!.previous
      rollbackKey = fingerprint([rules, spreadPct, round, end, memory.champion, previous, control.result])
      if (rollbacks[rollbackKey] !== "approved") break
      rollback(
        "Operador",
        "Reversión solicitada desde la mesa.",
        "R" + round + " · " + memory.champion.id + " → " + previous.id,
      )
      rollbackKey = undefined
      for (const p of memory.pending) {
        p.parent = previous.version
        p.params = { ...previous.params }
        for (const [name, change] of Object.entries(p.changes)) {
          change.from = previous.params[name as keyof Params]
          Object.assign(p.params, { [name]: change.to })
        }
      }
    }
    propose(control, memory, round, events, end, spreadPct)
    const history = control.closed.map(({ trade }) => ({
      t: trade.t,
      type: "trade.closed",
      detail: trade.strategy + " · " + trade.qty + " GGAL · neto $" + trade.pnl!.toFixed(2),
    }))
    state = control.state
    rounds.push({
      round,
      dataWindow: { from: start, to: end, bars: window.length },
      champion,
      championResult: control.result,
      status,
      predecessor,
      review,
      challengers,
      trades: control.trades,
      events: [...history, ...events],
      lessons,
    })
    memory = persist(memory)
  }
  const controlNet = money(perRound.reduce((sum, r) => sum + r.controlNet, 0))
  const activeNet = money(perRound.reduce((sum, r) => sum + r.activeNet, 0))
  const summary = { controlNet, activeNet, delta: money(activeNet - controlNet), perRound }
  const qty = fixedState.accounts.reduce((n, a) => n + (a.buy?.qty ?? 0), 0)
  const mid = smooth[bars.length - 1]?.close ?? 0
  const openSpread = money(qty * (mid - money(mid * (1 - spreadPct / 200))))
  return {
    rounds,
    memory: memory.lessons,
    summary,
    next: {
      id: memory.champion.id,
      status: memory.probation ? "probation" : "champion",
      remaining: memory.probation?.remaining ?? 0,
      predecessorId: lineage.at(-1)?.previous.id,
      rollbackKey,
      rollbackPending: !!rollbackKey && rollbacks[rollbackKey] === "pending",
      proposals: memory.pending.map(({ id, author, hypothesis, changes, evidence }) => ({
        id,
        changeReport: {
          proposedId: id,
          previousId: memory.champion.id,
          author,
          hypothesis,
          changes,
          evidence,
          verdict: "sin evidencia",
          reason: "Pendiente de la próxima ronda walk-forward.",
        },
      })),
    },
    costs: { commissions, spreadCost, fills, qty, openSpread },
  }
}
