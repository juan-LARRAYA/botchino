import { existsSync, readdirSync, readFileSync } from "node:fs"
import { parseDocument } from "yaml"
import { parseRoster, type Member } from "../debate/roster"
import { parseGovernance, type Governance } from "../learning/governance"

import type { Selection } from "../matrix/signals"

export type Template = {
  id: string
  name: string
  description: string
  horizon: "daily" | "intraday"
  idle_cash: "cash" | "caucion"
  teams: Pick<Member, "id" | "name" | "enabled">[]
  members: Member[]
  model_calls_per_round: Record<string, number>
  strategies: string[]
  universe: { market: string, selection: Selection, pairs?: [string, string][] }
  governance: Governance
  risk: { max_exposure_pct: number, max_daily_loss_pct: number, max_trades_per_day: number }
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function readYaml(file: URL) {
  const doc = parseDocument(readFileSync(file, "utf8"))
  const issue = doc.errors[0] ?? doc.warnings[0]
  if (issue) throw new Error(issue.message)
  return doc.toJS({ maxAliasCount: 0 })
}

function singleLine(value: unknown) {
  return typeof value === "string" && value.trim() && !/[\r\n]/.test(value)
}

function list(items: unknown, path: string): asserts items is string[] {
  check(Array.isArray(items) && items.length && items.every(singleLine) && new Set(items).size === items.length,
    path + " requiere una lista de nombres sin repetir")
}

export function validateTemplate(value: unknown): Template {
  check(value && typeof value === "object" && !Array.isArray(value), "Se esperaba un objeto de configuración")
  const t = value as Template
  check(typeof t.id === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(t.id), "id inválido")
  check(singleLine(t.name), "name requiere un nombre")
  check(singleLine(t.description), "description debe ocupar una línea")
  check(["daily", "intraday"].includes(t.horizon), "horizon debe ser daily o intraday")
  check(["cash", "caucion"].includes(t.idle_cash), "idle_cash debe ser cash o caucion")

  // parseRoster resuelve los IDs de equipo a nombres. Conservamos los IDs para el onboarding.
  const roster = parseRoster(JSON.stringify({ teams: t.teams, members: t.members }))
  check(roster.some(m => m.enabled), "members requiere al menos un agente habilitado")
  const calls = t.model_calls_per_round
  check(calls && typeof calls === "object" && !Array.isArray(calls), "Falta model_calls_per_round por agente")
  for (const { id } of roster) {
    check(Object.hasOwn(calls, id) && Number.isInteger(calls[id]) && calls[id] >= 0 && calls[id] <= 2,
      "model_calls_per_round." + id + " debe ser un entero de 0 a 2")
  }
  check(Object.keys(calls).length === roster.length, "model_calls_per_round incluye agentes desconocidos")

  list(t.strategies, "strategies")
  const catalog = new URL("../../config/strategies.yaml", import.meta.url)
  if (existsSync(catalog)) {
    const strategies = readYaml(catalog)?.strategies
    check(Array.isArray(strategies), "config/strategies.yaml requiere una lista strategies")
    for (const id of t.strategies)
      check(strategies.some(s => s?.id === id), "strategies · ID desconocido " + id)
  }

  check(singleLine(t.universe?.market), "Falta universe.market")
  const { selection, pairs } = t.universe
  check(["auto", "manual"].includes(selection?.mode), "universe.selection.mode debe ser auto o manual")
  const { symbols, auto } = selection
  list(symbols, "universe.selection.symbols")
  check(Number.isSafeInteger(auto?.top_n) && auto.top_n >= 1 && auto.top_n <= symbols.length,
    "universe.selection.auto.top_n debe ser un entero entre 1 y " + symbols.length)
  check(auto.rank_by === "edge_after_cost" && typeof auto.require_gates === "boolean",
    "universe.selection.auto requiere rank_by edge_after_cost y require_gates booleano")
  if (pairs !== undefined) {
    check(Array.isArray(pairs) && pairs.length && pairs.every(pair =>
      Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1] && pair.every(s => symbols.includes(s))),
      "universe.pairs requiere pares de símbolos distintos del universo")
  }

  check(t.governance, "Falta governance")
  parseGovernance(JSON.stringify(t.governance))
  for (const key of ["max_exposure_pct", "max_daily_loss_pct"] as const) {
    const limit = t.risk?.[key]
    check(Number.isFinite(limit) && limit > 0 && limit <= 100, "risk." + key + " debe ser mayor que 0 y hasta 100")
  }
  check(Number.isSafeInteger(t.risk.max_trades_per_day) && t.risk.max_trades_per_day > 0,
    "risk.max_trades_per_day debe ser un entero positivo")
  return t
}

export function loadTemplates(): Template[] {
  const dir = new URL("../../config/templates/", import.meta.url)
  const ids = new Set<string>()
  return readdirSync(dir).filter(file => file.endsWith(".yaml")).sort().map(file => {
    try {
      const t = validateTemplate(readYaml(new URL(file, dir)))
      check(!ids.has(t.id), "id duplicado " + t.id)
      ids.add(t.id)
      return t
    } catch (error) {
      throw new Error(file + " · " + (error instanceof Error ? error.message : String(error)))
    }
  })
}
