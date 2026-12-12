import { loadTemplates, type Template } from "./templates"

function table(header: string[], rows: string[][]) {
  const widths = header.map((title, i) => Math.max(title.length, ...rows.map(row => row[i].length)))
  for (const row of [header, widths.map(n => "─".repeat(n)), ...rows])
    console.log(row.map((s, i) => s.padEnd(widths[i])).join("  ").trimEnd())
}

function selection(t: Template) {
  const { mode, auto } = t.universe.selection
  return mode === "auto" ? "auto top " + auto.top_n : "manual"
}

function show(t: Template) {
  console.log(t.name + " · " + t.id + "\n" + t.description + "\n")
  const { market, selection: { symbols, auto, mode }, pairs } = t.universe
  table(["Configuración", "Valor"], [
    ["Horizonte", t.horizon === "daily" ? "Diario" : "Intradiario"],
    ["Saldo ocioso", t.idle_cash === "caucion" ? "Caución" : "Efectivo"],
    ["Estrategias", t.strategies.join(", ")],
    [market, symbols.join(", ")],
    ["Selección", selection(t)],
    ...(mode === "auto" ? [["Ranking", auto.rank_by + (auto.require_gates ? " con filtros" : " sin filtros")]] : []),
    ...(pairs ? [["Pares", pairs.map(p => p.join("/")).join(", ")]] : []),
  ])
  console.log()
  table(["Equipo", "Agente", "Rol", "Llamadas/ronda", "Eventos"], t.members.map(m => {
    const team = t.teams.find(g => g.id === m.team)!
    const name = m.name + (team.enabled && m.enabled ? "" : " (inactivo)")
    return [team.name, name, m.role, String(t.model_calls_per_round[m.id]), m.hooks.join(", ")]
  }))
  console.log()
  table(["Agente", "Herramientas permitidas"], t.members.map(m => [m.name, m.tools.join(", ") || "—"]))
  console.log()
  table(["Sección", "Umbral", "Valor"], ["governance", "risk"].flatMap(section =>
    Object.entries(section === "risk" ? t.risk : t.governance).map(([k, v]) => [section, k, String(v)])))
}

try {
  const templates = loadTemplates()
  const args = Bun.argv.slice(2)
  if (!args.length) {
    table(["ID", "Nombre", "Selección", "Estrategias"],
      templates.map(t => [t.id, t.name, selection(t), t.strategies.join(", ")]))
  } else if (args.length === 2 && args[0] === "show") {
    const t = templates.find(item => item.id === args[1])
    if (!t) throw new Error("Template desconocido · " + args[1])
    show(t)
  } else throw new Error("Uso: bun src/teams/templates-cli.ts [show <id>]")
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
