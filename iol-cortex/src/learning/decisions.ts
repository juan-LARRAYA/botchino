import { createHash } from "node:crypto"
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export type Action = "approve" | "revert"
export type Decisions = Record<string, { action: Action; fingerprint: string }>

// Una versión numérica se puede reutilizar al modificar los datos o las reglas.
export const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")

export function readDecisions(directory: string): Decisions {
  const file = join(directory, "decisions.json")
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
}

export function recordDecision(directory: string, input: unknown, expectedKey?: string | null) {
  if (!input || typeof input !== "object" || !("action" in input) || !("challengerId" in input)) return false
  const { challengerId, action } = input
  if (
    typeof challengerId !== "string" ||
    !/^ggal-v\d+$/.test(challengerId) ||
    (action !== "approve" && action !== "revert")
  )
    return false
  const file = join(directory, "desk.json")
  if (!existsSync(file)) return false
  const desk = JSON.parse(readFileSync(file, "utf8"))
  type Card = { id: string; approvalKey?: string; deltaVsChampion: number; decision: string }
  const round = desk.rounds.find((r: { challengers: Card[] }) => r.challengers.some((c) => c.id === challengerId))
  const trial: Card | undefined = round?.challengers.find((c: Card) => c.id === challengerId)
  if (!trial?.approvalKey || trial.deltaVsChampion <= 0 || (expectedKey && trial.approvalKey !== expectedKey))
    return false
  const decisions = readDecisions(directory)
  // La última aprobación de cada ronda sustituye a la anterior.
  if (action === "approve") {
    for (const card of round.challengers) {
      if (decisions[card.id]?.action === "approve") delete decisions[card.id]
    }
  }
  if (action === "revert" && desk.governance.approval === "auto") delete decisions[challengerId]
  else decisions[challengerId] = { action, fingerprint: trial.approvalKey }
  const target = join(directory, "decisions.json")
  writeFileSync(target + ".tmp", JSON.stringify(decisions, null, 2) + "\n")
  renameSync(target + ".tmp", target)
  return true
}

export type Rollbacks = Record<string, "pending" | "approved">

export function readRollbacks(directory: string): Rollbacks {
  const file = join(directory, "rollbacks.json")
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
}

export function recordRollback(directory: string, input: unknown, expectedKey?: string | null) {
  if (!input || typeof input !== "object" || !("strategyId" in input)) return null
  const file = join(directory, "desk.json")
  if (!existsSync(file)) return null
  const { next, governance } = JSON.parse(readFileSync(file, "utf8"))
  if (!next?.rollbackKey || next.id !== input.strategyId || (expectedKey && next.rollbackKey !== expectedKey))
    return null
  const requests = readRollbacks(directory)
  const key = next.rollbackKey
  const approve = "action" in input && input.action === "approve"
  if ("action" in input && !approve) return null
  if (approve && (requests[key] !== "pending" || !expectedKey)) return null
  const status = governance.approval === "auto" || approve ? "approved" : "pending"
  requests[key] = status
  const target = join(directory, "rollbacks.json")
  writeFileSync(target + ".tmp", JSON.stringify(requests, null, 2) + "\n")
  renameSync(target + ".tmp", target)
  return { status, strategyId: next.id, previousId: next.predecessorId }
}
