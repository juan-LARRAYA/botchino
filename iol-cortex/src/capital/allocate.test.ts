import { describe, expect, test } from "bun:test"
import { parse } from "yaml"
import { readFileSync } from "node:fs"
import { allocate, PROFILES, type RiskConfig } from "./allocate"

const risk = parse(readFileSync("config/risk-profile.yaml", "utf8")) as RiskConfig
const strategies = ["A", "B", "C", "D", "E"].map((id) => ({ id, capital: 200_000 }))
const base = { capital: 1_000_000, caucion: risk.caucion, strategies }

describe("allocate", () => {
  test("cada perfil respeta sus límites y la suma cierra", () => {
    for (const name of PROFILES) {
      const p = risk.profiles[name]
      const a = allocate({ ...base, profile: p })
      expect(a.deployed).toBeLessThanOrEqual((base.capital * p.max_deployed_pct) / 100)
      expect(a.cashReserve).toBeCloseTo((base.capital * p.cash_reserve_pct) / 100)
      expect(a.maxPositionArs).toBeLessThanOrEqual((base.capital * p.max_position_pct) / 100)
      expect(a.deployed + a.cashReserve + a.reservedForSignals + a.idle).toBeCloseTo(base.capital, 0)
      expect(a.idleToCaucion + a.idleCash).toBeCloseTo(a.idle)
    }
  })
  test("prorrata: escala todas las estrategias por igual hasta max_deployed_pct", () => {
    const a = allocate({ ...base, profile: risk.profiles.moderado })
    expect(a.scale).toBeCloseTo(0.6)
    expect(a.strategies.map((s) => s.allocated)).toEqual([120_000, 120_000, 120_000, 120_000, 120_000])
    const small = allocate({ ...base, strategies: [{ id: "A", capital: 100_000 }], profile: risk.profiles.moderado })
    expect(small.scale).toBe(1)
    expect(small.strategies[0].allocated).toBe(100_000)
  })
  test("el techo duro externo gana si es menor", () => {
    const a = allocate({ ...base, profile: risk.profiles.agresivo, hardMaxPositionPct: 10 })
    expect(a.maxPositionArs).toBe(100_000)
  })
  test("monto bajo el mínimo no va a caución y queda el motivo", () => {
    const a = allocate({ ...base, profile: risk.profiles.agresivo })
    expect(a.idle).toBe(50_000)
    expect(a.idleToCaucion).toBe(0)
    expect(a.expectedDailyYieldArs).toBe(0)
    expect(a.reason).toContain("mínimo")
  })
  test("ocioso sobre el mínimo va a caución a 1 día con rendimiento neto de costo", () => {
    const a = allocate({ ...base, profile: risk.profiles.moderado })
    expect(a.idleToCaucion).toBe(300_000)
    expect(a.expectedDailyYieldArs).toBeCloseTo((300_000 * (20.1 - 0.1)) / 100 / 365, 1)
  })
  test("señal de entrada pendiente bloquea la colocación y reserva capital", () => {
    const a = allocate({ ...base, profile: risk.profiles.conservador, signals: [{ symbol: "GGAL", amount: 999_999 }] })
    expect(a.reservedForSignals).toBe(50_000)
    expect(a.idleToCaucion).toBe(0)
    expect(a.reason).toContain("señal")
  })
  test("perfil sin instrumento deja el ocioso en efectivo", () => {
    const p = { ...risk.profiles.moderado, idle_cash: { ...risk.profiles.moderado.idle_cash, instrument: "none" as const } }
    expect(allocate({ ...base, profile: p }).idleToCaucion).toBe(0)
  })
})
