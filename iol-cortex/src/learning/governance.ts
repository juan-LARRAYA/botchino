import { readFileSync } from "node:fs"
import { parseDocument } from "yaml"
import { defaultStrategies, money } from "../engine"
import type { Metrics } from "./simulation"

const integerKeys = ["horizon_bars", "min_closed_trades", "probation_rounds", "rollback_lookback_rounds"] as const
const numericKeys = [
  ...integerKeys,
  "cost_multiple",
  "depth_multiple",
  "min_delta_pct",
  "max_dd_worsening_pp",
  "rollback_delta_pct",
  "max_drawdown_pct",
] as const
export type Governance = Record<(typeof numericKeys)[number], number> & { approval: "auto" | "manual" }
export const capital = defaultStrategies.reduce((sum, s) => sum + s.budget, 0)

export function parseGovernance(source: string): Governance {
  const doc = parseDocument(source, { prettyErrors: false, uniqueKeys: true })
  if (doc.errors.length || doc.warnings.length) throw Error("governance.yaml inválido")
  const rules = doc.toJS({ maxAliasCount: 0 })
  if (rules && typeof rules === "object" && !("rollback_lookback_rounds" in rules)) rules.rollback_lookback_rounds = 2
  if (!rules || !["manual", "auto"].includes(rules.approval) || Object.keys(rules).length !== numericKeys.length + 1)
    throw Error("governance.yaml requiere approval auto o manual y todos los umbrales")
  for (const key of numericKeys)
    if (!Number.isFinite(rules[key]) || rules[key] < 0) throw Error("governance.yaml · " + key + " inválido")
  for (const key of integerKeys)
    if (!Number.isSafeInteger(rules[key]) || rules[key] < 1)
      throw Error("governance.yaml · " + key + " debe ser entero positivo")
  return rules
}
export function loadGovernance() {
  return parseGovernance(readFileSync(new URL("../../config/governance.yaml", import.meta.url), "utf8"))
}

const check = (ok: boolean, detail: string) => (ok ? "Cumple · " : "Falla · ") + detail
export function evaluate(control: Metrics, trial: Metrics, rules: Governance, initialCapital = capital) {
  const delta = money(trial.netPnl - control.netPnl)
  const drawdown = money(trial.maxDrawdownPct - control.maxDrawdownPct)
  const min = (initialCapital * rules.min_delta_pct) / 100
  const enough = trial.trades >= rules.min_closed_trades
  const improved = delta > min
  const safe = drawdown <= rules.max_dd_worsening_pp
  const gates = [
    check(
      enough,
      trial.trades + (trial.trades === 1 ? " cierre, mínimo " : " cierres, mínimo ") + rules.min_closed_trades,
    ),
    check(improved, "Δ $" + delta.toFixed(2) + ", debe superar $" + min.toFixed(2)),
    check(safe, "Δ caída " + drawdown.toFixed(2) + " pp, máximo +" + rules.max_dd_worsening_pp + " pp"),
  ]
  return { delta, eligible: enough && improved && safe, gates, evidence: gates.join(" · ") }
}

export function reviewProbation(active: Metrics, previous: Metrics, roundsLeft: number, rules: Governance) {
  const delta = money(active.netPnl - previous.netPnl)
  const limit = (capital * rules.rollback_delta_pct) / 100
  const reasons = []
  if (delta < -limit) reasons.push("desventaja $" + (-delta).toFixed(2) + " > $" + limit.toFixed(2))
  if (active.maxDrawdownPct > rules.max_drawdown_pct)
    reasons.push("caída " + active.maxDrawdownPct + "% > " + rules.max_drawdown_pct + "%")
  const outcome = reasons.length ? "rolled_back" : roundsLeft <= 1 && delta > 0 ? "champion" : "probation"
  const reason = reasons.length
    ? reasons.join(" · ")
    : outcome === "champion"
      ? "Superó al control anterior."
      : "Continúa en prueba."
  return { outcome, delta, reason } as const
}

export type Comparison = { round: number; activeNet: number; previousNet: number }

export function reviewHistory(history: Comparison[], rules: Governance) {
  const n = rules.rollback_lookback_rounds
  if (history.length < n) return
  const recent = history.slice(-n)
  const delta = money(recent.reduce((sum, row) => sum + row.activeNet - row.previousNet, 0))
  if (delta >= 0) return
  return {
    reason: "La versión anterior ganó $" + (-delta).toFixed(2) + " más en las últimas " + n + " rondas.",
    evidence: recent
      .map((r) => "R" + r.round + " activa $" + r.activeNet + " vs anterior $" + r.previousNet)
      .join(" · "),
  }
}
