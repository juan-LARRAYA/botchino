import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { parse } from "yaml"
import { baseline } from "../learning/simulation"
import type { Strategy as MatrixStrategy } from "../matrix/signals"
import { root } from "./data"

export type Status = "activa" | "en prueba" | "en espera" | "rechazada" | "revertida" | "reemplazada"
export type Params = Record<string, number | string>
export type Change = Record<string, { from: unknown; to: unknown }>
export type Snapshot = {
  id: string
  strategyId: string
  version: number
  parent: number | null
  params: Params
  createdAt: string
  origin: "config" | "learning"
}
export type LabVersion = Snapshot & {
  status: Status
  change: Change | null
  author: string
  decision: string
  hypothesis?: string
  round?: number
}
export type LabStrategy = {
  id: string
  name: string
  engine: "matrix" | "learning"
  kind: string
  symbols: "*" | string[]
  capital: number
  maxPositionPct: number
  versions: LabVersion[]
}
export type Sources = { strategiesYaml: string; deskJson: string; memoryJson: string; versionsJson: string }

export const defaultSources = (): Sources => ({
  strategiesYaml: join(root, "config/strategies.yaml"),
  deskJson: join(root, "out/desk.json"),
  memoryJson: join(root, "out/memory.json"),
  versionsJson: process.env.LAB_VERSIONS ?? join(root, "out/lab/versions.json"),
})
export const LEARNING_ID = "GGAL-aprendizaje"

const readJson = (f: string) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const decisionStatus: Record<string, Status> = {
  promoted: "reemplazada",
  rejected: "rechazada",
  no_effect: "rechazada",
  waiting: "en espera",
  pending_approval: "en prueba",
  reverted: "revertida",
}

function learningVersions(desk: any, memory: any, now: string): LabVersion[] {
  if (!desk && !memory) return []
  const created = desk?.generatedAt ?? now
  const params = new Map<number, Params>([[1, { ...baseline }]])
  const out = new Map<number, LabVersion>()
  const champion = memory?.champion ?? desk?.memory?.champion
  if (champion) params.set(champion.version, champion.params)
  const base = (v: number, p: Params, rest: Partial<LabVersion>): LabVersion => ({
    id: "ggal-v" + v,
    strategyId: LEARNING_ID,
    version: v,
    parent: null,
    params: p,
    createdAt: created,
    origin: "learning",
    status: "en prueba",
    change: null,
    author: "—",
    decision: "—",
    ...rest,
  })
  out.set(1, base(1, params.get(1)!, { author: "Base", decision: "versión inicial", status: "reemplazada" }))
  const rounds: any[] = desk?.rounds ?? []
  for (const r of rounds)
    for (const c of r.challengers ?? []) {
      const parentParams = params.get(c.parent) ?? params.get(1)!
      const p = { ...parentParams }
      for (const [k, ch] of Object.entries(c.changes ?? {}) as [string, any][]) p[k] = ch.to
      params.set(c.version, p)
      out.set(
        c.version,
        base(c.version, p, {
          parent: c.parent,
          change: c.changes,
          author: c.author,
          decision: c.decision + (c.reason ? " · " + c.reason : ""),
          status: decisionStatus[c.decision] ?? "en prueba",
          hypothesis: c.hypothesis,
          round: r.round,
        }),
      )
    }
  for (const p of memory?.pending ?? []) {
    params.set(p.version, p.params)
    out.set(
      p.version,
      base(p.version, p.params, {
        parent: p.parent,
        change: p.changes,
        author: p.author,
        decision: "propuesta pendiente (R" + p.proposedIn + ")",
        status: "en prueba",
        hypothesis: p.hypothesis,
        round: p.proposedIn,
      }),
    )
  }
  if (champion) {
    const prev = out.get(champion.version)
    const probation = desk?.next?.status === "probation" || memory?.probation
    out.set(
      champion.version,
      base(champion.version, champion.params, {
        ...(prev ?? {}),
        params: champion.params,
        status: probation ? "en prueba" : "activa",
        decision: prev && champion.version !== 1 ? "promovida · " + prev.decision : "campeona",
      }),
    )
  }
  return [...out.values()].sort((a, b) => a.version - b.version)
}

function configStrategies(yamlText: string, snaps: Snapshot[], now: string): LabStrategy[] {
  const config = parse(yamlText) as { strategies: MatrixStrategy[] }
  return config.strategies.map((s) => {
    const own = snaps.filter((x) => x.strategyId === s.id && x.origin === "config")
    const versions: LabVersion[] = own.map((x) => ({
      ...x,
      status: "reemplazada",
      change: null,
      author: "config",
      decision: "histórica",
    }))
    let current = versions.find((v) => v.version === s.version && same(v.params, s.params))
    if (!current) {
      const parent = versions.at(-1)
      const change: Change = {}
      for (const k of new Set([...Object.keys(parent?.params ?? {}), ...Object.keys(s.params)]))
        if (parent && parent.params[k] !== s.params[k]) change[k] = { from: parent.params[k], to: s.params[k] }
      // Misma versión con otros parámetros: se numera arriba de la última para no pisar la anterior.
      const version = parent && parent.version >= s.version ? parent.version + 1 : s.version
      current = {
        id: s.id + "@v" + version,
        strategyId: s.id,
        version,
        parent: parent?.version ?? null,
        params: { ...s.params },
        createdAt: now,
        origin: "config",
        status: "activa",
        change: parent ? change : null,
        author: "config",
        decision: parent ? "editada en strategies.yaml" : "versión inicial",
      }
      versions.push(current)
    }
    for (const [i, v] of versions.entries()) {
      if (i > 0 && !v.change) {
        const prev = versions[i - 1]
        const change: Change = {}
        for (const k of Object.keys(v.params)) if (prev.params[k] !== v.params[k]) change[k] = { from: prev.params[k], to: v.params[k] }
        v.change = change
      }
      if (v.parent === null && i > 0) v.parent = versions[i - 1].version
    }
    current.status = s.status === "trial" ? "en prueba" : s.status === "paused" ? "en espera" : "activa"
    if (current.decision === "histórica") current.decision = "vigente en strategies.yaml"
    return {
      id: s.id,
      name: s.id,
      engine: "matrix" as const,
      kind: s.kind,
      symbols: s.applies_to.symbols,
      capital: s.capital,
      maxPositionPct: s.max_position_pct,
      versions,
    }
  })
}

// Une config/strategies.yaml + learning (desk.json, memory.json) y persiste snapshots inmutables:
// un id nuevo se agrega, uno existente nunca se reescribe.
export function loadRegistry(src: Sources = defaultSources(), persist = true): LabStrategy[] {
  const now = new Date().toISOString()
  const stored: Snapshot[] = readJson(src.versionsJson)?.versions ?? []
  const strategies = existsSync(src.strategiesYaml) ? configStrategies(readFileSync(src.strategiesYaml, "utf8"), stored, now) : []
  const learning = learningVersions(readJson(src.deskJson), readJson(src.memoryJson), now)
  if (learning.length)
    strategies.push({
      id: LEARNING_ID,
      name: "GGAL · aprendizaje (Ruptura + VWAP)",
      engine: "learning",
      kind: "breakout+vwap",
      symbols: "*",
      capital: 200000,
      maxPositionPct: 100,
      versions: learning,
    })
  const byId = new Map(stored.map((s) => [s.id, s]))
  // Para learning el snapshot guardado manda (inmutable): si el origen cambia, se conserva lo primero visto.
  for (const st of strategies)
    for (const v of st.versions) {
      const old = byId.get(v.id)
      if (old) Object.assign(v, { params: old.params, createdAt: old.createdAt, parent: old.parent ?? v.parent })
    }
  const fresh = strategies.flatMap((s) => s.versions).filter((v) => !byId.has(v.id))
  if (persist && fresh.length) {
    const versions = [
      ...stored,
      ...fresh.map(({ id, strategyId, version, parent, params, createdAt, origin }) => ({
        id, strategyId, version, parent, params, createdAt, origin,
      })),
    ]
    mkdirSync(dirname(src.versionsJson), { recursive: true })
    const tmp = src.versionsJson + "." + process.pid
    writeFileSync(tmp, JSON.stringify({ updatedAt: now, versions }, null, 2) + "\n")
    renameSync(tmp, src.versionsJson)
  }
  return strategies
}

export function findStrategy(strategies: LabStrategy[], id: string) {
  const s = strategies.find((x) => x.id.toLowerCase() === id.toLowerCase() || x.name.toLowerCase() === id.toLowerCase())
  if (!s) throw Error("Estrategia desconocida: " + id + ". Disponibles: " + strategies.map((x) => x.id).join(", "))
  return s
}

// "latest" | "3" | "v3" | "ggal-v3" | "Ruptura@v1"
export function findVersion(s: LabStrategy, ref: string | number) {
  if (ref === "latest" || ref === undefined) return s.versions.at(-1)!
  if (ref === "active") return s.versions.find((v) => v.status === "activa") ?? s.versions.at(-1)!
  const r = String(ref)
  const n = Number(r.replace(/^.*v/, ""))
  const v = s.versions.find((x) => x.id === r || x.version === n)
  if (!v) throw Error("Versión " + r + " inexistente en " + s.id)
  return v
}

// Cadena de ancestros hasta la raíz, de la más vieja a la pedida.
export function lineage(s: LabStrategy, v: LabVersion) {
  const chain = [v]
  for (let p = v.parent; p !== null; ) {
    const x = s.versions.find((y) => y.version === p)
    if (!x || chain.includes(x)) break
    chain.unshift(x)
    p = x.parent
  }
  return chain
}
