// Limpieza para la demo: mueve el ruido de corridas anteriores a out/archive/<timestamp>/ (no borra nada).
// Conserva el aprendizaje: config/*, data/*, out/memory.json, out/decisions.json, out/lab/versions.json.
// CLI: bun src/matrix/reset.ts [--dry-run]
import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from "node:fs"
import { dirname, join } from "node:path"

export const KEPT = ["config/*", "data/*", "out/memory.json", "out/decisions.json", "out/lab/versions.json (versiones de estrategias)"]

// Rutas relativas a root que se archivan (las que existan).
export function targets(root: string): string[] {
  const list = ["out/office/log.jsonl", "out/office/proposals.json", "out/execution/orders.jsonl", "out/concierge/log.jsonl"]
  const children = (dir: string, keep: string[] = []) =>
    existsSync(join(root, dir)) ? readdirSync(join(root, dir)).filter((f) => !keep.includes(f)).map((f) => dir + "/" + f) : []
  list.push(...children("out/sessions"), ...children("out/improve"), ...children("out/lab", ["versions.json"]))
  return list.filter((p) => existsSync(join(root, p)))
}

export function archive(root: string, opts: { dryRun?: boolean, now?: Date } = {}) {
  const moved = targets(root)
  const stamp = (opts.now ?? new Date()).toISOString().replace(/[-:]/g, "").replace(/\..+/, "")
  const dest = join("out/archive", stamp)
  if (!opts.dryRun)
    for (const p of moved) {
      const to = join(root, dest, p.replace(/^out\//, ""))
      mkdirSync(dirname(to), { recursive: true })
      renameSync(join(root, p), to)
    }
  // Las sesiones se recrean vacías: createSessions espera out/sessions/by-strategy.
  if (!opts.dryRun) mkdirSync(join(root, "out/sessions/by-strategy"), { recursive: true })
  const count = (p: string) => (statSync(join(root, opts.dryRun ? p : join(dest, p.replace(/^out\//, "")))).isDirectory() ? "dir" : "file")
  return { dryRun: !!opts.dryRun, archive: dest, moved: moved.map((p) => ({ path: p, kind: count(p) })), kept: KEPT,
    memory: ["eventos de En vivo en memoria (reproducción vuelve a la vela 0)", "feed y chat del orquestador en memoria"] }
}

if (import.meta.main) {
  const r = archive(process.cwd(), { dryRun: process.argv.includes("--dry-run") })
  console.log((r.dryRun ? "[dry-run] " : "") + `${r.moved.length} rutas → ${r.archive}`)
  for (const m of r.moved) console.log("  " + m.path)
  console.log("Se conserva: " + r.kept.join(", "))
  if (!r.dryRun) console.log("Si el monitor está corriendo, usá POST /api/reset para limpiar también la memoria del proceso.")
}
