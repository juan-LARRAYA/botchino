import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs"
import { parse, stringify } from "yaml"

export const PROFILES = ["conservador", "moderado", "agresivo"] as const
export type ProfileName = (typeof PROFILES)[number]
export type IdleCash = { instrument: "caucion" | "none"; term_days: number; min_amount_ars: number }
export type Profile = {
  max_deployed_pct: number
  max_position_pct: number
  max_daily_loss_pct: number
  cash_reserve_pct: number
  idle_cash: IdleCash
}
export type Caucion = {
  source: string
  as_of: string
  file?: string
  min_amount_ars: number
  tna_by_term: Record<string, number>
  cost_pct_annual: number
}
export type RiskConfig = { profile: ProfileName; profiles: Record<ProfileName, Profile>; caucion: Caucion }

export type AllocateInput = {
  capital: number
  profile: Profile
  caucion: Pick<Caucion, "tna_by_term" | "cost_pct_annual">
  strategies: { id: string; capital: number }[]
  positions?: { symbol: string; value: number }[]
  signals?: { symbol: string; amount: number }[]
  /** Techos duros externos (config/execution.yaml): el menor gana. */
  hardMaxPositionPct?: number
}

const r2 = (x: number) => Math.floor(x * 100) / 100

/** Puro: reparte el capital según el perfil y decide qué hacer con el ocioso. */
export function allocate(input: AllocateInput) {
  const { capital, profile } = input
  const positions = input.positions ?? []
  const signals = input.signals ?? []
  const maxDeployed = (capital * profile.max_deployed_pct) / 100
  const positionPct = Math.min(profile.max_position_pct, input.hardMaxPositionPct ?? Infinity)
  const maxPositionArs = r2((capital * positionPct) / 100)
  const requested = input.strategies.reduce((a, s) => a + s.capital, 0)
  // Prorrata: si lo pedido supera el máximo desplegable, se escala todo por igual.
  const scale = requested > maxDeployed ? maxDeployed / requested : 1
  const strategies = input.strategies.map((s) => ({ id: s.id, requested: s.capital, allocated: r2(s.capital * scale) }))
  const assigned = strategies.reduce((a, s) => a + s.allocated, 0)
  const invested = positions.reduce((a, p) => a + Math.min(p.value, maxPositionArs), 0)
  const deployed = r2(Math.min(maxDeployed, Math.max(assigned, invested)))
  const cashReserve = r2(Math.min((capital * profile.cash_reserve_pct) / 100, capital - deployed))
  const wanted = signals.reduce((a, s) => a + Math.min(s.amount, maxPositionArs), 0)
  const reservedForSignals = r2(Math.max(0, Math.min(wanted, capital - deployed - cashReserve)))
  const idle = r2(Math.max(0, capital - deployed - cashReserve - reservedForSignals))
  const { instrument, term_days, min_amount_ars } = profile.idle_cash
  const tna = input.caucion.tna_by_term[String(term_days)] ?? 0
  const reason =
    idle <= 0
      ? "sin efectivo ocioso"
      : instrument !== "caucion"
        ? "el perfil no coloca el ocioso"
        : signals.length
          ? "señal de entrada pendiente para la próxima rueda"
          : idle < min_amount_ars
            ? "monto $" + idle.toLocaleString("es-AR") + " < mínimo $" + min_amount_ars.toLocaleString("es-AR")
            : !(tna > 0)
              ? "sin tasa de caución a " + term_days + " día(s)"
              : null
  const idleToCaucion = reason ? 0 : idle
  const netTna = Math.max(0, tna - input.caucion.cost_pct_annual)
  return {
    capital,
    deployed,
    reservedForSignals,
    cashReserve,
    idle,
    idleToCaucion,
    idleCash: r2(idle - idleToCaucion),
    reason,
    tna,
    netTna,
    termDays: term_days,
    expectedDailyYieldArs: r2((idleToCaucion * netTna) / 100 / 365),
    maxDeployed: r2(maxDeployed),
    maxPositionArs,
    scale,
    strategies,
  }
}
export type Allocation = ReturnType<typeof allocate>

const PATH = "config/risk-profile.yaml"
export function loadRisk(path = PATH): RiskConfig {
  const raw = parse(readFileSync(path, "utf8")) as RiskConfig
  if (!PROFILES.includes(raw.profile)) raw.profile = "moderado"
  return raw
}
export function setProfile(profile: string, path = PATH) {
  if (!PROFILES.includes(profile as ProfileName)) throw Error("Perfil inválido")
  const text = readFileSync(path, "utf8")
  if (existsSync(path)) copyFileSync(path, path + ".bak")
  // Reemplazo de línea para conservar comentarios del YAML.
  const next = /^profile:.*$/m.test(text) ? text.replace(/^profile:.*$/m, "profile: " + profile) : stringify({ profile }) + text
  writeFileSync(path, next)
  return loadRisk(path)
}
