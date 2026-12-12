import { readFileSync } from "node:fs"
import { parseDocument } from "yaml"

export type Member = {
  id: string, name: string, team: string, role: string, enabled: boolean,
  tools: string[], hooks: string[]
}

const permissions = new Map([
  ["analista", ["replay.metrics", "replay.strategies"]],
  ["riesgo", ["replay.metrics", "replay.strategies", "debate.proposal", "replay.hooks"]],
  ["investigacion", []],
])
const events = ["round:end", "signal", "blocked", "fill"]

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error("teams.yaml · " + message)
}

function fields(value: unknown, keys: string[], path: string): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)),
    path + " requiere exactamente " + keys.join(", "))
  return value as Record<string, unknown>
}

function list(value: unknown, allowed: string[], path: string): string[] {
  check(Array.isArray(value) && value.every(v => allowed.includes(v)) &&
    new Set(value).size === value.length, path + " contiene permisos o eventos desconocidos o repetidos")
  return value
}

function identity(row: Record<string, unknown>, path: string, ids: Set<string>) {
  const { id, name, enabled } = row
  check(typeof id === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(id), path + ".id inválido")
  check(!ids.has(id), path + ".id duplicado")
  ids.add(id)
  check(typeof name === "string" && name.trim() === name && /^[\p{L}\p{M}\d ._-]{1,48}$/u.test(name),
    path + ".name inválido")
  check(typeof enabled === "boolean", path + ".enabled debe ser true o false")
  return { id, name, enabled }
}

export function parseRoster(source: string): Member[] {
  let data: unknown
  try {
    const doc = parseDocument(source, { prettyErrors: false, uniqueKeys: true })
    if (doc.errors.length || doc.warnings.length) throw new Error()
    data = doc.toJS({ maxAliasCount: 0 })
  } catch {
    throw new Error("teams.yaml · revisá sintaxis, claves duplicadas, etiquetas o alias")
  }
  const { teams, members } = fields(data, ["teams", "members"], "La raíz")
  check(Array.isArray(teams) && Array.isArray(members), "teams y members deben ser listas")
  const base = ["id", "name", "enabled"]
  const teamIds = new Set<string>()
  const memberIds = new Set<string>()
  const groups = new Map(teams.map((value, i) => {
    const path = "teams[" + i + "]"
    const team = identity(fields(value, base, path), path, teamIds)
    return [team.id, team]
  }))
  return members.map((value, i) => {
    const path = "members[" + i + "]"
    const row = fields(value, [...base, "team", "role", "tools", "hooks"], path)
    const member = identity(row, path, memberIds)
    const team = typeof row.team === "string" && groups.get(row.team)
    check(team, path + ".team no referencia un equipo existente")
    const role = row.role
    check(typeof role === "string" && permissions.has(role), path + ".role desconocido")
    const tools = list(row.tools, permissions.get(role)!, path + ".tools")
    const hooks = list(row.hooks, role === "investigacion" ? [] : events, path + ".hooks")
    return { ...member, team: team.name, role, enabled: team.enabled && member.enabled, tools, hooks }
  })
}

export function loadRoster(): Member[] {
  let source: string
  try {
    source = readFileSync(new URL("../../config/teams.yaml", import.meta.url), "utf8")
  } catch {
    throw new Error("No se pudo leer config/teams.yaml")
  }
  return parseRoster(source)
}
