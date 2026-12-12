import { readFileSync } from "node:fs"
import { parse } from "yaml"

export interface Config {
  mode: "sim" | "dry-run" | "iol-paper"
  account: "simulator"
  base_url: string
  max_order_ars: number
  max_position_pct: number
  max_daily_loss_ars: number
  allowed_symbols: string[]
  kill_switch: boolean
}
export type Env = Record<string, string | undefined>
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" })
export const positive = (n: number) => Number.isFinite(n) && n > 0

export function validate(c: Config) {
  if (!c || !["sim", "dry-run", "iol-paper"].includes(c.mode) ||
    c.account !== "simulator" || c.base_url !== "https://api.iolinversiones.com" ||
    typeof c.kill_switch !== "boolean" || !positive(c.max_order_ars) ||
    !positive(c.max_daily_loss_ars) || !positive(c.max_position_pct) || c.max_position_pct > 100 ||
    !Array.isArray(c.allowed_symbols) || !c.allowed_symbols.every(s => typeof s === "string" && /^[A-Z0-9]+$/.test(s)))
    throw Error("Configuración de ejecución inválida")
  return c
}
export function loadConfig(): Config {
  try {
    return validate(parse(readFileSync(new URL("../../config/execution.yaml", import.meta.url), "utf8")))
  } catch { throw Error("Revisá config/execution.yaml") }
}
export function credentials(env: Env) {
  return !!(env.IOL_ACCESS_TOKEN?.trim() || (env.IOL_USERNAME?.trim() && env.IOL_PASSWORD))
}
export function missing(env: Env) {
  const gaps: string[] = []
  if (env.IOL_ENV !== "simulator") gaps.push("IOL_ENV=simulator")
  if (!credentials(env)) gaps.push("IOL_ACCESS_TOKEN o IOL_USERNAME + IOL_PASSWORD")
  if (env.IOL_OPEN_DATE !== today() || !positive(Number(env.IOL_OPEN_EQUITY_ARS)))
    gaps.push("IOL_OPEN_DATE de hoy e IOL_OPEN_EQUITY_ARS")
  return gaps
}
