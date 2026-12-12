import { allocate, PROFILES, type RiskConfig, type ProfileName } from "./allocate"
import type { Config } from "../matrix/signals"

type Strategies = Config["strategies"]
// Fecha ART de un timestamp en segundos.
export const day = (time: number) => new Date((time - 3 * 3600) * 1000).toISOString().slice(0, 10)

/** Aplica el perfil a la configuración de la matriz: prorrata del capital y techo por posición (el menor gana). */
export function applyProfile(config: Config, risk: RiskConfig, hardMaxPositionPct?: number, profile = risk.profile) {
  const a = allocate({
    capital: config.account.capital,
    profile: risk.profiles[profile],
    caucion: risk.caucion,
    strategies: config.strategies.filter((s) => s.enabled !== false).map((s) => ({ id: s.id, capital: s.capital })),
    hardMaxPositionPct,
  })
  const byId = new Map(a.strategies.map((s) => [s.id, s.allocated]))
  const strategies: Strategies = config.strategies.map((s) => ({
    ...s,
    capital: byId.get(s.id) || s.capital,
    max_position_ars: Math.min(s.max_position_ars ?? Infinity, a.maxPositionArs),
  }))
  return { config: { ...config, strategies }, allocation: a }
}

type Result = {
  series: Record<string, { time: number; value: number }[]>
  events: { time: number; type: string; market: string; symbol: string; strategyId: string }[]
  strategies: Strategies
  cells: { strategyId: string; symbol: string; capital: number; position: { qty: number; bid: number } | null }[]
  totals: { account: { netPnl: number; capital: number } }
}

/** Rendimiento de caución del ocioso por día simulado (diario: cada rueda; 1m: un día). */
export function capitalReport(result: Result, risk: RiskConfig, hardMaxPositionPct?: number, requested = result.strategies) {
  // Señal de entrada al cierre que no fue frenada por el gate de costo ni la selección: entra en la próxima rueda.
  const blocked = new Set(
    result.events.filter((e) => e.type === "Costo" || e.type === "Selección").map((e) => e.time + e.strategyId + e.symbol),
  )
  const pendingAt = (close: number) =>
    result.events.filter((e) => e.time === close && e.type === "Señal" && !blocked.has(e.time + e.strategyId + e.symbol))
  const times = [...new Set(Object.values(result.series).flatMap((s) => s.map((p) => p.time)))].sort((a, b) => a - b)
  const closes = new Map<string, number>()
  for (const t of times) closes.set(day(t), t)
  const capital = result.totals.account.capital
  const strategies = requested.filter((s) => s.enabled !== false).map((s) => ({ id: s.id, capital: s.capital }))
  const perDay = (name: ProfileName, close: number) => {
    // Señal de entrada al cierre: se ejecutaría en la apertura de la próxima rueda.
    const signals = pendingAt(close).map((e) => ({ symbol: e.symbol, amount: (capital * risk.profiles[name].max_position_pct) / 100 }))
    return allocate({ capital, profile: risk.profiles[name], caucion: risk.caucion, strategies, signals, hardMaxPositionPct })
  }
  const profiles = Object.fromEntries(
    PROFILES.map((name) => {
      const days = [...closes].map(([date, close]) => ({ date, ...perDay(name, close) }))
      const last = days.at(-1) ?? { date: "", ...perDay(name, 0) }
      const positions = result.cells
        .filter((c) => c.position)
        .map((c) => ({ symbol: c.symbol, value: c.position!.qty * c.position!.bid }))
      const now = allocate({
        capital,
        profile: risk.profiles[name],
        caucion: risk.caucion,
        strategies,
        positions,
        signals: pendingAt(times.at(-1) ?? 0).map((e) => ({ symbol: e.symbol, amount: (capital * risk.profiles[name].max_position_pct) / 100 })),
        hardMaxPositionPct,
      })
      const periodYield = Math.round(days.reduce((a, d) => a + d.expectedDailyYieldArs, 0) * 100) / 100
      return [
        name,
        {
          limits: risk.profiles[name],
          now,
          lastDay: last.date,
          days: days.length,
          daysInCaucion: days.filter((d) => d.idleToCaucion > 0).length,
          periodYieldArs: periodYield,
        },
      ]
    }),
  ) as Record<ProfileName, { now: ReturnType<typeof allocate>; days: number; daysInCaucion: number; periodYieldArs: number; limits: RiskConfig["profiles"][ProfileName]; lastDay: string }>
  const active = profiles[risk.profile]
  const netPnl = result.totals.account.netPnl
  return {
    profile: risk.profile,
    caucion: { ...risk.caucion },
    profiles,
    allocation: active.now,
    days: active.days,
    periodYieldArs: active.periodYieldArs,
    // Impacto en la cuenta: el resultado de la matriz más el rendimiento del ocioso colocado.
    withCaucion: Math.round((netPnl + active.periodYieldArs) * 100) / 100,
    idleCash: netPnl,
    proposedOrder: active.now.idleToCaucion
      ? { type: "caucion_colocadora", amount: active.now.idleToCaucion, termDays: active.now.termDays, tna: active.now.tna, dryRun: true }
      : null,
  }
}
