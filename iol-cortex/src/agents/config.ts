// Configuración de modelo por agente (config/agents.yaml). No guarda ni lee credenciales.
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { parse, stringify } from "yaml"

export const PROVIDERS = ["none", "claude-code", "codex", "api"] as const
export type Provider = typeof PROVIDERS[number]
export type ModelChoice = { provider: Provider, model: string | null, budget_per_round: number }
export type AgentsConfig = { default: ModelChoice, teams: Record<string, ModelChoice>, agents: Record<string, ModelChoice> }
export type Resolved = ModelChoice & { scope: "agente" | "equipo" | "default" }

const ID = /^[a-z][a-z0-9_-]{0,39}$/
const MODEL = /^[A-Za-z0-9._:-]{1,60}$/

export function validateChoice(value: unknown, path = "valor"): ModelChoice {
  const v = value as Record<string, unknown>
  if (!v || typeof v !== "object") throw new Error(`agents.yaml · ${path} debe ser un objeto`)
  if (!PROVIDERS.includes(v.provider as Provider)) throw new Error(`agents.yaml · ${path}.provider debe ser ${PROVIDERS.join(" | ")}`)
  const model = v.model ?? null
  if (model !== null && (typeof model !== "string" || !MODEL.test(model))) throw new Error(`agents.yaml · ${path}.model inválido`)
  const budget = v.budget_per_round ?? 0
  if (!Number.isInteger(budget) || (budget as number) < 0 || (budget as number) > 10) throw new Error(`agents.yaml · ${path}.budget_per_round debe ser entero 0..10`)
  if (v.provider !== "none" && model === null) throw new Error(`agents.yaml · ${path}.model requerido para ${v.provider}`)
  return { provider: v.provider as Provider, model: v.provider === "none" ? null : model as string, budget_per_round: budget as number }
}

export function parseAgentsConfig(source: string): AgentsConfig {
  const raw = (parse(source) ?? {}) as Record<string, unknown>
  const map = (obj: unknown, path: string) => Object.fromEntries(Object.entries((obj ?? {}) as Record<string, unknown>).map(([k, v]) => {
    if (!ID.test(k)) throw new Error(`agents.yaml · ${path}.${k} id inválido`)
    return [k, validateChoice(v, `${path}.${k}`)]
  }))
  return { default: raw.default ? validateChoice(raw.default, "default") : { provider: "none", model: null, budget_per_round: 0 },
    teams: map(raw.teams, "teams"), agents: map(raw.agents, "agents") }
}

export function resolveChoice(cfg: AgentsConfig, agentId: string, teamId?: string): Resolved {
  if (cfg.agents[agentId]) return { ...cfg.agents[agentId], scope: "agente" }
  if (teamId && cfg.teams[teamId]) return { ...cfg.teams[teamId], scope: "equipo" }
  return { ...cfg.default, scope: "default" }
}

export function loadAgentsConfig(file: string): AgentsConfig {
  if (!existsSync(file)) return { default: { provider: "none", model: null, budget_per_round: 0 }, teams: {}, agents: {} }
  return parseAgentsConfig(readFileSync(file, "utf8"))
}

const HEADER = `# Modelo por sesión de cada agente. Resolución: agents.<id> > teams.<id> > default.
# provider: none | claude-code | codex | api. claude-code requiere CORTEX_CLAUDE=1 y OFFICE_LLM=1;
# codex requiere CORTEX_CODEX=1, OFFICE_LLM=1 y el perfil ~/.iol-cortex-codex. Nunca escribir credenciales acá.
# Escrito por la oficina (src/office); la versión anterior queda en agents.yaml.bak.
`

export function saveAgentsConfig(file: string, cfg: AgentsConfig) {
  parseAgentsConfig(stringify(cfg)) // revalida antes de escribir
  if (existsSync(file)) copyFileSync(file, file + ".bak")
  const tmp = file + "." + process.pid
  writeFileSync(tmp, HEADER + stringify(cfg))
  renameSync(tmp, file)
}

export function setChoice(cfg: AgentsConfig, scope: "agent" | "team" | "default", id: string, choice: unknown): AgentsConfig {
  const c = validateChoice(choice, scope === "default" ? "default" : `${scope}s.${id}`)
  if (scope === "default") return { ...cfg, default: c }
  if (!ID.test(id)) throw new Error("id inválido")
  return scope === "agent" ? { ...cfg, agents: { ...cfg.agents, [id]: c } } : { ...cfg, teams: { ...cfg.teams, [id]: c } }
}

// Mapea el modelo configurado a lo que acepta cada CLI aislado (ver claude.ts y codex.ts).
export function cliModel(choice: ModelChoice): string | undefined {
  if (choice.provider === "claude-code") return /haiku/.test(choice.model ?? "") ? "haiku" : "sonnet"
  if (choice.provider === "codex") return "gpt-5.4"
}
