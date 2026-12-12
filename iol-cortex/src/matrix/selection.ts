import { lowVolatility } from "../costs"
import { feeRate } from "../engine"
import { costGate, key, skipReason, type Config, type Universe } from "./signals"
import type { Tape } from "./index"

// El ranking se recalcula al cierre de cada minuto, sin consultar el resto de la sesión.
export function selectUniverse(universe: Universe, config: Config, tapes: Map<string, Tape>, times: number[]) {
  const { mode, symbols, auto } = universe.selection
  if (
    !["manual", "auto"].includes(mode) ||
    !Array.isArray(symbols) ||
    auto.rank_by !== "edge_after_cost" ||
    !Number.isInteger(auto.top_n) ||
    auto.top_n < 1 ||
    typeof auto.require_gates !== "boolean"
  )
    throw Error("Selección inválida")
  const rows = universe.symbols.map((p) => {
    const t = tapes.get(key(p))
    const enabled = universe.markets.find((m) => m.id === p.market)?.enabled
    const manual = symbols.includes(p.symbol) || symbols.includes(key(p))
    const allowed = config.strategies.filter((s) => !skipReason(s, p, universe))
    const reason = !enabled
      ? "mercado deshabilitado"
      : p.status !== "active"
        ? p.status
        : !t?.bars.length
          ? "sin datos"
          : t.spread === null
            ? "sin libro"
            : !allowed.length
              ? "sin estrategias"
              : mode === "manual" && !manual
                ? "fuera de selección"
                : ""
    const spread = t?.spread ?? null
    const cost = spread === null ? null : spread + 2 * feeRate
    const metrics = {
      market: p.market,
      symbol: p.symbol,
      status: p.status,
      spread,
      cost,
      depth: t?.depth ?? 0,
      volume: 0,
      expected: null as number | null,
      edge: null as number | null,
      passed: false,
      selected: false,
      discarded: !!reason,
      reason: reason || "sin historial",
    }
    return {
      metrics,
      reason,
      allowed,
      t,
      i: 0,
      gates: costGate(t?.bars ?? [], spread ?? 0, config),
      selected: new Set<number>(),
    }
  })
  for (const time of times) {
    for (const row of rows) {
      const { t, metrics: m, gates, i, allowed } = row
      const bar = t?.bars[i]
      if (!bar || bar.time !== time) continue
      row.i++
      m.volume += bar.volume
      m.expected = gates[i].expected
      if (m.cost === null) continue
      m.edge = m.expected === null ? null : m.expected - m.cost
      const ask = bar.close * (1 + m.spread! / 2)
      const qty = allowed.reduce(
        (sum, s) => sum + Math.floor((s.capital * s.max_position_pct) / 100 / (ask * (1 + feeRate))),
        0,
      )
      const fail =
        m.expected === null
          ? "historial insuficiente"
          : gates[i].blocked
            ? "movimiento ≤ umbral"
            : !qty
              ? "sin cupo"
              : m.depth < config.depth_multiple * qty
                ? "profundidad insuficiente"
                : ""
      m.passed = !fail
      m.reason = row.reason || fail
    }
    const ranked = rows
      .filter((r) => !r.reason && r.i && (mode === "manual" || !auto.require_gates || r.metrics.passed))
      .sort(
        (a, b) =>
          Number(lowVolatility(a.metrics.symbol)) - Number(lowVolatility(b.metrics.symbol)) ||
          (b.metrics.edge ?? -Infinity) - (a.metrics.edge ?? -Infinity) ||
          b.metrics.depth - a.metrics.depth ||
          b.metrics.volume - a.metrics.volume,
      )
    const winners = new Set(mode === "auto" ? ranked.slice(0, auto.top_n) : ranked)
    for (const r of rows) {
      r.metrics.selected = winners.has(r)
      if (r.metrics.selected) r.selected.add(time)
      if (r.metrics.passed && !r.reason) r.metrics.reason = r.metrics.selected ? "" : "fuera del top " + auto.top_n
    }
  }
  return new Map(rows.map((r) => [key(r.metrics), r]))
}
