import { loadGovernance, reviewProbation, parseGovernance } from "./governance"
import { bootstrap, checkChange } from "./report"
import { readDecisions, recordDecision, readRollbacks, recordRollback } from "./decisions"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "bun:test"
import { aggregateMinutes, money, portfolio } from "../engine"
import { buildRounds } from "../rounds"
import capture from "../rounds/ggal.json"
import { cleanPrints } from "../scanner"
import { market } from "../scanner/market"
import { diagnose } from "./cli"
import { evaluate, walkForward } from "./index"
import { baseline, causalMid, initialState, simulate } from "./simulation"

const control = buildRounds()
const prints = cleanPrints(capture.intraday.sessions[0].trades)
const mid = causalMid(prints)
// Fixture deliberadamente con rebote para probar la promoción de print a mid60s.
// El replay normal ya entrega el medio y se contrasta por separado abajo.
const raw = aggregateMinutes(prints)
const windows = [raw.slice(0, 42), raw.slice(42, 84), raw.slice(84)]
const { spreadPct } = market()
const rules = {
  ...loadGovernance(),
  approval: "auto" as const,
  min_closed_trades: 6,
  min_delta_pct: 0.5,
  max_dd_worsening_pp: 0.5,
  probation_rounds: 1,
  rollback_delta_pct: 0.5,
  max_drawdown_pct: 2,
}
const report = walkForward(windows, mid, spreadPct, undefined, rules)

test("control reproduce ejecuciones, valuación y caída del motor con posiciones heredadas", () => {
  let state = initialState()
  const bars = []
  for (const { snapshot } of control) {
    const from = bars.length
    bars.push(...snapshot.bars)
    const output = simulate(state, baseline, bars, mid.slice(0, bars.length), from)
    const expected = portfolio(snapshot.results)
    expect(output.result.netPnl).toBe(expected.net)
    expect(output.result.maxDrawdownPct).toBe(expected.drawdownPct)
    expect(output.trades.map((t) => [t.side, t.price, t.qty, t.fee, t.t])).toEqual(
      snapshot.fills.map((f) => [f.side, f.price, f.qty, f.fee, new Date(f.time * 1000).toISOString()]),
    )
    state = output.state
  }
})

test("resumen concilia las dos carteras continuas y el diagnóstico con el mismo spread del libro", () => {
  const { summary, rounds } = report
  expect(spreadPct).toBe(0.4)
  const replay = simulate(initialState(), baseline, windows.flat(), mid, 0, spreadPct)
  const bid = money(mid.at(-1)!.close * (1 - spreadPct / 200))
  const value = replay.state.accounts.reduce((n, a) => n + a.cash + (a.buy?.qty ?? 0) * bid, 0)
  expect(report.costs.openSpread).toBe(168.98)
  expect(summary.controlNet).toBe(money(value - initialState().equity))
  expect(summary.controlNet).toBe(replay.result.netPnl)
  expect(summary.controlNet).toBe(money(summary.perRound.reduce((n, r) => n + r.controlNet, 0)))
  expect(summary.activeNet).toBe(money(rounds.reduce((n, r) => n + r.championResult.netPnl, 0)))
  expect(summary.delta).toBe(money(summary.activeNet - summary.controlNet))
  for (const [i, r] of summary.perRound.entries()) {
    expect(r.activeId).toBe(rounds[i].champion.id)
    expect(r.activeNet).toBe(rounds[i].championResult.netPnl)
    if (i < 2) expect(r.controlNet).toBe(r.activeNet)
  }
  expect(summary.delta).toBe(0)
  const d = diagnose(report)
  expect(d.netPnl).toBe(summary.controlNet)
  expect(money(d.grossPnl - d.commissions - d.spreadCost)).toBe(d.netPnl)
})

test("walk-forward no usa el futuro para proponer, ejecutar ni promover", () => {
  const [first, second, third] = report.rounds
  expect(first.challengers).toHaveLength(0)
  expect(second.challengers.length).toBeGreaterThan(0)
  for (const r of [second, third]) {
    const prev = report.rounds[r.round - 2]
    expect(prev.dataWindow.to < r.dataWindow.from).toBe(true)
    for (const c of r.challengers) {
      expect(c.parent).toBe(r.champion.version)
      expect(c.evidence.startsWith("R" + prev.round + " ")).toBe(true)
      expect(
        prev.events.some((e) => e.type === "hypothesis.created" && e.detail.startsWith("v" + c.version + " ·")),
      ).toBe(true)
    }
  }
  const cutoff = windows[2][0].time
  const changedMid = causalMid(prints.map((p) => (p.time >= cutoff ? { ...p, price: 1 } : p)))
  expect(changedMid.slice(0, 84)).toEqual(mid.slice(0, 84))
  const altered = windows[2].map((b) => ({ ...b, open: 1, close: 1, high: 1, low: 1 }))
  const changed = walkForward([windows[0], windows[1], altered], changedMid, spreadPct, undefined, rules)
  expect(changed.rounds.slice(0, 2)).toEqual([first, second])
  expect(changed.rounds[2].champion).toEqual(third.champion)
  expect(changed.rounds[2].challengers.map((c) => c.changes)).toEqual(third.challengers.map((c) => c.changes))
  expect(changed.rounds[2].championResult).not.toEqual(third.championResult)
  expect(() => walkForward([windows[0], windows[0]], mid, spreadPct)).toThrow()
})

test("las mejoras parciales quedan en espera, sin banearlas ni anticipar la promoción", () => {
  const snapshots: string[] = []
  const run = walkForward(
    windows,
    mid,
    spreadPct,
    (m) => {
      snapshots.push(JSON.stringify(m))
      return JSON.parse(snapshots.at(-1)!)
    },
    rules,
  )
  expect(run).toEqual(report)
  const [, second, third] = run.rounds
  const waiting = second.challengers.filter((c) => c.decision === "waiting")
  expect(waiting).toHaveLength(5)
  const limited = waiting.find((c) => c.changes.signal)!
  expect(limited.result.trades).toBe(2)
  expect(limited.deltaVsChampion).toBeGreaterThan(1000)
  expect(limited.gates[0]).toContain("Falla")
  for (const c of waiting) {
    const retry = third.challengers.find((t) => t.evidence.includes(c.id))!
    expect(retry.changes).toEqual(c.changes)
    expect(retry.parent).toBe(1)
    expect(retry.id).not.toBe(c.id)
  }
  const inactive = second.challengers.find((c) => c.changes.exitMinuteART)!
  expect(inactive.decision).toBe("no_effect")
  expect(inactive.reason).toContain("sin efecto: la regla no se activó")
  expect(JSON.parse(snapshots[1]).rejected).toEqual([])
  expect(third.events.filter((e) => e.type === "trade.closed")).toHaveLength(third.championResult.trades)
})

test("promoción exige tres cierres, delta estrictamente mayor a 0,5% y caída adicional de hasta 0,5 pp", () => {
  const rules = { ...loadGovernance(), min_closed_trades: 3 }
  const base = { netPnl: 0, maxDrawdownPct: 1, trades: 3, fees: 0 }
  expect(evaluate(base, { ...base, netPnl: 1500, trades: 2 }, rules).eligible).toBe(false)
  expect(evaluate(base, { ...base, netPnl: 1000 }, rules).eligible).toBe(false)
  expect(evaluate(base, { ...base, netPnl: 1000.01, maxDrawdownPct: 1.5 }, rules).eligible).toBe(true)
  expect(evaluate(base, { ...base, netPnl: 1500, maxDrawdownPct: 1.51 }, rules).eligible).toBe(false)
  expect(() => parseGovernance("approval: manual\napproval: auto")).toThrow()
})

test("prueba con control anterior, confirmación y rollback sin borrar el resultado activo", () => {
  const probe = { ...rules, min_closed_trades: 2, max_drawdown_pct: 4 }
  const promoted = walkForward(windows, mid, spreadPct, undefined, probe)
  const r3 = promoted.rounds[2]
  expect(r3.champion.params.signal).toBe("mid60s")
  expect(r3.status).toBe("probation")
  expect(r3.review).toMatchObject({ previousId: "ggal-v1", delta: 2501.31, outcome: "champion" })
  const rollback = walkForward(windows, mid, spreadPct, undefined, { ...probe, max_drawdown_pct: 0.1 })
  expect(rollback.next.id).toBe("ggal-v1")
  expect(rollback.rounds[2].events.some((e) => e.type === "strategy.rolled_back" && e.detail.includes("caída"))).toBe(
    true,
  )
  expect(rollback.memory.some((l) => l.lesson.includes("Volver a ggal-v1"))).toBe(true)
  expect(rollback.summary).toEqual(promoted.summary)
  const base = { netPnl: 0, maxDrawdownPct: 1, trades: 3, fees: 0 }
  expect(reviewProbation({ ...base, netPnl: -1000.01 }, base, 1, rules).outcome).toBe("rolled_back")
  expect(reviewProbation({ ...base, netPnl: -1000 }, base, 1, rules).outcome).toBe("probation")
  expect(reviewProbation({ ...base, netPnl: 10 }, base, 2, rules).outcome).toBe("probation")
})

test("aprobación y reversión manual persisten y se limitan a la hipótesis evaluada", () => {
  const manual = { ...rules, approval: "manual" as const, min_closed_trades: 2 }
  const pending = walkForward(windows, mid, spreadPct, undefined, manual)
  const c = pending.rounds[1].challengers.find((c) => c.decision === "pending_approval")!
  expect(pending.rounds[2].champion.version).toBe(1)
  const dir = mkdtempSync(join(tmpdir(), "iol-approval-"))
  writeFileSync(join(dir, "desk.json"), JSON.stringify({ governance: manual, rounds: pending.rounds }))
  expect(recordDecision(dir, { challengerId: "ggal-v1", action: "approve" })).toBe(false)
  expect(recordDecision(dir, { challengerId: c.id, action: "approve" }, "stale")).toBe(false)
  expect(recordDecision(dir, { challengerId: c.id, action: "approve" }, c.approvalKey)).toBe(true)
  const approved = walkForward(windows, mid, spreadPct, undefined, manual, readDecisions(dir))
  expect(approved.rounds[2].champion.id).toBe(c.id)
  expect(
    walkForward(windows, mid, spreadPct, undefined, { ...manual, min_delta_pct: 0.4 }, readDecisions(dir)).rounds[2]
      .champion.version,
  ).toBe(1)
  expect(recordDecision(dir, { challengerId: c.id, action: "revert" })).toBe(true)
  const reverted = walkForward(windows, mid, spreadPct, undefined, manual, readDecisions(dir))
  expect(reverted.rounds[2].champion.version).toBe(1)
  expect(reverted.rounds[1].challengers.find((t) => t.id === c.id)?.decision).toBe("reverted")
})

test("aprobación excepcional de una mejora en espera en modo auto y vuelta al informe base", () => {
  const dir = mkdtempSync(join(tmpdir(), "iol-exception-"))
  const write = (run: typeof report) =>
    writeFileSync(join(dir, "desk.json"), JSON.stringify({ governance: rules, rounds: run.rounds }))
  write(report)
  const second = report.rounds[1]
  const c = second.challengers.find((t) => t.changes.signal)!
  expect(c.decision).toBe("waiting")
  expect(c.reason).toContain("Evidencia insuficiente (2 cierres)")
  expect(
    recordDecision(dir, {
      challengerId: second.challengers.find((t) => t.decision === "no_effect")!.id,
      action: "approve",
    }),
  ).toBe(false)
  expect(recordDecision(dir, { challengerId: second.challengers[0].id, action: "approve" })).toBe(true)
  expect(recordDecision(dir, { challengerId: c.id, action: "approve" }, c.approvalKey)).toBe(true)
  expect(Object.keys(readDecisions(dir))).toEqual([c.id])
  const run = walkForward(windows, mid, spreadPct, undefined, rules, readDecisions(dir))
  expect(run.rounds[2].champion.id).toBe(c.id)
  expect(run.rounds[2].status).toBe("probation")
  expect(run.summary.delta).toBe(2501.31)
  write(run)
  expect(recordDecision(dir, { challengerId: c.id, action: "revert" })).toBe(true)
  expect(walkForward(windows, mid, spreadPct, undefined, rules, readDecisions(dir))).toEqual(report)
})

test("informe reproducible, con sensibilidad y sin simular evidencia cuando faltan cierres", () => {
  expect(bootstrap([], [10]).probabilityBetter).toBeNull()
  expect(bootstrap([-10, -10], [10, 10])).toMatchObject({
    resamples: 1000,
    probabilityBetter: 1,
    deltaInterval95: [40, 40],
  })
  const r2 = report.rounds[1]
  const c = r2.challengers.find((t) => t.changes.signal)!
  expect(c.changeReport).toMatchObject({
    round: 2,
    previousId: r2.champion.id,
    proposedId: c.id,
    author: c.author,
    changes: c.changes,
    hypothesis: c.hypothesis,
    evidence: c.evidence,
    previous: r2.championResult,
    proposed: c.result,
    delta: c.deltaVsChampion,
    bootstrap: { resamples: 1000, probabilityBetter: 1, deltaInterval95: [2934.92, 7378.28] },
    verdict: "mejora frágil",
    signChanged: false,
    fragile: true,
  })
  expect(c.changeReport.sensitivity.map((s) => s.spreadPct)).toEqual([0.1, 0.25, 0.4])
  expect(c.changeReport.sensitivity.at(-1)!.delta).toBe(c.deltaVsChampion)
  const run = simulate(initialState(), baseline, windows[0], mid, 0, spreadPct)
  const trial = structuredClone(run)
  trial.result.netPnl += 10
  for (const t of trial.closed) t.trade.pnl = 5000
  const scenarios = [0.1, 0.25, 0.4].map((spreadPct) => ({ spreadPct, delta: 10 }))
  expect(checkChange(run, trial, scenarios, 3).verdict).toBe("mejora robusta")
  scenarios[0].delta = -10
  expect(checkChange(run, trial, scenarios, 3)).toMatchObject({
    signChanged: true,
    fragile: true,
    verdict: "mejora frágil",
  })
  expect(report.next.proposals.every((p) => p.changeReport.verdict === "sin evidencia")).toBe(true)
})

test("el control paralelo sigue tras confirmar y Performance Analyst revierte por neto acumulado", () => {
  const policy = {
    ...rules,
    rollback_lookback_rounds: 2,
    max_drawdown_pct: 100,
    rollback_delta_pct: 100,
    min_delta_pct: 100,
  }
  const [a, b, c] = windows
  const trial = walkForward([a, b], mid, spreadPct, undefined, policy).rounds[1].challengers.find(
    (t) => t.changes.signal,
  )!
  const run = walkForward([a, b, c.slice(0, 18), c.slice(18, 20), c.slice(20)], mid, spreadPct, undefined, policy, {
    [trial.id]: { action: "approve", fingerprint: trial.approvalKey! },
  })
  expect(run.rounds[2].review?.outcome).toBe("champion")
  expect(run.rounds[3].predecessor?.delta).toBe(919.23)
  expect(run.rounds[4].predecessor?.delta).toBe(-1304.53)
  const event = run.rounds[4].events.find((e) => e.type === "strategy.rolled_back")!
  expect(event.author).toBe("Performance Analyst / Risk")
  expect(event.reason).toContain("385.30")
  expect(event.evidence).toContain("R4")
  expect(event.evidence).toContain("R5")
  expect(run.memory.some((l) => l.evidence === event.evidence)).toBe(true)
  expect(run.next.id).toBe("ggal-v1")
})

test("reversión al corte persiste, en manual requiere aprobación y nunca reescribe la operación", () => {
  for (const approval of ["manual", "auto"] as const) {
    const policy = { ...rules, approval, min_closed_trades: 2 }
    const dir = mkdtempSync(join(tmpdir(), "iol-rollback-"))
    const replay = () => {
      const result = walkForward(
        windows.slice(0, 2),
        mid,
        spreadPct,
        undefined,
        policy,
        readDecisions(dir),
        readRollbacks(dir),
      )
      writeFileSync(join(dir, "desk.json"), JSON.stringify({ ...result, governance: policy }))
      return result
    }
    let before = replay()
    if (approval === "manual") {
      const t = before.rounds[1].challengers.find((t) => t.decision === "pending_approval")!
      expect(recordDecision(dir, { challengerId: t.id, action: "approve" })).toBe(true)
      before = replay()
    }
    const input = { strategyId: before.next.id }
    expect(before.next.predecessorId).toBe("ggal-v1")
    expect(recordRollback(dir, { strategyId: "ggal-v1" })).toBeNull()
    expect(recordRollback(dir, input, "stale")).toBeNull()
    expect(recordRollback(dir, input)?.status).toBe(approval === "manual" ? "pending" : "approved")
    if (approval === "manual") {
      expect(replay().next).toMatchObject({ id: input.strategyId, rollbackPending: true })
      expect(recordRollback(dir, { ...input, action: "approve" }, before.next.rollbackKey)?.status).toBe("approved")
    }
    const after = replay()
    expect(after.summary).toEqual(before.summary)
    expect(after.next.id).toBe("ggal-v1")
    expect(after.rounds[1].events.some((e) => e.type === "strategy.rolled_back" && e.author === "Operador")).toBe(true)
    expect(recordRollback(dir, input)).toBeNull()
    expect(replay()).toEqual(after)
    expect(
      walkForward(windows, mid, spreadPct, undefined, policy, readDecisions(dir), readRollbacks(dir)).rounds[2].champion
        .id,
    ).toBe("ggal-v1")
  }
})
