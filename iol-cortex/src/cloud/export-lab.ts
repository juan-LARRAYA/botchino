// Precomputa para la nube: registry (versión + params) y evaluateStrategy de src/lab por estrategia×papel×timeframe.
import { writeFileSync } from "node:fs"
import { evaluateStrategy, loadRegistry } from "../lab"
const reg = loadRegistry(undefined, false)
const strategies = reg.map((s: any) => { const v = s.versions?.at(-1) ?? {}; return { id: s.id, engine: s.engine, status: s.status, symbols: s.symbols, version: v.version ?? v.id, params: v.params ?? v.strategy ?? null } })
const evals: Record<string, any> = {}
for (const s of reg as any[]) for (const sym of ["GGAL", "YPFD", "BMA", "PAMP", "ALUA", "TXAR"]) for (const tf of ["1d", "1m"] as const) {
  if (s.symbols !== "*" && !s.symbols.includes(sym)) continue
  try { const r: any = evaluateStrategy({ strategyId: s.id, symbol: sym, timeframe: tf }, reg); evals[`${s.id}|${sym}|${tf}`] = r.ok ? { ok: true, version: r.version, from: r.from, to: r.to, metrics: r.metrics, fills: r.fills.length } : { ok: false, error: r.error } } catch (e) { evals[`${s.id}|${sym}|${tf}`] = { ok: false, error: String(e).slice(0, 120) } }
}
writeFileSync(process.argv[2] ?? "deploy/cloudflare/data/lab.json", JSON.stringify({ strategies, evals }))
console.log("lab", strategies.length, Object.keys(evals).length)
