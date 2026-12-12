#!/usr/bin/env bun
import { compareVersions, evaluateStrategy, type EvaluateResult } from "./backtest"
import { findStrategy, lineage, loadRegistry } from "./registry"

const argv = process.argv.slice(2)
const flags: Record<string, string> = {}
const pos: string[] = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a.startsWith("--")) {
    const [k, v] = a.slice(2).split("=")
    if (v !== undefined) flags[k] = v
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) flags[k] = argv[++i]
    else flags[k] = "true"
  } else pos.push(a)
}
const json = flags.json === "true"
const tf = (flags.tf ?? "1d") as "1d" | "1m"
const ars = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : (n < 0 ? "−$" : "$") + Math.abs(n).toLocaleString("es-AR", { maximumFractionDigits: 2 })
const pad = (s: unknown, n: number) => String(s).padEnd(n).slice(0, n)
const lpad = (s: unknown, n: number) => String(s).padStart(n)
const changeText = (c: Record<string, { from: unknown; to: unknown }> | null) =>
  c && Object.keys(c).length ? Object.entries(c).map(([k, v]) => k + " " + v.from + "→" + v.to).join(", ") : "—"
const out = (data: unknown, text: () => string) => console.log(json ? JSON.stringify(data, null, 2) : text())

function usage() {
  console.log(`Laboratorio de estrategias
  bun src/lab/cli.ts strategies
  bun src/lab/cli.ts versions <strategy>
  bun src/lab/cli.ts evaluate <strategy> <version|latest|all> <symbol> [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--tf 1d|1m]
  bun src/lab/cli.ts backtest ...   (alias de evaluate)
  bun src/lab/cli.ts compare <strategy> <symbol> [--last 3] [--from] [--to] [--tf 1d]
  Agregá --json para salida de máquina.`)
}

function printEval(r: EvaluateResult) {
  if (!r.ok) return `${r.strategyId} ${r.versionId} ${r.symbol} ${r.timeframe}: ${r.error}`
  const m = r.metrics!
  return [
    `${r.strategyId} ${r.versionId} · ${r.symbol} ${r.timeframe} · ${r.from} → ${r.to} (${m.bars} velas)`,
    `  neto ${ars(m.netPnl)} (${m.netPct}%) · ops ${m.trades} · ganadoras ${m.winRatePct}% · comisiones ${ars(m.fees)} · drawdown ${m.maxDrawdownPct}% · exposición media ${m.avgExposurePct}%`,
    ...r.dataWarnings.map((w) => "  ⚠ " + w),
  ].join("\n")
}

try {
  const [cmd, ...rest] = pos
  const registry = loadRegistry()
  if (!cmd || cmd === "help") usage()
  else if (cmd === "strategies")
    out(registry.map(({ versions, ...s }) => ({ ...s, versions: versions.length })), () =>
      registry.map((s) => `${pad(s.id, 18)} ${pad(s.engine, 9)} ${pad(s.kind, 15)} ${s.versions.length} versiones · activa ${s.versions.find((v) => v.status === "activa")?.id ?? "—"}`).join("\n"))
  else if (cmd === "versions") {
    const s = findStrategy(registry, rest[0] ?? "")
    out(s.versions, () =>
      [`${s.id} (${s.engine}, ${s.kind})`, ...s.versions.map((v) =>
        `  ${pad(v.id, 14)} ${pad(v.status, 11)} padre ${pad(v.parent ?? "—", 3)} ${pad(v.author, 20)} ${pad(changeText(v.change), 34)} ${v.decision}`)].join("\n"))
  } else if (cmd === "evaluate" || cmd === "backtest") {
    const [strategy, version = "latest", symbol] = rest
    if (!symbol) throw Error("Falta <symbol>. Uso: evaluate <strategy> <version|latest|all> <symbol>")
    const base = { strategyId: strategy, symbol, from: flags.from, to: flags.to, timeframe: tf }
    if (version === "all") {
      const r = compareVersions({ ...base, last: Infinity }, registry)
      out(r, () => table(r))
    } else {
      const r = evaluateStrategy({ ...base, version }, registry)
      if (!json && flags.lineage !== "false") {
        const s = findStrategy(registry, strategy)
        const v = s.versions.find((x) => x.id === r.versionId)!
        console.log("Linaje: " + lineage(s, v).map((x) => x.id).join(" → "))
      }
      out(r, () => printEval(r))
    }
  } else if (cmd === "compare") {
    const [strategy, symbol] = rest
    if (!symbol) throw Error("Uso: compare <strategy> <symbol> --last 3")
    const r = compareVersions({ strategyId: strategy, symbol, from: flags.from, to: flags.to, timeframe: tf, last: Number(flags.last ?? 3) }, registry)
    out(r, () => table(r))
  } else usage()
} catch (e) {
  console.error((e as Error).message)
  process.exit(1)
}

function table(r: ReturnType<typeof compareVersions>) {
  const head = `${r.strategyId} · ${r.symbol} ${r.timeframe} · ${r.from} → ${r.to}`
  const cols = `${pad("versión", 14)} ${pad("estado", 11)} ${pad("cambio", 30)} ${lpad("neto", 13)} ${lpad("ops", 4)} ${lpad("%gan", 6)} ${lpad("DD%", 6)} ${lpad("Δ vs padre", 13)} ${lpad("Δ vs ant.", 13)}`
  const rows = r.rows.map((x) =>
    x.metrics
      ? `${pad(x.versionId, 14)} ${pad(x.status, 11)} ${pad(changeText(x.change), 30)} ${lpad(ars(x.metrics.netPnl), 13)} ${lpad(x.metrics.trades, 4)} ${lpad(x.metrics.winRatePct, 6)} ${lpad(x.metrics.maxDrawdownPct, 6)} ${lpad(ars(x.deltaParent), 13)} ${lpad(ars(x.deltaNet), 13)}`
      : `${pad(x.versionId, 14)} ${pad(x.status, 11)} ${x.error}`)
  const warn = (r.selected?.dataWarnings ?? []).map((w) => "⚠ " + w)
  return [head, cols, ...rows, ...warn].join("\n")
}
