import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadAgentsConfig, parseAgentsConfig, resolveChoice, saveAgentsConfig, setChoice } from "../agents/config"
import { parseCommand } from "./model"
import { createSessions } from "./sessions"

const yaml = `default: { provider: none, model: null, budget_per_round: 0 }
teams: { analisis: { provider: claude-code, model: claude-sonnet-5-5, budget_per_round: 1 } }
agents: { riesgo: { provider: codex, model: gpt-6.3, budget_per_round: 2 } }
`

describe("config/agents.yaml", () => {
  test("agente > equipo > default", () => {
    const c = parseAgentsConfig(yaml)
    expect(resolveChoice(c, "riesgo", "control")).toMatchObject({ provider: "codex", scope: "agente" })
    expect(resolveChoice(c, "analista", "analisis")).toMatchObject({ model: "claude-sonnet-5-5", scope: "equipo" })
    expect(resolveChoice(c, "trading", "mesa")).toMatchObject({ provider: "none", scope: "default" })
  })
  test("valida proveedor y guarda con backup", () => {
    expect(() => parseAgentsConfig("default: { provider: openai, model: x }")).toThrow()
    const dir = mkdtempSync(join(tmpdir(), "office-cfg-"))
    const file = join(dir, "agents.yaml")
    writeFileSync(file, yaml)
    saveAgentsConfig(file, setChoice(loadAgentsConfig(file), "agent", "quant", { provider: "claude-code", model: "claude-opus-5-5", budget_per_round: 1 }))
    expect(readFileSync(file + ".bak", "utf8")).toBe(yaml)
    expect(resolveChoice(loadAgentsConfig(file), "quant").model).toBe("claude-opus-5-5")
  })
})

describe("sesiones", () => {
  test("sesión nueva con contexto de memoria y resumen por estrategia", () => {
    const root = mkdtempSync(join(tmpdir(), "office-s-"))
    const s = createSessions(root)
    const choice = { provider: "none" as const, model: null, budget_per_round: 0, scope: "default" as const }
    const a = s.start({ agent: "riesgo", agentName: "Risk", trigger: "retro", choice, memory: { champion: { id: "ggal-v1" } }, event: { x: 1 } })
    expect(a.context.previous).toBe("Primera sesión de este agente.")
    a.strategy("ggal-v1"); a.read("out/desk.json"); a.end("Expuesto 19 GGAL", "reglas")
    const b = s.start({ agent: "riesgo", agentName: "Risk", trigger: "@risk", choice, event: {} })
    expect(b.id).not.toBe(a.id)
    expect(b.context.previous).toContain("Expuesto 19 GGAL")
    expect(existsSync(join(root, "out/sessions", a.id, "log.jsonl"))).toBe(true)
    expect(s.summary(a.id)).toContain("Historial de chat**: ninguno")
    expect(s.strategyLog("ggal-v1")).toContain(a.id)
  })
  test("comando revertí", () => {
    expect(parseCommand("revertí ggal-v2")).toEqual({ kind: "rollback", strategy: "ggal-v2" })
    expect(parseCommand("revertir la estrategia Ruptura")).toEqual({ kind: "rollback", strategy: "Ruptura" })
  })
})
