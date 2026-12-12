import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { archive } from "./reset"

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "reset-"))
  const put = (p: string) => { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), "x") }
  for (const p of ["out/office/log.jsonl", "out/office/proposals.json", "out/sessions/s-1/meta.json", "out/sessions/by-strategy/a.md",
    "out/improve/improve-1.json", "out/lab/versions.json", "out/lab/run-1.json", "out/execution/orders.jsonl", "out/concierge/log.jsonl",
    "out/memory.json", "out/decisions.json", "config/x.yaml", "data/y.csv"]) put(p)
  return root
}

test("dryRun lista sin mover nada", () => {
  const root = fixture()
  const r = archive(root, { dryRun: true })
  expect(r.moved.map((m) => m.path).sort()).toEqual(["out/concierge/log.jsonl", "out/execution/orders.jsonl", "out/improve/improve-1.json",
    "out/lab/run-1.json", "out/office/log.jsonl", "out/office/proposals.json", "out/sessions/by-strategy", "out/sessions/s-1"])
  expect(existsSync(join(root, "out/office/log.jsonl"))).toBe(true)
  expect(existsSync(join(root, "out/archive"))).toBe(false)
})

test("archiva el ruido y conserva el aprendizaje", () => {
  const root = fixture()
  const r = archive(root, { now: new Date("2026-12-12T19:40:00Z") })
  expect(r.archive).toBe("out/archive/20261212T194000")
  expect(existsSync(join(root, r.archive, "sessions/s-1/meta.json"))).toBe(true)
  expect(existsSync(join(root, r.archive, "office/log.jsonl"))).toBe(true)
  expect(existsSync(join(root, "out/sessions/s-1"))).toBe(false)
  expect(existsSync(join(root, "out/sessions/by-strategy"))).toBe(true)
  for (const p of ["out/memory.json", "out/decisions.json", "out/lab/versions.json", "config/x.yaml", "data/y.csv"])
    expect(existsSync(join(root, p))).toBe(true)
})
